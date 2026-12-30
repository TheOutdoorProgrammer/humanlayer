import { createHash, randomUUID } from 'node:crypto'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { jwtVerify, SignJWT } from 'jose'

import { requireEnvironment } from '../lib/environment'
import type { IS3Service } from '../lib/s3-service'

const signingKey = () => {
	const key = Buffer.from(requireEnvironment('ARTIFACT_SIGNING_KEY'))
	if (key.length < 32) throw new Error('Missing artifact key entropy')
	return key
}

async function signedURL(origin: string, key: string, method: string, minutes: number) {
	const id = createHash('sha256').update(key).digest('hex')
	const token = await new SignJWT({ id, method })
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
	const token = new URL(request.url).searchParams.get('signature') ?? ''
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
	return new Response(file, {
		headers: {
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': 'attachment',
			'Content-Security-Policy': "sandbox; default-src 'none'",
			'X-Content-Type-Options': 'nosniff',
		},
	})
}
