import { join } from 'node:path'

import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { Effect, Layer } from 'effect'
import { decodeJwt } from 'jose'
import { z } from 'zod'

import { JWTValidator } from '../../../riptide-electric-proxy/src/auth/effect/jwt-validator.service'
import { makeProxyRuntimeConfig } from '../../../riptide-electric-proxy/src/lib/effect/proxy-runtime-config.service'
import { createAppRuntime, makeAppLayer } from '../../../riptide-electric-proxy/src/lib/effect/runtime'
import { resolveProxyRuntimeEnvironment } from '../../../riptide-electric-proxy/src/runtime-environment'
import { createApp } from '../../../riptide-electric-proxy/src/server'
import { verifyDaemonToken } from '../auth/daemon-token-core'
import { db, dbReadReplica } from '../db/db'
import { appRuntime } from '../effects/app-runtime'
import { requireEnvironment } from '../lib/environment'
import { apiHandler, daemonApiHandler } from '../orpc'
import { workosSdkAdapter as directory } from '../workos'
import { createDeviceStore } from './devices'
import { taskDiffAvailability } from './diffs'
import { localOrganizations } from './directory'
import { localFiles, serveFile } from './files'
import { githubPage, githubReturn } from './github'
import { hasSession, login, logout, sessionToken } from './login'
import { pair, pairedDaemon, redeem } from './pair'
import { observe } from './telemetry'

const origin = requireEnvironment('APP_ORIGIN')
const username = requireEnvironment('OWNER_USERNAME')
const hash = requireEnvironment('OWNER_PASSWORD_HASH')
const organizations = localOrganizations()
if (
	process.env.HUMANLAYER_SINGLE_USER !== 'true' ||
	!hash.startsWith('$argon2id$') ||
	!origin.startsWith('https://') ||
	new URL(origin).origin !== origin
) {
	throw new Error('Expected single-user mode, an Argon2id hash and an HTTPS origin')
}
const user = await directory.userManagement.getUser('user_selfhosted')
const accounts = new Map(
	organizations.map((org) => [
		org.id,
		{
			userId: user.id,
			organizationId: org.databaseId,
			workosOrganizationId: org.id,
			role: 'admin',
			roles: ['admin'],
			permissions: [],
			entitlements: [],
			sessionId: 'local',
		},
	]),
)
const daemonOrigin = process.env.DAEMON_ORIGIN
const daemonKeys = z
	.record(z.uuid(), z.object({ key: z.string(), organizationId: z.string() }))
	.parse(JSON.parse(process.env.DAEMON_PUBLIC_KEYS ?? '{}'))
async function validateDaemonToken(token: string) {
	try {
		// Unverified hostId only selects the pinned key. Each host has its own signer.
		const { hostId } = decodeJwt(token)
		if (typeof hostId !== 'string') return null
		const binding = Object.hasOwn(daemonKeys, hostId) && daemonKeys[hostId]
		if (!binding) {
			const claims = await pairedDaemon(token, devices)
			return claims &&
				claims.userId === user.id &&
				organizations.some((o) => o.databaseId === claims.organizationId)
				? claims
				: null
		}
		const account = accounts.get(binding.organizationId)
		if (!account) return null
		const claims = await verifyDaemonToken(binding.key, token)
		return claims &&
			claims.userId === user.id &&
			claims.organizationId === account.organizationId &&
			claims.hostId === hostId
			? claims
			: null
	} catch {
		return null
	}
}

await migrate(db, { migrationsFolder: 'packages/db/drizzle' })
const devices = await createDeviceStore(db.$client)
await db.$client.begin(async (sql) => {
	for (const organization of organizations) {
		const organizationId = organization.databaseId
		await sql`insert into organizations (id, name, workos_organization_id)
	values (${organizationId}, ${organization.name}, ${organization.id}) on conflict (id) do nothing`
		const [existing] = await sql`select workos_organization_id from organizations where id = ${organizationId}`
		if (existing?.workos_organization_id !== organization.id) throw new Error('Unexpected organization')
		await sql`insert into user_settings (user_id, organization_id, experiment_flags)
	values (${user.id}, ${organizationId}, '{"codexInAppSignInEnabled":true,"claudeInAppSignInEnabled":true}'::jsonb)
	on conflict (user_id, organization_id) do nothing`
	}
})

const services = {
	workos: directory,
	db,
	dbReadReplica,
	effectRuntime: appRuntime,
	s3: localFiles(origin),
	jira: null,
	linear: null,
	stripe: null,
}
const daemonServices = { ...services, s3: localFiles(daemonOrigin ?? origin) }
const config = resolveProxyRuntimeEnvironment(process.env)
const sync = createApp({
	...config,
	db,
	validateDaemonToken,
	effectRuntime: createAppRuntime(
		makeAppLayer({
			proxyRuntimeConfig: makeProxyRuntimeConfig(config),
			authLayer: Layer.succeed(JWTValidator, {
				validateJWT: (token) => {
					const [session, id] = token.split(':')
					const account = id && accounts.get(id)
					return session && hasSession(session) && account
						? Effect.succeed(account)
						: Effect.die('Invalid session')
				},
			}),
		}),
	),
})

