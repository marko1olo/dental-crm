/**
 * inventoryDeductionRunner.ts — Layer 1: High-Cost Surgical Inventory & Financial Audit Trail.
 *
 * Reconciles completed surgical acts, installed implants (Straumann, Osstem, Nobel, etc.),
 * bone grafts, and barrier membranes with warehouse stock movements (`inventory_transactions`).
 * Detects missing write-offs, SKU/brand discrepancies (пересорт), and unrecorded biomaterials.
 */

import { kopecksToRubles } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { forEachActiveOrganization } from "../../../db/tenantIterator.js";
import {
	clinics,
	inventoryItems,
	inventoryTransactions,
	patientImplantInstallations,
	patients,
	serviceCatalogItems as services,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import {
	DISCREPANCY_TYPE_RU_MAP,
	type ExpensiveMaterialsInventoryAuditOptions,
	type InventoryReconciliationAlertItem,
	type SurgicalActInput,
	type WarehouseTransactionInput,
} from "./types.js";
import { sanpinLogger } from "./logger.js";

/**
 * Normalizes item/brand string for case-insensitive matching.
 */
export function normalizeText(text: string | null | undefined): string {
	return (text ?? "").trim().toLowerCase();
}

/**
 * Formats a visit/shift instant as `DD.MM.YYYY` strictly in the clinic's IANA timezone,
 * falling back to `DEFAULT_CLINIC_TIMEZONE` when missing or invalid.
 */
export function formatShiftDateInClinicTz(
	instant: Date,
	ianaTz: string = DEFAULT_CLINIC_TIMEZONE,
): string {
	const trimmed = typeof ianaTz === "string" ? ianaTz.trim() : "";
	const safeTz = isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
	return formatInClinicTz(instant, safeTz, "DD.MM.YYYY");
}

const IMPLANT_BRAND_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
	[/(?<![\p{L}\p{N}])(?:straumann|штрауманн?|blx|slactive)(?![\p{L}\p{N}])/iu, "straumann"],
	[/(?<![\p{L}\p{N}])(?:osstem|осстем|ts\s*iii)(?![\p{L}\p{N}])/iu, "osstem"],
	[/(?<![\p{L}\p{N}])(?:nobel|нобель)(?![\p{L}\p{N}])/iu, "nobel"],
	[/(?<![\p{L}\p{N}])(?:hiossen|хиоссен)(?![\p{L}\p{N}])/iu, "hiossen"],
	[/(?<![\p{L}\p{N}])(?:dentium|дентиум|superline)(?![\p{L}\p{N}])/iu, "dentium"],
	[/(?<![\p{L}\p{N}])(?:astra|астра)(?![\p{L}\p{N}])/iu, "astra_tech"],
	[/(?<![\p{L}\p{N}])(?:ankylos|анкилоз)(?![\p{L}\p{N}])/iu, "ankylos"],
	[/(?<![\p{L}\p{N}])(?:megagen|мегаджен|anyridge)(?![\p{L}\p{N}])/iu, "megagen"],
	[/(?<![\p{L}\p{N}])(?:neodent|неодент)(?![\p{L}\p{N}])/iu, "neodent"],
];

const IMPLANT_CONTEXT_RE = /имплант|implant/iu;
const NOBEL_SERIES_RE = /(?<![\p{L}\p{N}])(?:replace|active)(?![\p{L}\p{N}])/iu;

/**
 * Extracts recognized implant brand from text with Unicode word boundaries or returns null.
 */
export function extractRecognizedBrand(text: string): string | null {
	const lower = normalizeText(text);
	if (!lower) return null;
	for (const [pattern, brand] of IMPLANT_BRAND_PATTERNS) {
		if (pattern.test(lower)) {
			return brand;
		}
	}
	if (IMPLANT_CONTEXT_RE.test(lower) && NOBEL_SERIES_RE.test(lower)) {
		return "nobel";
	}
	return null;
}

function resolvePrimaryUnitCostRub(
	unitCostKopecks: bigint | number | null | undefined,
	legacyUnitCostRub: number | string | null | undefined,
): number | null {
	const kop = unitCostKopecks != null ? Number(unitCostKopecks) : null;
	const legacyRub = legacyUnitCostRub != null ? Number(legacyUnitCostRub) : null;
	if (kop !== null && Number.isFinite(kop) && (kop !== 0 || legacyRub === null || !Number.isFinite(legacyRub) || legacyRub === 0)) {
		return kopecksToRubles(kop);
	}
	return legacyRub !== null && Number.isFinite(legacyRub) ? legacyRub : null;
}

