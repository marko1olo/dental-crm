import { createHash } from "node:crypto";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	calculateWarrantyTerms,
	formatDateKeyInTimeZone,
	generateProstheticWarrantyPassport,
	generateUuidV7,
	LAB_WORK_TYPE_LABELS_RU,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../../db/client.js";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import {
	inventoryItems,
	inventoryTransactions,
	labItems,
	labOrders,
	organizations,
	patients,
	stockBatches,
	users,
	warrantyCertificates,
} from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";

function formatLocalDateToYmd(
	dateInput: Date | string | null | undefined,
	timeZone: string,
): string {
	if (!dateInput) return todayDateKeyInTimeZone(timeZone);
	const d = new Date(dateInput);
	if (Number.isNaN(d.getTime())) return todayDateKeyInTimeZone(timeZone);
	return formatDateKeyInTimeZone(d, timeZone);
}

const ALLOWED_PASSPORT_ROLES = new Set([
	"owner",
	"admin",
	"administrator",
	"receptionist",
	"doctor",
	"assistant",
	"dental_technician",
	"curator",
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolvePassportRequestParams(
	request: FastifyRequest,
	reply: FastifyReply,
	preverifiedOrgId: string | undefined,
	permission: "clinical.read" | "clinical.write",
	actionLabel: string,
): Promise<{ orgId: string; id: string } | null> {
	let orgId = preverifiedOrgId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, permission, {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		});
		if (!principal) return null;
		orgId = principal.organizationId;
	}

	const identity = getRequestIdentity(request);
	const rawRole = (identity.role ?? request.user?.role ?? "").trim().toLowerCase();
	const evalAccess = evaluateClinicalAccess(rawRole);
	if (!evalAccess.hasClinicalAccess && !ALLOWED_PASSPORT_ROLES.has(rawRole)) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: rawRole,
			message: `Отказ в ${actionLabel} гарантийного паспорта ортопедической конструкции: ${evalAccess.reason}`,
		});
		return null;
	}

	const rawId =
		typeof request.params === "object" && request.params !== null && "id" in request.params
			? request.params.id
			: undefined;
	const id = typeof rawId === "string" ? rawId : "";
	if (!id || !UUID_REGEX.test(id)) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Идентификатор заказа ЗТЛ должен быть валидным UUID.",
		});
		return null;
	}

	return { orgId, id };
}

