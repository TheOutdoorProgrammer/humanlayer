import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AddProjectPage } from '@/minimalist/components/AddProjectPage'

import { ProjectCreatorWired } from './ProjectCreatorWired'

const mocks = vi.hoisted(() => ({
	authScope: { organizationId: 'org_selfhosted', userId: 'user_test' },
	createProject: vi.fn(),
	getCapabilities: vi.fn(),
	listConnections: vi.fn(),
	listRepositories: vi.fn(),
	navigate: vi.fn(),
	showToast: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/minimalist/lib/data', () => ({ useHosts: () => ({ hosts: [] }) }))
vi.mock('@/minimalist/lib/ui-state', () => ({ useUi: () => ({ showToast: mocks.showToast }) }))
vi.mock('@/orpc/client', () => ({
	useRiptideApi: () => ({
		authScope: mocks.authScope,
		client: { projects: { v2: { create: mocks.createProject } } },
		queryClient: {
			integrations: {
				getCapabilities: {
					queryOptions: () => ({ queryKey: ['integration-capabilities'], queryFn: mocks.getCapabilities }),
				},
				github: {
					listConnections: {
						queryOptions: () => ({ queryKey: ['github-connections'], queryFn: mocks.listConnections }),
					},
					listRepositories: {
						queryOptions: ({ input }: { input: { connectionId: string } }) => ({
							queryKey: ['github-repositories', input.connectionId],
							queryFn: () => mocks.listRepositories(input.connectionId),
						}),
					},
				},
			},
			projects: { v2: { create: { mutationOptions: () => ({ mutationFn: mocks.createProject }) } } },
		},
	}),
}))

const connection = {
	id: 'healthy',
	accountLogin: 'acme',
	status: 'active',
	needsReauth: false,
	capabilities: { listRepositories: true },
}
const repository = {
	id: '123',
	fullName: 'acme/example',
	private: true,
	archived: false,
	defaultBranch: 'trunk',
}
const remoteUrl = 'https://github.com/acme/example.git'

function renderProjectForm(form: 'minimalist' | 'standard') {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
	render(
		<QueryClientProvider client={queryClient}>
			{form === 'minimalist' ? (
				<AddProjectPage />
			) : (
				<ProjectCreatorWired onCreated={vi.fn()} onCancel={vi.fn()} onSubmittingChange={vi.fn()} />
			)}
		</QueryClientProvider>,
	)
	return queryClient
}

describe('GitHub repository selection in Personal projects', () => {
	beforeEach(() => {
		vi.resetAllMocks()
		vi.stubEnv('VITE_SINGLE_USER', 'true')
		vi.stubEnv('VITE_PUBLIC_CLOUD_ORIGIN', window.location.origin)
		mocks.authScope.organizationId = 'org_selfhosted'
		mocks.getCapabilities.mockResolvedValue({ github: true })
		mocks.listConnections.mockResolvedValue({ enabled: true, connections: [connection] })
		mocks.listRepositories.mockResolvedValue({ repositories: [repository] })
		mocks.createProject.mockResolvedValue({ project: { id: 'project-1', name: 'example' } })
		Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		)
	})

	afterEach(() => {
		focusManager.setFocused(undefined)
		Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
	})

	it('refreshes on tab return, then submits a GitHub repository in minimalist', async () => {
		mocks.listConnections.mockResolvedValueOnce({ enabled: false, connections: [] }).mockResolvedValue({
			enabled: true,
			connections: [connection, { ...connection, id: 'suspended', status: 'suspended' }],
		})
		const queryClient = renderProjectForm('minimalist')
		const connect = await screen.findByRole('link', { name: 'Connect GitHub' })
		expect(connect).toHaveAttribute('href', '/github')
		expect(connect).toHaveAttribute('target', '_blank')
		await waitFor(() => expect(queryClient.isFetching()).toBe(0))

		act(() => {
			focusManager.setFocused(false)
			focusManager.setFocused(true)
		})

		const picker = await screen.findByRole('combobox', { name: 'GitHub repository' })
		expect(screen.getByRole('link', { name: 'Manage GitHub' })).toHaveAttribute('href', '/github')
		expect(mocks.listRepositories).toHaveBeenCalledExactlyOnceWith('healthy')
		fireEvent.change(picker, { target: { value: remoteUrl } })
		expect(screen.getByRole('textbox', { name: /^Repository/ })).toHaveValue(remoteUrl)
		expect(screen.getByRole('textbox', { name: /^Base branch/ })).toHaveValue('trunk')
		fireEvent.click(screen.getByRole('button', { name: /^Add project/ }))

		await waitFor(() =>
			expect(mocks.createProject).toHaveBeenCalledWith(
				expect.objectContaining({
					repositories: [expect.objectContaining({ remoteUrl, defaultBranch: 'trunk' })],
				}),
			),
		)
	})

	it('uses the same repository access and management link in the standard form', async () => {
		renderProjectForm('standard')
		expect(await screen.findByRole('link', { name: 'Manage GitHub' })).toHaveAttribute('href', '/github')
		fireEvent.click(screen.getByRole('combobox', { name: 'Find repositories' }))
		fireEvent.click(await screen.findByRole('option', { name: /acme\/example/ }))
		fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Example' } })
		fireEvent.click(screen.getByRole('button', { name: /^Create project/ }))

		await waitFor(() =>
			expect(mocks.createProject).toHaveBeenCalledWith(
				expect.objectContaining({
					repositories: [expect.objectContaining({ remoteUrl, defaultBranch: 'trunk' })],
				}),
				expect.anything(),
			),
		)
	})

	it('keeps the Git URL form available when the deployment has no app', async () => {
		mocks.getCapabilities.mockResolvedValue({ github: false })
		const queryClient = renderProjectForm('minimalist')
		await waitFor(() => expect(queryClient.isFetching()).toBe(0))

		expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull()
		expect(mocks.listConnections).not.toHaveBeenCalled()
		expect(screen.getByRole('textbox', { name: /^Repository/ })).toBeEnabled()
	})

	it.each([
		['true', 'org_other'],
		['false', 'org_selfhosted'],
	])('does not browse GitHub in minimalist with mode %s and organization %s', (singleUser, organization) => {
		vi.stubEnv('VITE_SINGLE_USER', singleUser)
		mocks.authScope.organizationId = organization
		renderProjectForm('minimalist')

		expect(mocks.getCapabilities).not.toHaveBeenCalled()
		expect(mocks.listConnections).not.toHaveBeenCalled()
		expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull()
		expect(screen.getByRole('textbox', { name: /^Repository/ })).toBeEnabled()
	})
})
