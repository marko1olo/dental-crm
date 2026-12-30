import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import type { TenantDb } from "../db/rls.js";
import { users } from "../db/schema.js";
import { getRequestIdentity } from "./identity.js";

/**
 * Resolves a verified, tenant-scoped staff user ID for FK columns referencing `users.id`
 * (`audit_events.actor_user_id`, `dms_billing_registries.created_by_user_id`,
 * `organization_subscriptions.updated_by_user_id`, etc.).
 *
 * Returns `null` for clinic-token-only / admin-secret / public requests, invalid UUIDs,
 * invalid `organizationId`, cross-tenant identities, or missing/deleted user rows so inserts
 * never leak foreign actors or fail with PostgreSQL `22P02` / `23503`.
 */
export async function resolveVerifiedActorUserId(
	tx: TenantDb,
	organizationId: string,
	explicitActorUserId?: string | null | undefined,
	request?: FastifyRequest | undefined,
): Promise<string | null> {
	if (!isValidUuid(organizationId)) return null;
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
