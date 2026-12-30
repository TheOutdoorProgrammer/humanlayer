import { Effect, Redacted } from 'effect'
import { importPKCS8 } from 'jose'

import { appRuntime } from '../effects/app-runtime'
import { signGitHubAppJwt } from '../effects/services/github/github.auth'
import {
	createGitHubInstallState,
	deleteGitHubConnectionAfterConfirm,
} from '../effects/services/github/github.persistence'
import { GitHubService } from '../effects/services/github/github.service'
import { requireEnvironment } from '../lib/environment'
import { githubAccounts, installationPage } from './github-policy'

async function discover(accounts: Set<string>) {
	const signingKey = await importPKCS8(requireEnvironment('GITHUB_APP_PRIVATE_KEY'), 'RS256')
	const issuer = requireEnvironment('GITHUB_APP_CLIENT_ID')
	const jwt = await Effect.runPromise(signGitHubAppJwt({ issuer, signingKey }))
	const found = new Map<string, string>()
	for (let page = 1; page <= 20; page++) {
		const response = await fetch(`https://api.github.com/app/installations?per_page=100&page=${page}`, {
			headers: {
				Authorization: `Bearer ${Redacted.value(jwt)}`,
				Accept: 'application/vnd.github+json',
				'User-Agent': 'HumanLayer-Riptide',
			},
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
		})
		if (!response.ok) throw new Error('GitHub discovery failed')
		const { active, count } = installationPage(await response.text(), requireEnvironment('GITHUB_APP_ID'), accounts)
		for (const [id, installationId] of active) found.set(id, installationId)
		if (count < 100 || found.size === accounts.size) return found
	}
	throw new Error('Incomplete installation inventory')
}

function page(content: string, status = 200) {
	return new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8">
	<meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub | HumanLayer</title>
	<style>body{max-width:35rem;margin:10vh auto;padding:1rem;background:#191922;color:#f3f2fa;font:16px/1.6 system-ui}
	a{color:#cbb6ff}button{background:#cbb6ff;border:none;border-radius:.45rem;padding:.75rem 1rem;font:inherit;cursor:pointer}
	li{padding:.4rem 0}small{color:#b3afcc}</style><small>HumanLayer / Personal</small><h1>GitHub repositories</h1>
	${content}</html>`,
		{ status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
	)
}

// A cross-site redirect can omit the Strict session cookie.
export function githubReturn() {
	return page(
		'<p>Return to HumanLayer and sync installations to update your project picker.</p><a href="/github" rel="noreferrer">Continue to HumanLayer</a>',
	)
}

export async function githubPage(method: string, requestedByUserId: string) {
	if (method !== 'GET' && method !== 'POST') return new Response(null, { status: 405 })
	const organizationId = requireEnvironment('LOCAL_ORGANIZATION_ID')
	const accounts = githubAccounts()
	const slug = process.env.GITHUB_APP_SLUG
	if (!slug || !/^[a-z0-9-]+$/.test(slug) || !accounts.size) return page('GitHub is not configured.', 404)
	try {
		const result = await appRuntime.runPromise(
			Effect.gen(function* () {
				const github = yield* GitHubService
				if (!github.configured) return null
				const current = yield* github.listConnections({ organizationId })
				if (method === 'GET') return current
				const active = yield* Effect.tryPromise(() => discover(accounts))
				for (const [accountId, installationId] of active) {
					const existing = current.connections.find((c) => c.accountId === accountId)
					const claim = { organizationId, requestedByUserId }
					const { state } = yield* createGitHubInstallState(
						existing ? { ...claim, repairConnectionId: existing.id } : claim,
					)
					yield* github.completeInstallation({ installationId, state })
				}
				// The disconnect RPC would also uninstall the app on GitHub.
				for (const connection of current.connections) {
					if (!active.has(connection.accountId))
						yield* deleteGitHubConnectionAfterConfirm({ organizationId, connectionId: connection.id })
				}
				return yield* github.listConnections({ organizationId })
			}),
		)
		if (!result) return page('GitHub is not configured.', 503)
		const rows = result.connections
			.filter((c) => accounts.has(c.accountId))
			.map(
				(c) =>
					`<li><strong>${Bun.escapeHTML(c.accountLogin)}</strong> · ${c.repositoryCount} repositories (${c.repositorySelection})</li>`,
			)
		return page(`<p>${rows.length} of ${accounts.size} accounts connected to Personal.</p><ul>${rows.join('')}</ul>
			<p><a rel="noreferrer" href="https://github.com/apps/${slug}/installations/new">Install or configure the GitHub App</a> for each account, then sync to refresh the repository list.</p>
			<form method="post" action="/github"><button>Sync installations</button></form>
			<p><a href="/settings/projects/new">Add a project</a></p>`)
	} catch {
		return page(
			'Could not sync GitHub. Check the app installation and read-only permissions, then <a href="/github">try again</a>.',
			502,
		)
	}
}
