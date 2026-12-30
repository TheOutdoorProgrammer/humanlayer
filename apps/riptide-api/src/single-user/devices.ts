import { randomUUID } from 'node:crypto'

import { decodeJwt, exportPKCS8, exportSPKI, generateKeyPair } from 'jose'
import type { Sql } from 'postgres'
import { z } from 'zod'

import { signDaemonToken, verifyDaemonToken } from '../auth/daemon-token-core'

interface Device {
	host_id: string
	organization_id: string
	label: string
}

export type DeviceStore = Awaited<ReturnType<typeof createDeviceStore>>

export async function createDeviceStore(sql: Sql) {
	await sql`
		create table if not exists humanlayer_single_user_devices (
			host_id uuid primary key,
			user_id text not null,
			organization_id uuid not null references organizations(id) on delete cascade,
			label text not null,
			public_key text not null,
			created_at timestamptz not null default now()
		)
	`

	return {
		async register(userId: string, organizationId: string, label: string) {
			const hostId = randomUUID()
			const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true })
			const token = await signDaemonToken(await exportPKCS8(privateKey), userId, organizationId, hostId)
			await sql`
				insert into humanlayer_single_user_devices (host_id, user_id, organization_id, label, public_key)
				values (${hostId}, ${userId}, ${organizationId}, ${label}, ${await exportSPKI(publicKey)})
			`
			return token
		},
		async verify(token: string) {
			const host = z.uuid().safeParse(decodeJwt(token).hostId)
			if (!host.success) return null
			const [device] = await sql<(Device & { public_key: string; user_id: string })[]>`
				select host_id, organization_id, user_id, public_key
				from humanlayer_single_user_devices where host_id = ${host.data}
			`
			if (!device) return null
			const claims = await verifyDaemonToken(device.public_key, token)
			return claims?.hostId === device.host_id &&
				claims.userId === device.user_id &&
				claims.organizationId === device.organization_id
				? claims
				: null
		},
		list(userId: string) {
			return sql<Device[]>`
				select host_id, organization_id, label
				from humanlayer_single_user_devices where user_id = ${userId}
				order by created_at desc
			`
		},
		async revoke(userId: string, hostId: string) {
			const host = z.uuid().safeParse(hostId)
			if (!host.success) return
			await sql`
				delete from humanlayer_single_user_devices where host_id = ${host.data} and user_id = ${userId}
			`
		},
	}
}
