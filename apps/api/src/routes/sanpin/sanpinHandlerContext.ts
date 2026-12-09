import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";

export const SANPIN_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export interface SanpinMutationContext {
	tx: TenantDb;
	principal: VerifiedPrincipal | null;
	organizationId: string;
	request: FastifyRequest;
	reply: FastifyReply;
}

export type SanpinStreamContext = SanpinMutationContext;
