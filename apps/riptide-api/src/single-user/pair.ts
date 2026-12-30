import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { jwtVerify, SignJWT } from 'jose'

import { parseDaemonTokenClaims } from '../auth/daemon-token-core'
import { hasSession, sessionToken } from './login'

type Approval = { session: string; userId: string; organizationId: string; expires: number }
const approvals = new Map<string, Approval>()
const connections = new Map<string, string>()
const key = randomBytes(32)

function prune() {
	for (const [code, approval] of approvals) {
		if (approval.expires <= Date.now() || !hasSession(approval.session)) approvals.delete(code)
	}
	for (const [host, session] of connections) if (!hasSession(session)) connections.delete(host)
}

export async function pairedDaemon(token: string) {
	try {
		const result = await jwtVerify(token, key, { algorithms: ['HS256'], audience: 'local-daemon' })
		const claims = parseDaemonTokenClaims(result.payload)
		if (claims && hasSession(connections.get(claims.hostId) ?? '')) return claims
	} catch {
		return null
	}
	return null
}

// Only the terminal has the verifier needed to redeem the code.
export async function redeem(request: Request) {
	if (request.method !== 'POST' || request.headers.get('content-length') !== '64')
		return new Response(null, { status: 400 })
	const verifier = await request.text()
	if (!/^[a-f0-9]{64}$/.test(verifier)) return new Response(null, { status: 400 })
	const code = createHash('sha256').update(verifier).digest('hex').slice(0, 16)
	prune()
	const approval = approvals.get(code)
	if (!approval) return new Response(null, { status: 202 })
	approvals.delete(code)
	const hostId = randomUUID()
	const { userId, organizationId, session } = approval
	const token = await new SignJWT({ userId, organizationId, hostId, createdAt: Date.now() })
		.setProtectedHeader({ alg: 'HS256' })
		.setAudience('local-daemon')
		.setExpirationTime('12h')
		.sign(key)
	connections.set(hostId, session)
	return Response.json({ token })
}

export async function pair(request: Request, userId: string, organizations: { name: string; databaseId: string }[]) {
	const session = sessionToken(request)
	if (!hasSession(session)) return Response.redirect(`${process.env.APP_ORIGIN}/login?pair=1`, 303)
	if (request.method === 'GET') {
		const options = organizations.map((org) => {
			const name = Bun.escapeHTML(org.name)
			return `<option value="${org.databaseId}">${name}</option>`
		})
		return new Response(
			`<!doctype html><html lang="en"><meta charset="utf-8">
			<title>Connect a Mac to HumanLayer</title>
			<style>body{margin:10vh auto;padding:1rem;max-width:31rem;background:#191922;color:#f3f2fa;font:16px/1.5 system-ui}
			input,select,button{display:block;box-sizing:border-box;width:100%;margin:.3rem 0 1rem;padding:.7rem;font:inherit;border-radius:.4rem}
			button{background:#cbb6ff;color:#161322;cursor:pointer}</style>
			<h1>Connect a Mac</h1><p>Enter the code from your own terminal. Tasks in the organization you select can run commands and read files as your Mac user. Sign out to disconnect.</p>
			<form method="post" action="/pair">
			<label>Organization<select name="organization" required><option value="">Choose an organization</option>${options.join('')}</select></label>
			<label>Terminal code<input name="code" required autocomplete="off" pattern="[a-f0-9]{16}"></label>
			<button>Connect this Mac</button></form></html>`,
			{ headers: { 'Content-Type': 'text/html; charset=utf-8' } },
		)
	}
	if (request.method !== 'POST' || Number(request.headers.get('content-length') ?? Infinity) > 256)
		return new Response(null, { status: 400 })
	const form = new URLSearchParams(await request.text())
	const code = form.get('code') ?? ''
	const organization = organizations.find((org) => org.databaseId === form.get('organization'))
	if (!organization || !/^[a-f0-9]{16}$/.test(code))
		return new Response('Invalid organization or code.', { status: 400 })
	prune()
	approvals.set(code, { session, userId, organizationId: organization.databaseId, expires: Date.now() + 90_000 })
	return new Response(`Approved for ${organization.name}. Check your terminal for confirmation.`, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	})
}
