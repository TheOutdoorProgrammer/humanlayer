import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import postgres from 'postgres'

import { createDeviceStore } from './devices'
import { login, logout } from './login'
import { pair, pairedDaemon, redeem } from './pair'

const socket = process.env.HUMANLAYER_DEVICE_TEST_SOCKET

test.skipIf(!socket)('persistent pairing survives logout and database reconnect and can be revoked', async () => {
	if (!socket) throw new Error('Expected a temporary Postgres socket directory')
	const options = { host: socket, database: 'postgres', username: 'humanlayer_test', max: 1 }
	const sql = postgres(options)
	const work = '5786d500-c3fc-4d86-b177-3669a12825fa'
	const organizations = [{ name: 'Work', databaseId: work }]
	try {
		await sql`create table organizations (id uuid primary key)`
		await sql`insert into organizations (id) values (${work})`
		const devices = await createDeviceStore(sql)
		const loginBody = 'username=test&password=demo'
		const loggedIn = await login(
			new Request('https://humanlayer.example/login?pair=service', {
				method: 'POST',
				headers: {
					'content-type': 'application/x-www-form-urlencoded',
					'content-length': String(loginBody.length),
				},
				body: loginBody,
			}),
			'test',
			await Bun.password.hash('demo'),
		)
		expect(loggedIn.headers.get('location')).toBe('/pair?service=1')
		const cookie = loggedIn.headers.get('set-cookie')?.split(';')[0]
		if (!cookie) throw new Error('Expected a session cookie')
		const verifier = 'ab'.repeat(32)
		const code = createHash('sha256').update(verifier).digest('hex').slice(0, 16)
		const approval = (body: string) =>
			new Request('https://humanlayer.example/pair?service=1', {
				method: 'POST',
				headers: { cookie, 'content-length': String(body.length) },
				body,
			})
		expect(
			(await pair(approval(`organization=${work}&code=${code}`), 'owner', organizations, devices)).status,
		).toBe(400)
		expect(
			(
				await pair(
					approval(`organization=${work}&code=${code}&persistent=1&label=Mac`),
					'owner',
					organizations,
					devices,
				)
			).status,
		).toBe(200)
		const collect = () =>
			redeem(
				new Request('https://humanlayer.example/pair/redeem?service=1', {
					method: 'POST',
					headers: { 'content-length': '64' },
					body: verifier,
				}),
				devices,
			)
		const result = await collect()
		expect(result.status).toBe(200)
		const { token } = (await result.json()) as { token: string }
		expect((await collect()).status).toBe(202)
		logout(new Request('https://humanlayer.example/logout', { headers: { cookie } }))
		const restarted = postgres({ ...options, onnotice: () => {} })
		try {
			const restored = await createDeviceStore(restarted)
			const claims = await pairedDaemon(token, restored)
			expect(claims).toMatchObject({ userId: 'owner', organizationId: work })
			if (!claims) throw new Error('Expected a matching identity')
			await restored.revoke('another-user', claims.hostId)
			expect((await restored.list('owner')).map((device) => device.label)).toEqual(['Mac'])
			await restored.revoke('owner', claims.hostId)
			expect(await pairedDaemon(token, restored)).toBeNull()
		} finally {
			await restarted.end()
		}
	} finally {
		await sql.end()
	}
})
