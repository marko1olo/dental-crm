/**
 * surgeryHubApi.ts — Сетевые вызовы хирургического хаба (DENTE CRM).
 * Атомарная батч-имплантация (POST /api/clinical/implants/installations/batch),
 * живой список пациентов/врачей/склада с распаковкой конверта { success, data } (Мандаты 8bm, 8bo, 8z).
 */

import {
	generateUuidV7,
	kopecksToRubles,
	parseStrictRublesToKopecks,
	type ImplantBatchToothSpec,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders";
import { searchPatientsList } from "../../services/patientsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { fetchPatientImplantInstallationsRawApi } from "./clinicalImplantsPassportApi";
import {
	getSurgeryImplantSystems,
	type MischBoneDensity,
	type SurgeryScenarioConfig,
	type SurgeryScenarioType,
} from "./surgeryCatalogData";
import type { ToothImplantSpec } from "./SurgeryImplantParametersSection";

export interface SurgeryPatientOption {
	readonly id: string;
	readonly fullName: string;
	readonly phone?: string | undefined;
}

export interface SurgeryDoctorOption {
	readonly id: string;
	readonly fullName: string;
	readonly specialty?: string | undefined;
}

export interface StockImplantRecord {
	readonly id: string;
	readonly name: string;
	readonly category?: string | undefined;
	readonly sku?: string | null | undefined;
	readonly lotNumber?: string | null | undefined;
	readonly serialNumber?: string | null | undefined;
	readonly expirationDate?: string | null | undefined;
	readonly currentQty?: string | null | undefined;
	readonly stockQuantity?: string | null | undefined;
}

export interface BuildImplantBatchPayloadArgs {
	readonly patientId: string;
	readonly teethToProcess: readonly number[];
	readonly getToothSpec: (tooth: number) => ToothImplantSpec;
	readonly implantBrand: string;
	readonly inventoryItemId: string | undefined;
	readonly boneDensity?: MischBoneDensity | "" | undefined;
	readonly isGuidedSurgery: boolean;
	readonly guidedSleeveDiameterMm: number;
	readonly guidedSleeveOffsetMm: number;
	readonly surgicalGuideTemplateId: string;
	readonly selectedGraft: string;
	readonly selectedMembrane: string;
	readonly selectedSuture: string;
	readonly operationPriceRub?: number | undefined;
	readonly operationPriceKopecks?: bigint | number | undefined;
	readonly diaryText: string;
	readonly idempotencyKey: string;
	readonly dateIso: string;
}

export function buildImplantBatchPayload(args: BuildImplantBatchPayloadArgs) {
	const {
		patientId,
		teethToProcess,
		getToothSpec,
		implantBrand,
		inventoryItemId,
		boneDensity,
		isGuidedSurgery,
		guidedSleeveDiameterMm,
		guidedSleeveOffsetMm,
		surgicalGuideTemplateId,
		selectedGraft,
		selectedMembrane,
		selectedSuture,
		operationPriceRub,
		operationPriceKopecks,
		diaryText,
		idempotencyKey,
	} = args;

	const optGraft = selectedGraft.trim() || null;
	const optMembrane = selectedMembrane.trim() || null;
	const optSuture = selectedSuture.trim() || null;
	const hasOpPrice = typeof operationPriceRub === "number" && operationPriceKopecks !== undefined;

	const installations: ImplantBatchToothSpec[] = teethToProcess.map((tooth) => {
		const spec = getToothSpec(tooth);
		return {
			toothNumberFdi: tooth,
			implantBrand,
			inventoryItemId: inventoryItemId ?? null,
			implantDiameterMm: spec.diameterMm,
			implantLengthMm: spec.lengthMm,
			catalogArticle: spec.catalogArticle || null,
			lotNumber: spec.lotNumber.trim() || null,
			serialNumber: spec.serialNumber || null,
			isGuidedSurgery,
			...(isGuidedSurgery ? { guidedSleeveDiameterMm, guidedSleeveOffsetMm } : {}),
			...(isGuidedSurgery && surgicalGuideTemplateId ? { surgicalGuideTemplateId } : {}),
			...(boneDensity ? { boneDensityClass: boneDensity } : {}),
			finalInsertionTorqueNcm: spec.torqueNcm,
			baselineIsqMesiodistal: spec.isqValue,
			baselineIsqBuccolingual: spec.isqValue,
			...(hasOpPrice ? { operationPriceRub, operationPriceKopecks: operationPriceKopecks.toString() } : {}),
			notes: diaryText,
		};
	});

	return {
		patientId,
		implantBrand,
		inventoryItemId: inventoryItemId ?? null,
		...(boneDensity ? { boneDensityClass: boneDensity } : {}),
		isGuidedSurgery,
		...(isGuidedSurgery ? { guidedSleeveDiameterMm, guidedSleeveOffsetMm } : {}),
		...(isGuidedSurgery && surgicalGuideTemplateId ? { surgicalGuideTemplateId } : {}),
		boneGraftMaterial: optGraft,
		membraneUsed: optMembrane,
		sutureMaterial: optSuture,
		...(hasOpPrice ? { operationPriceRub, operationPriceKopecks: operationPriceKopecks.toString() } : {}),
		notes: diaryText,
		installations,
		idempotencyKey,
	};
}

export interface SurgeryPricelistEntry {
	readonly code: string;
	readonly priceRub: number;
	readonly priceKopecks: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStockImplantRecord(item: unknown): item is StockImplantRecord {
	return isRecord(item) && typeof item.id === "string" && typeof item.name === "string";
}

function isPresentPriceValue(raw: unknown): boolean {
	return raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "");
}

function parseNonNegativePricelistKopecks(raw: unknown): number | null {
	if (typeof raw === "number") {
		return Number.isFinite(raw) && Number.isInteger(raw) && Number.isSafeInteger(raw) && raw >= 0
			? raw
			: null;
	}
	if (typeof raw === "bigint") {
		return raw >= 0n && raw <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(raw) : null;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^\d+$/.test(trimmed)) return null;
		const parsed = Number(trimmed);
		return Number.isSafeInteger(parsed) ? parsed : null;
	}
	return null;
}

