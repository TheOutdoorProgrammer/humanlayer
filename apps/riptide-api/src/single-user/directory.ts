import { AutoPaginatable } from '@workos-inc/node'

import { requireEnvironment } from '../lib/environment'
import type { WorkosSdkAdapter } from '../lib/workos-service'

const unsupported = (): never => {
	throw new Error('This operation requires an external identity provider')
}

function page<T>(data: T[]) {
	const list = { object: 'list' as const, data, listMetadata: { before: null, after: null } }
	return new AutoPaginatable(list, async () => list)
}

export function localDirectory(): WorkosSdkAdapter {
	const firstName = requireEnvironment('OWNER_FIRST_NAME')
	const lastName = requireEnvironment('OWNER_LAST_NAME')
	const now = new Date().toISOString()
	const fields = { createdAt: now, updatedAt: now, externalId: null, metadata: {} }
	const user = {
		...fields,
		id: 'user_selfhosted',
		object: 'user' as const,
		name: `${firstName} ${lastName}`,
		firstName,
		lastName,
		email: requireEnvironment('OWNER_EMAIL'),
		emailVerified: false,
		lastSignInAt: null,
		locale: null,
		profilePictureUrl: null,
	}
	const organization = {
		...fields,
		object: 'organization' as const,
		id: 'org_selfhosted',
		name: 'Personal',
		allowProfilesOutsideOrganization: false,
		domains: [],
	}
	const membership = {
		...fields,
		object: 'organization_membership' as const,
		id: 'om_selfhosted',
		organizationId: organization.id,
		organizationName: organization.name,
		userId: user.id,
		status: 'active' as const,
		role: { slug: 'admin' },
		directoryManaged: false,
		customAttributes: {},
	}
	return {
		config: { redirectUri: '', clientId: '' },
		countActiveOrganizationMemberships: async (id) => Number(id === organization.id),
		countPendingInvitations: async () => 0,
		verifyWebhook: unsupported,
		getMembershipWebhookEvent: unsupported,
		organizations: {
			getOrganization: async (id) => (id === organization.id ? organization : unsupported()),
			createOrganization: unsupported,
			updateOrganization: unsupported,
		},
		userManagement: {
			getUser: async (id) => (id === user.id ? user : unsupported()),
			listUsers: async (query) =>
				page(
					(query?.email && query.email !== user.email) ||
						(query?.organizationId && query.organizationId !== organization.id)
						? []
						: [user],
				),
			listOrganizationMemberships: async (query) =>
				page(
					(query.userId && query.userId !== user.id) ||
						(query.organizationId && query.organizationId !== organization.id) ||
						(query.statuses && !query.statuses.includes('active'))
						? []
						: [membership],
				),
			listInvitations: async () => page([]),
			listUserApiKeys: async () => page([]),
			createUserApiKey: unsupported,
			findInvitationByToken: unsupported,
			acceptInvitation: unsupported,
			getAuthorizationUrl: () => requireEnvironment('APP_ORIGIN'),
			createOrganizationMembership: unsupported,
			authenticateWithRefreshToken: unsupported,
			getInvitation: unsupported,
			sendInvitation: unsupported,
			revokeInvitation: unsupported,
			updateOrganizationMembership: unsupported,
			deleteOrganizationMembership: unsupported,
			deactivateOrganizationMembership: unsupported,
			reactivateOrganizationMembership: unsupported,
		},
		organizationDomains: { create: unsupported, delete: unsupported },
		adminPortal: { generateLink: unsupported },
		apiKeys: { createValidation: unsupported, deleteApiKey: unsupported },
	}
}
