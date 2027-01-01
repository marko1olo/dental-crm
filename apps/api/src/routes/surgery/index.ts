/**
 * apps/api/src/routes/surgery/index.ts
 *
 * Dedicated Fastify route plugin for Outpatient Surgery & Dental Implantology.
 * Standards:
 * - Mandate 8e: Doctor & nurse autonomy at the dental chair (zero blocking disabled buttons, 1-click write-offs).
 * - Mandate 8i: Strictly outpatient dental chair bounded context (no hospital bed-days, laparotomy, ICU, transfusion bloat).
 * - Mandate 8s: Universal anti-bloat (single canonical source, zero fake procedural dioramas).
 * - Mandate 8n: Solo doctor & small clinic sovereignty (soft warehouse overdraft, no 3-person commissions).
 * - SanPiN 3.3686-21: Carpule anesthetics are Class B medical waste, disposed in 1 click without narcotic PKU.
 */

import {
	CANONICAL_SURGICAL_OPERATION_NORMS,
	createSurgicalProtocolSchema,
	isDemoOrganizationId,
	surgicalQuickDeductSchema,
	evaluateWarehouseOverdraft,
	kopecksToRubles,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import {
	patientInvoices,
	patients,
	serviceCatalogItems,
	toothStateHistory,
	toothStates,
	treatmentItems,
	visits,
} from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { TreatmentConsumablesService, type UnifiedStockDeductionResult } from "../../services/treatmentConsumablesService.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import { isDemoShowcaseMode } from "../../security/bypass.js";

const DAY1_UNRESOLVED_SERVICES_MESSAGE =
	"Протокол операции сохранён. Для выставления счёта укажите цены в прайсе или в счёте вручную.";

function parseExplicitOverrideKopecks(raw: bigint | number | string | undefined): bigint | null {
	if (raw === undefined) return null;
	if (typeof raw === "bigint") return raw >= 0n ? raw : null;
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isInteger(raw) || !Number.isSafeInteger(raw) || raw < 0) {
			return null;
		}
		return BigInt(raw);
	}
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	return BigInt(trimmed);
}

async function loadCatalogServicePricesByCode(
	tx: TenantDb,
	orgId: string,
	codes: readonly string[],
): Promise<Map<string, bigint>> {
	const uniqueCodes = Array.from(new Set(codes.filter((c): c is string => Boolean(c))));
	const priceMap = new Map<string, bigint>();
	if (uniqueCodes.length === 0) return priceMap;
	for (const chunkCodes of chunkBatchRows(uniqueCodes)) {
		const rows = await tx
			.select({
				code: serviceCatalogItems.code,
				priceKopecks: serviceCatalogItems.priceKopecks,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.isActive, true),
					inArray(serviceCatalogItems.code, chunkCodes),
				),
			);
		for (const row of rows) {
			if (row.code && row.priceKopecks !== null && row.priceKopecks !== undefined && !priceMap.has(row.code)) {
				priceMap.set(row.code, BigInt(row.priceKopecks));
			}
		}
	}
	return priceMap;
}

export const SCENARIO_NORM_ALIASES: Readonly<Record<string, string>> = {
	"scen-extraction": "surgery_extraction_simple",
	"scen-resection": "surgery_periostotomy",
	"scen-sinus-gbr": "surgery_sinus_lift_gbr",
	"scen-implant": "surgery_implant_standard",
};

export interface SurgicalToothOutcome {
	readonly effectiveNormId: string;
	readonly norm: (typeof CANONICAL_SURGICAL_OPERATION_NORMS)[number] | undefined;
	readonly isImplant: boolean;
	readonly isExtraction: boolean;
	readonly newState: "Implant" | "Extracted" | "Treated";
	readonly newSurfaces: readonly ("implant_site" | "extracted_socket" | "cured_apical")[];
}

