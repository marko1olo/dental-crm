import { createHash } from "node:crypto";
import {
	type CreateImplantInstallationInput,
	type ImplantBatchToothSpec,
	ImplantStabilityCalculator,
	type ResolvedImplantInstallationInput,
	createImplantInstallationSchema,
} from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { type SQL, and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import {
	clinicSettingsV2,
	implantCatalogItems,
	implantIsqMeasurements,
	patientImplantInstallations,
	patients,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { deductConsumables } from "./deductConsumables.js";
import { deductImplantScrewsBatch } from "./deductImplantScrew.js";
import {
	IMPLANT_BILLING_UNRESOLVED_MESSAGE,
	type ImplantBillingBatchEntry,
	type ImplantBillingSummary,
	linkBillingAndOdontogramBatch,
} from "./installationBillingAndOdontogram.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeBrandString(value: unknown): unknown {
	return typeof value === "string"
		? value.trim().toLowerCase().replace(/[\s-]+/g, "_")
		: value;
}

function collectCandidateTeeth(rawBody: Record<string, unknown>): number[] {
	const result: number[] = [];
	const pushTooth = (val: unknown) => {
		if (typeof val === "number" && !result.includes(val)) {
			result.push(val);
		}
	};
	if (Array.isArray(rawBody.teeth)) {
		for (const t of rawBody.teeth) pushTooth(t);
	}
	pushTooth(rawBody.toothNumberFdi);
	const rawSpecs = Array.isArray(rawBody.installations)
		? rawBody.installations
		: Array.isArray(rawBody.teethSpecs)
			? rawBody.teethSpecs
			: [];
	for (const item of rawSpecs) {
		if (isPlainObject(item)) {
			pushTooth(item.toothNumberFdi);
		}
	}
	return result;
}

function resolveSingleToothSpec(
	base: CreateImplantInstallationInput,
	toothNumberFdi: number,
	override?: ImplantBatchToothSpec,
): ResolvedImplantInstallationInput {
	const diameter = override?.implantDiameterMm ?? base.implantDiameterMm;
	const length = override?.implantLengthMm ?? base.implantLengthMm;
	const torque = override?.finalInsertionTorqueNcm ?? base.finalInsertionTorqueNcm;
	const implantBrand = (override?.implantBrand ?? base.implantBrand ?? "").trim();
	if (diameter === undefined || length === undefined || torque === undefined) {
		throw new Error("IMPLANT_SPEC_INCOMPLETE");
	}
	if (!implantBrand) {
		throw new Error("IMPLANT_BRAND_REQUIRED");
	}
	return {
		...base,
		toothNumberFdi,
		implantDiameterMm: diameter,
		implantLengthMm: length,
		finalInsertionTorqueNcm: torque,
		implantBrand,
		connectionType:
			override?.connectionType !== undefined
				? override.connectionType
				: base.connectionType,
		implantConnectionType:
			override?.implantConnectionType !== undefined
				? override.implantConnectionType
				: base.implantConnectionType,
		catalogItemId:
			override?.catalogItemId !== undefined
				? override.catalogItemId
				: base.catalogItemId,
		implantCatalogItemId:
			override?.implantCatalogItemId !== undefined
				? override.implantCatalogItemId
				: base.implantCatalogItemId,
		serviceCatalogItemId:
			override?.serviceCatalogItemId !== undefined
				? override.serviceCatalogItemId
				: base.serviceCatalogItemId,
		inventoryItemId:
			override?.inventoryItemId !== undefined
				? override.inventoryItemId
				: base.inventoryItemId,
		lotNumber:
			override?.lotNumber !== undefined
				? override.lotNumber
				: (base.lotNumber ?? null),
		serialNumber:
			override?.serialNumber !== undefined
				? override.serialNumber
				: (base.serialNumber ?? null),
		catalogArticle:
			override?.catalogArticle !== undefined
				? override.catalogArticle
				: base.catalogArticle,
		expirationDate:
			override?.expirationDate !== undefined
				? override.expirationDate
				: base.expirationDate,
		isGuidedSurgery: override?.isGuidedSurgery ?? base.isGuidedSurgery,
		guidedSleeveDiameterMm:
			override?.guidedSleeveDiameterMm !== undefined
				? override.guidedSleeveDiameterMm
				: base.guidedSleeveDiameterMm,
		guidedSleeveOffsetMm:
			override?.guidedSleeveOffsetMm !== undefined
				? override.guidedSleeveOffsetMm
				: base.guidedSleeveOffsetMm,
		surgicalGuideTemplateId:
			override?.surgicalGuideTemplateId !== undefined
				? override.surgicalGuideTemplateId
				: base.surgicalGuideTemplateId,
		boneDensityClass: override?.boneDensityClass ?? base.boneDensityClass,
		averageHounsfieldUnits:
			override?.averageHounsfieldUnits !== undefined
				? override.averageHounsfieldUnits
				: base.averageHounsfieldUnits,
		baselineIsqMesiodistal:
			override?.baselineIsqMesiodistal !== undefined
				? override.baselineIsqMesiodistal
				: base.baselineIsqMesiodistal,
		baselineIsqBuccolingual:
			override?.baselineIsqBuccolingual !== undefined
				? override.baselineIsqBuccolingual
				: base.baselineIsqBuccolingual,
		baselineIsqDistopalatal:
			override?.baselineIsqDistopalatal !== undefined
				? override.baselineIsqDistopalatal
				: base.baselineIsqDistopalatal,
		corticalTapUsed: override?.corticalTapUsed ?? base.corticalTapUsed,
		underdrillingUsed: override?.underdrillingUsed ?? base.underdrillingUsed,
		boneGraftMaterial:
			override?.boneGraftMaterial !== undefined
				? override.boneGraftMaterial
				: base.boneGraftMaterial,
		boneGraftItemId:
			override?.boneGraftItemId !== undefined
				? override.boneGraftItemId
				: base.boneGraftItemId,
		membraneUsed:
			override?.membraneUsed !== undefined
				? override.membraneUsed
				: base.membraneUsed,
		membraneItemId:
			override?.membraneItemId !== undefined
				? override.membraneItemId
				: base.membraneItemId,
		sutureMaterial:
			override?.sutureMaterial !== undefined
				? override.sutureMaterial
				: base.sutureMaterial,
		sutureItemId:
			override?.sutureItemId !== undefined
				? override.sutureItemId
				: base.sutureItemId,
		operationPriceRub:
			override?.operationPriceRub !== undefined
				? override.operationPriceRub
				: base.operationPriceRub,
		operationPriceKopecks:
			override?.operationPriceKopecks !== undefined
				? override.operationPriceKopecks
				: base.operationPriceKopecks,
		notes: override?.notes !== undefined ? override.notes : base.notes,
	};
}

function buildToothSpecsToProcess(
	input: CreateImplantInstallationInput,
	fallbackTeeth: number[],
): ResolvedImplantInstallationInput[] {
	const explicitSpecs = input.installations ?? input.teethSpecs;
	if (explicitSpecs && explicitSpecs.length > 0) {
		return explicitSpecs.map((spec) =>
			resolveSingleToothSpec(input, spec.toothNumberFdi, spec),
		);
	}
	const uniqueTeeth =
		fallbackTeeth.length > 0
			? fallbackTeeth
			: input.toothNumberFdi !== undefined
				? [input.toothNumberFdi]
				: [];
	return uniqueTeeth.map((toothNum) => resolveSingleToothSpec(input, toothNum));
}

export class ImplantInstallationHttpError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;
	readonly details?: unknown;

	constructor(statusCode: number, errorCode: string, message: string, details?: unknown) {
		super(message);
		this.name = "ImplantInstallationHttpError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
		if (details !== undefined) {
			this.details = details;
		}
	}
}

