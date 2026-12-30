import { z } from 'zod'

import { parseGitHubJsonPreservingIntegerLexemes } from '../effects/services/github/github.schema'

export function githubAccounts(value = process.env.SINGLE_USER_GITHUB_ACCOUNT_IDS) {
	const ids = value?.split(',').map((id) => id.trim()) ?? []
	return new Set(ids.every((id) => /^[1-9]\d*$/.test(id)) ? ids : [])
}

export function githubAvailable(organizationId: string) {
	return (
		process.env.HUMANLAYER_SINGLE_USER !== 'true' ||
		(organizationId === process.env.LOCAL_ORGANIZATION_ID && githubAccounts().size > 0)
	)
}

const installation = z.object({
	id: z.string().regex(/^[1-9]\d*$/),
	app_id: z.string(),
	account: z.object({ id: z.string() }).nullable(),
	permissions: z.record(z.string(), z.string()),
	suspended_at: z.string().nullable(),
})

export function installationPage(body: string, appId: string, accounts: ReadonlySet<string>) {
	const installations = installation.array().parse(parseGitHubJsonPreservingIntegerLexemes(body))
	const active = new Map<string, string>()
	for (const item of installations) {
		if (!item.account || !accounts.has(item.account.id) || item.suspended_at !== null) continue
		if (
			item.app_id !== appId ||
			item.permissions.metadata !== 'read' ||
			Object.values(item.permissions).some((permission) => permission !== 'read')
		)
			throw new Error('Unexpected GitHub grant')
		active.set(item.account.id, item.id)
	}
	return { active, count: installations.length }
}
