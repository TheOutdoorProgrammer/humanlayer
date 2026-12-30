import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { localFiles, serveFile } from '../../apps/riptide-api/src/single-user/files'
import { hasSession, login, logout, sessionToken } from '../../apps/riptide-api/src/single-user/login'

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
	logout(authenticated)
	expect(hasSession(token)).toBe(false)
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
