import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ProjectCreator } from './ProjectCreator'

function renderProjectCreator() {
	const onCreate = vi.fn().mockResolvedValue(undefined)
	const queryClient = new QueryClient()
	render(
		<QueryClientProvider client={queryClient}>
			<ProjectCreator pending={false} onCreate={onCreate} githubConnected={false} />
		</QueryClientProvider>,
	)
	fireEvent.click(screen.getByRole('combobox', { name: 'Find repositories' }))
	return onCreate
}

describe('Project repository selection', () => {
	beforeEach(() => {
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
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
	})

	it.each(['https://github.com/acme/example.git', 'git@github.com:acme/example.git'])(
		'creates a single-user project from %s',
		async (remoteUrl) => {
			vi.stubEnv('VITE_SINGLE_USER', 'true')
			vi.stubEnv('VITE_PUBLIC_CLOUD_ORIGIN', window.location.origin)
			const onCreate = renderProjectCreator()

			expect(screen.queryByText('Connect GitHub')).toBeNull()
			expect(screen.getByText('Add a repository by entering its HTTPS or SSH Git URL.')).toBeVisible()
			expect(screen.getByText(/^Paste the HTTPS or SSH Git URL/)).toBeVisible()
			fireEvent.change(screen.getByRole('combobox', { name: 'Enter a Git remote URL' }), {
				target: { value: remoteUrl },
			})
			fireEvent.click(screen.getByRole('option', { name: 'Add acme/example' }))
			fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), {
				target: { value: 'Example project' },
			})
			fireEvent.click(screen.getByRole('button', { name: /^Create project/ }))

			await waitFor(() =>
				expect(onCreate).toHaveBeenCalledWith({
					name: 'Example project',
					description: null,
					private: true,
					repositories: [
						{
							remoteUrl,
							repositoryIdentity: 'github.com/acme/example',
							defaultBranch: 'main',
							default: true,
							autoPushBranch: false,
							copyGlobs: [],
						},
					],
				}),
			)
		},
	)

	it('links to organization settings in cloud builds', () => {
		vi.stubEnv('VITE_SINGLE_USER', 'false')
		vi.stubEnv('VITE_PUBLIC_CLOUD_ORIGIN', 'https://cloud.example.test')
		renderProjectCreator()

		expect(screen.getByRole('link', { name: 'Connect GitHub' })).toHaveAttribute(
			'href',
			'https://cloud.example.test/settings',
		)
	})

	it('offers a Git URL when there is no cloud settings address', () => {
		vi.stubEnv('VITE_SINGLE_USER', 'false')
		vi.stubEnv('VITE_PUBLIC_CLOUD_ORIGIN', '')
		renderProjectCreator()

		expect(screen.queryByText('Connect GitHub')).toBeNull()
		expect(screen.getByText(/^Paste the HTTPS or SSH Git URL/)).toBeVisible()
	})
})