export function resolveSurgicalNorm(normId: string): {
	effectiveNormId: string;
	norm: (typeof CANONICAL_SURGICAL_OPERATION_NORMS)[number] | undefined;
} {
	const aliasTarget = Object.hasOwn(SCENARIO_NORM_ALIASES, normId)
		? SCENARIO_NORM_ALIASES[normId]
		: undefined;
	const effectiveNormId = aliasTarget ?? normId;
	const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find(
		(n) => n.id === effectiveNormId || n.id === normId,
	);
	return { effectiveNormId, norm };
}

export function resolveSurgicalToothOutcome(normId: string): SurgicalToothOutcome {
	const { effectiveNormId, norm } = resolveSurgicalNorm(normId);
	const normalizedId = effectiveNormId.toLowerCase();
	const isImplant = normalizedId.includes("implant") || norm?.category === "implant";
	const isExtraction = normalizedId.includes("extract") || norm?.category === "extraction";
	const newState = isImplant ? "Implant" : isExtraction ? "Extracted" : "Treated";
	const newSurfaces = isImplant
		? (["implant_site"] as const)
		: isExtraction
			? (["extracted_socket"] as const)
			: (["cured_apical"] as const);
	return { effectiveNormId, norm, isImplant, isExtraction, newState, newSurfaces };
}

