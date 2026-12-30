import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const origin = process.argv[2]
if (!origin?.startsWith('https://') || new URL(origin).origin !== origin) {
	throw new Error('Pass the HTTPS origin of your single-user server')
}
const url = `${origin}/pair`
const verifier = randomBytes(32).toString('hex')
const code = createHash('sha256').update(verifier).digest('hex').slice(0, 16)
console.log(`Open ${url}, choose the organization and enter ${code}`)
console.log('Tasks can run commands as your current user. Press Ctrl+C to stop.')
if (process.platform === 'darwin') Bun.spawn(['/usr/bin/open', url])

const deadline = Date.now() + 180_000
async function connect() {
	while (Date.now() < deadline) {
		const response = await fetch(`${url}/redeem`, {
			method: 'POST',
			body: verifier,
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
		})
		if (response.status === 202) {
			await Bun.sleep(2000)
			continue
		}
		if (response.status !== 200) throw new Error(`Pairing failed (HTTP ${response.status})`)
		const { token } = (await response.json()) as { token: string }
		if (!token) throw new Error('No daemon identity received')
		return token
	}
	throw new Error('Pairing timed out. Run the command again.')
}

const identity = await connect()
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
console.log('Approved. Starting the daemon. Keep this terminal open.')
const child = Bun.spawn([process.execPath, '--no-env-file', daemon], {
	env,
	cwd: homedir(),
	stdin: 'inherit',
	stdout: 'ignore',
	stderr: 'inherit',
})
process.on('SIGINT', () => child.kill('SIGINT'))
process.on('SIGTERM', () => child.kill('SIGTERM'))
process.exit(await child.exited)
