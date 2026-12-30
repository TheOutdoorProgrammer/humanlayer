import { expect, test } from 'bun:test'

import { bootstrapLaunchAgent, macServiceLabel, renderLaunchAgent, unloadLaunchAgent } from './mac-service'

test.skipIf(process.platform !== 'darwin')('launchd accepts paths with XML special characters', () => {
	const origin = 'https://humanlayer.example'
	const label = macServiceLabel(origin)
	const script = '/Users/test/HumanLayer & friends/docker/single-user/connect.ts'
	const plist = renderLaunchAgent({
		label,
		bun: '/opt/homebrew/bin/bun',
		script,
		origin,
		directory: '/Users/test',
		path: '/opt/homebrew/bin:/usr/bin:/bin',
		log: '/Users/test/Library/Logs/test.log',
	})
	const parsed = Bun.spawnSync(['/usr/bin/plutil', '-convert', 'json', '-o', '-', '-'], {
		stdin: Buffer.from(plist),
	})
	expect(parsed.exitCode).toBe(0)
	expect(JSON.parse(parsed.stdout.toString())).toMatchObject({
		Label: label,
		ProgramArguments: ['/opt/homebrew/bin/bun', '--no-env-file', script, origin, '--service'],
		KeepAlive: true,
		RunAtLoad: true,
		Umask: 63,
	})
	expect(macServiceLabel('https://other.example')).not.toBe(label)
})

const domain = 'gui/501'
const target = `${domain}/dev.humanlayer.daemon.test`
const plist = '/Users/test/Library/LaunchAgents/dev.humanlayer.daemon.test.plist'
const eio = { exitCode: 5, stderr: Buffer.from('Bootstrap failed: 5: Input/output error') }
const noWait = () => Promise.resolve()

test('waits for bootout to remove the job and retries EIO on replacement', async () => {
	const steps = [
		{ args: ['print', target], exitCode: 0 },
		{ args: ['bootout', target], exitCode: 0 },
		{ args: ['print', target], exitCode: 0 },
		{ args: ['print', target], exitCode: 113 },
		{ args: ['bootstrap', domain, plist], exitCode: 5 },
		{ args: ['bootstrap', domain, plist], exitCode: 0 },
	]
	const run = (...args: string[]) => {
		const step = steps.shift()
		if (!step) throw new Error(`Unexpected launchctl call ${args.join(' ')}`)
		expect(args).toEqual(step.args)
		return { exitCode: step.exitCode, stderr: Buffer.alloc(0) }
	}
	const replacing = await unloadLaunchAgent(target, run, noWait)
	expect(replacing).toBe(true)
	await bootstrapLaunchAgent(domain, plist, replacing, run, noWait)
	expect(steps).toEqual([])
})

test('reports a job that remains registered after bootout', async () => {
	const run = () => ({ exitCode: 0, stderr: Buffer.alloc(0) })
	await expect(unloadLaunchAgent(target, run, noWait)).rejects.toThrow('is still stopping')
})

test('stops retrying persistent errors and leaves fresh install failures visible', async () => {
	let attempts = 0
	const run = () => {
		attempts++
		return eio
	}
	await expect(bootstrapLaunchAgent(domain, plist, false, run, noWait)).rejects.toThrow('Input/output error')
	expect(attempts).toBe(1)
	await expect(bootstrapLaunchAgent(domain, plist, true, run, noWait)).rejects.toThrow('Input/output error')
	expect(attempts).toBe(5)
})