export async function registerSurgeryRoutes(app: FastifyInstance): Promise<void> {
	// 0-caller static GET /api/surgery/protocols/templates removed (norms live in @dental/shared)

	/**
	 * 2. POST /api/surgery/protocols
	 * Регистрация протокола амбулаторной операции в медицинской карте приёма и дневнике приёма (Мандаты 8e, 8i).
	 * Автоматически вносит дневник операции без бюрократических барьеров.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/surgery/protocols",
		permission: "clinical.write",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "optional_header",
		bodySchema: createSurgicalProtocolSchema,
		validationErrorCode: "SurgicalProtocolValidationError",
		validationErrorMessage: "Некорректные параметры хирургического протокола.",
		execute: async ({ tx, principal, organizationId: orgId, body: input, request, reply }) => {
			const targetPatientId = input.patientId;

			const { effectiveNormId, norm, isImplant, newState, newSurfaces } =
				resolveSurgicalToothOutcome(input.normId);

			// [SEV-1] Анатомический гейт: блокировка имплантации в молочные зубы (FDI 51–85)
			const targetTeeth: number[] = [];
			if (input.toothNumberFdi) {
				targetTeeth.push(input.toothNumberFdi);
			}
			for (const t of input.teeth) {
				if (!targetTeeth.includes(t)) {
					targetTeeth.push(t);
				}
			}

			if (isImplant) {
				for (const toothNum of targetTeeth) {
					if (toothNum >= 51 && toothNum <= 85) {
						reply.code(422);
						return {
							error: "DeciduousToothImplantForbidden",
							message: `Установка дентального имплантата в область молочного зуба (#${toothNum}) категорически запрещена анатомическим протоколом`,
						};
					}
				}
			}

			const [patient] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.id, targetPatientId), eq(patients.organizationId, orgId)))
				.orderBy(asc(patients.id))
				.for("no key update")
				.limit(1);

			if (!patient) {
				reply.code(404);
				return {
					error: "PatientNotFound",
					message: "Пациент не найден в текущей клинике.",
				};
			}

			// Разрешение услуг и цен ДО любых мутаций БД (никаких фейковых A16.07.001 / 3500 ₽ / 4500 ₽ / 35000 ₽ на Дне 1!)
			// Приоритет: (1) серверный прайс service_catalog_items (BIGINT *Kopecks),
			// (2) явный overridePriceKopecks от врача (вкл. 0n для гарантийного приёма/осмотра),
			// (3) в замкнутом демо-режиме — справочные цены из @dental/shared;
			// (4) в бою без прайса и без явного ввода — сохраняем клинический протокол БЕЗ фейкового счёта!
			const isDemo = isDemoShowcaseMode() && isDemoOrganizationId(orgId);
			const candidateServices: Array<{
				code: string;
				nameRu: string;
				priceKopecks: bigint;
				quantity: number;
				toothNumber?: number | undefined;
				isPrimary?: boolean | undefined;
			}> = [];
			const unresolvedServices: Array<{
				code: string;
				nameRu: string;
				toothNumber?: number | undefined;
			}> = [];

			const incomingServices =
				input.services && input.services.length > 0
					? input.services
					: input.services804n && input.services804n.length > 0
						? input.services804n
						: null;

			if (incomingServices && incomingServices.length > 0) {
				const catalogPrices = await loadCatalogServicePricesByCode(
					tx,
					orgId,
					incomingServices.map((s) => s.code),
				);
				for (let incomingIdx = 0; incomingIdx < incomingServices.length; incomingIdx++) {
					const s = incomingServices[incomingIdx];
					if (!s) continue;
					const serverPriceKopecks = catalogPrices.get(s.code);
					const explicitOverrideKopecks = parseExplicitOverrideKopecks(s.overridePriceKopecks);
					const unitPriceKopecks = serverPriceKopecks ?? explicitOverrideKopecks;
					const resolvedNameRu = s.nameRu ?? s.name ?? norm?.title ?? "Хирургическая манипуляция";
					if (unitPriceKopecks === null) {
						unresolvedServices.push({
							code: s.code,
							nameRu: resolvedNameRu,
							...(s.toothNumber != null ? { toothNumber: s.toothNumber } : {}),
						});
						continue;
					}
					candidateServices.push({
						code: s.code,
						nameRu: resolvedNameRu,
						priceKopecks: unitPriceKopecks,
						quantity: s.quantity && s.quantity > 0 ? s.quantity : 1,
						toothNumber: s.toothNumber ?? undefined,
						isPrimary: s.isPrimary ?? (incomingIdx === 0),
					});
				}
			} else {
				const fallbackCatalog =
					norm?.order804nServices && norm.order804nServices.length > 0
						? norm.order804nServices
						: norm?.catalogServices && norm.catalogServices.length > 0
							? norm.catalogServices
							: [];

				if (fallbackCatalog.length > 0) {
					const catalogPrices = await loadCatalogServicePricesByCode(
						tx,
						orgId,
						fallbackCatalog.map((s) => s.code),
					);
					for (let fallbackIdx = 0; fallbackIdx < fallbackCatalog.length; fallbackIdx++) {
						const s = fallbackCatalog[fallbackIdx];
						if (!s) continue;
						const serverPriceKopecks = catalogPrices.get(s.code);
						const resolvedNameRu = s.nameRu ?? s.name ?? norm?.title ?? "Хирургическая манипуляция";
						const demoPriceKopecks = isDemo && s.priceKopecks != null
							? BigInt(s.priceKopecks)
							: null;
						const unitPriceKopecks = serverPriceKopecks ?? demoPriceKopecks;
						if (unitPriceKopecks === null) {
							unresolvedServices.push({
								code: s.code,
								nameRu: resolvedNameRu,
								...(s.toothNumber != null ? { toothNumber: s.toothNumber } : {}),
							});
							continue;
						}
						candidateServices.push({
							code: s.code,
							nameRu: resolvedNameRu,
							priceKopecks: unitPriceKopecks,
							quantity: s.quantity && s.quantity > 0 ? s.quantity : 1,
							toothNumber: s.toothNumber ?? undefined,
							isPrimary: s.isPrimary ?? (fallbackIdx === 0),
						});
					}
				} else {
					const targetCode = norm?.code804n?.trim();
					if (!targetCode) {
						reply.code(422);
						return {
							error: "SurgicalServiceNotResolved",
							message:
								"Для выбранной операции не найден код услуги и цена в прайс-листе. Передайте услуги вручную или выберите типовой протокол.",
						};
					}
					const catalogPrices = await loadCatalogServicePricesByCode(tx, orgId, [targetCode]);
					const catalogPriceKopecks = catalogPrices.get(targetCode);
					const demoNormKopecks =
						isDemo && norm?.priceKopecks != null
							? BigInt(norm.priceKopecks)
							: undefined;
					const resolvedCatalogKopecks = catalogPriceKopecks ?? demoNormKopecks;
					if (resolvedCatalogKopecks === undefined) {
						unresolvedServices.push({
							code: targetCode,
							nameRu: norm?.title ?? "Амбулаторная хирургическая операция",
						});
					} else {
						candidateServices.push({
							code: targetCode,
							nameRu: norm?.title ?? "Амбулаторная хирургическая операция",
							priceKopecks: resolvedCatalogKopecks,
							quantity: 1,
							isPrimary: true,
						});
					}
				}
			}

			let visitUpdated = false;
			let targetVisitId = input.visitId ?? null;
			let targetVisitObjective: string | null = null;
			let hasTargetVisit = false;

			if (!targetVisitId) {
				const [lastVisit] = await tx
					.select({ id: visits.id, objectiveStatus: visits.objectiveStatus })
					.from(visits)
					.where(and(eq(visits.patientId, targetPatientId), eq(visits.organizationId, orgId)))
					.orderBy(desc(visits.createdAt))
					.limit(1);
				if (lastVisit) {
					targetVisitId = lastVisit.id;
					targetVisitObjective = lastVisit.objectiveStatus ?? null;
					hasTargetVisit = true;
				}
			} else {
				const [visit] = await tx
					.select({ id: visits.id, objectiveStatus: visits.objectiveStatus })
					.from(visits)
					.where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)))
					.limit(1);
				if (visit) {
					targetVisitObjective = visit.objectiveStatus ?? null;
					hasTargetVisit = true;
				}
			}

			// Обновляем объективный статус и дневник операции в карте приёма
			if (targetVisitId && hasTargetVisit) {
				const existingObj = targetVisitObjective || "";
				const teethSuffix = targetTeeth.length > 0 ? ` (FDI #${targetTeeth.join(", #")})` : "";
				const formattedEntry = `[ПРОТОКОЛ ОПЕРАЦИИ: ${norm?.title || effectiveNormId}${teethSuffix}]\n${input.protocolText}`;
				const updatedObj = existingObj ? `${existingObj}\n\n${formattedEntry}` : formattedEntry;

				await tx
					.update(visits)
					.set({
						objectiveStatus: updatedObj,
						updatedAt: new Date(),
					})
					.where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)));

				visitUpdated = true;
			}

			// Если указаны номера зубов, пакетно фиксируем вмешательство в tooth_states и tooth_state_history
			if (targetTeeth.length > 0) {
				const sortedTeeth = [...new Set(targetTeeth)].sort((a, b) => a - b);
				const existingTeethRows = await tx
					.select({
						toothNumber: toothStates.toothNumber,
						surfaces: toothStates.surfaces,
						notes: toothStates.notes,
					})
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, orgId),
							eq(toothStates.patientId, targetPatientId),
							inArray(toothStates.toothNumber, sortedTeeth),
						),
					)
					.orderBy(asc(toothStates.toothNumber))
					.for("update");
				const existingByTooth = new Map(existingTeethRows.map((r) => [r.toothNumber, r]));

				const opNote = `Хирургическая операция: ${norm?.title || effectiveNormId}`;
				const nowTeeth = new Date();
				const statesToUpsert: Array<typeof toothStates.$inferInsert> = [];
				const historyToInsert: Array<typeof toothStateHistory.$inferInsert> = [];

				for (const currentToothNum of sortedTeeth) {
					const existingTooth = existingByTooth.get(currentToothNum);
					const existingSurfaces = Array.isArray(existingTooth?.surfaces)
						? existingTooth.surfaces.filter((s): s is string => typeof s === "string")
						: [];
					const mergedSurfaces = Array.from(new Set([...existingSurfaces, ...newSurfaces]));
					const mergedNotes = existingTooth?.notes
						? `${existingTooth.notes}; ${opNote}`
						: opNote;

					statesToUpsert.push({
						organizationId: orgId,
						patientId: targetPatientId,
						toothNumber: currentToothNum,
						state: newState,
						surfaces: mergedSurfaces,
						notes: mergedNotes,
						updatedAt: nowTeeth,
					});

					historyToInsert.push({
						organizationId: orgId,
						patientId: targetPatientId,
						toothNumber: currentToothNum,
						newState,
						newSurfaces: mergedSurfaces,
						reason: opNote,
					});
				}

				for (const chunk of chunkBatchRows(statesToUpsert)) {
					await tx
						.insert(toothStates)
						.values(chunk)
						.onConflictDoUpdate({
							target: [
								toothStates.organizationId,
								toothStates.patientId,
								toothStates.toothNumber,
							],
							set: {
								state: sql`excluded.state`,
								surfaces: sql`excluded.surfaces`,
								notes: sql`excluded.notes`,
								updatedAt: sql`excluded.updated_at`,
							},
						});
				}

				for (const chunk of chunkBatchRows(historyToInsert)) {
					await tx.insert(toothStateHistory).values(chunk);
				}
			}

			// Фиксация в счёте пациента (candidateServices уже проверены и разрешены ДО мутаций БД)
			interface SurgeryTreatmentItemToInsert {
				toothCode: string | null;
				title: string;
				priceRub: number;
				unitPriceRub: number;
				priceKopecks: bigint;
				unitPriceKopecks: bigint;
				quantity: string;
				notes: string;
			}

			const icdNote = norm?.icd10 ? ` Диагноз: ${norm.icd10}.` : "";
			const itemsToInsert: SurgeryTreatmentItemToInsert[] = [];
			let operationPriceKopecks = 0n;

			for (let idx = 0; idx < candidateServices.length; idx++) {
				const srv = candidateServices[idx];
				if (!srv) continue;
				const srvUnitPriceKopecks = srv.priceKopecks;
				const srvUnitPriceRub = kopecksToRubles(srvUnitPriceKopecks);
				const isPrimaryOp = srv.isPrimary ?? idx === 0;

				if (targetTeeth.length > 0 && isPrimaryOp && !srv.toothNumber) {
					for (const currentToothNum of targetTeeth) {
						const qty = srv.quantity > 0 ? srv.quantity : 1;
						const linePriceKopecks = srvUnitPriceKopecks * BigInt(qty);
						operationPriceKopecks += linePriceKopecks;
						itemsToInsert.push({
							toothCode: String(currentToothNum),
							title: `${srv.nameRu} (Зуб FDI #${currentToothNum})`,
							priceRub: kopecksToRubles(linePriceKopecks),
							unitPriceRub: srvUnitPriceRub,
							priceKopecks: linePriceKopecks,
							unitPriceKopecks: srvUnitPriceKopecks,
							quantity: String(qty),
							notes: `Хирургический протокол зафиксирован у кресла.${icdNote} Код услуги: ${srv.code}.`,
						});
					}
				} else {
					const assignedTooth =
						srv.toothNumber != null
							? String(srv.toothNumber)
							: targetTeeth.length === 1
								? String(targetTeeth[0])
								: null;
					const qty = srv.quantity > 0 ? srv.quantity : 1;
					const linePriceKopecks = srvUnitPriceKopecks * BigInt(qty);
					operationPriceKopecks += linePriceKopecks;
					const toothSuffix = assignedTooth ? ` (Зуб FDI #${assignedTooth})` : "";
					itemsToInsert.push({
						toothCode: assignedTooth,
						title: `${srv.nameRu}${toothSuffix}`,
						priceRub: kopecksToRubles(linePriceKopecks),
						unitPriceRub: srvUnitPriceRub,
						priceKopecks: linePriceKopecks,
						unitPriceKopecks: srvUnitPriceKopecks,
						quantity: String(qty),
						notes: `Хирургический протокол зафиксирован у кресла.${icdNote} Код услуги: ${srv.code}.`,
					});
				}
			}

			const operationPriceRub = kopecksToRubles(operationPriceKopecks);

			let linkedInvoiceId: string | null = null;
			if (itemsToInsert.length > 0) {
				if (targetVisitId) {
					const [existingInvoice] = await tx
						.select()
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								eq(patientInvoices.visitId, targetVisitId),
								eq(patientInvoices.patientId, targetPatientId),
								notInArray(patientInvoices.status, ["voided", "paid"]),
							),
						)
						.orderBy(asc(patientInvoices.id))
						.for("update")
						.limit(1);
					if (existingInvoice) {
						linkedInvoiceId = existingInvoice.id;
						const currentTotalKopecks = BigInt(existingInvoice.totalPriceKopecks ?? 0);
						const newTotalKopecks = currentTotalKopecks + operationPriceKopecks;
						await tx
							.update(patientInvoices)
							.set({
								totalPriceKopecks: newTotalKopecks,
							})
							.where(and(eq(patientInvoices.id, existingInvoice.id), eq(patientInvoices.organizationId, orgId)));
					}
				}

				if (!linkedInvoiceId) {
					const [newInvoice] = await tx
						.insert(patientInvoices)
						.values({
							organizationId: orgId,
							patientId: targetPatientId,
							visitId: targetVisitId ?? null,
							totalPriceKopecks: operationPriceKopecks,
							status: "issued",
							issuedAt: new Date(),
						})
						.returning({ id: patientInvoices.id });
					linkedInvoiceId = newInvoice?.id ?? null;
				}

				const treatmentRowsToInsert: Array<typeof treatmentItems.$inferInsert> = itemsToInsert.map((item) => ({
					organizationId: orgId,
					patientId: targetPatientId,
					visitId: targetVisitId ?? null,
					invoiceId: linkedInvoiceId ?? null,
					toothCode: item.toothCode,
					title: item.title,
					priceKopecks: BigInt(item.priceKopecks),
					unitPriceKopecks: BigInt(item.unitPriceKopecks),
					quantity: item.quantity,
					status: "completed",
					notes: item.notes,
				}));
				for (const chunk of chunkBatchRows(treatmentRowsToInsert)) {
					await tx.insert(treatmentItems).values(chunk);
				}
			}

			// Атомарное списание материалов в этой же транзакции при передаче bundleType / deductMaterials
			let deductionResult: UnifiedStockDeductionResult | null = null;
			if (input.deductMaterials || input.bundleType) {
				const visitType: "therapy" | "surgery" | "implant" | "sinus_gbr" =
					input.bundleType === "sinus_gbr"
						? "sinus_gbr"
						: input.bundleType === "implant"
							? "implant"
							: "surgery";
				deductionResult = await TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
					organizationId: orgId,
					visitType,
					userId: principal.userId,
					visitId: targetVisitId,
					notes: `Списание по техкарте: ${norm?.title || effectiveNormId} #${targetTeeth.join(", #")}`,
				});
			}

			const hasUnresolvedServices = unresolvedServices.length > 0;
			const protocolResult = {
				patientId: targetPatientId,
				visitId: targetVisitId,
				invoiceId: linkedInvoiceId,
				operationPriceRub,
				operationPriceKopecks: operationPriceKopecks.toString(),
				amountKopecks: operationPriceKopecks.toString(),
				normId: input.normId,
				toothNumberFdi: input.toothNumberFdi ?? targetTeeth[0] ?? null,
				teeth: targetTeeth,
				protocolText: input.protocolText,
				visitUpdated,
				isOverdraftActive: input.isOverdraftActive,
				unresolvedServices,
				...(hasUnresolvedServices ? { messageRu: DAY1_UNRESOLVED_SERVICES_MESSAGE } : {}),
				savedAt: new Date().toISOString(),
			};

			const responsePayload = {
				success: true,
				protocol: protocolResult,
				unresolvedServices,
				...(hasUnresolvedServices ? { messageRu: DAY1_UNRESOLVED_SERVICES_MESSAGE } : {}),
				...(deductionResult ? { deduction: deductionResult } : {}),
			};

			onTenantTxCommit(() => {
				void auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: targetPatientId,
					action: "RECORD_SURGICAL_OPERATION_PROTOCOL",
					diagnosis: norm?.title || effectiveNormId,
				});
				wsBroker.broadcastToOrganization(orgId, {
					type: "UPDATE_SURGICAL_PROTOCOL",
					payload: {
						patientId: targetPatientId,
						toothNumberFdi: input.toothNumberFdi ?? targetTeeth[0] ?? null,
						teeth: targetTeeth,
						protocol: protocolResult,
					},
				});
			});

			reply.code(201);
			return responsePayload;
		},
	});

	/**
	 * 3. POST /api/surgery/materials/quick-deduct
	 * Экспресс-списание хирургических комплектов у кресла (Мандаты 8e, 8s, 8n).
	 * Пустые карпулы анестетиков — отходы Класса Б (СанПиН 3.3686-21) без комиссий.
	 * Мягкий овердрафт склада: задержка накладной никогда не блокирует операцию врача!
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/surgery/materials/quick-deduct",
		permission: "clinical.write",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "optional_header",
		bodySchema: surgicalQuickDeductSchema,
		validationErrorCode: "SurgicalDeductValidationError",
		validationErrorMessage: "Некорректные параметры списания расходных материалов.",
		execute: async ({ tx, principal, organizationId: orgId, body: input }) => {
			let res: UnifiedStockDeductionResult;
			if (input.bundleType === "anesthesia_carpule") {
				res = await TreatmentConsumablesService.quickWriteoffCarpules(tx, {
					organizationId: orgId,
					carpulesCount: input.carpulesCount,
					drugName: input.drugBrandName,
					userId: principal.userId,
					visitId: input.visitId,
					notes: input.notes ?? `Списание ${input.carpulesCount} карпул(ы) ${input.drugBrandName} (отходы Класса Б, СанПиН 3.3686-21, протокол по умолчанию)`,
				});
			} else {
				let visitType: "therapy" | "surgery" | "implant" | "sinus_gbr" = "surgery";
				if (input.bundleType === "implant") {
					visitType = "implant";
				} else if (input.bundleType === "sinus_gbr") {
					visitType = "sinus_gbr";
				} else {
					visitType = "surgery";
				}

				res = await TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
					organizationId: orgId,
					visitType,
					userId: principal.userId,
					visitId: input.visitId,
					notes: input.notes ?? `Списание набора «${visitType}»`,
				});
			}

			return {
				bundleType: input.bundleType,
				success: res.success,
				isOverdraft: res.isOverdraft,
				deductedItemsCount: res.deductedItems.length,
				messageRu: res.message,
				deductedItems: res.deductedItems,
				warnings: res.warnings,
			};
		},
	});

	/**
	 * 4. GET /api/surgery/materials/overdraft-status
	 * Проверка статуса мягкого овердрафта хирургических материалов.
	 * canProceed ВСЕГДА true — врач оперирует без искусственных блокировок.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/surgery/materials/overdraft-status",
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		query: async ({ tx, organizationId: orgId }) => {
			const items = await inventoryQuery.getInventoryItems(orgId, tx);

			const overdraftItems = items
				.filter((i) => Number(i.currentQty ?? i.stockQuantity ?? 0) <= 0)
				.map((i) => i.name);

			const status = evaluateWarehouseOverdraft(
				CANONICAL_SURGICAL_OPERATION_NORMS[0]?.requiredMaterials ?? [],
				overdraftItems.length > 0,
			);

			return {
				success: true,
				overdraftStatus: status,
				overdraftItemsCount: overdraftItems.length,
				overdraftItemNames: overdraftItems.slice(0, 10),
				canProceed: true,
			};
		},
	});
}
