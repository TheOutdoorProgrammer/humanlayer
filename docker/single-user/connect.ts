import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { macService } from './mac-service'

const origin = process.argv[2]
if (!origin?.startsWith('https://') || new URL(origin).origin !== origin) {
	throw new Error('Pass the HTTPS origin of your single-user server')
}
const mode = process.argv[3]

async function connect(persistent: boolean) {
	const url = `${origin}/pair${persistent ? '?service=1' : ''}`
	const verifier = randomBytes(32).toString('hex')
	const code = createHash('sha256').update(verifier).digest('hex').slice(0, 16)
	console.log(`Open ${url}, choose the organization and enter ${code}`)
	console.log('Tasks can run commands as your current user.')
	if (process.platform === 'darwin') Bun.spawn(['/usr/bin/open', url])
	const deadline = Date.now() + 180_000
	while (Date.now() < deadline) {
		const response = await fetch(`${origin}/pair/redeem${persistent ? '?service=1' : ''}`, {
			method: 'POST',
			body: verifier,
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
		})
		if (response.status === 202) {
			await Bun.sleep(2000)
			continue
		}
		if (response.status === 409)
			throw new Error(`The approved connection type did not match. Open ${url} and try again.`)
		if (response.status !== 200) throw new Error(`Pairing failed (HTTP ${response.status})`)
		const { token } = (await response.json()) as { token: string }
		if (!token) throw new Error('No daemon identity received')
		return token
	}
	throw new Error('Pairing timed out. Run the command again.')
}

async function runDaemon(identity: string, persistent: boolean) {
	const env = {
		...process.env,
		DAEMON_IDENTITY: identity,
		RIPTIDE_DAEMON_API_ORIGIN: origin,
		RIPTIDE_DAEMON_SYNC_ORIGIN: origin,
		RIPTIDE_DAEMON_APP_ORIGIN: origin,
		RIPTIDE_DAEMON_CLOUD_ORIGIN: origin,
		RIPTIDE_API_ORIGIN: origin,
		RIPTIDE_SYNC_ORIGIN: origin,
		RIPTIDE_DAEMON_LOAD_CREDS: undefined,
		RIPTIDE_DAEMON_EXPECTED_IDENTITY: undefined,
		RIPTIDE_DAEMON_MACHINE_STATS: 'off',
		BUILD_TYPE: 'local',
		LOG_LEVEL: 'error',
	}
	const daemon = resolve(import.meta.dir, '../../apps/riptide-daemon/src/daemon.ts')
	const child = Bun.spawn([process.execPath, '--no-env-file', daemon], {
		env,
		cwd: homedir(),
		stdin: persistent ? 'ignore' : 'inherit',
		stdout: 'ignore',
		stderr: persistent ? 'ignore' : 'inherit',
	})
	process.on('SIGINT', () => child.kill('SIGINT'))
	process.on('SIGTERM', () => child.kill('SIGTERM'))
	const code = await child.exited
	if (persistent && code !== 0)
		console.error(`Daemon exited with status ${code}. Check connectivity and device registration.`)
	process.exitCode = code
}

try {
	if (!mode) {
		const token = await connect(false)
		console.log('Approved. Starting the daemon. Keep this terminal open.')
		await runDaemon(token, false)
	} else {
		const service = macService(origin, import.meta.path)
		service.requireGui()
		switch (mode) {
			case '--install':
				await service.install((await service.getToken()) ? undefined : await connect(true))
				break
			case '--status':
				service.status()
				break
			case '--uninstall':
				await service.uninstall()
				break
			case '--service': {
				const token = await service.getToken()
				if (!token) throw new Error('No registration in Keychain. Run the installer with --install.')
				await runDaemon(token, true)
				break
			}
			default:
				throw new Error('Use --install, --status, --uninstall or omit the flag for a foreground connection.')
		}
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : 'Could not start the daemon.')
	process.exitCode = 1
}
