import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import {
	addCalendarMonthsInClinicTz,
	formatInClinicTz,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import {
	calculateWarrantyTerms,
	formatShortEntityCode,
	generateUuidV7,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { type TenantDb, withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import {
	labItems,
	labOrderEvents,
	labOrders,
	users,
	visits,
	warrantyCertificates,
} from "../../../db/schema.js";
import { quickWriteoffOrthopedicProtocol } from "../../../services/treatmentConsumables/bundleWriteoffService.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { WarrantyCertificateConflictError } from "../pipelineModules/warrantyPassportIssueHandler.js";

export interface LabOrderMarkInstalledInput {
	readonly clinicalNotes?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly actorId?: string | null | undefined;
	readonly actorName?: string | null | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly referenceDate?: Date | undefined;
	readonly logger?: FastifyBaseLogger | { warn: (obj: unknown, msg?: string) => void } | undefined;
}

export type LabOrderMarkInstalledResult =
	| { readonly kind: "order_not_found" }
	| { readonly kind: "already_locked" }
	| { readonly kind: "ok"; readonly labOrder: typeof labOrders.$inferSelect };

export async function executeLabOrderMarkInstalled(
	orgId: string,
	orderId: string,
	input: LabOrderMarkInstalledInput,
	existingTx?: TenantDb,
): Promise<LabOrderMarkInstalledResult> {
	const runInTx = async (tx: TenantDb): Promise<LabOrderMarkInstalledResult> => {
		const [order] = await tx
			.select()
			.from(labOrders)
			.where(and(eq(labOrders.id, orderId), eq(labOrders.organizationId, orgId)))
			.orderBy(asc(labOrders.id))
			.for("update")
			.limit(1);

		if (!order) return { kind: "order_not_found" as const };
		if (order.isLockedInstalled) return { kind: "already_locked" as const };

		const now = input.referenceDate ?? new Date();
		const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		const dateStr = formatInClinicTz(now, tz, "DD.MM.YYYY");
		const noteSuffix = input.clinicalNotes ? ` ${input.clinicalNotes}` : "";
		const appendNote = `[${dateStr} INSTALLED]: Конструкция припасована и зафиксирована в полости рта.${noteSuffix}`;
		const finalNotes = order.clinicalNotes ? `${order.clinicalNotes}\n${appendNote}` : appendNote;

		const [updated] = await tx
			.update(labOrders)
			.set({
				status: "completed",
				isLockedInstalled: true,
				installedAt: now,
				completedAt: order.completedAt ?? now,
				clinicalNotes: finalNotes,
				updatedAt: now,
			})
			.where(and(eq(labOrders.id, order.id), eq(labOrders.organizationId, orgId)))
			.returning();

		const resolvedActorId = input.actorId ?? input.doctorId ?? order.doctorId ?? null;
		let resolvedActorName = input.actorName?.trim() || "";
		if (!resolvedActorName && resolvedActorId) {
			const [actorUser] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.id, resolvedActorId), eq(users.organizationId, orgId)))
				.limit(1);
			resolvedActorName = actorUser?.fullName?.trim() || "";
		}

		await tx.insert(labOrderEvents).values({
			organizationId: orgId,
			labOrderId: order.id,
			milestone: "installed",
			actorType: "clinic_doctor",
			actorId: resolvedActorId,
			actorName: resolvedActorName,
			notes: "Ортопедическая конструкция успешно установлена и сдана пациенту.",
		});

		let resolvedVisitId: string | null = null;
		if (order.appointmentId) {
			const [linkedVisit] = await tx
				.select({ id: visits.id })
				.from(visits)
				.where(
					and(
						eq(visits.organizationId, orgId),
						eq(visits.appointmentId, order.appointmentId),
					),
				)
				.limit(1);
			resolvedVisitId = linkedVisit?.id ?? null;
		}

		// Сшивание контура гарантийных паспортов (СтАР / Закон РФ № 2300-1)
		if (order.patientId) {
			const items = await tx
				.select()
				.from(labItems)
				.where(and(eq(labItems.labOrderId, order.id), eq(labItems.organizationId, orgId)));

			const baseDate = order.completedAt ?? now;
			const baseYear = getClinicWallClockParts(baseDate, tz).year;
			const formattedOrderNum = order.orderNumber && (order.orderNumber.startsWith("ЛАБ-") || order.orderNumber.startsWith("ЗТЛ-") || order.orderNumber.startsWith("ЛО-"))
				? order.orderNumber
				: (order.orderNumber ? `ЛО-${baseYear}-${order.orderNumber}` : `ЗТЛ-${baseYear}-${formatShortEntityCode(order.id, 6)}`);
			const batchCode: string | null = null;
			const orgShortHash = orgId.replace(/-/g, "").slice(0, 6).toUpperCase();
			const certificateNumber = `WP-${orgShortHash}-${formattedOrderNum}`;

			const restorationType = items[0]?.restorationType?.trim() || "Не указано";
			const frameworkMaterial = items[0]?.material?.trim() || order.material?.trim() || "Не указан";
			const shade = items[0]?.shadeFinal?.trim() || order.colorVita?.trim() || "Не указан";
			const generalTerms = calculateWarrantyTerms(frameworkMaterial, restorationType);

			const itemsPayload = items.length > 0
				? items.map((it) => {
						const toothVal = it.toothFdi ? String(it.toothFdi) : (order.toothFdi || "—");
						const matVal = it.material || frameworkMaterial;
						const shadeVal = it.shadeFinal || shade;
						const workType = it.restorationType || restorationType;
						const itTerms = calculateWarrantyTerms(matVal, workType);
						return {
							id: it.id || generateUuidV7(),
							name: workType,
							clinicalWorkTitle: workType,
							category: "orthopedics",
							tooth: toothVal,
							toothNumber: toothVal,
							material: matVal,
							materialName: matVal,
							color: shadeVal,
							shade: shadeVal,
							vitaShade: shadeVal,
							shadeStump: it.shadeStump || null,
							lot: batchCode,
							lotNumber: batchCode,
							batchCode: batchCode,
							labOrderNumber: formattedOrderNum,
							restorationType: workType,
							laboratoryName: order.laboratoryName || null,
							cementationProtocol: null,
							warrantyMonths: itTerms.warrantyMonths,
							serviceLifeMonths: itTerms.serviceLifeMonths,
						};
					})
				: [
						{
							id: generateUuidV7(),
							name: restorationType,
							clinicalWorkTitle: restorationType,
							category: "orthopedics",
							tooth: order.toothFdi || "—",
							toothNumber: order.toothFdi || "—",
							material: frameworkMaterial,
							materialName: frameworkMaterial,
							color: shade,
							shade: shade,
							vitaShade: shade,
							shadeStump: null,
							lot: batchCode,
							lotNumber: batchCode,
							batchCode: batchCode,
							labOrderNumber: formattedOrderNum,
							restorationType,
							laboratoryName: order.laboratoryName || null,
							cementationProtocol: null,
							warrantyMonths: generalTerms.warrantyMonths,
							serviceLifeMonths: generalTerms.serviceLifeMonths,
						},
					];

			const expirationDate = addCalendarMonthsInClinicTz(
				now,
				generalTerms.warrantyMonths,
				tz,
			);
			const nextRecallDate = addCalendarMonthsInClinicTz(now, 6, tz);
			const dateFmt = new Intl.DateTimeFormat("en-CA", {
				timeZone: tz,
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
			});

			const hashPayload = JSON.stringify({
				organizationId: orgId,
				patientId: order.patientId,
				certificateNumber,
				items: itemsPayload,
				issuedAt: dateFmt.format(now),
				expiresAt: dateFmt.format(expirationDate),
				batchCode,
			});
			const integritySha256 = createHash("sha256").update(hashPayload).digest("hex");

			const [upsertedCert] = await tx
				.insert(warrantyCertificates)
				.values({
					organizationId: orgId,
					patientId: order.patientId,
					visitId: resolvedVisitId,
					certificateNumber,
					status: "active",
					itemsJson: itemsPayload,
					warrantyMonths: generalTerms.warrantyMonths,
					serviceLifeMonths: generalTerms.serviceLifeMonths,
					issuedAt: now,
					expiresAt: expirationDate,
					nextRecallDate,
					integritySha256,
					notes: `Гарантийный паспорт ортопедической конструкции ${certificateNumber}. Наряд ЗТЛ: ${order.id}. Зафиксирован в полости рта.`,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [
						warrantyCertificates.organizationId,
						warrantyCertificates.certificateNumber,
					],
					set: {
						visitId: resolvedVisitId,
						status: "active",
						itemsJson: itemsPayload,
						warrantyMonths: generalTerms.warrantyMonths,
						serviceLifeMonths: generalTerms.serviceLifeMonths,
						expiresAt: expirationDate,
						nextRecallDate,
						integritySha256,
						notes: `Гарантийный паспорт ортопедической конструкции ${certificateNumber}. Наряд ЗТЛ: ${order.id}. Зафиксирован в полости рта.`,
						updatedAt: now,
					},
					setWhere: eq(warrantyCertificates.patientId, order.patientId),
				})
				.returning({ id: warrantyCertificates.id });
			if (!upsertedCert?.id) {
				throw new WarrantyCertificateConflictError();
			}
		}

		if (!updated) {
			throw new Error("Не удалось зафиксировать установку ортопедической конструкции");
		}

		// Фоновое атомарное списание цементов постоянной фиксации по техкарте (Мандат 8v & 8bo)
		try {
			await withSavepoint(tx, async (spTx) => {
				await quickWriteoffOrthopedicProtocol(spTx, {
					organizationId: orgId,
					protocolId: "orthopedics_cementation",
					userId: input.doctorId || order.doctorId,
					...(resolvedVisitId ? { visitId: resolvedVisitId } : {}),
					toothNumber: order.toothFdi,
					notes: `Списание цементов постоянной фиксации для наряда ЗТЛ ${order.orderNumber || order.id}`,
				});
			});
		} catch (writeoffErr) {
			// Мягкий овердрафт: не блокирует клиническую фиксацию конструкции у кресла (Мандат 8v)
			input.logger?.warn(
				{ err: writeoffErr },
				"[labOrderMarkInstalled] Не удалось списать материал",
			);
		}

		return { kind: "ok" as const, labOrder: updated };
	};
	return existingTx ? runInTx(existingTx) : withTenantWriteCtx(orgId, runInTx);
}