export function parseSurgeryPricelistRow(row: Record<string, unknown>): SurgeryPricelistEntry | null {
	if (row.isActive === false) return null;
	const code = typeof row.code === "string" ? row.code.trim() : "";
	if (!code) return null;
	const kopRaw = row.priceKopecks ?? row.price_kopecks;
	const rubRaw = row.priceRub ?? row.price_rub ?? row.price;

	let kopecks: number | null = null;
	if (isPresentPriceValue(kopRaw)) {
		kopecks = parseNonNegativePricelistKopecks(kopRaw);
		if (kopecks === null) return null;
	} else if (isPresentPriceValue(rubRaw)) {
		const parsedRubKop = parseStrictRublesToKopecks(rubRaw);
		if (parsedRubKop === null || parsedRubKop < 0) return null;
		kopecks = parsedRubKop;
	} else {
		return null;
	}

	return { code, priceRub: kopecksToRubles(kopecks), priceKopecks: kopecks };
}

export async function fetchSurgeryPricelist(): Promise<Map<string, SurgeryPricelistEntry>> {
	const map = new Map<string, SurgeryPricelistEntry>();
	const res = await fetch("/api/pricelist", { headers: denteClinicalReadHeaders() });
	if (!res.ok) {
		clientLogger.warn("[surgeryHubApi] Ошибка загрузки прайскуранта", { status: res.status }, { module: "surgeryHubApi" });
		throw new Error(`Не удалось загрузить прейскурант (HTTP ${res.status})`);
	}
	const raw: unknown = await res.json();
	const envelope = isRecord(raw) && "data" in raw ? raw.data : raw;
	const list = Array.isArray(envelope)
		? envelope
		: isRecord(envelope) && Array.isArray(envelope.items)
			? envelope.items
			: isRecord(raw) && Array.isArray(raw.items)
				? raw.items
				: [];
	for (const row of list) {
		if (!isRecord(row)) continue;
		const parsed = parseSurgeryPricelistRow(row);
		if (parsed) {
			map.set(parsed.code, parsed);
		}
	}
	return map;
}

export async function fetchSurgeryPatients(searchQuery: string): Promise<SurgeryPatientOption[]> {
	const candidates = await searchPatientsList(searchQuery.trim(), 20);
	return candidates
		.filter((item) => item.id && item.fullName.trim().length > 0)
		.map((item) => ({
			id: item.id,
			fullName: item.fullName.trim(),
			phone: typeof item.phone === "string" ? item.phone : undefined,
		}));
}