export async function upsertImplantWarrantyCertificatesInTx(
	tx: TenantDb,
	rows: Array<typeof warrantyCertificates.$inferInsert>,
): Promise<void> {
	if (rows.length === 0) return;
	// Дедуплицируем по certificateNumber внутри одного батча, чтобы ON CONFLICT DO UPDATE не падал с 21000.
	// Конфликт разных patientId внутри одного батча явно отклоняем 409, не перехватывая чужой паспорт.
	const dedupedByCertNum = new Map<string, typeof warrantyCertificates.$inferInsert>();
	for (const row of rows) {
		const existing = dedupedByCertNum.get(row.certificateNumber);
		if (existing && existing.patientId !== row.patientId) {
			throw new ImplantInstallationHttpError(
				409,
				"CertificateNumberConflict",
				"Гарантийный сертификат с таким номером уже зарегистрирован для другого пациента.",
			);
		}
		dedupedByCertNum.set(row.certificateNumber, row);
	}
	const dedupedWarranties = Array.from(dedupedByCertNum.values());
	for (const chunk of chunkBatchRows(dedupedWarranties)) {
		const upsertedRows = await tx
			.insert(warrantyCertificates)
			.values(chunk)
			.onConflictDoUpdate({
				target: [
					warrantyCertificates.organizationId,
					warrantyCertificates.certificateNumber,
				],
				set: {
					status: "active",
					itemsJson: sql`excluded.items_json`,
					warrantyMonths: sql`excluded.warranty_months`,
					serviceLifeMonths: sql`excluded.service_life_months`,
					expiresAt: sql`excluded.expires_at`,
					nextRecallDate: sql`excluded.next_recall_date`,
					integritySha256: sql`excluded.integrity_sha256`,
					updatedAt: sql`excluded.updated_at`,
				},
				setWhere: eq(warrantyCertificates.patientId, sql`excluded.patient_id`),
			})
			.returning({ id: warrantyCertificates.id });
		if (upsertedRows.length !== chunk.length) {
			throw new ImplantInstallationHttpError(
				409,
				"CertificateNumberConflict",
				"Гарантийный сертификат с таким номером уже зарегистрирован для другого пациента.",
			);
		}
	}
}