const reject = (status: number) => new Response(null, { status })
async function route(req: Request) {
	const url = new URL(req.url)
	const path = url.pathname
	if (path === '/readyz') return new Response('ready')
	const source = req.headers.get('origin')
	const host = req.headers.get('host')
	const internal = daemonOrigin && host === new URL(daemonOrigin).host
	if (host !== new URL(origin).host && !internal && !(path === '/file' && host === '127.0.0.1:8080'))
		return reject(403)
	if (path === '/integrations/github/callback' && req.method === 'GET' && host === new URL(origin).host)
		return githubReturn()
	if (source && source !== origin) return reject(403)
	if (path === '/file') return serveFile(req)
	if (path === '/pair/redeem' && !source && !internal) return redeem(req, devices)

	const supplied = req.headers.get('x-daemon-authorization')
	const daemon = supplied && (await validateDaemonToken(supplied))
	const syncRoute = /^\/(v[123]|streams)\//.test(path)
	const selected = req.headers.get('authorization')?.match(/^Bearer local:(org_[a-z0-9_]+)$/)?.[1]
	const auth = selected && accounts.get(selected)
	if (supplied !== null || internal || path.startsWith('/rpc/daemon/')) {
		if (!daemon) return reject(401)
		if (path.startsWith('/rpc/daemon/v1/')) {
			const result = await daemonApiHandler.handle(req, {
				prefix: '/rpc/daemon/v1',
				context: { auth: daemon, services: internal ? daemonServices : services },
			})
			return result.response ?? reject(404)
		}
		if (!syncRoute) return reject(403)
	} else {
		if (req.method !== 'GET' && req.method !== 'HEAD' && source !== origin) return reject(403)
		if (path === '/login') return login(req, username, hash)
		if (path === '/pair') return pair(req, user.id, organizations, devices)
		if (path === '/logout' && req.method === 'POST') return logout(req)
		if (!hasSession(sessionToken(req))) {
			return req.method === 'GET' && req.headers.get('accept')?.includes('text/html')
				? Response.redirect(`${origin}/login${path === '/github' ? '?github=1' : ''}`, 303)
				: reject(401)
		}
		if (path === '/account') return Response.json({ user, organizations: [...accounts.keys()] })
		if (path === '/github') return githubPage(req.method, user.id)
		if (path.startsWith('/local/task-diffs/')) {
			if (!auth) return reject(403)
			if (req.method !== 'GET') return reject(405)
			return taskDiffAvailability(
				config.durableStreamsOrigin,
				auth.organizationId,
				path.slice('/local/task-diffs/'.length),
			)
		}
		if (path.startsWith('/rpc/api/v1/')) {
			if (!auth) return reject(403)
			const headers = new Headers(req.headers)
			headers.delete('cookie')
			headers.delete('authorization')
			const result = await apiHandler.handle(req, {
				prefix: '/rpc/api/v1',
				context: { auth, services, headers },
			})
			return result.response ?? reject(404)
		}
	}
	if (syncRoute) {
		const headers = new Headers(req.headers)
		headers.delete('cookie')
		headers.delete('authorization')
		if (!daemon) {
			if (!auth) return reject(403)
			headers.set('authorization', `Bearer ${sessionToken(req)}:${auth.workosOrganizationId}`)
		}
		return sync.fetch(new Request(req, { headers }))
	}
	if (req.method !== 'GET' && req.method !== 'HEAD') return reject(405)
	const file = Bun.file(join('ui', path))
	return new Response(path !== '/' && (await file.exists()) ? file : Bun.file('ui/index.html'))
}

Bun.serve({
	port: 8080,
	idleTimeout: 120,
	maxRequestBodySize: 50 * 1024 * 1024,
	async fetch(req) {
		const response = await observe(req, route)
		const headers = new Headers(response.headers)
		headers.delete('access-control-allow-origin')
		headers.set('Cache-Control', 'private, no-store, no-transform')
		// A no-referrer policy gives HTML form POSTs an opaque Origin.
		if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'same-origin')
		headers.set('X-Content-Type-Options', 'nosniff')
		if (!headers.has('Content-Security-Policy')) {
			headers.set(
				'Content-Security-Policy',
				"default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-0r5GZwtwF8wnUFNP7omehTi8gqJLfihJSsTKg3hSi6k='; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; worker-src 'self' blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
			)
		}
		return new Response(response.body, { status: response.status, headers })
	},
	error: () => new Response('Internal server error', { status: 500 }),
})
