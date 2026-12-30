import { expect, test } from 'bun:test'

import { macServiceLabel, renderLaunchAgent } from './mac-service'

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
