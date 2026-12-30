import { useQueries, useQuery } from '@tanstack/react-query'

import { useRiptideApi } from '@/orpc/client'
import { integrationCapabilitiesQuery } from '@/queries/integration-capabilities'

import type { ProjectGitHubRepository } from './ProjectRepositoryPicker'

export function projectGitHubRemoteUrl(repository: ProjectGitHubRepository) {
	return `https://github.com/${repository.fullName}.git`
}

export function useProjectGitHubRepositories(browseCloudRepositories: boolean): {
	readonly repositories: ReadonlyArray<ProjectGitHubRepository>
	readonly loading: boolean
	readonly connected: boolean
	readonly managementUrl?: string
	readonly error?: string
} {
	const { queryClient: api, authScope } = useRiptideApi()
	const singleUser = String(import.meta.env.VITE_SINGLE_USER) === 'true'
	const personalScope = singleUser && authScope.userId !== null && authScope.organizationId === 'org_selfhosted'
	const capabilities = useQuery({ ...integrationCapabilitiesQuery(api, authScope), enabled: personalScope })
	const managementUrl = personalScope && capabilities.data?.github === true ? '/github' : undefined
	const enabled = singleUser ? managementUrl !== undefined : browseCloudRepositories
	// GitHub management saves changes in a separate tab.
	const refetchOnWindowFocus = singleUser ? ('always' as const) : true
	const connectionOptions = api.integrations.github.listConnections.queryOptions({
		input: {},
		context: { silent: true },
	})
	const connectionsQuery = useQuery({
		...connectionOptions,
		queryKey: singleUser ? [...connectionOptions.queryKey, authScope] : connectionOptions.queryKey,
		enabled,
		refetchOnWindowFocus,
	})
	const connections =
		enabled && connectionsQuery.data?.enabled === true
			? connectionsQuery.data.connections.filter(
					(connection) =>
						connection.status === 'active' &&
						!connection.needsReauth &&
						connection.capabilities.listRepositories,
				)
			: []
	const repositoryQueries = useQueries({
		queries: connections.map((connection) => {
			const options = api.integrations.github.listRepositories.queryOptions({
				input: { connectionId: connection.id },
				context: { silent: true },
			})
			return {
				...options,
				queryKey: singleUser ? [...options.queryKey, authScope] : options.queryKey,
				refetchOnWindowFocus,
			}
		}),
	})
	const repositories = connections
		.flatMap((connection, index) =>
			(repositoryQueries[index]?.data?.repositories ?? []).map((repository) => ({
				connectionId: connection.id,
				repositoryId: repository.id,
				fullName: repository.fullName,
				accountLogin: connection.accountLogin,
				private: repository.private,
				archived: repository.archived,
				defaultBranch: repository.defaultBranch,
			})),
		)
		.sort((left, right) => left.fullName.localeCompare(right.fullName))

	return {
		repositories,
		connected: connections.length > 0,
		loading: connectionsQuery.isLoading || repositoryQueries.some((query) => query.isLoading),
		managementUrl,
		error:
			connectionsQuery.isError || repositoryQueries.some((query) => query.isError)
				? 'Could not load some GitHub repositories. Paste a Git remote URL to add a repository.'
				: undefined,
	}
}