export async function fetchSurgeryDoctors(): Promise<SurgeryDoctorOption[]> {
	const res = await fetch("/api/v1/doctors", { headers: denteClinicalReadHeaders() });
	if (!res.ok) {
		clientLogger.warn("[surgeryHubApi] Ошибка загрузки врачей", { status: res.status }, { module: "surgeryHubApi" });
		throw new Error(`Не удалось загрузить список врачей (HTTP ${res.status})`);
	}
	const raw: unknown = await res.json();
	const envelope = isRecord(raw) && "data" in raw ? raw.data : raw;
	const docsRaw = isRecord(envelope) && Array.isArray(envelope.doctors)
		? envelope.doctors
		: Array.isArray(envelope)
			? envelope
			: Array.isArray(raw)
				? raw
				: [];
	const parsed: SurgeryDoctorOption[] = [];
	for (const item of docsRaw) {
		if (!isRecord(item)) continue;
		const nameCandidate = typeof item.fullName === "string"
			? item.fullName
			: typeof item.name === "string"
				? item.name
				: "";
		if (typeof item.id === "string" && nameCandidate.trim()) {
			parsed.push({
				id: item.id,
				fullName: nameCandidate.trim(),
				specialty: typeof item.specialty === "string" ? item.specialty : undefined,
			});
		}
	}
	return parsed;
}

export async function fetchSurgeryImplantStock(): Promise<readonly StockImplantRecord[]> {
	const res = await fetch("/api/clinical/implants/stock", { headers: denteClinicalReadHeaders() });
	if (!res.ok) {
		clientLogger.warn("[surgeryHubApi] Ошибка загрузки склада имплантатов", { status: res.status }, { module: "surgeryHubApi" });
		throw new Error(`Не удалось загрузить остатки имплантатов (HTTP ${res.status})`);
	}
	const raw: unknown = await res.json();
	const payload = isRecord(raw) && "data" in raw ? raw.data : raw;
	if (isRecord(payload) && Array.isArray(payload.implants)) {
		return payload.implants.filter(isStockImplantRecord);
	}
	return [];
}

export interface SurgeryMaterialsOverdraftStatus {
	readonly overdraftItemsCount: number;
	readonly overdraftItemNames: readonly string[];
	readonly canProceed: true;
}

export async function fetchSurgeryMaterialsOverdraftStatus(
	signal?: AbortSignal,
): Promise<SurgeryMaterialsOverdraftStatus> {
	const res = await fetch("/api/surgery/materials/overdraft-status", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		clientLogger.warn(
			"[surgeryHubApi] Ошибка загрузки статуса овердрафта хирургических материалов",
			{ status: res.status },
			{ module: "surgeryHubApi" },
		);
		throw new Error(`Не удалось проверить остатки хирургических материалов (HTTP ${res.status})`);
	}
	const raw: unknown = await res.json();
	const payload = isRecord(raw) && "data" in raw && isRecord(raw.data) ? raw.data : raw;
	const rec = isRecord(payload) ? payload : {};
	const names = Array.isArray(rec.overdraftItemNames)
		? rec.overdraftItemNames.filter((name): name is string => typeof name === "string" && name.trim().length > 0)
		: [];
	const count = typeof rec.overdraftItemsCount === "number" && Number.isFinite(rec.overdraftItemsCount)
		? Math.max(0, rec.overdraftItemsCount)
		: names.length;
	return {
		overdraftItemsCount: count,
		overdraftItemNames: names,
		canProceed: true,
	};
}

export interface HydratedPatientImplantData {
	readonly matched: Record<string, unknown>;
	readonly passport: Record<string, unknown> | null;
	readonly resolvedBrandName?: string | undefined;
}

