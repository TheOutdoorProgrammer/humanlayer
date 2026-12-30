import { expect, test } from 'bun:test'

import { githubAccounts, githubAvailable, installationPage } from '../../apps/riptide-api/src/single-user/github-policy'
import { login } from '../../apps/riptide-api/src/single-user/login'

test('only approved, active installations count toward Personal', () => {
	const accounts = githubAccounts('12, 13')
	const page = installationPage(
		`[
		{"id":9007199254740993,"app_id":29,"account":{"id":12},"permissions":{"metadata":"read"},"suspended_at":null},
		{"id":4,"app_id":29,"account":{"id":13},"permissions":{"metadata":"read"},"suspended_at":"2025-01-01"},
		{"id":8,"app_id":29,"account":{"id":14},"permissions":{"metadata":"read"},"suspended_at":null}
	]`,
		'29',
		accounts,
	)
	expect(page.count).toBe(3)
	expect([...page.active]).toEqual([['12', '9007199254740993']])
	expect(githubAccounts('12,*').size).toBe(0)
	expect(githubAccounts('').size).toBe(0)
})

test('a different app or a write grant fails the sync', () => {
	const accounts = githubAccounts('12')
	const grant = { id: 1, app_id: 29, account: { id: 12 }, permissions: { metadata: 'read' }, suspended_at: null }
	expect(() => installationPage(JSON.stringify([grant]), '30', accounts)).toThrow()
	expect(() =>
		installationPage(
			JSON.stringify([{ ...grant, permissions: { metadata: 'read', issues: 'write' } }]),
			'29',
			accounts,
		),
	).toThrow()
})

test('single-user GitHub capabilities are restricted to the primary organization', () => {
	const original = { ...process.env }
	try {
		process.env.HUMANLAYER_SINGLE_USER = 'true'
		process.env.SINGLE_USER_GITHUB_ACCOUNT_IDS = '12'
		process.env.LOCAL_ORGANIZATION_ID = 'primary'
		expect(githubAvailable('primary')).toBe(true)
		expect(githubAvailable('other')).toBe(false)
		delete process.env.SINGLE_USER_GITHUB_ACCOUNT_IDS
		expect(githubAvailable('primary')).toBe(false)
		delete process.env.HUMANLAYER_SINGLE_USER
		expect(githubAvailable('other')).toBe(true)
	} finally {
		for (const key of ['HUMANLAYER_SINGLE_USER', 'SINGLE_USER_GITHUB_ACCOUNT_IDS', 'LOCAL_ORGANIZATION_ID']) {
			if (original[key] === undefined) delete process.env[key]
			else process.env[key] = original[key]
		}
	}
})

test('GitHub login preserves a fixed local return path', async () => {
	const req = new Request('https://example.org/login?github=1&next=https://example.com')
	const response = await login(req, 'owner', '')
	expect(await response.text()).toContain('action="/login?github=1"')
})
