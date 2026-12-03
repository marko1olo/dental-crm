import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import { projectVisitRow } from "../visitsProjection.js";

export async function getVisitsForQualityControlInDb(
	organizationId: string,
	tx?: TenantDb,
) {
	const run = async (executor: TenantDb) => {
		const res = await executor
			.select()
			.from(schema.visits)
			.where(
				and(
					eq(schema.visits.organizationId, organizationId),
					eq(schema.visits.status, "signed"),
					eq(schema.visits.qualityControlStatus, "pending"),
				),
			);
		return res.map(projectVisitRow);
	};

	if (tx) {
		return run(tx);
	}
	return withTenantReadCtx(organizationId, run);
}

export async function updateVisitQualityControlStatusInDb(
	organizationId: string,
	visitId: string,
	qualityControlStatus: string,
	tx?: TenantDb,
) {
	const run = async (executor: TenantDb) => {
		const [updated] = await executor
			.update(schema.visits)
			.set({ qualityControlStatus })
			.where(
				and(
					eq(schema.visits.organizationId, organizationId),
					eq(schema.visits.id, visitId),
				),
			)
			.returning();
		if (!updated) return null;
		return projectVisitRow(updated);
	};

	if (tx) {
		return run(tx);
	}
	return withTenantWriteCtx(organizationId, run);
}