function resolvePrimaryItemPriceRub(
	priceKopecks: bigint | number | null | undefined,
	legacyPriceRub: number | string | null | undefined,
	fallbackRub: number,
): number {
	const kop = priceKopecks != null ? Number(priceKopecks) : 0;
	if (Number.isFinite(kop) && kop > 0) {
		return kopecksToRubles(kop);
	}
	const legacyRub = legacyPriceRub != null ? Number(legacyPriceRub) : 0;
	return Number.isFinite(legacyRub) && legacyRub > 0 ? legacyRub : fallbackRub;
}

interface NormalizedWarehouseFields {
	readonly normName: string;
	readonly normSku: string;
	readonly normNotes: string;
}

const BONE_GRAFT_SYNONYMS: readonly string[] = [
	"графт",
	"костн",
	"остеоматериал",
	"остеопласт",
	"ксенографт",
	"аллографт",
	"костнозамещ",
	"bone graft",
];

function extractMaterialMatchTokens(materialText: string | null | undefined): string[] {
	const norm = normalizeText(materialText);
	if (!norm) return [];
	return norm
		.split(/[^\p{L}\p{N}-]+/u)
		.map((token) => token.trim())
		.filter((token) => token.length >= 4 && !/^\d+[a-zа-яё]*$/u.test(token));
}

interface WarehouseTxIndex {
	readonly anyImplantTxCount: number;
	readonly anyImplantWrittenOffNames: string;
	readonly anyImplantNameTxCount: number;
	readonly anyImplantNameWrittenOffNames: string;
	readonly hasBoneGraftTx: boolean;
	readonly hasMatchingBrand: (installedBrand: string) => boolean;
	readonly hasMatchingBoneGraft: (materialName: string | null | undefined) => boolean;
	readonly hasImplantNameBrand: (recognizedBrand: string) => boolean;
}

function indexTrigrams(index: Map<string, number[]>, text: string, entryIdx: number): void {
	for (let i = 0; i <= text.length - 3; i++) {
		const tri = text.slice(i, i + 3);
		const bucket = index.get(tri);
		if (!bucket) {
			index.set(tri, [entryIdx]);
		} else if (bucket[bucket.length - 1] !== entryIdx) {
			bucket.push(entryIdx);
		}
	}
}

