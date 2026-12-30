// Changing a cloud storage URL's query string invalidates its signature.
export function getArtifactPreviewUrl(downloadUrl: string): string {
	const url = URL.parse(downloadUrl)
	if (
		!url ||
		url.origin !== globalThis.location?.origin ||
		url.pathname !== '/file' ||
		!url.searchParams.has('signature')
	) {
		return downloadUrl
	}
	url.searchParams.set('preview', '1')
	return url.href
}
