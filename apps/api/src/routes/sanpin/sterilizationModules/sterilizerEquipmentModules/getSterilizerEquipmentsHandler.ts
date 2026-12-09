import crypto from "node:crypto";
import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { type TenantDb, withTenantWriteCtx } from "../../../../db/rls.js";
import { sterilizerEquipments } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function handleGetSterilizerEquipments({
	tx,
	organizationId,
	request: req,
	afterRead,
}: {
	tx: TenantDb;
	organizationId: string;
	request: FastifyRequest;
	afterRead: (fn: () => Promise<void>) => void;
}) {
	const [rows, rawClinicTz] = await Promise.all([
		tx
			.select()
			.from(sterilizerEquipments)
			.where(eq(sterilizerEquipments.organizationId, organizationId))
			.orderBy(sterilizerEquipments.name),
		clinicTimeZone(organizationId, tx),
	]);
	let list = rows;
	const todayStr = todayDateKeyInTimeZone(resolveValidIanaTimeZone(rawClinicTz));

	if (list.length === 0) {
		const in180Days = shiftCalendarDay(todayStr, 180);
		const in365Days = shiftCalendarDay(todayStr, 365);
		const now = new Date();
		const seedValues: typeof sterilizerEquipments.$inferInsert = {
			id: crypto.randomUUID(),
			organizationId,
			name: "Melag Vacuklav 23 B+ (ЦСО №1)",
			brandModel: "Melag Vacuklav 23 B+ (Германия)",
			serialNumber: "MEL-2026-9812",
			inventoryNumber: "ИНВ-ЦСО-001",
			deviceType: "autoclave_steam",
			deviceClass: "autoclave_class_b",
			chamberVolumeLiters: "22.00",
			locationRoom: "Центральное стерилизационное отделение (ЦСО)",
			verificationExpiryDate: in365Days,
			lastMaintenanceDate: todayStr,
			nextMaintenanceDate: in180Days,
			commissioningDate: todayStr,
			status: "active",
			isCommissioned: true,
			notes: "Автоклав B-класса с фракционированным вакуумом (СанПиН 3.3686-21)",
		};

		let seededRow: typeof sterilizerEquipments.$inferSelect | undefined;
		afterRead(async () => {
			try {
				const [inserted] = await withTenantWriteCtx(organizationId, (writeTx) =>
					writeTx.insert(sterilizerEquipments).values(seedValues).onConflictDoNothing().returning(),
				);
				seededRow = inserted;
			} catch (err) {
				req.log.warn({ err }, "Non-blocking: could not auto-seed default sterilizer equipment");
			}
		});
		if (seededRow) {
			list = [seededRow];
		} else {
			list = [
				{
					id: seedValues.id ?? crypto.randomUUID(),
					organizationId,
					name: seedValues.name,
					brandModel: seedValues.brandModel ?? null,
					serialNumber: seedValues.serialNumber,
					inventoryNumber: seedValues.inventoryNumber ?? null,
					deviceType: seedValues.deviceType ?? "autoclave_steam",
					deviceClass: seedValues.deviceClass ?? "autoclave_class_b",
					chamberVolumeLiters: seedValues.chamberVolumeLiters ?? "22.00",
					locationRoom: seedValues.locationRoom ?? "Центральное стерилизационное отделение (ЦСО)",
					verificationExpiryDate: seedValues.verificationExpiryDate ?? null,
					lastMaintenanceDate: seedValues.lastMaintenanceDate ?? null,
					nextMaintenanceDate: seedValues.nextMaintenanceDate ?? null,
					commissioningDate: seedValues.commissioningDate ?? null,
					decommissioningDate: null,
					status: seedValues.status ?? "active",
					isCommissioned: true,
					notes: seedValues.notes ?? null,
					createdAt: now,
					updatedAt: now,
				},
			];
		}
	}

	const in30Days = shiftCalendarDay(todayStr, 30);

	return list.map((row) => {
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