function buildWarehouseTxIndex(warehouseTx: readonly WarehouseTransactionInput[]): WarehouseTxIndex {
	const fields: NormalizedWarehouseFields[] = [];
	const allFieldsByTrigram = new Map<string, number[]>();
	const implantNormNames: string[] = [];
	const implantNameByTrigram = new Map<string, number[]>();
	const anyImplantNames: string[] = [];
	const anyImplantNameRawNames: Array<string | null | undefined> = [];
	let hasBoneGraftTx = false;

	for (let i = 0; i < warehouseTx.length; i++) {
		const t = warehouseTx[i];
		if (!t) continue;
		const normName = normalizeText(t.itemName);
		const normSku = normalizeText(t.sku);
		const normNotes = normalizeText(t.notes);
		const normCategory = t.category ? normalizeText(t.category) : "";

		const fieldIdx = fields.length;
		fields.push({ normName, normSku, normNotes });
		indexTrigrams(allFieldsByTrigram, normName, fieldIdx);
		indexTrigrams(allFieldsByTrigram, normSku, fieldIdx);
		indexTrigrams(allFieldsByTrigram, normNotes, fieldIdx);

		const isImplantName = normName.includes("имплант") || normName.includes("implant");
		const isImplantCat = normCategory.includes("имплант");
		if (isImplantName) {
			const impIdx = implantNormNames.length;
			implantNormNames.push(normName);
			indexTrigrams(implantNameByTrigram, normName, impIdx);
			anyImplantNameRawNames.push(t.itemName);
		}
		if (isImplantName || isImplantCat) {
			anyImplantNames.push(t.itemName || "Другой артикул");
		}
		if (
			!hasBoneGraftTx &&
			(BONE_GRAFT_SYNONYMS.some((syn) => normName.includes(syn)) ||
				normCategory.includes("костн") ||
				normCategory.includes("остео"))
		) {
			hasBoneGraftTx = true;
		}
	}

	const brandMatchCache = new Map<string, boolean>();
	const implantNameBrandCache = new Map<string, boolean>();

	const hasMatchingBoneGraft = (materialName: string | null | undefined): boolean => {
		if (hasBoneGraftTx) return true;
		const tokens = extractMaterialMatchTokens(materialName);
		if (tokens.length === 0) return false;
		return fields.some((row) =>
			tokens.some(
				(tok) =>
					row.normName.includes(tok) ||
					row.normSku.includes(tok) ||
					row.normNotes.includes(tok),
			),
		);
	};

	const hasMatchingBrand = (installedBrand: string): boolean => {
		if (!installedBrand) {
			return implantNormNames.length > 0;
		}
		const cached = brandMatchCache.get(installedBrand);
		if (cached !== undefined) return cached;

		let matched = false;
		if (installedBrand.length >= 3) {
			const candidates = allFieldsByTrigram.get(installedBrand.slice(0, 3));
			if (candidates) {
				for (const idx of candidates) {
					const row = fields[idx];
					if (
						row &&
						(row.normName.includes(installedBrand) ||
							row.normSku.includes(installedBrand) ||
							row.normNotes.includes(installedBrand))
					) {
						matched = true;
						break;
					}
				}
			}
		} else {
			for (const row of fields) {
				if (
					row.normName.includes(installedBrand) ||
					row.normSku.includes(installedBrand) ||
					row.normNotes.includes(installedBrand)
				) {
					matched = true;
					break;
				}
			}
		}
		brandMatchCache.set(installedBrand, matched);
		return matched;
	};

	const hasImplantNameBrand = (recognizedBrand: string): boolean => {
		const cached = implantNameBrandCache.get(recognizedBrand);
		if (cached !== undefined) return cached;

		let matched = false;
		if (recognizedBrand.length >= 3) {
			const candidates = implantNameByTrigram.get(recognizedBrand.slice(0, 3));
			if (candidates) {
				for (const idx of candidates) {
					const name = implantNormNames[idx];
					if (name && name.includes(recognizedBrand)) {
						matched = true;
						break;
					}
				}
			}
		} else {
			for (const name of implantNormNames) {
				if (name.includes(recognizedBrand)) {
					matched = true;
					break;
				}
			}
		}
		implantNameBrandCache.set(recognizedBrand, matched);
		return matched;
	};

	return {
		anyImplantTxCount: anyImplantNames.length,
		anyImplantWrittenOffNames: anyImplantNames.join(", "),
		anyImplantNameTxCount: anyImplantNameRawNames.length,
		anyImplantNameWrittenOffNames: anyImplantNameRawNames.join(", "),
		hasBoneGraftTx,
		hasMatchingBrand,
		hasMatchingBoneGraft,
		hasImplantNameBrand,
	};
}

/**
 * Reconciles a single surgical act against warehouse stock movement transactions.
 * Pure evaluation function for deterministic unit testing.
 */