export async function buildWarrantyPassportSnapshotInTx(
	tx: TenantDb,
	orgId: string,
	id: string,
) {
			const resolvedClinicTimeZone = resolveValidIanaTimeZone(
				await clinicTimeZone(orgId, tx),
			);
			const [order] = await tx
				.select({
					id: labOrders.id,
					orderNumber: labOrders.orderNumber,
					patientId: labOrders.patientId,
					doctorId: labOrders.doctorId,
					toothFdi: labOrders.toothFdi,
					material: labOrders.material,
					colorVita: labOrders.colorVita,
					status: labOrders.status,
					isLockedInstalled: labOrders.isLockedInstalled,
					dueDate: labOrders.dueDate,
					appointmentId: labOrders.appointmentId,
					patientName: patients.fullName,
					doctorName: sql<string | null>`coalesce(${users.fullName}, ${labOrders.doctorName})`,
					orgName: organizations.name,
					laboratoryName: labOrders.laboratoryName,
					completedAt: labOrders.completedAt,
					createdAt: labOrders.createdAt,
				})
				.from(labOrders)
				.leftJoin(patients, eq(patients.id, labOrders.patientId))
				.leftJoin(users, and(eq(users.id, labOrders.doctorId), eq(users.organizationId, orgId)))
				.leftJoin(organizations, eq(organizations.id, labOrders.organizationId))
				.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
				.limit(1);

			if (!order) return { kind: "not_found" as const };

			// Мандат 8e (Автономия врача): если наряд еще в производстве или примерке, формируем паспорт в режиме черновика (isDraft)
			const ELIGIBLE_STATUSES = new Set(["completed", "fitted", "ready_in_clinic", "received"]);
			const isDraft = !ELIGIBLE_STATUSES.has(order.status) && !order.isLockedInstalled && !order.completedAt;

			const items = await tx
				.select()
				.from(labItems)
				.where(and(eq(labItems.labOrderId, order.id), eq(labItems.organizationId, orgId)));

			// SEV-2 #4: Честный поиск реальной партии материала в stockBatches
			let realBatchNumber: string | null = null;
			if (order.appointmentId) {
				const [txBatch] = await tx
					.select({ batchNumber: stockBatches.batchNumber })
					.from(inventoryTransactions)
					.innerJoin(stockBatches, eq(stockBatches.id, inventoryTransactions.batchId))
					.where(
						and(
							eq(inventoryTransactions.organizationId, orgId),
							eq(inventoryTransactions.visitId, order.appointmentId),
						),
					)
					.orderBy(desc(inventoryTransactions.createdAt))
					.limit(1);
				if (txBatch?.batchNumber) {
					realBatchNumber = txBatch.batchNumber;
				}
			}

			if (!realBatchNumber) {
				const targetMat = items[0]?.material || order.material;
				if (targetMat) {
					const [matchedBatch] = await tx
						.select({ batchNumber: stockBatches.batchNumber })
						.from(stockBatches)
						.innerJoin(inventoryItems, eq(inventoryItems.id, stockBatches.inventoryItemId))
						.where(
							and(
								eq(stockBatches.organizationId, orgId),
								eq(stockBatches.status, "active"),
								ilike(inventoryItems.name, `%${targetMat.slice(0, 8)}%`),
							),
						)
						.orderBy(asc(stockBatches.expirationDate), asc(stockBatches.createdAt))
						.limit(1);
					if (matchedBatch?.batchNumber) {
						realBatchNumber = matchedBatch.batchNumber;
					}
				}
			}

			const primaryItem = items[0];
			const baseDate = order.completedAt ?? order.createdAt ?? new Date();
			const baseYear = getClinicWallClockParts(baseDate, resolvedClinicTimeZone).year;
			const formattedOrderNum = order.orderNumber && (order.orderNumber.startsWith("ЛАБ-") || order.orderNumber.startsWith("ЗТЛ-") || order.orderNumber.startsWith("ЛО-"))
				? order.orderNumber
				: (order.orderNumber ? `ЛО-${baseYear}-${order.orderNumber}` : `ЗТЛ-${baseYear}-${order.id.slice(0, 6).toUpperCase()}`);
			const batchCode = realBatchNumber || formattedOrderNum;
			const orgShortHash = orgId.replace(/-/g, "").slice(0, 6).toUpperCase();
			const certificateNumber = `WP-${orgShortHash}-${formattedOrderNum}`;

			const restorationTypeRaw = primaryItem?.restorationType ?? "crown_monolithic";
			const restorationType = LAB_WORK_TYPE_LABELS_RU[restorationTypeRaw as keyof typeof LAB_WORK_TYPE_LABELS_RU]
				|| (restorationTypeRaw === "crown_monolithic" ? "Анатомическая коронка / мостовидный протез" : restorationTypeRaw);
			const frameworkMaterial = primaryItem?.material || order.material || "Конструкционный стоматологический материал";
			const shade = primaryItem?.shadeFinal || order.colorVita || "По прейскуранту";
			const shadeStump = primaryItem?.shadeStump || null;
			const generalTerms = calculateWarrantyTerms(frameworkMaterial, restorationType);

			const itemsPayload = items.length > 0
				? items.map((it) => {
						const toothVal = it.toothFdi ? String(it.toothFdi) : (order.toothFdi || "—");
						const matVal = it.material || frameworkMaterial;
						const shadeVal = it.shadeFinal || shade;
						const workType = it.restorationType
							? (LAB_WORK_TYPE_LABELS_RU[it.restorationType as keyof typeof LAB_WORK_TYPE_LABELS_RU] || it.restorationType)
							: restorationType;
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
							shadeStump: it.shadeStump || shadeStump,
							lot: batchCode,
							lotNumber: batchCode,
							batchCode: batchCode,
							restorationType: workType,
							laboratoryName: order.laboratoryName || "Цифровая зуботехническая лаборатория CAD/CAM",
							cementationProtocol: "Адгезивный протокол двойного отверждения (композитный цемент)",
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
							tooth: order.toothFdi || (primaryItem ? String(primaryItem.toothFdi) : "—"),
							toothNumber: order.toothFdi || (primaryItem ? String(primaryItem.toothFdi) : "—"),
							material: frameworkMaterial,
							materialName: frameworkMaterial,
							color: shade,
							shade: shade,
							vitaShade: shade,
							shadeStump,
							lot: batchCode,
							lotNumber: batchCode,
							batchCode: batchCode,
							restorationType,
							laboratoryName: order.laboratoryName || "Цифровая зуботехническая лаборатория CAD/CAM",
							cementationProtocol: "Адгезивный протокол двойного отверждения (композитный цемент)",
							warrantyMonths: generalTerms.warrantyMonths,
							serviceLifeMonths: generalTerms.serviceLifeMonths,
						},
					];

			const fixationDateIso = formatLocalDateToYmd(
				order.completedAt ?? order.createdAt,
				resolvedClinicTimeZone,
			);
			const fixationDateObj = new Date(`${fixationDateIso}T00:00:00.000Z`);
			const expirationDateObj = new Date(fixationDateObj.getTime());
			expirationDateObj.setUTCMonth(
				expirationDateObj.getUTCMonth() + generalTerms.warrantyMonths,
			);
			const nextRecallDateObj = new Date(fixationDateObj.getTime() + 180 * 24 * 60 * 60 * 1000);

			const integrityHashPayload = JSON.stringify({
				organizationId: orgId,
				patientId: order.patientId,
				certificateNumber,
				items: itemsPayload,
				issuedAt: fixationDateIso,
				expiresAt: formatDateKeyInTimeZone(expirationDateObj, "UTC"),
				batchCode,
			});
			const integritySha256 = createHash("sha256").update(integrityHashPayload).digest("hex");

			const passport = generateProstheticWarrantyPassport({
				orderNumber: formattedOrderNum,
				batchCode,
				patientFullName: order.patientName || "Пациент",
				clinicName: order.orgName || "Стоматологическая клиника",
				doctorFullName: order.doctorName || "Лечащий врач",
				technicianLabName: order.laboratoryName || "Цифровая зуботехническая лаборатория CAD/CAM",
				toothFdi: order.toothFdi || (primaryItem ? String(primaryItem.toothFdi) : "—"),
				restorationType,
				frameworkMaterial,
				shade,
				shadeStump,
				warrantyYears: generalTerms.warrantyYears,
				warrantyMonths: generalTerms.warrantyMonths,
				fixationDate: fixationDateIso,
				isDraft,
				...(isDraft ? { draftNotice: "[ЧЕРНОВИК: изделие находится на этапе производства/примерки]" } : {}),
				certificateNumber,
				integritySha256,
			});

			let existingCertificateId: string | null = null;
			if (order.patientId) {
				const [existingCert] = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(
						and(
							eq(warrantyCertificates.organizationId, orgId),
							or(
								eq(warrantyCertificates.certificateNumber, certificateNumber),
								eq(warrantyCertificates.certificateNumber, formattedOrderNum),
							),
						),
					)
					.limit(1);
				if (existingCert?.id) {
					existingCertificateId = existingCert.id;
				}
			}

			return {
				kind: "ok" as const,
				orderId: order.id,
				patientId: order.patientId,
				appointmentId: order.appointmentId,
				toothFdi: order.toothFdi,
				isDraft,
				isLockedInstalled: order.isLockedInstalled,
				completedAt: order.completedAt,
				formattedOrderNum,
				itemsPayload,
				generalTerms,
				fixationDateObj,
				expirationDateObj,
				nextRecallDateObj,
				existingCertificateId,
				certificateNumber,
				passport,
				integritySha256,
			};
}

