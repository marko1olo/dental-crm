import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../../db/rls.js";
import { sterilizerEquipments } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function executeEquipmentLifecycleAction(
	id: string,
	organizationId: string,
	body: {
		action: "put_in_maintenance" | "return_to_service" | "decommission" | "recommission" | "update_verification";
		notes?: string | null | undefined;
		decommissionReason?: string | null | undefined;
		decommissioningDate?: string | null | undefined;
	},
	existingTx?: TenantDb,
) {
	const runInTx = async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> =>
		existingTx ? fn(existingTx) : withTenantWriteCtx(organizationId, fn);

	return runInTx(async (tx) => {
		const today = todayDateKeyInTimeZone(
			resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx)),
		);

		if (body.action === "put_in_maintenance") {
			const [updated] = await tx
				.update(sterilizerEquipments)
				.set({
					status: "in_maintenance",
					lastMaintenanceDate: today,
					notes: body.notes !== undefined ? body.notes : undefined,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sterilizerEquipments.id, id),
						eq(sterilizerEquipments.organizationId, organizationId),
					),
				)
				.returning();
			return updated || null;
		}

		if (body.action === "return_to_service") {
			const next6Months = shiftCalendarDay(today, 180);
			const [updated] = await tx
				.update(sterilizerEquipments)
				.set({
					status: "active",
					isCommissioned: true,
					lastMaintenanceDate: today,
					nextMaintenanceDate: next6Months,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sterilizerEquipments.id, id),
						eq(sterilizerEquipments.organizationId, organizationId),
					),
				)
				.returning();
			return updated || null;
		}

		if (body.action === "decommission") {
			const [updated] = await tx
				.update(sterilizerEquipments)
				.set({
					status: "decommissioned",
					isCommissioned: false,
					decommissioningDate: body.decommissioningDate || today,
					notes: body.notes || (body.decommissionReason ? `Списан: ${body.decommissionReason}` : undefined),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sterilizerEquipments.id, id),
						eq(sterilizerEquipments.organizationId, organizationId),
					),
				)
				.returning();
			return updated || null;
		}

		if (body.action === "recommission") {
			const [updated] = await tx
				.update(sterilizerEquipments)
				.set({
					status: "active",
					isCommissioned: true,
					decommissioningDate: null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sterilizerEquipments.id, id),
						eq(sterilizerEquipments.organizationId, organizationId),
					),
				)
				.returning();
			return updated || null;
		}

		return null;
	});
}
