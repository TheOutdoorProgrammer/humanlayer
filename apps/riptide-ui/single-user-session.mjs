const response = await fetch('/account')
if (!response.ok) location.replace('/login')
const { user, organizationId } = await response.json()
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
	getAccessToken: async () => 'cookie',
	getUser: async () => user,
	signOut: async () => {
		await fetch('/logout', { method: 'POST' })
		location.replace('/login')
	},
	switchToOrganization: async () => user,
	refreshAuth: async () => ({ user, organizationId }),
}
export const useAuth = () => session
export const AuthKitProvider = ({ children }) => children
