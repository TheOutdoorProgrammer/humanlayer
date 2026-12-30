import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { localFiles, serveFile } from '../../apps/riptide-api/src/single-user/files'

test('only signed preview types can render and HTML keeps an opaque origin', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'humanlayer-artifacts-'))
	const previousEnvironment = {
		APP_ORIGIN: process.env.APP_ORIGIN,
		ARTIFACT_DIRECTORY: process.env.ARTIFACT_DIRECTORY,
		ARTIFACT_SIGNING_KEY: process.env.ARTIFACT_SIGNING_KEY,
	}
	const origin = 'https://example.test'
	Object.assign(process.env, {
		APP_ORIGIN: origin,
		ARTIFACT_DIRECTORY: directory,
		ARTIFACT_SIGNING_KEY: crypto.randomUUID(),
	})
	const sandboxedHtml = '<h1>Report</h1><script>document.body.dataset.preview = "ready"</script>'
	try {
		const files = localFiles(origin)
		async function store(key: string, type: string, content: string) {
			const upload = await files.getPresignedUploadUrl(key, type)
			const response = await serveFile(new Request(upload, { method: 'PUT', body: content }))
			expect(response.status).toBe(200)
			return files.getPresignedDownloadUrl(key)
		}

		const rawHtmlUrl = await store('report.htm', 'text/html', sandboxedHtml)
		const rawHtml = await serveFile(new Request(rawHtmlUrl))
		expect(rawHtml.headers.get('content-disposition')).toBe('attachment')
		expect(rawHtml.headers.get('content-type')).toBe('application/octet-stream')
		expect(await rawHtml.text()).toBe(sandboxedHtml)

		const html = await serveFile(new Request(`${rawHtmlUrl}&preview=1`))
		expect(html.status).toBe(200)
		expect(html.headers.get('content-type')).toBe('text/html; charset=utf-8')
		expect(html.headers.get('content-disposition')).toBe('inline')
		expect(html.headers.get('referrer-policy')).toBe('no-referrer')
		expect(html.headers.get('x-content-type-options')).toBe('nosniff')
		const policy = html.headers.get('content-security-policy')?.split('; ')
		expect(policy).toContain('sandbox allow-scripts')
		expect(policy).toContain("form-action 'none'")
		expect(policy).toContain("default-src 'none'")
		expect(policy).toContain("script-src 'unsafe-inline' https://example.test/file")
		expect(policy?.join(' ')).not.toContain('allow-same-origin')
		expect(await html.text()).toBe(sandboxedHtml)

		const rawUnknownUrl = await store('report.bin', 'text/html', sandboxedHtml)
		const unknown = await serveFile(new Request(`${rawUnknownUrl}&preview=1&previewType=text/html`))
		expect(unknown.headers.get('content-disposition')).toBe('attachment')
		expect(unknown.headers.get('content-type')).toBe('application/octet-stream')

		const rawCssUrl = await store('report.css', 'text/plain', 'h1 { color: purple }')
		const css = await serveFile(new Request(`${rawCssUrl}&preview=1`))
		expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8')

		const rawPdfUrl = await store('document.pdf', 'application/pdf', '%PDF-1.7')
		const pdf = await serveFile(new Request(`${rawPdfUrl}&preview=1`))
		expect(pdf.headers.get('content-type')).toBe('application/pdf')
		expect(pdf.headers.get('content-disposition')).toBe('inline')

		const invalid = await serveFile(new Request(`${origin}/file?preview=1&signature=invalid`))
		expect(invalid.status).toBe(403)
	} finally {
		for (const [key, value] of Object.entries(previousEnvironment)) {
			if (value === undefined) delete process.env[key]
			else process.env[key] = value
		}
		await rm(directory, { recursive: true, force: true })
	}
})