export function reconcileSurgicalActWithInventory(
	act: SurgicalActInput,
	warehouseTx: WarehouseTransactionInput[],
): InventoryReconciliationAlertItem[] {
	const alerts: InventoryReconciliationAlertItem[] = [];
	const implantInstalls = act.implantInstallations ?? [];
	const billedItems = act.billedItems ?? [];

	const warehouseRecorded = warehouseTx.map((t) => ({
		transactionId: t.id,
		itemId: t.itemId ?? null,
		itemName: t.itemName || t.notes || "ТМЦ со склада",
		quantityDeducted: Math.abs(Number(t.quantityChanged ?? t.qty ?? 0)),
		unitCostRub: resolvePrimaryUnitCostRub(t.unitCostKopecks, t.unitCostRub),
	}));

	const txIndex = buildWarehouseTxIndex(warehouseTx);

	// 1. Cross-reference clinical implant installations
	for (const install of implantInstalls) {
		const doctorName = act.doctorName?.trim() || "";
		const doctorSuffix = doctorName ? `, хирург: ${doctorName}` : "";
		const installedBrand = normalizeText(install.implantBrand);
		const brandTitle = install.implantBrand || "Дентальный имплантат";

		const hasMatchingTx = txIndex.hasMatchingBrand(installedBrand);

		if (warehouseTx.length === 0 || txIndex.anyImplantTxCount === 0) {
			// CASE A: Missing write-off entirely
			alerts.push({
				id: `inv_recon_missing_${act.visitId}_${install.id}`,
				organizationId: act.organizationId,
				visitId: act.visitId,
				patientId: act.patientId,
				patientFullName: act.patientFullName,
				doctorId: act.doctorId ?? null,
				doctorName,
				shiftDate: act.shiftDate,
				discrepancyType: "missing_writeoff",
				discrepancyTypeRu: DISCREPANCY_TYPE_RU_MAP.missing_writeoff,
				severity: "CRITICAL",
				billedOrInstalled: {
					itemName: `Установка имплантата ${brandTitle} (зуб ${install.toothNumberFdi})`,
					brand: install.implantBrand,
					sku: null,
					quantity: 1,
					estimatedPriceRub: 0,
					lotNumber: install.lotNumber ?? null,
					toothNumberFdi: install.toothNumberFdi,
				},
				warehouseRecorded,
				message: `РАСХОЖДЕНИЕ СКЛАДА: По клиническому акту проведена операция «Установка имплантата ${brandTitle}» (зуб FDI ${install.toothNumberFdi}, пациент: ${act.patientFullName}${doctorSuffix}), однако в складском журнале списание имплантата НЕ зафиксировано!`,
				suggestedAction: {
					actionId: "investigate_inventory_trail",
					title: "Поднять аудит-трейл расхода ТМЦ",
					payload: {
						visitId: act.visitId,
						patientId: act.patientId,
						patientFullName: act.patientFullName,
						doctorName,
						discrepancyType: "missing_writeoff",
						billedItemName: `Имплантат ${brandTitle}`,
						billedBrand: install.implantBrand,
						warehouseTransactionsCount: warehouseRecorded.length,
						auditRecommendation:
							"Проверить списание по серийному номеру или партии на складе и оформить акт расхода материалов",
					},
				},
			});
		} else if (!hasMatchingTx && txIndex.anyImplantTxCount > 0) {
			// CASE B: Brand / SKU Mismatch
			const writtenOffNames = txIndex.anyImplantWrittenOffNames;
			alerts.push({
				id: `inv_recon_sku_mismatch_${act.visitId}_${install.id}`,
				organizationId: act.organizationId,
				visitId: act.visitId,
				patientId: act.patientId,
				patientFullName: act.patientFullName,
				doctorId: act.doctorId ?? null,
				doctorName,
				shiftDate: act.shiftDate,
				discrepancyType: "sku_mismatch",
				discrepancyTypeRu: DISCREPANCY_TYPE_RU_MAP.sku_mismatch,
				severity: "CRITICAL",
				billedOrInstalled: {
					itemName: `Установка имплантата ${brandTitle} (зуб ${install.toothNumberFdi})`,
					brand: install.implantBrand,
					sku: null,
					quantity: 1,
					estimatedPriceRub: 0,
					lotNumber: install.lotNumber ?? null,
					toothNumberFdi: install.toothNumberFdi,
				},
				warehouseRecorded,
				message: `ПЕРЕСОРТ / НЕСООТВЕТСТВИЕ ТМЦ: В протоколе операции зафиксирован имплантат ${brandTitle}, но со склада списан другой артикул: «${writtenOffNames}» (пациент: ${act.patientFullName}${doctorSuffix}). Риск расхождения себестоимости и финансовой отчетности!`,
				suggestedAction: {
					actionId: "investigate_inventory_trail",
					title: "Поднять аудит-трейл расхода ТМЦ",
					payload: {
						visitId: act.visitId,
						patientId: act.patientId,
						patientFullName: act.patientFullName,
						doctorName,
						discrepancyType: "sku_mismatch",
						billedItemName: `Имплантат ${brandTitle}`,
						billedBrand: install.implantBrand,
						warehouseTransactionsCount: warehouseRecorded.length,
						auditRecommendation:
							"Сверить накладные склада и упаковочные стикеры в медицинской карте для устранения пересорта",
					},
				},
			});
		}

		// Check bone graft or membrane
		if (install.boneGraftMaterial && !txIndex.hasMatchingBoneGraft(install.boneGraftMaterial)) {
			alerts.push({
				id: `inv_recon_graft_${act.visitId}_${install.id}`,
				organizationId: act.organizationId,
				visitId: act.visitId,
				patientId: act.patientId,
				patientFullName: act.patientFullName,
				doctorId: act.doctorId ?? null,
				doctorName,
				shiftDate: act.shiftDate,
				discrepancyType: "unrecorded_graft_membrane",
				discrepancyTypeRu: DISCREPANCY_TYPE_RU_MAP.unrecorded_graft_membrane,
				severity: "WARNING",
				billedOrInstalled: {
					itemName: `Костный материал: ${install.boneGraftMaterial}`,
					brand: null,
					sku: null,
					quantity: 1,
					estimatedPriceRub: 0,
					lotNumber: null,
					toothNumberFdi: install.toothNumberFdi,
				},
				warehouseRecorded,
				message: `РАСХОЖДЕНИЕ МАТЕРИАЛОВ: В протоколе указано применение костного материала «${install.boneGraftMaterial}», но списание со склада не зафиксировано (пациент: ${act.patientFullName}).`,
				suggestedAction: {
					actionId: "investigate_inventory_trail",
					title: "Поднять аудит-трейл расхода ТМЦ",
					payload: {
						visitId: act.visitId,
						patientId: act.patientId,
						patientFullName: act.patientFullName,
						doctorName,
						discrepancyType: "unrecorded_graft_membrane",
						billedItemName: install.boneGraftMaterial,
						billedBrand: null,
						warehouseTransactionsCount: warehouseRecorded.length,
						auditRecommendation:
							"Провести инвентаризацию остеопластических материалов в хирургическом кабинете",
					},
				},
			});
		}
	}

	// 2. Cross-reference billed surgery services without explicit implant installations table entry
	for (const item of billedItems) {
		const itemName = item.serviceTitle || "Хирургическая услуга";
		const itemCode = item.serviceCode || "";
		const normalizedTitle = normalizeText(itemName);
		const recognizedBrand = extractRecognizedBrand(itemName);

		const isImplantService =
			itemCode.startsWith("A16.07.054") ||
			normalizedTitle.includes("установка имплантата") ||
			normalizedTitle.includes("дентальная имплантация") ||
			(normalizedTitle.includes("имплант") &&
				!normalizedTitle.includes("формировател") &&
				!normalizedTitle.includes("коронк"));

		if (isImplantService && implantInstalls.length === 0) {
			const doctorName = act.doctorName?.trim() || "";

			if (txIndex.anyImplantNameTxCount === 0) {
				alerts.push({
					id: `inv_recon_service_${act.visitId}_${item.id}`,
					organizationId: act.organizationId,
					visitId: act.visitId,
					patientId: act.patientId,
					patientFullName: act.patientFullName,
					doctorId: act.doctorId ?? null,
					doctorName,
					shiftDate: act.shiftDate,
					discrepancyType: "missing_writeoff",
					discrepancyTypeRu: DISCREPANCY_TYPE_RU_MAP.missing_writeoff,
					severity: "CRITICAL",
					billedOrInstalled: {
						itemName,
						brand: recognizedBrand,
						sku: itemCode,
						quantity: Number(item.quantity) || 1,
						estimatedPriceRub: resolvePrimaryItemPriceRub(item.priceKopecks, item.priceRub, 0),
						lotNumber: null,
						toothNumberFdi: null,
					},
					warehouseRecorded,
					message: `РАСХОЖДЕНИЕ В ЧЕКЕ: В чеке/акте пробита услуга «${itemName}», но со склада списание имплантата не зафиксировано (пациент: ${act.patientFullName}).`,
					suggestedAction: {
						actionId: "investigate_inventory_trail",
						title: "Поднять аудит-трейл расхода ТМЦ",
						payload: {
							visitId: act.visitId,
							patientId: act.patientId,
							patientFullName: act.patientFullName,
							doctorName,
							discrepancyType: "missing_writeoff",
							billedItemName: itemName,
							billedBrand: recognizedBrand,
							warehouseTransactionsCount: warehouseRecorded.length,
							auditRecommendation:
								"Оформить списание соответствующего артикула со склада",
						},
					},
				});
			} else if (recognizedBrand) {
				if (!txIndex.hasImplantNameBrand(recognizedBrand)) {
					const writtenOff = txIndex.anyImplantNameWrittenOffNames;
					alerts.push({
						id: `inv_recon_service_sku_${act.visitId}_${item.id}`,
						organizationId: act.organizationId,
						visitId: act.visitId,
						patientId: act.patientId,
						patientFullName: act.patientFullName,
						doctorId: act.doctorId ?? null,
						doctorName,
						shiftDate: act.shiftDate,
						discrepancyType: "sku_mismatch",
						discrepancyTypeRu: DISCREPANCY_TYPE_RU_MAP.sku_mismatch,
						severity: "CRITICAL",
						billedOrInstalled: {
							itemName,
							brand: recognizedBrand,
							sku: itemCode,
							quantity: Number(item.quantity) || 1,
							estimatedPriceRub: resolvePrimaryItemPriceRub(item.priceKopecks, item.priceRub, 0),
							lotNumber: null,
							toothNumberFdi: null,
						},
						warehouseRecorded,
						message: `ПЕРЕСОРТ В ЧЕКЕ: В чеке указана услуга с брендом «${recognizedBrand.toUpperCase()}», но со склада списан другой артикул «${writtenOff}» (пациент: ${act.patientFullName}).`,
						suggestedAction: {
							actionId: "investigate_inventory_trail",
							title: "Поднять аудит-трейл расхода ТМЦ",
							payload: {
								visitId: act.visitId,
								patientId: act.patientId,
								patientFullName: act.patientFullName,
								doctorName,
								discrepancyType: "sku_mismatch",
								billedItemName: itemName,
								billedBrand: recognizedBrand,
								warehouseTransactionsCount: warehouseRecorded.length,
								auditRecommendation:
									"Сопоставить номенклатуру чека со складской накладной",
							},
						},
					});
				}
			}
		}
	}

	return alerts;
}

