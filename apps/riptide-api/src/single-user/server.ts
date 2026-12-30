import { join } from 'node:path'

import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { Effect, Layer } from 'effect'
import { decodeJwt } from 'jose'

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
import { localFiles, serveFile } from './files'
import { hasSession, login, logout, sessionToken } from './login'
import { observe } from './telemetry'

const origin = requireEnvironment('APP_ORIGIN')
const username = requireEnvironment('OWNER_USERNAME')
const hash = requireEnvironment('OWNER_PASSWORD_HASH')
const organizationId = requireEnvironment('LOCAL_ORGANIZATION_ID')
if (
	process.env.HUMANLAYER_SINGLE_USER !== 'true' ||
	!hash.startsWith('$argon2id$') ||
	!origin.startsWith('https://') ||
	new URL(origin).origin !== origin
) {
	throw new Error('Expected single-user mode, an Argon2id hash and an HTTPS origin')
}
const user = await directory.userManagement.getUser('user_selfhosted')
const organization = await directory.organizations.getOrganization('org_selfhosted')
const auth = {
	userId: user.id,
	organizationId,
	workosOrganizationId: organization.id,
	role: 'admin',
	roles: ['admin'],
	permissions: [],
	entitlements: [],
	sessionId: 'local',
}
const daemonOrigin = process.env.DAEMON_ORIGIN
const daemonKeys = new Map<string, string>(Object.entries(JSON.parse(process.env.DAEMON_PUBLIC_KEYS ?? '{}')))
async function validateDaemonToken(token: string) {
	try {
		// Unverified hostId only selects the pinned key. Each host has its own signer.
		const { hostId } = decodeJwt(token)
		if (typeof hostId !== 'string') return null
		const key = daemonKeys.get(hostId)
		if (!key) return null
		const claims = await verifyDaemonToken(key, token)
		return claims &&
			claims.userId === user.id &&
			claims.organizationId === organizationId &&
			claims.hostId === hostId
			? claims
			: null
	} catch {
		return null
	}
}

await migrate(db, { migrationsFolder: 'packages/db/drizzle' })
const sql = db.$client
await sql`insert into organizations (id, name, workos_organization_id)
	values (${organizationId}, ${organization.name}, ${organization.id}) on conflict (id) do nothing`
const [existing] = await sql`select workos_organization_id from organizations where id = ${organizationId}`
if (existing?.workos_organization_id !== organization.id) throw new Error('Unexpected organization')
await sql`insert into user_settings (user_id, organization_id, experiment_flags)
	values (${user.id}, ${organizationId}, '{"codexInAppSignInEnabled":true,"claudeInAppSignInEnabled":true}'::jsonb)
	on conflict (user_id, organization_id) do nothing`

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
				validateJWT: (token) => (hasSession(token) ? Effect.succeed(auth) : Effect.die('Invalid session')),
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
	if (source && source !== origin) return reject(403)
	const host = req.headers.get('host')
	const internal = daemonOrigin && host === new URL(daemonOrigin).host
	if (host !== new URL(origin).host && !internal && !(path === '/file' && host === '127.0.0.1:8080'))
		return reject(403)
	if (path === '/file') return serveFile(req)

	const supplied = req.headers.get('x-daemon-authorization')
	const daemon = supplied && (await validateDaemonToken(supplied))
	const syncRoute = /^\/(v[123]|streams)\//.test(path)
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
		if (path === '/logout' && req.method === 'POST') return logout(req)
		if (!hasSession(sessionToken(req))) {
			return req.method === 'GET' && req.headers.get('accept')?.includes('text/html')
				? Response.redirect(`${origin}/login`, 303)
				: reject(401)
		}
		if (path === '/account') return Response.json({ user, organizationId: organization.id })
		if (path.startsWith('/rpc/api/v1/')) {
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
		if (!daemon) headers.set('authorization', `Bearer ${sessionToken(req)}`)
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
		headers.set('Referrer-Policy', 'same-origin')
		headers.set('X-Content-Type-Options', 'nosniff')
		if (!headers.has('Content-Security-Policy')) {
			headers.set(
				'Content-Security-Policy',
				"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
			)
		}
		return new Response(response.body, { status: response.status, headers })
	},
	error: () => new Response('Internal server error', { status: 500 }),
})
