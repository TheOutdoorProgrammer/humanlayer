import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const legacyLabel = 'zone.stout.humanlayer'

export function macServiceLabel(origin: string) {
	return `dev.humanlayer.daemon.${createHash('sha256').update(origin).digest('hex').slice(0, 16)}`
}

interface LaunchAgent {
	label: string
	bun: string
	script: string
	origin: string
	directory: string
	path: string
	log: string
}

export function renderLaunchAgent(plan: LaunchAgent) {
	const xml = Bun.escapeHTML
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>${xml(plan.label)}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${xml(plan.bun)}</string>
		<string>--no-env-file</string>
		<string>${xml(plan.script)}</string>
		<string>${xml(plan.origin)}</string>
		<string>--service</string>
	</array>
	<key>WorkingDirectory</key><string>${xml(plan.directory)}</string>
	<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(plan.path)}</string></dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>
	<key>ThrottleInterval</key><integer>30</integer>
	<key>Umask</key><integer>63</integer>
	<key>StandardOutPath</key><string>${xml(plan.log)}</string>
	<key>StandardErrorPath</key><string>${xml(plan.log)}</string>
</dict>
</plist>
`
}

function launchctl(...args: string[]) {
	return Bun.spawnSync(['/bin/launchctl', ...args], { stdout: 'pipe', stderr: 'pipe' })
}

function requireLaunchctl(...args: string[]) {
	const response = launchctl(...args)
	if (response.exitCode !== 0) {
		throw new Error(`launchctl ${args[0]} failed. ${response.stderr.toString().trim()}`)
	}
}

export function macService(origin: string, script: string) {
	const uid = process.getuid?.()
	if (process.platform !== 'darwin' || uid === undefined || uid === 0) {
		throw new Error('Run this command in Terminal on the Mac as your signed-in user, without sudo.')
	}
	const label = macServiceLabel(origin)
	const directory = homedir()
	const domain = `gui/${uid}`
	const target = `${domain}/${label}`
	const agentDirectory = join(directory, 'Library', 'LaunchAgents')
	const plist = join(agentDirectory, `${label}.plist`)
	const logs = join(directory, 'Library', 'Logs', label)
	const log = join(logs, 'daemon.log')
	const credential = { service: 'dev.humanlayer.daemon', name: origin }
	const serviceConfig = renderLaunchAgent({
		label,
		bun: Bun.which('bun') ?? process.execPath,
		script,
		origin,
		directory,
		path: process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin',
		log,
	})
	const loaded = () => launchctl('print', target).exitCode === 0
	const requireGui = () => {
		if (launchctl('print', domain).exitCode !== 0) {
			throw new Error(
				`The macOS login session ${domain} is unavailable. Sign in on the Mac and run this command from Terminal.`,
			)
		}
	}

	return {
		requireGui,
		log,
		getToken: () => Bun.secrets.get(credential),
		async install(token?: string) {
			if (token) await Bun.secrets.set({ ...credential, value: token })
			await mkdir(agentDirectory, { recursive: true, mode: 0o700 })
			await mkdir(logs, { recursive: true, mode: 0o700 })

			const oldPlist = join(agentDirectory, `${legacyLabel}.plist`)
			const oldArgs = Bun.spawnSync([
				'/usr/bin/plutil',
				'-extract',
				'ProgramArguments',
				'json',
				'-o',
				'-',
				oldPlist,
			])
			if (oldArgs.exitCode === 0) {
				const args = JSON.parse(oldArgs.stdout.toString()) as string[]
				if (args.includes(origin) && args.some((arg) => arg.endsWith('docker/single-user/connect.ts'))) {
					const oldTarget = `${domain}/${legacyLabel}`
					if (launchctl('print', oldTarget).exitCode === 0) requireLaunchctl('bootout', oldTarget)
					await unlink(oldPlist)
				}
			}

			const oldConfig = await readFile(plist, 'utf8').catch((error: NodeJS.ErrnoException) => {
				if (error.code !== 'ENOENT') throw error
				return ''
			})
			if (oldConfig !== serviceConfig) {
				if (loaded()) requireLaunchctl('bootout', target)
				await Bun.write(plist, serviceConfig, { mode: 0o600 })
			}
			await chmod(plist, 0o600)
			const lint = Bun.spawnSync(['/usr/bin/plutil', '-lint', plist])
			if (lint.exitCode !== 0) throw new Error(`Could not validate ${plist}. ${lint.stdout.toString().trim()}`)
			if (!loaded()) {
				requireLaunchctl('enable', target)
				try {
					requireLaunchctl('bootstrap', domain, plist)
				} catch (error) {
					throw new Error(
						`Could not load ${plist}. Run launchctl print ${target} and check the ownership of the plist. ${
							error instanceof Error ? error.message : ''
						}`,
					)
				}
			}
			console.log(
				`LaunchAgent ${label} is loaded. Check ${log} and look for the host under Settings in HumanLayer.`,
			)
		},
		status() {
			const response = launchctl('print', target)
			if (response.exitCode === 0) console.log(response.stdout.toString())
			else console.log(`LaunchAgent ${label} is unloaded. Run the installer with --install.`)
			console.log(`Log file ${log}`)
		},
		async uninstall() {
			if (loaded()) requireLaunchctl('bootout', target)
			await unlink(plist).catch((error: NodeJS.ErrnoException) => {
				if (error.code !== 'ENOENT') throw error
			})
			await Bun.secrets.delete(credential)
			console.log(`LaunchAgent ${label} was removed. Revoke its server registration at ${origin}/pair.`)
		},
	}
}
