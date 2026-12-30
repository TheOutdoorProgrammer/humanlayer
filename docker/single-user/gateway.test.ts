import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { taskDiffAvailability } from '../../apps/riptide-api/src/single-user/diffs'

test('the app policy permits its theme initializer without allowing arbitrary inline scripts', async () => {
	const root = `${import.meta.dir}/../../apps`
	const html = await Bun.file(`${root}/riptide-ui/index.html`).text()
	const script = html.match(/<script>([\s\S]+?)<\/script>/)?.[1]
	if (!script) throw new Error('Missing theme script')
	const server = await Bun.file(`${root}/riptide-api/src/single-user/server.ts`).text()
	const policy = server.match(/script-src [^;]+/)?.[0]
	expect(policy).toContain(`'sha256-${createHash('sha256').update(script).digest('base64')}'`)
	expect(policy).not.toContain("'unsafe-inline'")
})

test('diff probes distinguish first capture, legacy capture and unavailable streams', async () => {
	const org = '10000000-0000-4000-8000-000000000001'
	const task = '20000000-0000-4000-8000-000000000002'
	const statuses = new Map<string, number>()
	const streams = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		fetch(request) {
			const path = new URL(request.url).pathname
			const prefix = `/v1/stream/organizations/${org}/tasks/${task}/`
			if (request.method !== 'HEAD' || !path.startsWith(prefix)) return new Response(null, { status: 400 })
			return new Response(null, { status: statuses.get(path.slice(prefix.length)) ?? 404 })
		},
	})
	const check = () => taskDiffAvailability(streams.url.origin, org, task)
	try {
		expect((await taskDiffAvailability(streams.url.origin, org, '../')).status).toBe(400)
		expect(await (await check()).json()).toEqual({ files: false, protocol: 'none' })
		statuses.set('diff-files', 200)
		statuses.set('diff-patches', 200)
		expect(await (await check()).json()).toEqual({ files: true, protocol: 'update-required' })
		statuses.set('diff-file-versions', 200)
		expect(await (await check()).json()).toEqual({ files: true, protocol: 'versions' })
		statuses.set('diff-file-versions', 503)
		expect((await check()).status).toBe(502)
	} finally {
		await streams.stop(true)
	}
})
