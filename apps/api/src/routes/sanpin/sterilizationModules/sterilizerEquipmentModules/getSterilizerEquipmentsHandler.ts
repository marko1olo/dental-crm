import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { TenantDb } from "../../../../db/rls.js";
import { sterilizerEquipments } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function handleGetSterilizerEquipments({
	tx,
	organizationId,
}: {
	tx: TenantDb;
	organizationId: string;
	request?: FastifyRequest;
	afterRead?: (fn: () => Promise<void>) => void;
}) {
	const rows = await tx
		.select()
		.from(sterilizerEquipments)
		.where(eq(sterilizerEquipments.organizationId, organizationId))
		.orderBy(sterilizerEquipments.name);
	if (rows.length === 0) {
		return [];
	}
	const rawClinicTz = await clinicTimeZone(organizationId, tx);
	const todayStr = todayDateKeyInTimeZone(resolveValidIanaTimeZone(rawClinicTz));
	const in30Days = shiftCalendarDay(todayStr, 30);

	return rows.map((row) => {
		const isVerificationExpired = Boolean(row.verificationExpiryDate && row.verificationExpiryDate < todayStr);
		const isVerificationDueSoon = Boolean(
			row.verificationExpiryDate &&
			row.verificationExpiryDate >= todayStr &&
			row.verificationExpiryDate <= in30Days,
		);

		return {
			...row,
			chamberVolumeLiters: Number(row.chamberVolumeLiters),
			isVerificationExpired,
			isVerificationDueSoon,
		};
	});
}
