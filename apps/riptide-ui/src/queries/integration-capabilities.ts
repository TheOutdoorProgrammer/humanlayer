import type { useRiptideApi } from '@/orpc/client'

type RiptideApi = ReturnType<typeof useRiptideApi>

export function integrationCapabilitiesQuery(api: RiptideApi['queryClient'], authScope: RiptideApi['authScope']) {
	const options = api.integrations.getCapabilities.queryOptions({ input: {}, context: { silent: true } })
	return {
		...options,
		queryKey: [...options.queryKey, authScope],
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: Number.POSITIVE_INFINITY,
		retry: false,
	}
}
