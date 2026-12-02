import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";

export const SANPIN_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export interface SanpinStreamContext {
	principal: VerifiedPrincipal | null;
	organizationId: string;
	runReadTx: TenantTxRunner;
	runWriteTx: TenantTxRunner;
	request: FastifyRequest;
	reply: FastifyReply;
}
