import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import { users } from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";

/**
 * Resolves a verified, tenant-scoped staff user ID for `audit_events.actor_user_id` (FK -> `users.id`).
 * Returns `null` for clinic-token-only requests, public/patient flows, invalid UUIDs,
 * cross-tenant identities, or missing user rows so audit inserts never leak actors or fail with 22P02/23503.
 */
export async function resolveTreatmentPlanActorUserId(
	tx: TenantDb,
	request: FastifyRequest | undefined,
	organizationId: string,
	explicitActorUserId?: string | null | undefined,
): Promise<string | null> {
	const hasExplicit = explicitActorUserId !== undefined;
	const identity = hasExplicit || !request ? null : getRequestIdentity(request);
	const rawCandidate = hasExplicit ? explicitActorUserId : (identity?.userId ?? null);
	if (!rawCandidate) return null;
	const candidate = rawCandidate.trim();
	if (!isValidUuid(candidate)) return null;
	if (identity && identity.organizationId !== organizationId) return null;

	const [userRow] = await tx
		.select({ id: users.id })
		.from(users)
		.where(and(eq(users.id, candidate), eq(users.organizationId, organizationId)))
		.limit(1);

	return userRow?.id ?? null;
}