export function registerInstallationRoute(app: FastifyInstance) {
	const registerRoute = (path: string) => {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "clinical.write",
			authOptions: {
				requireStaffToken: true,
				permissionDeniedPermission: "clinical.implants.write",
			},
			idempotency: "required_header",
			onHandlerError: async (err, reply) => {
				if (err instanceof ImplantInstallationHttpError) {
					await reply.code(err.statusCode).send({
						error: err.errorCode,
						message: err.message,
						...(err.details !== undefined ? { details: err.details } : {}),
					});
					return true;
				}
				return false;
			},
			execute: async ({ tx, principal, organizationId: orgId, request, reply }) => {
				const evalAccess = evaluateClinicalAccess(principal.role ?? null, {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					reply.code(403);
					return {
						error: "PermissionDenied",
						permission: "clinical.implants.write",
						role: principal.role ?? null,
						message: `Отказ в записи протокола имплантации: ${evalAccess.reason}`,
					};
				}
				// Нормализация наименования бренда для устойчивости к пробелам и регистрам
				const rawBody: Record<string, unknown> = isPlainObject(request.body)
					? { ...request.body }
					: {};
				if (typeof rawBody.implantBrand === "string") {
					rawBody.implantBrand = normalizeBrandString(rawBody.implantBrand);
				}
				for (const key of ["installations", "teethSpecs"] as const) {
					const list = rawBody[key];
					if (Array.isArray(list)) {
						rawBody[key] = list.map((item) => {
							if (isPlainObject(item)) {
								const clone = { ...item };
								if (typeof clone.implantBrand === "string") {
									clone.implantBrand = normalizeBrandString(clone.implantBrand);
								}
								return clone;
							}
							return item;
						});
					}
				}

				// Поддержка множественной имплантации (All-on-4 / пакетная установка)
				const targetTeeth = collectCandidateTeeth(rawBody);

				// [SEV-1] Анатомический гейт: блокировка имплантации в молочные зубы (FDI 51–85)
				for (const toothNum of targetTeeth) {
					if (toothNum >= 51 && toothNum <= 85) {
						throw new ImplantInstallationHttpError(
							422,
							"DeciduousToothImplantForbidden",
							`Установка дентального имплантата в область молочного зуба (#${toothNum}) категорически запрещена анатомическим протоколом`,
						);
					}
				}

				const parsed = createImplantInstallationSchema.safeParse(rawBody);
				if (!parsed.success) {
					throw new ImplantInstallationHttpError(
						400,
						"ImplantInstallationValidationError",
						"Некорректные параметры протокола установки имплантата.",
						parsed.error.format(),
					);
				}
				const input = parsed.data;
				let specsToProcess: ResolvedImplantInstallationInput[];
				try {
					specsToProcess = buildToothSpecsToProcess(input, targetTeeth);
				} catch (specErr) {
					if (specErr instanceof Error && specErr.message === "IMPLANT_BRAND_REQUIRED") {
						throw new ImplantInstallationHttpError(
							400,
							"ImplantInstallationValidationError",
							"Укажите систему (бренд) имплантата (implantBrand).",
						);
					}
					throw specErr;
				}
				const firstSpec = specsToProcess[0];
				if (!firstSpec) {
					throw new ImplantInstallationHttpError(
						400,
						"ImplantInstallationValidationError",
						"Не указан ни один зуб для установки имплантата.",
					);
				}
				const teethToProcess = specsToProcess.map((s) => s.toothNumberFdi);
				const targetPatientId = input.patientId;
				const effectiveInput = firstSpec;

				const { isqMean, isqAnisotropyDelta } = ImplantStabilityCalculator.calculateMeanIsq(
					effectiveInput.baselineIsqMesiodistal,
					effectiveInput.baselineIsqBuccolingual,
					effectiveInput.baselineIsqDistopalatal,
				);
				const { protocol, decisionRationale } = ImplantStabilityCalculator.evaluateLoadingProtocol(
					isqMean,
					effectiveInput.finalInsertionTorqueNcm,
					0,
				);
				const isImmediateLoadingFeasible =
					(isqMean !== null ? isqMean >= 70 : false) &&
					effectiveInput.finalInsertionTorqueNcm >= 35 &&
					effectiveInput.finalInsertionTorqueNcm <= 55;

				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, targetPatientId), eq(patients.organizationId, orgId)))
					.orderBy(asc(patients.id))
					.for("no key update")
					.limit(1);

				if (!patient) {
					throw new ImplantInstallationHttpError(
						404,
						"PatientNotFound",
						"Пациент не найден в вашей клинике.",
					);
				}

				let existingVisitObjectiveStatus: string | null = null;
				if (input.visitId) {
					const [visitScope] = await tx
						.select({ id: visits.id, objectiveStatus: visits.objectiveStatus })
						.from(visits)
						.where(
							and(
								eq(visits.id, input.visitId),
								eq(visits.organizationId, orgId),
								eq(visits.patientId, targetPatientId),
							),
						)
						.limit(1);
					if (!visitScope) {
						throw new ImplantInstallationHttpError(
							404,
							"VisitNotFound",
							"Указанный приём не найден у этого пациента.",
						);
					}
					existingVisitObjectiveStatus = visitScope.objectiveStatus ?? null;
				}

				// Предзагрузка настройки гарантии и часового пояса клиники ОДИН РАЗ на всю операцию (вместо N запросов в цикле)
				const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
				const [warrantySettingRow] = await tx
					.select({ valueJson: clinicSettingsV2.valueJson })
					.from(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, orgId),
							eq(clinicSettingsV2.scopeType, "org"),
							eq(clinicSettingsV2.scopeId, orgId),
							eq(clinicSettingsV2.settingKey, "implantology.warranty"),
						),
					)
					.limit(1);
				const rawWarrantySetting: unknown = warrantySettingRow?.valueJson;
				const rawWarrantyMonths =
					rawWarrantySetting && typeof rawWarrantySetting === "object"
						? Number(Reflect.get(rawWarrantySetting, "warrantyMonths"))
						: Number.NaN;
				const warrantyMonthsValue =
					Number.isFinite(rawWarrantyMonths) && rawWarrantyMonths > 0
						? Math.round(rawWarrantyMonths)
						: 120;
				const rawServiceLifeMonths =
					rawWarrantySetting && typeof rawWarrantySetting === "object"
						? Number(Reflect.get(rawWarrantySetting, "serviceLifeMonths"))
						: Number.NaN;
				const serviceLifeMonthsValue =
					Number.isFinite(rawServiceLifeMonths) && rawServiceLifeMonths > 0
						? Math.round(rawServiceLifeMonths)
						: 240;

				// Предзагрузка каталога имплантатов ОДНИМ запросом (вместо 2N запросов в цикле)
				const catalogCandidateIds = Array.from(
					new Set(
						specsToProcess
							.map((s) => s.implantCatalogItemId ?? s.catalogItemId)
							.filter((id): id is string => Boolean(id)),
					),
				);
				const candidateBrands = Array.from(
					new Set(
						specsToProcess
							.map((s) => s.implantBrand)
							.filter((b): b is string => Boolean(b)),
					),
				);
				const catalogOrConditions: SQL[] = [];
				if (catalogCandidateIds.length > 0) {
					catalogOrConditions.push(inArray(implantCatalogItems.id, catalogCandidateIds));
				}
				if (candidateBrands.length > 0) {
					catalogOrConditions.push(inArray(implantCatalogItems.brand, candidateBrands));
				}
				const preloadedCatalogRows =
					catalogOrConditions.length > 0
						? await tx
								.select({
									id: implantCatalogItems.id,
									brand: implantCatalogItems.brand,
									bodyDiameterMm: implantCatalogItems.bodyDiameterMm,
									lengthMm: implantCatalogItems.lengthMm,
								})
								.from(implantCatalogItems)
								.where(
									and(
										eq(implantCatalogItems.organizationId, orgId),
										or(...catalogOrConditions),
									),
								)
						: [];
				const catalogByIdMap = new Map<string, string>();
				const catalogBySpecKey = new Map<string, string>();
				for (const row of preloadedCatalogRows) {
					catalogByIdMap.set(row.id, row.id);
					const specKey = `${row.brand}|${row.bodyDiameterMm}|${row.lengthMm}`;
					if (!catalogBySpecKey.has(specKey)) {
						catalogBySpecKey.set(specKey, row.id);
					}
				}

				const explicitSpecs = input.installations ?? input.teethSpecs;
				const allDeductions: unknown[] = [];
				let primaryFinancials: ImplantBillingSummary | null = null;
				let firstInventoryDeduction: unknown = null;

				interface PreparedImplantEntry {
					currentItemInput: ResolvedImplantInstallationInput;
					toothIsqMean: number | null;
					toothIsqDelta: number | null;
					toothStabilityStatus: string;
					toothDecisionRationale: string;
					toothImmediateLoadingFeasible: boolean;
					deductionSummary: {
						transactionId: string;
						itemId: string;
						itemName: string;
						previousStock: number;
						newStock: number;
						unitCostRub: string;
						unitCostKopecks: string;
						isOverdraft: boolean;
					};
					itemDeductions: unknown[];
					financials: ImplantBillingSummary;
					installationRow: typeof patientImplantInstallations.$inferInsert;
				}

				// Пакетное списание имплантатов (группировка по SKU, единый ORDER BY id ASC FOR UPDATE, общий clinicTz)
				const screwResults = await deductImplantScrewsBatch(
					tx,
					orgId,
					principal.userId ?? null,
					specsToProcess,
					{ clinicTz },
				);

				interface StagedImplantEntry {
					currentItemInput: ResolvedImplantInstallationInput;
					toothNum: number;
					toothIsqMean: number | null;
					toothIsqDelta: number | null;
					toothProtocol: string;
					toothStabilityStatus: string;
					toothDecisionRationale: string;
					toothImmediateLoadingFeasible: boolean;
					screw: (typeof screwResults)[number];
					consumablesCostTotalKopecksBigInt: bigint;
					itemDeductions: unknown[];
				}
				const stagedEntries: StagedImplantEntry[] = [];
				const billingEntries: ImplantBillingBatchEntry[] = [];

				for (let specIdx = 0; specIdx < specsToProcess.length; specIdx++) {
					const specItem = specsToProcess[specIdx];
					const screw = screwResults[specIdx];
					if (!specItem || !screw) continue;
					const toothOverride = explicitSpecs?.[specIdx];
					const toothNum = specItem.toothNumberFdi;
					// Операционные расходники (графт/мембрана/шов) списываем ОДИН РАЗ на операцию, а не N раз в пакете (если не указан персональный оверрайд на зуб)
					const consumableInput: ResolvedImplantInstallationInput =
						specIdx === 0
							? specItem
							: {
									...specItem,
									boneGraftMaterial:
										toothOverride?.boneGraftMaterial !== undefined ? toothOverride.boneGraftMaterial : null,
									boneGraftItemId:
										toothOverride?.boneGraftItemId !== undefined ? toothOverride.boneGraftItemId : null,
									membraneUsed:
										toothOverride?.membraneUsed !== undefined ? toothOverride.membraneUsed : null,
									membraneItemId:
										toothOverride?.membraneItemId !== undefined ? toothOverride.membraneItemId : null,
									sutureMaterial:
										toothOverride?.sutureMaterial !== undefined ? toothOverride.sutureMaterial : null,
									sutureItemId:
										toothOverride?.sutureItemId !== undefined ? toothOverride.sutureItemId : null,
								};

					const currentItemInput: ResolvedImplantInstallationInput = {
						...specItem,
						...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
					};
					const toothStability = ImplantStabilityCalculator.calculateMeanIsq(
						currentItemInput.baselineIsqMesiodistal,
						currentItemInput.baselineIsqBuccolingual,
						currentItemInput.baselineIsqDistopalatal,
					);
					const toothIsqMean = toothStability.isqMean;
					const toothIsqDelta = toothStability.isqAnisotropyDelta;
					const toothEval = ImplantStabilityCalculator.evaluateLoadingProtocol(
						toothIsqMean,
						currentItemInput.finalInsertionTorqueNcm,
						0,
					);
					const toothProtocol = toothEval.protocol;
					const toothStabilityStatus = toothEval.status;
					const toothDecisionRationale = toothEval.decisionRationale;
					const toothImmediateLoadingFeasible =
						(toothIsqMean !== null ? toothIsqMean >= 70 : false) &&
						currentItemInput.finalInsertionTorqueNcm >= 35 &&
						currentItemInput.finalInsertionTorqueNcm <= 55;

					const hasAnyConsumable = Boolean(
						consumableInput.boneGraftMaterial ||
							consumableInput.boneGraftItemId ||
							consumableInput.membraneUsed ||
							consumableInput.membraneItemId ||
							consumableInput.sutureMaterial ||
							consumableInput.sutureItemId,
					);
					const { deductedMaterials, consumablesCostTotalKopecksBigInt } = hasAnyConsumable
						? await deductConsumables(tx, orgId, principal.userId ?? null, consumableInput, {
								clinicTz,
							})
						: { deductedMaterials: [], consumablesCostTotalKopecksBigInt: 0n };
					const itemDeductions = [
						{
							name: screw.invItem.name,
							lotNumber: screw.effectiveLotNumber,
							unitCostRub: screw.implantUnitCostRub,
							unitCostKopecks: screw.implantUnitCostKopecks,
							quantity: 1,
							isOverdraft: screw.isOverdraft,
						},
						...deductedMaterials,
					];
					allDeductions.push(...itemDeductions);

					stagedEntries.push({
						currentItemInput,
						toothNum,
						toothIsqMean,
						toothIsqDelta,
						toothProtocol,
						toothStabilityStatus,
						toothDecisionRationale,
						toothImmediateLoadingFeasible,
						screw,
						consumablesCostTotalKopecksBigInt,
						itemDeductions,
					});
					billingEntries.push({
						input: currentItemInput,
						implantCost: screw.implantUnitCostKopecksBigInt,
						consumablesCost: consumablesCostTotalKopecksBigInt,
						effectiveLot: screw.effectiveLotNumber,
						isqMean: toothIsqMean,
						protocol: toothProtocol,
					});
				}

				// Пакетная линковка биллинга и одонтограммы (единые advisory locks, прайс, счета, дубль-чек и зубы)
				const billingSummaries = await linkBillingAndOdontogramBatch(
					tx,
					orgId,
					billingEntries,
					principal.userId ?? null,
					{ shareNewInvoiceAcrossBatch: true },
				);

				const preparedEntries: PreparedImplantEntry[] = [];
				for (let idx = 0; idx < stagedEntries.length; idx++) {
					const staged = stagedEntries[idx];
					const financials = billingSummaries[idx];
					if (!staged || !financials) continue;
					const {
						currentItemInput,
						toothNum,
						toothIsqMean,
						toothIsqDelta,
						toothProtocol,
						toothStabilityStatus,
						toothDecisionRationale,
						toothImmediateLoadingFeasible,
						screw,
						itemDeductions,
					} = staged;

					if (!primaryFinancials) {
						primaryFinancials = financials;
					}

					const implantCatalogCandidateId =
						currentItemInput.implantCatalogItemId ?? currentItemInput.catalogItemId;
					const resolvedImplantCatalogItemId =
						(implantCatalogCandidateId ? catalogByIdMap.get(implantCatalogCandidateId) : undefined) ??
						catalogBySpecKey.get(
							`${currentItemInput.implantBrand}|${String(currentItemInput.implantDiameterMm)}|${String(currentItemInput.implantLengthMm)}`,
						) ??
						null;

					const deductionSummary = {
						transactionId: screw.implantTx?.id ?? "",
						itemId: screw.invItem.id,
						itemName: screw.invItem.name,
						previousStock: screw.currentStock,
						newStock: screw.newStock,
						unitCostRub: String(screw.implantUnitCostRub),
						unitCostKopecks: screw.implantUnitCostKopecks,
						isOverdraft: screw.isOverdraft,
					};
					if (!firstInventoryDeduction) firstInventoryDeduction = deductionSummary;

					preparedEntries.push({
						currentItemInput,
						toothIsqMean,
						toothIsqDelta,
						toothStabilityStatus,
						toothDecisionRationale,
						toothImmediateLoadingFeasible,
						deductionSummary,
						itemDeductions,
						financials,
						installationRow: {
							organizationId: orgId,
							patientId: currentItemInput.patientId,
							surgeonDoctorId: principal.userId ?? null,
							visitId: currentItemInput.visitId ?? null,
							catalogItemId: resolvedImplantCatalogItemId,
							toothNumberFdi: toothNum,
							implantBrand: currentItemInput.implantBrand,
							implantDiameterMm: String(currentItemInput.implantDiameterMm),
							implantLengthMm: String(currentItemInput.implantLengthMm),
							lotNumber: screw.effectiveLotNumber,
							serialNumber: screw.effectiveSerialNumber,
							catalogArticle: screw.invItem.sku ?? currentItemInput.catalogArticle ?? null,
							expirationDate: screw.invItem.expirationDate ?? currentItemInput.expirationDate ?? null,
							connectionType:
								currentItemInput.connectionType ??
								currentItemInput.implantConnectionType ??
								null,
							boneDensityClass: currentItemInput.boneDensityClass ?? null,
							averageHounsfieldUnits: currentItemInput.averageHounsfieldUnits
								? String(currentItemInput.averageHounsfieldUnits)
								: null,
							finalInsertionTorqueNcm: String(currentItemInput.finalInsertionTorqueNcm),
							baselineIsq: toothIsqMean !== null ? Math.round(toothIsqMean) : null,
							initialProtocol: toothProtocol,
							corticalTapUsed: currentItemInput.corticalTapUsed,
							underdrillingUsed: currentItemInput.underdrillingUsed,
							boneGraftMaterial: currentItemInput.boneGraftMaterial ?? null,
							membraneUsed: currentItemInput.membraneUsed ?? null,
							isGuidedSurgery: Boolean(currentItemInput.isGuidedSurgery),
							guidedSleeveDiameterMm:
								currentItemInput.guidedSleeveDiameterMm != null
									? String(currentItemInput.guidedSleeveDiameterMm)
									: null,
							guidedSleeveOffsetMm:
								currentItemInput.guidedSleeveOffsetMm != null
									? String(currentItemInput.guidedSleeveOffsetMm)
									: null,
							surgicalGuideTemplateId: currentItemInput.surgicalGuideTemplateId ?? null,
							torqueCurveSamplesJson: JSON.stringify(currentItemInput.torqueCurveSamples || []),
							financialsJsonb: {
								financials,
								deductedMaterials: itemDeductions,
								isImmediateLoadingFeasible: toothImmediateLoadingFeasible,
							},
							notes: currentItemInput.notes ?? null,
						},
					});
				}

				// Пакетная вставка установок имплантатов, замеров ISQ и гарантийных паспортов (3N -> 3 SQL round-trips!)
				const insertedInstallations: Array<typeof patientImplantInstallations.$inferSelect> = [];
				for (const chunk of chunkBatchRows(preparedEntries)) {
					const rows = await tx
						.insert(patientImplantInstallations)
						.values(chunk.map((e) => e.installationRow))
						.returning();
					insertedInstallations.push(...rows);
				}

				if (insertedInstallations.length !== preparedEntries.length) {
					throw new Error("Не удалось сохранить протокол установки имплантата.");
				}

				const firstInstallationRecord: typeof patientImplantInstallations.$inferSelect | null =
					insertedInstallations[0] ?? null;
				const isqRowsToInsert: Array<typeof implantIsqMeasurements.$inferInsert> = [];
				const warrantyRowsToInsert: Array<typeof warrantyCertificates.$inferInsert> = [];
				const installationResults: unknown[] = [];
				const nowWarranty = new Date();

				for (let idx = 0; idx < preparedEntries.length; idx++) {
					const entry = preparedEntries[idx];
					const installation = insertedInstallations[idx];
					if (!entry || !installation) continue;

					const { currentItemInput, toothIsqMean, toothIsqDelta } = entry;
					if (
						currentItemInput.baselineIsqMesiodistal != null &&
						currentItemInput.baselineIsqBuccolingual != null &&
						toothIsqMean != null
					) {
						isqRowsToInsert.push({
							organizationId: orgId,
							installationId: installation.id,
							measuredByDoctorId: principal.userId ?? null,
							visitId: currentItemInput.visitId ?? null,
							daysPostOp: 0,
							isqMesiodistal: currentItemInput.baselineIsqMesiodistal,
							isqBuccolingual: currentItemInput.baselineIsqBuccolingual,
							isqDistopalatal: currentItemInput.baselineIsqDistopalatal ?? null,
							isqMean: String(toothIsqMean),
							isqAnisotropyDelta: toothIsqDelta ?? 0,
							stabilityStatus: entry.toothStabilityStatus,
							recommendedLoadingDecision: entry.toothDecisionRationale,
							isBiologicalDipDetected: false,
						});
					}

					const canonicalPassportId = `IMP-PASSPORT-${installation.toothNumberFdi}-${installation.id.slice(0, 8).toUpperCase()}`;
					const expDate = addCalendarMonthsInClinicTz(
						installation.installedAt,
						warrantyMonthsValue,
						clinicTz,
					);
					const recallDate = addCalendarMonthsInClinicTz(
						installation.installedAt,
						6,
						clinicTz,
					);
					const integritySha256 = createHash("sha256")
						.update(
							JSON.stringify({
								orgId,
								patientId: installation.patientId,
								canonicalPassportId,
								brand: installation.implantBrand,
								lot: installation.lotNumber,
								sn: installation.serialNumber,
								installedAt: installation.installedAt,
							}),
						)
						.digest("hex");

					const implantItemsPayload = [
						{
							toothNumber: String(installation.toothNumberFdi),
							clinicalWorkTitle: `Дентальный имплантат ${installation.implantBrand} Ø${installation.implantDiameterMm}×${installation.implantLengthMm} мм`,
							materialName: `Медицинский титан (${installation.implantBrand})`,
							manufacturer: installation.implantBrand,
							vitaShade: "—",
							lotNumber: installation.lotNumber?.trim() || null,
							serviceCode804n: "A16.07.054",
						},
					];

					warrantyRowsToInsert.push({
						organizationId: orgId,
						patientId: installation.patientId,
						visitId: installation.visitId || null,
						certificateNumber: canonicalPassportId,
						status: "active",
						itemsJson: implantItemsPayload,
						warrantyMonths: warrantyMonthsValue,
						serviceLifeMonths: serviceLifeMonthsValue,
						issuedAt: installation.installedAt,
						expiresAt: expDate,
						nextRecallDate: recallDate,
						integritySha256,
						notes: `Гарантийный паспорт имплантата ${canonicalPassportId} (${installation.implantBrand} #${installation.toothNumberFdi}).`,
						createdAt: nowWarranty,
						updatedAt: nowWarranty,
					});

					installationResults.push({
						...installation,
						inventoryDeduction: entry.deductionSummary,
						deductedMaterials: entry.itemDeductions,
						financials: entry.financials,
						isImmediateLoadingFeasible: entry.toothImmediateLoadingFeasible,
					});
				}

				if (isqRowsToInsert.length > 0) {
					for (const chunk of chunkBatchRows(isqRowsToInsert)) {
						await tx.insert(implantIsqMeasurements).values(chunk);
					}
				}

				await upsertImplantWarrantyCertificatesInTx(tx, warrantyRowsToInsert);

			// Трансляция протокола SOAP в медицинскую карту приёма EMR (Мандат 8wy)
			// Досье S07-D6: без явного visitId протокол операции НЕ дописывается
			// к произвольному «последнему визиту» (может быть чужим/закрытым/давним
			// приёмом) — SOAP остаётся только в протоколе установки.
			let targetVisitId = effectiveInput.visitId ?? null;

			if (targetVisitId) {
				const existingObj = existingVisitObjectiveStatus || "";
				const teethLabel = teethToProcess.join(", #");
				const soapNote =
					effectiveInput.notes ||
					`[ПРОТОКОЛ ИМПЛАНТАЦИИ: Зубы FDI #${teethLabel}]\nУстановлено имплантатов: ${teethToProcess.length} шт. Бренд: ${effectiveInput.implantBrand} Ø${effectiveInput.implantDiameterMm}×${effectiveInput.implantLengthMm} мм. Торк: ${effectiveInput.finalInsertionTorqueNcm} Н·см${isqMean !== null ? `, ISQ: ${Math.round(isqMean)}` : ""}. Протокол: ${protocol}.`;
				const updatedObj = existingObj ? `${existingObj}\n\n${soapNote}` : soapNote;
				await tx
					.update(visits)
					.set({ objectiveStatus: updatedObj, updatedAt: new Date() })
					.where(
						and(
							eq(visits.id, targetVisitId),
							eq(visits.organizationId, orgId),
							eq(visits.patientId, targetPatientId),
						),
					);
			}

			const primaryInstallation = installationResults[0] ?? firstInstallationRecord;
			const billingUnresolved = preparedEntries.some((e) => e.financials.billingUnresolved);
			const invoiceCreated = preparedEntries.some((e) => e.financials.invoiceCreated);
			const unresolvedTeeth = preparedEntries
				.filter((e) => e.financials.billingUnresolved)
				.map((e) => e.currentItemInput.toothNumberFdi);
			const responsePayload: Record<string, unknown> = {
				success: true,
				count: installationResults.length,
				installation: primaryInstallation,
				installations: installationResults,
				inventoryDeduction: firstInventoryDeduction,
				inventoryDeductions: allDeductions,
				financials: primaryFinancials,
				billingUnresolved,
				invoiceCreated,
				...(unresolvedTeeth.length > 0 ? { unresolvedTeeth } : {}),
				...(billingUnresolved ? { messageRu: IMPLANT_BILLING_UNRESOLVED_MESSAGE } : {}),
				isImmediateLoadingFeasible,
				evaluatedProtocol: protocol,
				decisionRationale,
			};

			onTenantTxCommit(() => {
				if (targetVisitId) {
					void enqueueVisitUnitMarginRecompute(
						orgId,
						targetVisitId,
						`implant_installed:${firstInstallationRecord?.id ?? ""}`,
					);
				}
				wsBroker.broadcastToOrganization(orgId, {
					type: "UPDATE_IMPLANT_RECORD",
					payload: {
						patientId: effectiveInput.patientId,
						toothNumberFdi: effectiveInput.toothNumberFdi,
						teeth: teethToProcess,
						installationId: firstInstallationRecord?.id ?? "",
						inventoryDeduction: firstInventoryDeduction,
						financials: primaryFinancials,
					},
				});
			});

				reply.code(201);
				return responsePayload;
			},
		});
	};

	registerRoute("/api/clinical/implants/installations");
	registerRoute("/api/clinical/implants/installations/batch");
}
