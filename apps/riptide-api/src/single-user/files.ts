import { createHash, randomUUID } from 'node:crypto'
import { rename, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'

import { jwtVerify, SignJWT } from 'jose'

import { requireEnvironment } from '../lib/environment'
import type { IS3Service } from '../lib/s3-service'

const previewTypes = new Map([
	['.htm', 'text/html; charset=utf-8'],
	['.html', 'text/html; charset=utf-8'],
	['.css', 'text/css; charset=utf-8'],
	['.js', 'text/javascript; charset=utf-8'],
	['.mjs', 'text/javascript; charset=utf-8'],
	['.png', 'image/png'],
	['.jpg', 'image/jpeg'],
	['.jpeg', 'image/jpeg'],
	['.gif', 'image/gif'],
	['.webp', 'image/webp'],
	['.svg', 'image/svg+xml'],
	['.ico', 'image/x-icon'],
	['.bmp', 'image/bmp'],
	['.tif', 'image/tiff'],
	['.tiff', 'image/tiff'],
	['.pdf', 'application/pdf'],
	['.woff', 'font/woff'],
	['.woff2', 'font/woff2'],
])
const allowedPreviewTypes = new Set(previewTypes.values())

const signingKey = () => {
	const key = Buffer.from(requireEnvironment('ARTIFACT_SIGNING_KEY'))
	if (key.length < 32) throw new Error('Missing artifact key entropy')
	return key
}

async function signedURL(origin: string, key: string, method: string, minutes: number) {
	const id = createHash('sha256').update(key).digest('hex')
	const previewType = method === 'GET' ? previewTypes.get(extname(key).toLowerCase()) : undefined
	const token = await new SignJWT({ id, method, previewType })
		.setProtectedHeader({ alg: 'HS256' })
		.setExpirationTime(Math.floor(Date.now() / 1000 + minutes * 60))
		.sign(signingKey())
	return `${origin}/file?signature=${token}`
}

export function localFiles(origin: string): IS3Service {
	return {
		getPresignedDownloadUrl: (key, minutes = 10080) => signedURL(origin, key, 'GET', minutes),
		getPresignedUploadUrl: (key, _type, minutes = 15) => signedURL(origin, key, 'PUT', minutes),
	}
}

export async function serveFile(request: Request) {
	const { searchParams } = new URL(request.url)
	const token = searchParams.get('signature') ?? ''
	const result = await jwtVerify(token, signingKey(), { algorithms: ['HS256'], requiredClaims: ['exp'] }).catch(
		() => null,
	)
	const id = result?.payload.id
	if (result?.payload.method !== request.method || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
		return new Response(null, { status: 403 })
	}
	const path = join(requireEnvironment('ARTIFACT_DIRECTORY'), id)
	if (request.method === 'PUT') {
		const temporary = `${path}.${randomUUID()}`
		try {
			await Bun.write(temporary, request)
			await rename(temporary, path)
		} finally {
			await rm(temporary, { force: true })
		}
		return new Response(null, { status: 200 })
	}
	const file = Bun.file(path)
	if (!(await file.exists())) return new Response(null, { status: 404 })

	const previewType = result.payload.previewType
	const inline =
		searchParams.get('preview') === '1' && typeof previewType === 'string' && allowedPreviewTypes.has(previewType)
	let policy = "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'"
	if (inline && previewType.startsWith('text/html')) {
		// Direct navigation must enforce the same opaque origin as an iframe.
		const assetSource = `${new URL(requireEnvironment('APP_ORIGIN')).origin}/file`
		policy = [
			'sandbox allow-scripts',
			"default-src 'none'",
			"base-uri 'none'",
			"form-action 'none'",
			"frame-ancestors 'self'",
			`script-src 'unsafe-inline' ${assetSource}`,
			`style-src 'unsafe-inline' ${assetSource}`,
			`img-src data: ${assetSource}`,
			`font-src data: ${assetSource}`,
		].join('; ')
	} else if (inline && previewType === 'application/pdf') {
		// Chromium disables its PDF viewer inside a sandbox that blocks plugins.
		policy = "default-src 'none'; frame-ancestors 'self'"
	}

	return new Response(file, {
		headers: {
			'Content-Type': inline ? previewType : 'application/octet-stream',
			'Content-Disposition': inline ? 'inline' : 'attachment',
			'Content-Security-Policy': policy,
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
		},
	})
}