export const MAX_VISITS_PER_AUDIT_BATCH = 200;
export const MAX_CHILD_ROWS_PER_AUDIT_BATCH = 5000;

export interface ImplantAttributionRow {
	visitId: string | null;
	patientId: string;
	installedAt: Date;
}

/**
 * Pure helper: attaches each implant installation to at most one visit.
 * - Linked implants (`visitId !== null`) attach strictly to their own visitId (zero cross-visit bleed).
 * - Legacy unlinked implants (`visitId === null`) attach only to the single closest visit of the same patient.
 */
export function groupImplantInstallationsByVisit<T extends ImplantAttributionRow>(
	eligibleVisits: ReadonlyArray<{ visitId: string; patientId: string; createdAt: Date }>,
	installs: ReadonlyArray<T>,
): Map<string, T[]> {
	const result = new Map<string, T[]>();
	const validVisitIds = new Set(eligibleVisits.map((v) => v.visitId));
	const visitsByPatient = new Map<string, Array<{ visitId: string; createdAt: Date }>>();

	for (const v of eligibleVisits) {
		const bucket = visitsByPatient.get(v.patientId);
		if (bucket) {
			bucket.push({ visitId: v.visitId, createdAt: v.createdAt });
		} else {
			visitsByPatient.set(v.patientId, [{ visitId: v.visitId, createdAt: v.createdAt }]);
		}
	}

	const push = (visitId: string, row: T) => {
		const bucket = result.get(visitId);
		if (bucket) {
			bucket.push(row);
		} else {
			result.set(visitId, [row]);
		}
	};

	for (const install of installs) {
		if (install.visitId !== null) {
			if (validVisitIds.has(install.visitId)) {
				push(install.visitId, install);
			}
			continue;
		}
		const patientVisits = visitsByPatient.get(install.patientId);
		if (!patientVisits || patientVisits.length === 0) continue;

		const installedMs = install.installedAt.getTime();
		let closest = patientVisits[0];
		if (!closest) continue;
		let minDelta = Math.abs(closest.createdAt.getTime() - installedMs);
		for (let i = 1; i < patientVisits.length; i++) {
			const candidate = patientVisits[i];
			if (!candidate) continue;
			const delta = Math.abs(candidate.createdAt.getTime() - installedMs);
			if (delta < minDelta) {
				minDelta = delta;
				closest = candidate;
			}
		}
		push(closest.visitId, install);
	}

	return result;
}