export async function fetchPatientImplantContext(
	patientId: string,
	toothFdi: number | null,
): Promise<HydratedPatientImplantData | null> {
	const installations = await fetchPatientImplantInstallationsRawApi(patientId);
	if (!installations || installations.length === 0) return null;

	const matched = (toothFdi !== null ? installations.find((inst) => inst.toothNumberFdi === toothFdi) : undefined) ?? installations[0];
	if (!matched) return null;

	let passport: Record<string, unknown> | null = null;
	if (typeof matched.id === "string" && matched.id) {
		const passRes = await fetch(`/api/clinical/implants/${matched.id}/passport`, {
			headers: denteClinicalReadHeaders(),
		});
		if (passRes.ok) {
			const rawPass: unknown = await passRes.json();
			const passPayload = isRecord(rawPass) && "data" in rawPass ? rawPass.data : rawPass;
			if (isRecord(passPayload) && isRecord(passPayload.passport)) {
				passport = passPayload.passport;
			}
		} else if (passRes.status !== 404) {
			clientLogger.warn("[surgeryHubApi] Ошибка запроса паспорта имплантата из API", { status: passRes.status, implantId: matched.id }, {
				module: "surgeryHubApi",
			});
		}
	}

	let resolvedBrandName: string | undefined;
	if (typeof matched.implantBrand === "string" && matched.implantBrand.trim()) {
		const brandStr = matched.implantBrand.trim().toLowerCase();
		const sys = getSurgeryImplantSystems().find(
			(s) => s.id.toLowerCase() === brandStr || s.brandName.toLowerCase() === brandStr,
		);
		resolvedBrandName = sys?.brandName;
	}

	return { matched, passport, resolvedBrandName };
}

export interface SubmitSurgeryApiResult {
	readonly ok: boolean;
	readonly errorMessage?: string | undefined;
	readonly deductDeferred?: boolean | undefined;
	readonly billingUnresolved?: boolean | undefined;
	readonly invoiceCreated?: boolean | undefined;
	readonly unresolvedServicesCount?: number | undefined;
	readonly messageRu?: string | undefined;
}

function readImplantInstallOutcome(raw: unknown): Omit<SubmitSurgeryApiResult, "ok"> {
	const payload = unwrapEnvelopeData(raw);
	const billingUnresolved =
		isRecord(payload) && typeof payload.billingUnresolved === "boolean"
			? payload.billingUnresolved
			: isRecord(raw) && typeof raw.billingUnresolved === "boolean"
				? raw.billingUnresolved
				: undefined;
	const invoiceCreated =
		isRecord(payload) && typeof payload.invoiceCreated === "boolean"
			? payload.invoiceCreated
			: isRecord(raw) && typeof raw.invoiceCreated === "boolean"
				? raw.invoiceCreated
				: undefined;
	const messageRu =
		isRecord(payload) && typeof payload.messageRu === "string"
			? payload.messageRu
			: isRecord(raw) && typeof raw.messageRu === "string"
				? raw.messageRu
				: undefined;
	return {
		...(billingUnresolved !== undefined ? { billingUnresolved } : {}),
		...(invoiceCreated !== undefined ? { invoiceCreated } : {}),
		...(messageRu ? { messageRu } : {}),
	};
}

function unwrapEnvelopeData(raw: unknown): unknown {
	if (isRecord(raw) && "data" in raw) {
		return raw.data;
	}
	return raw;
}

async function parseSurgeryJsonLogged(res: Response, context: string): Promise<unknown> {
	try {
		return await res.json();
	} catch (err) {
		clientLogger.warn(`[surgeryHubApi] Не удалось разобрать JSON (${context})`, err, { module: "surgeryHubApi" });
		return null;
	}
}

async function readErrorFromResponse(res: Response, fallback: string): Promise<string> {
	const errRaw = await parseSurgeryJsonLogged(res, "readErrorFromResponse");
	const errBody = unwrapEnvelopeData(errRaw);
	if (isRecord(errBody)) {
		if (typeof errBody.message === "string" && errBody.message) return errBody.message;
		if (typeof errBody.error === "string" && errBody.error) return errBody.error;
	}
	return fallback;
}