/**
 * GET /api/clinical/lab-orders/:id/warranty-passport & GET /api/lab/orders/:id/warranty-passport
 * Формирует гарантийный паспорт в строго READ ONLY транзакции без записи в БД.
 */
export async function handleGetWarrantyPassport(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: {
		organizationId?: string;
		tx?: TenantDb;
		afterRead?: (fn: () => Promise<void>) => void;
		runReadTx?: TenantTxRunner;
	},
) {
	const resolved = await resolvePassportRequestParams(
		request,
		reply,
		ctx?.organizationId,
		"clinical.read",
		"доступе к",
	);
	if (!resolved) return;
	const { orgId, id } = resolved;

	try {
		const txResult = ctx?.tx
			? await buildWarrantyPassportSnapshotInTx(ctx.tx, orgId, id)
			: await (ctx?.runReadTx ?? ((fn) => withTenantReadCtx(orgId, fn)))((tx) =>
					buildWarrantyPassportSnapshotInTx(tx, orgId, id),
				);

		if (txResult.kind === "not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Заказ-наряд лаборатории не найден.",
			});
		}

		const runAudit = () =>
			auditMedicalAccessFromRequest(request, {
				organizationId: orgId,
				action: "VIEW_WARRANTY_PASSPORT",
				diagnosis: "Гарантийный паспорт ортопедической конструкции (СтАР / Минздрав РФ)",
				metadata: { labOrderId: txResult.orderId, toothFdi: txResult.toothFdi },
			});
		if (ctx?.afterRead) {
			ctx.afterRead(runAudit);
		} else {
			await runAudit();
		}

		return reply.send({
			success: true,
			hasCertificate: Boolean(txResult.existingCertificateId),
			certificateNumber: txResult.certificateNumber,
			certificateId: txResult.existingCertificateId,
			passport: txResult.passport,
			integritySha256: txResult.integritySha256,
		});
	} catch (err: unknown) {
		request.log.error(
			{ err, id, orgId },
			"Failed to generate prosthetic warranty passport in handleGetWarrantyPassport",
		);
		return reply.code(500).send({
			error: "DatabaseError",
			message: "Не удалось сформировать гарантийный паспорт ортопедической конструкции.",
			details: err instanceof Error ? err.message : String(err),
		});
	}
}
