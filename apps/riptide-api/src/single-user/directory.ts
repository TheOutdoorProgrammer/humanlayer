import { AutoPaginatable } from '@workos-inc/node'
import { z } from 'zod'

import { requireEnvironment } from '../lib/environment'
import type { WorkosSdkAdapter } from '../lib/workos-service'

const workspaces = z.array(
	z.object({
		id: z.string().regex(/^org_[a-z0-9_]+$/),
		name: z.string().min(1),
		databaseId: z.uuid(),
	}),
)

export function localOrganizations() {
	const organizations = workspaces.parse([
		{ id: 'org_selfhosted', name: 'Personal', databaseId: requireEnvironment('LOCAL_ORGANIZATION_ID') },
		...JSON.parse(process.env.EXTRA_ORGANIZATIONS ?? '[]'),
	])
	for (const key of ['id', 'databaseId'] as const) {
		if (new Set(organizations.map((org) => org[key])).size !== organizations.length) {
			throw new Error(`Duplicate organization ${key}`)
		}
	}
	return organizations
}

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
	const organizations = localOrganizations().map(({ id, name }) => ({
		...fields,
		object: 'organization' as const,
		id,
		name,
		allowProfilesOutsideOrganization: false,
		domains: [],
	}))
	const memberships = organizations.map((organization) => ({
		...fields,
		object: 'organization_membership' as const,
		id: `om_${organization.id}`,
		organizationId: organization.id,
		organizationName: organization.name,
		userId: user.id,
		status: 'active' as const,
		role: { slug: 'admin' },
		directoryManaged: false,
		customAttributes: {},
	}))
	const findOrganization = (id: string) => organizations.find((org) => org.id === id)
	return {
		config: { redirectUri: '', clientId: '' },
		countActiveOrganizationMemberships: async (id) => Number(Boolean(findOrganization(id))),
		countPendingInvitations: async () => 0,
		verifyWebhook: unsupported,
		getMembershipWebhookEvent: unsupported,
		organizations: {
			getOrganization: async (id) => findOrganization(id) ?? unsupported(),
			createOrganization: unsupported,
			updateOrganization: unsupported,
		},
		userManagement: {
			getUser: async (id) => (id === user.id ? user : unsupported()),
			listUsers: async (query) =>
				page(
					(query?.email && query.email !== user.email) ||
						(query?.organizationId && !findOrganization(query.organizationId))
						? []
						: [user],
				),
			listOrganizationMemberships: async (query) =>
				page(
					(query.userId && query.userId !== user.id) || (query.statuses && !query.statuses.includes('active'))
						? []
						: memberships.filter((m) => !query.organizationId || m.organizationId === query.organizationId),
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
