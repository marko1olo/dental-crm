import { and, asc, eq } from "drizzle-orm";
import { cashBoxShifts } from "../../db/schema.js";
import type { TenantDb } from "../../db/rls.js";

/**
 * Синхронно обновляет итоговые суммы открытой кассовой смены (в копейках).
 */
export async function addCashBoxShiftDelta(params: {
	tx: TenantDb;
	organizationId: string;
	cashBoxId: string;
	kind: "income" | "expense";
	deltaKopecks: number;
}): Promise<string | null> {
	const { tx, organizationId, cashBoxId, kind, deltaKopecks } = params;
	if (!Number.isFinite(deltaKopecks) || deltaKopecks === 0) return null;

	const [openShift] = await tx
		.select({
			id: cashBoxShifts.id,
			incomeTotalKopecks: cashBoxShifts.incomeTotalKopecks,
			expenseTotalKopecks: cashBoxShifts.expenseTotalKopecks,
		})
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
				eq(cashBoxShifts.cashBoxId, cashBoxId),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.limit(1)
		.for("update");

	if (!openShift) return null;

	if (kind === "income") {
		const curKop = BigInt(openShift.incomeTotalKopecks ?? 0n);
		const newKop = curKop + BigInt(Math.trunc(deltaKopecks));
		await tx
			.update(cashBoxShifts)
			.set({
				incomeTotalKopecks: newKop,
			})
			.where(
				and(
					eq(cashBoxShifts.id, openShift.id),
					eq(cashBoxShifts.organizationId, organizationId),
				),
			);
		return openShift.id;
	}

	const curExpKop = BigInt(openShift.expenseTotalKopecks ?? 0n);
	const newExpKop = curExpKop + BigInt(Math.trunc(deltaKopecks));
	await tx
		.update(cashBoxShifts)
		.set({
			expenseTotalKopecks: newExpKop,
		})
		.where(
			and(
				eq(cashBoxShifts.id, openShift.id),
				eq(cashBoxShifts.organizationId, organizationId),
			),
		);
	return openShift.id;
}