export async function submitSurgeryToApi(params: {
	readonly targetId: string;
	readonly activeScenario: SurgeryScenarioType;
	readonly scenarioConfig: SurgeryScenarioConfig;
	readonly toothFdi: number | null;
	readonly teethToProcess: readonly number[];
	readonly getToothSpec: (tooth: number) => ToothImplantSpec;
	readonly implantBrandId: string;
	readonly effectiveInventoryItemId: string | undefined;
	readonly boneDensity?: MischBoneDensity | "" | undefined;
	readonly isGuidedSurgery: boolean;
	readonly guidedSleeveDiameterMm: number;
	readonly guidedSleeveOffsetMm: number;
	readonly surgicalGuideTemplateId: string;
	readonly selectedGraft: string;
	readonly selectedMembrane: string;
	readonly selectedSuture: string;
	readonly operationPriceRub?: number | undefined;
	readonly operationPriceKopecks?: bigint | number | undefined;
	readonly diaryText: string;
	readonly baseLot: string;
	readonly dateIso: string;
	readonly inventoryOverdraftActive: boolean;
}): Promise<SubmitSurgeryApiResult> {
	const idempKey = generateUuidV7();
	const headers = denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		"Idempotency-Key": idempKey,
	});
	const optGraft = params.selectedGraft.trim() || null;
	const optMembrane = params.selectedMembrane.trim() || null;
	const optSuture = params.selectedSuture.trim() || null;
	const hasLiveOpPrice =
		typeof params.operationPriceRub === "number" && params.operationPriceKopecks !== undefined;

	if (params.activeScenario === "implant") {
		if (params.teethToProcess.length > 1) {
			const batchBody = JSON.stringify(buildImplantBatchPayload({
				patientId: params.targetId,
				teethToProcess: params.teethToProcess,
				getToothSpec: params.getToothSpec,
				implantBrand: params.implantBrandId,
				inventoryItemId: params.effectiveInventoryItemId,
				boneDensity: params.boneDensity,
				isGuidedSurgery: params.isGuidedSurgery,
				guidedSleeveDiameterMm: params.guidedSleeveDiameterMm,
				guidedSleeveOffsetMm: params.guidedSleeveOffsetMm,
				surgicalGuideTemplateId: params.surgicalGuideTemplateId,
				selectedGraft: params.selectedGraft,
				selectedMembrane: params.selectedMembrane,
				selectedSuture: params.selectedSuture,
				operationPriceRub: params.operationPriceRub,
				operationPriceKopecks: params.operationPriceKopecks,
				diaryText: params.diaryText,
				idempotencyKey: idempKey,
				dateIso: params.dateIso,
			}));
			const apiRes = await fetch("/api/clinical/implants/installations/batch", {
				method: "POST",
				headers,
				body: batchBody,
			});
			if (!apiRes.ok) {
				return {
					ok: false,
					errorMessage: await readErrorFromResponse(apiRes, `Ошибка сохранения имплантатов (${apiRes.status})`),
				};
			}
			const okRaw = await parseSurgeryJsonLogged(apiRes, "installations:batch");
			return { ok: true, ...readImplantInstallOutcome(okRaw) };
		}

		const currentTooth = params.teethToProcess[0] ?? params.toothFdi;
		if (currentTooth === null || currentTooth === undefined) {
			return {
				ok: false,
				errorMessage: "Для имплантации выберите постоянный зуб от 11 до 48.",
			};
		}
		const spec = params.getToothSpec(currentTooth);
		const apiRes = await fetch("/api/clinical/implants/installations", {
			method: "POST",
			headers,
			body: JSON.stringify({
				patientId: params.targetId,
				toothNumberFdi: currentTooth,
				implantBrand: params.implantBrandId,
				inventoryItemId: params.effectiveInventoryItemId ?? null,
				implantDiameterMm: spec.diameterMm,
				implantLengthMm: spec.lengthMm,
				catalogArticle: spec.catalogArticle || null,
				lotNumber: spec.lotNumber.trim() || params.baseLot.trim() || null,
				serialNumber: spec.serialNumber || null,
				isGuidedSurgery: params.isGuidedSurgery,
				...(params.isGuidedSurgery
					? {
						guidedSleeveDiameterMm: params.guidedSleeveDiameterMm,
						guidedSleeveOffsetMm: params.guidedSleeveOffsetMm,
					}
					: {}),
				...(params.isGuidedSurgery && params.surgicalGuideTemplateId
					? { surgicalGuideTemplateId: params.surgicalGuideTemplateId }
					: {}),
				...(params.boneDensity ? { boneDensityClass: params.boneDensity } : {}),
				finalInsertionTorqueNcm: spec.torqueNcm,
				baselineIsqMesiodistal: spec.isqValue,
				baselineIsqBuccolingual: spec.isqValue,
				boneGraftMaterial: optGraft,
				membraneUsed: optMembrane,
				sutureMaterial: optSuture,
				...(hasLiveOpPrice
					? {
						operationPriceRub: params.operationPriceRub,
						operationPriceKopecks: params.operationPriceKopecks?.toString(),
					}
					: {}),
				notes: params.diaryText,
				idempotencyKey: idempKey,
			}),
		});
		if (!apiRes.ok) {
			return {
				ok: false,
				errorMessage: await readErrorFromResponse(apiRes, `Ошибка сохранения имплантата (${apiRes.status})`),
			};
		}
		const okRaw = await parseSurgeryJsonLogged(apiRes, "installations:single");
		return { ok: true, ...readImplantInstallOutcome(okRaw) };
	}

	const isDemo = isDemoShowcaseMode();
	const livePriceRub =
		typeof params.operationPriceRub === "number" && Number.isFinite(params.operationPriceRub)
			? params.operationPriceRub
			: isDemo
				? params.scenarioConfig.defaultPriceRub
				: undefined;
	const servicePriceRub = livePriceRub !== undefined ? livePriceRub : 0;

	const protoRes = await fetch("/api/surgery/protocols", {
		method: "POST",
		headers,
		body: JSON.stringify({
			patientId: params.targetId,
			normId: params.scenarioConfig.id,
			...(params.toothFdi !== null ? { toothNumberFdi: params.toothFdi } : {}),
			teeth: params.teethToProcess,
			protocolText: params.diaryText,
			services: params.teethToProcess.map((currentTooth) => ({
				code: params.scenarioConfig.serviceCode,
				nameRu: `${params.scenarioConfig.serviceNameRu} (#${currentTooth})`,
				name: params.scenarioConfig.serviceNameRu,
				priceRub: servicePriceRub,
				quantity: 1,
				toothNumber: currentTooth,
			})),
			materialsUsed: params.scenarioConfig.standardMaterials.map((m) => ({
				name: m.name,
				unit: m.unit,
				quantity: m.quantity,
				isWarehouseCritical: Boolean(m.isWarehouseCritical),
			})),
			bundleType: params.activeScenario === "sinus_gbr" ? "sinus_gbr" : "surgery",
			deductMaterials: true,
			isOverdraftActive: Boolean(params.inventoryOverdraftActive),
			notes: params.scenarioConfig.defaultRecommendationsRu,
		}),
	});
	if (!protoRes.ok) {
		return {
			ok: false,
			errorMessage: await readErrorFromResponse(protoRes, `Ошибка сохранения протокола (${protoRes.status})`),
		};
	}
	const protoRaw = await parseSurgeryJsonLogged(protoRes, "surgery:protocols");
	const protoPayload = unwrapEnvelopeData(protoRaw);
	const deductionObj = isRecord(protoPayload) && isRecord(protoPayload.deduction)
		? protoPayload.deduction
		: isRecord(protoRaw) && isRecord(protoRaw.deduction)
			? protoRaw.deduction
			: null;
	const deductOk = typeof deductionObj?.success === "boolean" ? deductionObj.success : true;
	const unresolvedArr = isRecord(protoPayload) && Array.isArray(protoPayload.unresolvedServices)
		? protoPayload.unresolvedServices
		: isRecord(protoRaw) && Array.isArray(protoRaw.unresolvedServices)
			? protoRaw.unresolvedServices
			: [];
	const messageRu = isRecord(protoPayload) && typeof protoPayload.messageRu === "string"
		? protoPayload.messageRu
		: isRecord(protoRaw) && typeof protoRaw.messageRu === "string"
			? protoRaw.messageRu
			: undefined;
	return {
		ok: true,
		deductDeferred: !deductOk,
		...(unresolvedArr.length > 0 ? { unresolvedServicesCount: unresolvedArr.length } : {}),
		...(messageRu ? { messageRu } : {}),
	};
}

export {
	computeDaysPostOp,
	createImplantManufacturerClaimApi,
	fetchClinicImplantRegistryApi,
	fetchPatientImplantInstallationsApi,
	fetchPatientImplantPassportsApi,
	getImplantPassportStatusLabel,
	getMilestoneStatusLabel,
	getMilestoneTypeLabel,
	getStabilityStatusLabel,
	recordImplantIsqApi,
	scanInstallImplantApi,
	updateImplantCheckpointApi,
	type ClinicImplantRegistryResponse,
	type ImplantApiRequestOptions,
	type ImplantCheckpointDto,
	type ImplantIsqEvaluationDto,
	type ImplantIsqMeasurementDto,
	type ImplantPassportDto,
	type ImplantPassportWithCheckpointsDto,
	type PatientImplantInstallationSummary,
	type RecordImplantIsqPayload,
	type RecordImplantIsqResponse,
	type ScanInstallImplantResponse,
} from "./clinicalImplantsPassportApi";
