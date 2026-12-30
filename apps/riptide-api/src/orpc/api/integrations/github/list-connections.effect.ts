import { Effect } from 'effect'

import { GitHubService } from '../../../../effects/services/github/github.service'
import { githubAccounts, githubAvailable } from '../../../../single-user/github-policy'
import { effectOrpcBaseOrganizationRequired } from '../../../effect-base'

export const listGitHubConnectionsProcedure =
	effectOrpcBaseOrganizationRequired.integrations.github.listConnections.effect(function* ({ context, errors }) {
		const github = yield* GitHubService
		if (!githubAvailable(context.auth.organizationId)) return { enabled: false, connections: [] }
		const result = yield* github
			.listConnections({ organizationId: context.auth.organizationId })
			.pipe(Effect.catchTag('GitHubIntegrationUnavailableError', () => Effect.fail(errors.SERVICE_UNAVAILABLE())))
		const accounts = githubAccounts()
		return {
			enabled: result.enabled,
			connections:
				process.env.HUMANLAYER_SINGLE_USER === 'true'
					? result.connections.filter((connection) => accounts.has(connection.accountId))
					: [...result.connections],
		}
	})
