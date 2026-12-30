import { Effect, Layer, ManagedRuntime, Metric } from 'effect'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as Otlp from 'effect/observability/Otlp'

// Procedure logs include user IDs, so only export gateway events.
const baseUrl = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
const telemetry =
	baseUrl && process.env.OTEL_SDK_DISABLED !== 'true'
		? ManagedRuntime.make(
				Otlp.layerJson({
					baseUrl,
					resource: { serviceName: 'humanlayer' },
					loggerMergeWithExisting: false,
					metricsExportInterval: '30 seconds',
				}).pipe(Layer.provide(FetchHttpClient.layer)),
			)
		: null
const requests = Metric.counter('humanlayer.requests')

function group(path: string) {
	if (path.startsWith('/rpc/daemon/')) return 'daemon'
	if (path.startsWith('/rpc/api/')) return 'api'
	if (/^\/(v[123]|streams|local\/task-diffs)\//.test(path)) return 'sync'
	if (path === '/pair' || path === '/pair/redeem') return 'pair'
	if (path === '/login' || path === '/logout') return 'login'
	if (path === '/file') return 'artifact'
	if (path === '/github' || path === '/integrations/github/callback') return 'github'
	return 'ui'
}

export function observe(request: Request, handler: (request: Request) => Promise<Response>) {
	const path = new URL(request.url).pathname
	if (!telemetry || path === '/readyz') return handler(request)
	const route = group(path)
	return telemetry.runPromise(
		Effect.gen(function* () {
			const response = yield* Effect.promise(() =>
				handler(request).catch(() => new Response(null, { status: 500 })),
			)
			const attributes = { route, status: String(response.status) }
			yield* Metric.update(Metric.withAttributes(requests, attributes), 1)
			yield* Effect.annotateCurrentSpan(attributes)
			if (route !== 'sync' || response.status >= 400) {
				yield* Effect.log('HTTP request').pipe(Effect.annotateLogs(attributes))
			}
			return response
		}).pipe(Effect.withSpan(`humanlayer.${route}`)),
	)
}
