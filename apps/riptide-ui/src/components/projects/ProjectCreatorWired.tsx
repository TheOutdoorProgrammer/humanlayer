import type { ProjectV2 } from '@humanlayer/riptide-api-contract/api/projects-v2/schemas'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { toast } from 'sonner'

import { useRiptideApi } from '@/orpc/client'
import { invalidateProjectsV2 } from '@/queries/projects-v2'

import { ProjectCreator, type ProjectCreatorSubmission } from './ProjectCreator'
import { useProjectGitHubRepositories } from './useProjectGitHubRepositories'

/**
 * The API-backed behavior shared by the settings page and Launcher V3 dialog.
 * ProjectCreator intentionally remains the reusable form; this component owns
 * the create mutation, GitHub suggestions, list invalidation, and success toast.
 */
export function ProjectCreatorWired({
	onCreated,
	onCancel,
	onSubmittingChange,
	formRef,
	repositoryPickerPortalContainer,
}: {
	readonly onCreated: (project: ProjectV2) => void | Promise<void>
	readonly onCancel: () => void
	readonly onSubmittingChange: (submitting: boolean) => void
	readonly formRef?: React.Ref<HTMLFormElement>
	readonly repositoryPickerPortalContainer?: HTMLElement | null
}) {
	const internalFormRef = useRef<HTMLFormElement>(null)
	const { queryClient: api } = useRiptideApi()
	const tanstackQueryClient = useQueryClient()
	const createMutation = useMutation(api.projects.v2.create.mutationOptions())
	const githubRepositories = useProjectGitHubRepositories(true)

	const create = async (submission: ProjectCreatorSubmission) => {
		const { project } = await createMutation.mutateAsync(submission)
		await invalidateProjectsV2(tanstackQueryClient)
		toast.success('Project created')
		await onCreated(project)
	}

	return (
		<ProjectCreator
			repositoryPickerPortalContainer={repositoryPickerPortalContainer}
			formRef={formRef ?? internalFormRef}
			onCreate={create}
			onCancel={onCancel}
			pending={createMutation.isPending}
			onSubmittingChange={onSubmittingChange}
			githubRepositories={githubRepositories.repositories}
			githubRepositoriesLoading={githubRepositories.loading}
			githubError={githubRepositories.error}
			githubConnected={githubRepositories.connected}
			githubManagementUrl={githubRepositories.managementUrl}
		/>
	)
}
