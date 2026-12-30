import { randomBytes } from 'node:crypto'

const cookie = '__Host-humanlayer'
const lifetime = 12 * 60 * 60
const sessions = new Map<string, number>()
let nextAttempt = 0

export function hasSession(token: string) {
	return (sessions.get(token) ?? 0) > Date.now()
}

export function sessionToken(request: Request) {
	return new Bun.CookieMap(request.headers.get('cookie') ?? '').get(cookie) ?? ''
}

function redirect(path: string, token = '') {
	return new Response(null, {
		status: 303,
		headers: {
			Location: path,
			'Set-Cookie': `${cookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${token ? lifetime : 0}`,
		},
	})
}

export function logout(request: Request) {
	sessions.delete(sessionToken(request))
	return redirect('/login')
}

function loginTarget(params: URLSearchParams) {
	if (params.get('github') === '1') return { action: '/login?github=1', destination: '/github' }
	if (params.get('pair') === 'service') return { action: '/login?pair=service', destination: '/pair?service=1' }
	if (params.has('pair')) return { action: '/login?pair=1', destination: '/pair' }
	return { action: '/login', destination: '/' }
}

export async function login(request: Request, username: string, hash: string) {
	const { action, destination } = loginTarget(new URL(request.url).searchParams)
	if (request.method === 'POST') {
		if (Date.now() < nextAttempt) return new Response('Try again shortly.', { status: 429 })
		nextAttempt = Date.now() + 1000
		if (
			request.headers.get('content-type') !== 'application/x-www-form-urlencoded' ||
			Number(request.headers.get('content-length') ?? Infinity) > 2048
		) {
			return new Response(null, { status: 400 })
		}
		const form = new URLSearchParams(await request.text())
		if ((await Bun.password.verify(form.get('password') ?? '', hash)) && form.get('username') === username) {
			for (const [token, expires] of sessions) if (expires <= Date.now()) sessions.delete(token)
			const token = randomBytes(32).toString('hex')
			sessions.set(token, Date.now() + lifetime * 1000)
			return redirect(destination, token)
		}
	} else if (request.method !== 'GET') {
		return new Response(null, { status: 405 })
	}
	const failed = request.method === 'POST'
	return new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8">
		<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in to HumanLayer</title>
		<style>
		body{margin:0;background:#191922;color:#f3f2fa;font:16px system-ui;display:grid;place-items:center;min-height:100dvh}
		form{width:min(21rem,85vw);display:grid;gap:1.25rem}h1{font-size:1.6rem;margin:0}
		label{display:grid;gap:.5rem}input,button{padding:.8rem;border:1px solid #66647a;border-radius:.45rem;font:inherit}
		input{background:#262532;color:inherit}button{background:#cbb6ff;color:#161322;font-weight:600;cursor:pointer}
		</style><form action="${action}" method="post"><h1>HumanLayer</h1>
		${failed ? '<div role="alert">Check your username and password.</div>' : ''}
		<label>Username<input name="username" autocomplete="username" required autofocus></label>
		<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
		<button>Sign in</button></form></html>`,
		{
			status: failed ? 401 : 200,
			headers: { 'Content-Type': 'text/html; charset=utf-8' },
		},
	)
}
