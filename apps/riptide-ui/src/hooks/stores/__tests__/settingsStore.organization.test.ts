import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
	vi.unstubAllEnvs()
	vi.resetModules()
	sessionStorage.clear()
	localStorage.clear()
})

test('an unset Work experiment does not inherit the Personal value after a reload', async () => {
	vi.stubEnv('VITE_SINGLE_USER', 'true')
	sessionStorage.setItem('humanlayer.organization', 'org_selfhosted')
	const { useSettingsStore: personal } = await import('../settingsStore')
	personal.setState({ projectsV2Enabled: true, hostStatsEnabled: true, githubPrPanelEnabled: true })
	personal.getState().setSendMessageKeybinding('enter')
	personal.getState().setMinimalistUiEnabled(false)

	vi.resetModules()
	const { useSettingsStore: reloaded } = await import('../settingsStore')
	expect(reloaded.getState()).toMatchObject({ projectsV2Enabled: true, hostStatsEnabled: true })

	sessionStorage.setItem('humanlayer.organization', 'org_work')
	vi.resetModules()
	const { useSettingsStore: work } = await import('../settingsStore')
	expect(work.getState()).toMatchObject({
		projectsV2Enabled: false,
		hostStatsEnabled: false,
		githubPrPanelEnabled: false,
		sendMessageKeybinding: 'enter',
		minimalistUiEnabled: false,
	})
})

test('the standard build retains the device fallback for unset flags', async () => {
	localStorage.setItem('riptide-settings', JSON.stringify({ version: 40, state: { hostStatsEnabled: true } }))
	const { useSettingsStore } = await import('../settingsStore')
	expect(useSettingsStore.getState().hostStatsEnabled).toBe(true)
})
