import { and, asc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { users } from "../../db/schema.js";

const CASHIER_ROLE_PRIORITY: Readonly<Record<string, number>> = {
	owner: 0,
	senior_admin: 1,
	admin: 2,
	registrar: 3,
	head_doctor: 4,
	doctor: 5,
};

/**
 * Resolves a real 54-FZ Tag 1021 cashier name from explicit input or active clinic staff in PG18.
 * Never fabricates phantom actors like "Кассир-администратор".
 */
export async function resolveEffectiveCashierFullName(
	tx: TenantDb,
	organizationId: string,
	explicitFullName?: string | null,
): Promise<string> {
	const trimmed = typeof explicitFullName === "string" ? explicitFullName.trim() : "";
	if (trimmed.length > 0) {
		return trimmed;
	}

	const candidates = await tx
		.select({ fullName: users.fullName, role: users.role })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.isActive, true)))
		.orderBy(asc(users.createdAt), asc(users.id))
		.limit(25);

	let bestName = "";
	let bestRank = Number.POSITIVE_INFINITY;
	for (const row of candidates) {
		const name = typeof row.fullName === "string" ? row.fullName.trim() : "";
		if (!name) continue;
		const rank = CASHIER_ROLE_PRIORITY[row.role] ?? 100;
		if (rank < bestRank) {
			bestRank = rank;
			bestName = name;
			if (rank === 0) break;
		}
	}

	return bestName;
}
