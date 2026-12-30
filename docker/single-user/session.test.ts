import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { localFiles, serveFile } from '../../apps/riptide-api/src/single-user/files'
import { hasSession, login, logout, sessionToken } from '../../apps/riptide-api/src/single-user/login'
import { pair, pairedDaemon, redeem } from '../../apps/riptide-api/src/single-user/pair'

test('login issues a host-only session that logout invalidates', async () => {
	const request = new Request('https://example.test/login', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '27' },
		body: 'username=test&password=demo',
	})
	const response = await login(request, 'test', await Bun.password.hash('demo'))
	expect(response.status).toBe(303)
	const cookie = response.headers.get('set-cookie') ?? ''
	expect(cookie).toMatch(/^__Host-humanlayer=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict;/)
	const authenticated = new Request('https://example.test/logout', { headers: { cookie: cookie.split(';')[0]! } })
	const token = sessionToken(authenticated)
	expect(hasSession(token)).toBe(true)
	const verifier = 'a'.repeat(64)
	const code = createHash('sha256').update(verifier).digest('hex').slice(0, 16)
	const collect = () =>
		redeem(
			new Request('https://example.test/pair/redeem', {
				method: 'POST',
				body: verifier,
				headers: { 'content-length': '64' },
			}),
		)
	expect((await collect()).status).toBe(202)
	const body = `organization=second&code=${code}`
	const approval = new Request('https://example.test/pair', {
		method: 'POST',
		body,
		headers: { cookie: cookie.split(';')[0]!, 'content-length': String(body.length) },
	})
	expect(
		(
			await pair(approval, 'owner', [
				{ databaseId: 'first', name: 'Personal' },
				{ databaseId: 'second', name: 'Work' },
			])
		).status,
	).toBe(200)
	const paired = (await (await collect()).json()) as { token: string }
	expect(await pairedDaemon(paired.token)).toMatchObject({ userId: 'owner', organizationId: 'second' })
	expect((await collect()).status).toBe(202)
	logout(authenticated)
	expect(hasSession(token)).toBe(false)
	expect(await pairedDaemon(paired.token)).toBeNull()
})

test('artifact links grant one operation and downloads cannot execute inline', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'artifacts-'))
	process.env.ARTIFACT_DIRECTORY = dir
	process.env.ARTIFACT_SIGNING_KEY = crypto.randomUUID()
	try {
		const files = localFiles('https://example.test')
		const upload = await files.getPresignedUploadUrl('example.html', 'text/html')
		const download = await files.getPresignedDownloadUrl('example.html')
		expect((await serveFile(new Request(upload))).status).toBe(403)
		expect((await serveFile(new Request(download, { method: 'PUT' }))).status).toBe(403)
		expect((await serveFile(new Request(upload, { method: 'PUT', body: 'test' }))).status).toBe(200)
		const response = await serveFile(new Request(download))
		expect(response.headers.get('content-disposition')).toBe('attachment')
		expect(await response.text()).toBe('test')
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})
