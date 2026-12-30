import { z } from 'zod'

export async function taskDiffAvailability(origin: string, organizationId: string, taskId: string) {
	if (!z.uuid().safeParse(taskId).success) return new Response(null, { status: 400 })
	const base = `${origin}/v1/stream/organizations/${organizationId}/tasks/${taskId}`
	const signal = AbortSignal.timeout(3000)
	async function exists(name: string) {
		const response = await fetch(`${base}/${name}`, { method: 'HEAD', redirect: 'error', signal })
		// The daemon creates these streams lazily on first capture.
		if (response.status === 404) return false
		if (!response.ok) throw new Error('Diff stream unavailable')
		return true
	}
	try {
		const [files, versions, patches] = await Promise.all([
			exists('diff-files'),
			exists('diff-file-versions'),
			exists('diff-patches'),
		])
		return Response.json({ files, protocol: versions ? 'versions' : patches ? 'update-required' : 'none' })
	} catch {
		return new Response(null, { status: 502 })
	}
}
