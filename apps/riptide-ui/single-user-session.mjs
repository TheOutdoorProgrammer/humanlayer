const response = await fetch('/account')
if (!response.ok) location.replace('/login')
const { user, organizations } = await response.json()
const storageKey = 'humanlayer.organization'
const organizationId = organizations.find((id) => id === sessionStorage.getItem(storageKey)) ?? organizations[0]
sessionStorage.setItem(storageKey, organizationId)
const session = {
	user,
	organizationId,
	role: 'admin',
	roles: ['admin'],
	isLoading: false,
	permissions: [],
	featureFlags: [],
	entitlements: [],
	// The browser sends the HttpOnly cookie. No bearer credential goes to JS.
	getAccessToken: async () => `local:${organizationId}`,
	getUser: async () => user,
	signOut: async () => {
		await fetch('/logout', { method: 'POST' })
		sessionStorage.removeItem(storageKey)
		location.replace('/login')
	},
	switchToOrganization: async ({ organizationId: id }) => {
		if (!organizations.includes(id)) throw new Error('Unknown organization')
		sessionStorage.setItem(storageKey, id)
		location.replace('/')
	},
	refreshAuth: async () => ({ user, organizationId }),
}
export const useAuth = () => session
export const AuthKitProvider = ({ children }) => children