/**
 * Financial & Warehouse Inventory Reconciliation for High-Cost Materials.
 * Compares completed surgical acts and installed implants with warehouse stock movements.
 */
export async function runExpensiveMaterialsInventoryAudit(options?: ExpensiveMaterialsInventoryAuditOptions): Promise<{
	alerts: InventoryReconciliationAlertItem[];
	totalSurgicalActsAudited: number;
}> {
	try {
		const now = options?.targetDate ?? new Date();
		const lookbackHours = options?.lookbackHours ?? 48;
		const windowStart = new Date(now.getTime() - lookbackHours * 60 * 60 * 1000);

		const runAuditForOrg = async (tx: TenantDb, scopeOrgId: string) => {
			const visitConditions = [
				eq(visits.organizationId, scopeOrgId),
				gte(visits.createdAt, windowStart),
				lte(visits.createdAt, now),
			];

			// Query 1/4: bounded batch of recent visits (max 200)
			const shiftVisits = await tx
				.select({
					visitId: visits.id,
					organizationId: visits.organizationId,
					patientId: visits.patientId,
					appointmentId: visits.appointmentId,
					complaint: visits.complaint,
					diagnosis: visits.diagnosis,
					treatmentPlan: visits.treatmentPlan,
					doctorSummary: visits.doctorSummary,
					status: visits.status,
					createdAt: visits.createdAt,
					patientFullName: patients.fullName,
				})
				.from(visits)
				.leftJoin(patients, eq(visits.patientId, patients.id))
				.where(and(...visitConditions))
				.orderBy(desc(visits.createdAt))
				.limit(MAX_VISITS_PER_AUDIT_BATCH);

			const eligibleVisits = shiftVisits.filter(
				(v): v is typeof v & { patientId: string } => Boolean(v.patientId),
			);
			if (eligibleVisits.length === 0) {
				return { alerts: [], totalSurgicalActsAudited: 0 };
			}

			const visitIds = eligibleVisits.map((v) => v.visitId);
			const patientIds = Array.from(new Set(eligibleVisits.map((v) => v.patientId)));

			// Query 2/4: batch implant installations; only unlinked legacy rows (visitId IS NULL) use the 48h window
			const allImplantInstalls = await tx
				.select({
					id: patientImplantInstallations.id,
					visitId: patientImplantInstallations.visitId,
					patientId: patientImplantInstallations.patientId,
					implantBrand: patientImplantInstallations.implantBrand,
					toothNumberFdi: patientImplantInstallations.toothNumberFdi,
					lotNumber: patientImplantInstallations.lotNumber,
					serialNumber: patientImplantInstallations.serialNumber,
					boneGraftMaterial: patientImplantInstallations.boneGraftMaterial,
					membraneUsed: patientImplantInstallations.membraneUsed,
					installedAt: patientImplantInstallations.installedAt,
					surgeonDoctorId: patientImplantInstallations.surgeonDoctorId,
					doctorName: users.fullName,
				})
				.from(patientImplantInstallations)
				.leftJoin(
					users,
					eq(patientImplantInstallations.surgeonDoctorId, users.id),
				)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, scopeOrgId),
						or(
							inArray(patientImplantInstallations.visitId, visitIds),
							and(
								isNull(patientImplantInstallations.visitId),
								inArray(patientImplantInstallations.patientId, patientIds),
								gte(patientImplantInstallations.installedAt, windowStart),
								lte(patientImplantInstallations.installedAt, now),
							),
						),
					),
				)
				.limit(MAX_CHILD_ROWS_PER_AUDIT_BATCH);

			// Query 3/4: batch billed treatment items
			const allBilledItems = await tx
				.select({
					id: treatmentItems.id,
					visitId: treatmentItems.visitId,
					serviceId: treatmentItems.serviceId,
					quantity: treatmentItems.quantity,
					priceKopecks: treatmentItems.priceKopecks,
					status: treatmentItems.status,
					serviceTitle: services.title,
					serviceCode: services.code,
					serviceCategory: services.category,
				})
				.from(treatmentItems)
				.leftJoin(services, eq(treatmentItems.serviceId, services.id))
				.where(
					and(
						eq(treatmentItems.organizationId, scopeOrgId),
						inArray(treatmentItems.visitId, visitIds),
					),
				)
				.limit(MAX_CHILD_ROWS_PER_AUDIT_BATCH);

			// Query 4/4: batch warehouse stock movement transactions
			const allWarehouseTx = await tx
				.select({
					id: inventoryTransactions.id,
					visitId: inventoryTransactions.visitId,
					itemId: inventoryTransactions.itemId,
					inventoryItemId: inventoryTransactions.inventoryItemId,
					transactionType: inventoryTransactions.transactionType,
					qty: inventoryTransactions.qty,
					quantityChanged: inventoryTransactions.quantityChanged,
					unitCostKopecks: inventoryTransactions.unitCostKopecks,
					notes: inventoryTransactions.notes,
					createdAt: inventoryTransactions.createdAt,
					itemName: inventoryItems.name,
					sku: inventoryItems.sku,
					category: inventoryItems.category,
				})
				.from(inventoryTransactions)
				.leftJoin(
					inventoryItems,
					eq(
						inventoryItems.id,
						sql`COALESCE(${inventoryTransactions.itemId}, ${inventoryTransactions.inventoryItemId})`,
					),
				)
				.where(
					and(
						eq(inventoryTransactions.organizationId, scopeOrgId),
						inArray(inventoryTransactions.visitId, visitIds),
					),
				)
				.limit(MAX_CHILD_ROWS_PER_AUDIT_BATCH);

			const implantsByVisit = groupImplantInstallationsByVisit(
				eligibleVisits,
				allImplantInstalls,
			);

			const billedItemsByVisit = new Map<string, typeof allBilledItems>();
			for (const item of allBilledItems) {
				if (!item.visitId) continue;
				const bucket = billedItemsByVisit.get(item.visitId);
				if (bucket) {
					bucket.push(item);
				} else {
					billedItemsByVisit.set(item.visitId, [item]);
				}
			}

			const warehouseTxByVisit = new Map<string, typeof allWarehouseTx>();
			for (const wt of allWarehouseTx) {
				if (!wt.visitId) continue;
				const bucket = warehouseTxByVisit.get(wt.visitId);
				if (bucket) {
					bucket.push(wt);
				} else {
					warehouseTxByVisit.set(wt.visitId, [wt]);
				}
			}

			// Note: `organizations` has no timezone column; resolve from the org's primary clinic row.
			const [clinicTzRow] = await tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, scopeOrgId))
				.orderBy(asc(clinics.createdAt))
				.limit(1);
			const orgTz = clinicTzRow?.timezone ?? DEFAULT_CLINIC_TIMEZONE;

			const alerts: InventoryReconciliationAlertItem[] = [];
			let surgicalActsCount = 0;

			for (const v of eligibleVisits) {
				const patientFullName = v.patientFullName?.trim() || "";
				const implantInstalls = implantsByVisit.get(v.visitId) ?? [];
				const billedItems = billedItemsByVisit.get(v.visitId) ?? [];
				const warehouseTx = warehouseTxByVisit.get(v.visitId) ?? [];

				const isSurgical =
					implantInstalls.length > 0 ||
					billedItems.some(
						(b) =>
							(b.serviceCode && b.serviceCode.startsWith("A16.07")) ||
							(b.serviceTitle && normalizeText(b.serviceTitle).includes("имплант")),
					);

				if (isSurgical) {
					surgicalActsCount++;
				}

				const actInput: SurgicalActInput = {
					visitId: v.visitId,
					organizationId: v.organizationId,
					patientId: v.patientId,
					patientFullName,
					doctorId: implantInstalls[0]?.surgeonDoctorId ?? null,
					doctorName: implantInstalls[0]?.doctorName?.trim() || "",
					shiftDate: formatShiftDateInClinicTz(v.createdAt, orgTz),
					implantInstallations: implantInstalls,
					billedItems,
				};

				const actAlerts = reconcileSurgicalActWithInventory(actInput, warehouseTx);
				alerts.push(...actAlerts);
			}

			return { alerts, totalSurgicalActsAudited: surgicalActsCount };
		};

		if (options?.organizationId) {
			const targetOrgId = options.organizationId;
			return await withTenantReadCtx(targetOrgId, (tx) => runAuditForOrg(tx, targetOrgId));
		}
		const orgResults = await forEachActiveOrganization(
			async (orgId, tx) => runAuditForOrg(tx, orgId),
			{ mode: "read_only" },
		);
		return orgResults.reduce<{ alerts: InventoryReconciliationAlertItem[]; totalSurgicalActsAudited: number }>(
			(acc, entry) => {
				acc.alerts.push(...entry.result.alerts);
				acc.totalSurgicalActsAudited += entry.result.totalSurgicalActsAudited;
				return acc;
			},
			{ alerts: [], totalSurgicalActsAudited: 0 },
		);
	} catch (error) {
		sanpinLogger.error("[SanpinAndInventoryDaemon:ERROR] Failed to run expensive materials inventory audit:", error);
		throw error;
	}
}
