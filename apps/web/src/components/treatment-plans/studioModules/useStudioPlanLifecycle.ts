/**
 * useStudioPlanLifecycle.ts — Хук жизненного цикла студии планов лечения (SSOT).
 * Мандаты 8b, 8zi: декомпозиция стейта, автосейва, реактивной гидратации и утверждения.
 * Мандат 8e: 0 disabled блокировок, 100% свобода клинических решений врача.
 */

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
	formatInClinicTz,
	formatKopecksToRub,
	rublesToKopecks,
	kopecksToRubles,
	resolveClinicTimeZone,
	toCanonicalToothState,
	type Synthesize3TierPlanResponse,
	type TreatmentPlanTierVariant,
} from "@dental/shared";
import type { PriceLockPolicyKind } from "@dental/shared/finance";
import type { ToothData as OdontogramToothData } from "../../odontogram/ToothChart";
import { fetchPatientToothStates } from "../../patients/formula/formulaSyncService";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { denteQueryClient } from "../../../lib/queryClient";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	applyClinicalBundleApi,
	approveTreatmentPlanApi,
	createTreatmentPlanApi,
	fetchPatientTreatmentPlansListApi,
	fetchPlanPriceFreezeApi,
	freezePlanPriceApi,
	generateInvoiceFromPlanStageApi,
	getTreatmentPlanByIdApi,
	listTreatmentPlansApi,
	saveTreatmentPlanApi,
	setPlanDiscountModeApi,
	updateTreatmentPlanStageApi,
	updateTreatmentPlanStatusApi,
	type ApplyClinicalBundleResponse,
	type PlanPriceFreezeStatusResponse,
	type TreatmentPlanDiscountMode,
} from "../../../services/treatmentPlansApi";
import {
	mapSynthesized3TierResponseToStudioTiers,
	mapThreeTierVariantToStages,
} from "../threeTier";
import type {
	TreatmentPlanTier,
	TreatmentPlanTierId,
	TreatmentPlanStage,
	TreatmentPlanStageStatus,
	TreatmentPlanItem,
} from "../treatmentPlanTypes";
import type { ToothData } from "../types";
import {
	CANONICAL_CLINICAL_STAGES,
	buildAdaptiveCanonicalStages,
	buildCanonical3TierPlans,
	applyDoctorDiscountToTiers,
	generateTreatmentPlanFromDiagnosis,
	buildPresenterTiersFromTeeth,
} from "../treatmentPlanCatalogData";
import {
	formatBundleAddedNotice,
	stripBundleTitlePrefix,
	type ClinicalBundleDefinition,
} from "../bundlesEngine";
import { showToast } from "../../GlobalToast";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
	resolveActiveOfflineOrgScope,
} from "../../../lib/orgScope";

export interface ApplyDsdToPlanResult {
	readonly accepted: boolean;
	readonly reason?: "invalid_payload" | "org_mismatch" | "patient_mismatch" | undefined;
	readonly stage?: TreatmentPlanStage | undefined;
}

/**
 * Pure guarded builder for `treatment-plan:apply-dsd` event payload.
 * Rejects payloads belonging to another organization or another patient (152-ФЗ).
 */
export function buildDsdTreatmentPlanStage(params: {
	readonly payload: unknown;
	readonly activeOrgId?: string | null | undefined;
	readonly activePatientId?: string | null | undefined;
	readonly nextStageNumber: number;
}): ApplyDsdToPlanResult {
	if (!isPlainRecord(params.payload)) {
		return { accepted: false, reason: "invalid_payload" };
	}
	const payloadPatientId =
		typeof params.payload.patientId === "string" ? params.payload.patientId.trim() : "";
	const currentPatientId =
		typeof params.activePatientId === "string" ? params.activePatientId.trim() : "";
	if (!payloadPatientId || !currentPatientId || payloadPatientId !== currentPatientId) {
		return { accepted: false, reason: "patient_mismatch" };
	}

	const activeOrg = resolveActiveOfflineOrgScope(params.activeOrgId);
	const payloadOrgRaw =
		typeof params.payload.organizationId === "string"
			? params.payload.organizationId.trim()
			: "";
	if (
		!payloadOrgRaw ||
		payloadOrgRaw === UNSCOPED_OFFLINE_ORG_SCOPE ||
		!activeOrg ||
		activeOrg === UNSCOPED_OFFLINE_ORG_SCOPE ||
		payloadOrgRaw !== activeOrg
	) {
		return { accepted: false, reason: "org_mismatch" };
	}

	const teethRaw = Array.isArray(params.payload.teeth) ? params.payload.teeth : [];
	const teeth = Array.from(
		new Set(
			teethRaw
				.map((t) => Number(t))
				.filter((n) => Number.isInteger(n) && n >= 11 && n <= 85),
		),
	);
	const notesRaw = typeof params.payload.notes === "string" ? params.payload.notes.trim() : "";
	const materialRaw =
		typeof params.payload.material === "string" ? params.payload.material.trim() : "";
	const shadeRaw =
		typeof params.payload.colorVita === "string" ? params.payload.colorVita.trim() : "";

	const detailParts = [
		materialRaw ? `материал ${materialRaw}` : "",
		shadeRaw ? `оттенок ${shadeRaw}` : "",
	].filter(Boolean);
	const itemName = detailParts.length > 0
		? `Эстетическая реставрация по анализу улыбки (${detailParts.join(", ")})`
		: "Эстетическая реставрация по анализу улыбки";

	const items: TreatmentPlanItem[] = (teeth.length > 0 ? teeth : [null]).map((tooth, idx) => ({
		id: `dsd-item-${Date.now()}-${idx}`,
		name: itemName,
		category: "Эстетика",
		priceRub: 0,
		unitPriceRub: 0,
		discountRub: 0,
		amountKopecks: 0,
		quantity: 1,
		stageKind: "stage_custom",
		...(tooth !== null ? { toothNumber: tooth } : {}),
		isCompleted: false,
	}));

	const stage: TreatmentPlanStage = {
		id: `stage-dsd-${Date.now()}`,
		stageNumber: params.nextStageNumber,
		stageKind: "stage_custom",
		title: "Эстетический этап по замерам улыбки",
		subtitle: notesRaw || "Перенесено из фотопротокола и анализа улыбки",
		clinicalGoal: notesRaw || "Согласованная форма и оттенок передней группы зубов",
		items,
		totalRub: 0,
		totalKopecks: 0,
		estimatedVisits: 1,
		estimatedWeeks: 1,
		status: "draft",
	};

	return { accepted: true, stage };
}

const PLAN_DRAFT_BASE_KEY = "dente_plan_draft_";

export function buildPlanDraftStorageKey(
	patientId?: string | null,
	organizationId?: string | null,
): string {
	const safeOrg = resolveActiveOfflineOrgScope(organizationId);
	const safePatient = patientId?.trim() || "current";
	return `${PLAN_DRAFT_BASE_KEY}${safeOrg}:${safePatient}`;
}

export type StudioDepthMode = "express" | "expert";
export type StudioTab = "tiers" | "showcase" | "installment" | "warranty" | "photo" | "bundles" | "curator";
export type ServerTreatmentPlanStatus = "Draft" | "Active" | "Approved" | "Completed" | "Rejected";

export interface SavedTreatmentPlanOption {
	readonly id: string;
	readonly name: string;
	readonly status: string;
}

const PLAN_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXACT_INT_KOPECKS_RE = /^-?\d+$/;
const MIN_SAFE_KOPECKS_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function formatBundleKopecksDisplay(
	safeKopecks: number | null | undefined,
	exactKopecks?: string | undefined,
): string {
	if (exactKopecks !== undefined && EXACT_INT_KOPECKS_RE.test(exactKopecks)) {
		return formatKopecksToRub(BigInt(exactKopecks));
	}
	if (typeof safeKopecks === "number" && Number.isSafeInteger(safeKopecks)) {
		return formatKopecksToRub(safeKopecks);
	}
	return "—";
}

export function resolveAppliedClinicalBundleItems(
	applied: ApplyClinicalBundleResponse,
	bundle: ClinicalBundleDefinition,
	toothNumber?: number | undefined,
):
	| {
			readonly ok: true;
			readonly items: TreatmentPlanItem[];
			readonly totalKopecks: number;
	  }
	| {
			readonly ok: false;
			readonly errorMessage: string;
			readonly exactTotalDisplay: string;
	  } {
	const hasUnsafeItem = applied.items.some(
		(it) =>
			it.isSafeExactRub === false ||
			it.priceKopecks === null ||
			it.unitPriceKopecks === null,
	);
	let exactSumBigInt = 0n;
	let canSumExact = true;
	for (const it of applied.items) {
		const itemExact =
			it.priceKopecksExact !== undefined && EXACT_INT_KOPECKS_RE.test(it.priceKopecksExact)
				? BigInt(it.priceKopecksExact)
				: typeof it.priceKopecks === "number" && Number.isSafeInteger(it.priceKopecks)
					? BigInt(it.priceKopecks)
					: null;
		if (itemExact === null) {
			canSumExact = false;
		} else {
			exactSumBigInt += itemExact;
		}
	}
	const sumOverflowsSafeRange =
		canSumExact &&
		(exactSumBigInt < MIN_SAFE_KOPECKS_BIGINT || exactSumBigInt > MAX_SAFE_KOPECKS_BIGINT);

	if (
		hasUnsafeItem ||
		applied.isSafeExactRub === false ||
		applied.totalKopecks === null ||
		sumOverflowsSafeRange
	) {
		const fallbackExact =
			applied.totalKopecksExact !== undefined && EXACT_INT_KOPECKS_RE.test(applied.totalKopecksExact)
				? applied.totalKopecksExact
				: canSumExact
					? exactSumBigInt.toString()
					: undefined;
		const exactTotalDisplay = formatBundleKopecksDisplay(applied.totalKopecks, fallbackExact);
		const errorMessage =
			exactTotalDisplay !== "—"
				? `Сумма пакета (${exactTotalDisplay}) превышает допустимый предел для расчёта в плане лечения. Пакет не добавлен — проверьте цены услуг в прейскуранте.`
				: "Стоимость позиций пакета превышает допустимый предел для расчёта в плане лечения. Пакет не добавлен — проверьте цены услуг в прейскуранте.";
		return { ok: false, errorMessage, exactTotalDisplay };
	}

	const items: TreatmentPlanItem[] = applied.items.map((it, idx) => {
		const safePriceKopecks = it.priceKopecks;
		if (safePriceKopecks === null || !Number.isSafeInteger(safePriceKopecks)) {
			throw new Error("Некорректная сумма позиции клинического пакета.");
		}
		const priceRub = kopecksToRubles(safePriceKopecks);
		const unitPriceRub =
			typeof it.unitPriceKopecks === "number" && Number.isSafeInteger(it.unitPriceKopecks)
				? kopecksToRubles(it.unitPriceKopecks)
				: priceRub;
		const matchedBundleItem =
			bundle.items.find(
				(bItem) =>
					bItem.serviceCode === it.serviceCode ||
					(it.code804n && bItem.code804n === it.code804n),
			) ?? bundle.items[idx];
		const resolvedTooth = it.toothNumber ?? toothNumber;
		return {
			id: it.id,
			priceId: it.priceId ?? (it.serviceCode || it.code804n),
			name: it.name,
			category: it.category || "Общие",
			code804n: it.code804n || it.serviceCode,
			serviceCode: it.serviceCode,
			priceRub,
			unitPriceRub,
			amountKopecks: safePriceKopecks,
			discountRub:
				it.discountKopecks !== undefined
					? kopecksToRubles(it.discountKopecks)
					: 0,
			quantity: it.quantity || 1,
			stageKind: "stage_custom",
			...(resolvedTooth !== undefined ? { toothNumber: resolvedTooth } : {}),
			...(matchedBundleItem?.materials ? { materials: matchedBundleItem.materials } : {}),
			...(it.fromCatalog !== undefined ? { fromCatalog: it.fromCatalog } : {}),
			...(it.isDraft !== undefined ? { isDraft: it.isDraft } : {}),
			...(it.requiresManualPricing !== undefined
				? { requiresManualPricing: it.requiresManualPricing }
				: {}),
			isCompleted: false,
		};
	});

	return { ok: true, items, totalKopecks: Number(exactSumBigInt) };
}

function normalizeServerPlanStatus(raw: string | null | undefined): ServerTreatmentPlanStatus {
	if (raw === "Active" || raw === "Approved" || raw === "Completed" || raw === "Rejected") {
		return raw;
	}
	return "Draft";
}

function parseRemoteNonNegativeRubles(raw: unknown): number {
	if (typeof raw === "number") {
		return Number.isFinite(raw) && raw >= 0 ? raw : 0;
	}
	if (typeof raw === "string") {
		const cleaned = raw.replace(/\s+/g, "").replace(",", ".").trim();
		if (!cleaned) return 0;
		const parsed = Number(cleaned);
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
	}
	return 0;
}

export interface RemotePlanItemLike {
	id?: string;
	phase?: number;
	toothNumber?: number;
	priceId?: string;
	serviceCode?: string;
	code804n?: string;
	name?: string;
	category?: string;
	price?: number | string;
	priceRub?: number;
	unitPriceRub?: number;
	discount?: number | string;
	discountRub?: number;
	quantity?: number;
	isCompleted?: boolean;
}

export interface RemotePlanStageLike {
	id: string;
	stageName: string;
	stageOrder: number;
	completionPercentage?: number;
}

export interface RemotePlanLike {
	id?: string;
	name?: string | null;
	status?: string | null;
	planGroupId?: string | null;
	alternativeTier?: string | null;
	isAlternative?: boolean;
	items?: RemotePlanItemLike[];
	stages?: RemotePlanStageLike[];
}

export function parseRemotePlanItem(raw: unknown): RemotePlanItemLike | null {
	if (!isPlainRecord(raw)) return null;
	const trimmedServiceCode = typeof raw.serviceCode === "string" ? raw.serviceCode.trim() : "";
	const trimmedCode804n = typeof raw.code804n === "string" ? raw.code804n.trim() : "";
	return {
		...(typeof raw.id === "string" ? { id: raw.id } : {}),
		...(typeof raw.phase === "number" ? { phase: raw.phase } : {}),
		...(typeof raw.toothNumber === "number" ? { toothNumber: raw.toothNumber } : {}),
		...(typeof raw.priceId === "string" ? { priceId: raw.priceId } : {}),
		...(trimmedServiceCode ? { serviceCode: trimmedServiceCode } : {}),
		...(trimmedCode804n ? { code804n: trimmedCode804n } : {}),
		...(typeof raw.name === "string" ? { name: raw.name } : {}),
		...(typeof raw.category === "string" ? { category: raw.category } : {}),
		...(typeof raw.price === "number" || typeof raw.price === "string" ? { price: raw.price } : {}),
		...(typeof raw.priceRub === "number" ? { priceRub: raw.priceRub } : {}),
		...(typeof raw.unitPriceRub === "number" ? { unitPriceRub: raw.unitPriceRub } : {}),
		...(typeof raw.discount === "number" || typeof raw.discount === "string" ? { discount: raw.discount } : {}),
		...(typeof raw.discountRub === "number" ? { discountRub: raw.discountRub } : {}),
		...(typeof raw.quantity === "number" ? { quantity: raw.quantity } : {}),
		...(typeof raw.isCompleted === "boolean" ? { isCompleted: raw.isCompleted } : {}),
	};
}

function parseRemotePlanStages(raw: unknown): RemotePlanStageLike[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	return raw
		.filter((s): s is Record<string, unknown> => isPlainRecord(s))
		.filter(
			(s): s is Record<string, unknown> & { id: string; stageName: string; stageOrder: number } =>
				typeof s.id === "string" && typeof s.stageName === "string" && typeof s.stageOrder === "number",
		)
		.map((s) => ({
			id: s.id,
			stageName: s.stageName,
			stageOrder: s.stageOrder,
			...(typeof s.completionPercentage === "number" ? { completionPercentage: s.completionPercentage } : {}),
		}));
}

export function buildStagesFromRemotePlan(plan: RemotePlanLike): TreatmentPlanStage[] {
	const rawItems = Array.isArray(plan.items) ? plan.items : [];
	const stageDefs = Array.isArray(plan.stages) ? plan.stages : [];
	if (rawItems.length === 0 && stageDefs.length === 0) return [];

	const stageDefMap = new Map<number, RemotePlanStageLike>();
	for (const sd of stageDefs) {
		if (typeof sd.stageOrder === "number") {
			stageDefMap.set(sd.stageOrder, sd);
		}
	}

	const phaseMap = new Map<number, TreatmentPlanItem[]>();
	for (let idx = 0; idx < rawItems.length; idx++) {
		const it = rawItems[idx];
		if (!it) continue;
		const phase = typeof it.phase === "number" && it.phase > 0 ? it.phase : 1;
		const phaseList = phaseMap.get(phase) ?? [];
		const priceVal = parseRemoteNonNegativeRubles(it.priceRub ?? it.price);
		const unitPriceVal = parseRemoteNonNegativeRubles(it.unitPriceRub ?? it.price ?? it.priceRub);
		const discountVal = parseRemoteNonNegativeRubles(it.discountRub ?? it.discount);
		const qtyVal = typeof it.quantity === "number" && it.quantity > 0 ? it.quantity : 1;
		const resolvedCode804n =
			it.code804n?.trim() || it.serviceCode?.trim() || it.priceId?.trim() || "";
		const resolvedServiceCode =
			it.serviceCode?.trim() || it.code804n?.trim() || it.priceId?.trim() || "";
		phaseList.push({
			id: it.id || `plan-item-${phase}-${idx}`,
			toothNumber: it.toothNumber,
			priceId: it.priceId || undefined,
			code804n: resolvedCode804n,
			serviceCode: resolvedServiceCode,
			name: it.name || "Услуга",
			category: it.category || "Общие",
			priceRub: priceVal,
			unitPriceRub: unitPriceVal,
			discountRub: discountVal,
			quantity: qtyVal,
			stageKind: phase === 1 ? "stage_1_therapy" : phase === 2 ? "stage_2_surgery" : "stage_3_orthopedics",
			isCompleted: Boolean(it.isCompleted),
		});
		phaseMap.set(phase, phaseList);
	}

	const built: TreatmentPlanStage[] = [];
	const allOrders = new Set([...phaseMap.keys(), ...stageDefMap.keys()]);
	const sortedPhases = Array.from(allOrders).sort((a, b) => a - b);
	for (const ph of sortedPhases) {
		const groupItems = phaseMap.get(ph) || [];
		const sRub = groupItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
		const stageDef = stageDefMap.get(ph);
		const completionPct = typeof stageDef?.completionPercentage === "number" ? stageDef.completionPercentage : null;
		const defaultTitle =
			ph === 1
				? "Этап 1: Неотложная помощь и терапия"
				: ph === 2
					? "Этап 2: Хирургия и имплантация"
					: ph === 3
						? "Этап 3: Ортопедия и протезирование"
						: `Этап ${ph}: Клинический этап`;

		built.push({
			id: stageDef?.id || `stage-${ph}-${plan.id || "hydrated"}`,
			stageNumber: ph,
			stageKind: ph === 1 ? "stage_1_therapy" : ph === 2 ? "stage_2_surgery" : "stage_3_orthopedics",
			title: stageDef?.stageName?.trim() || defaultTitle,
			subtitle:
				ph === 1
					? "Терапия"
					: ph === 2
						? "Хирургия"
						: ph === 3
							? "Ортопедия"
							: `Этап ${ph}`,
			clinicalGoal: "Комплексная санация полости рта",
			totalRub: sRub,
			totalKopecks: rublesToKopecks(sRub),
			estimatedVisits: groupItems.length || 1,
			estimatedWeeks: ph * 2,
			status:
				completionPct !== null
					? completionPct >= 100
						? "completed"
						: completionPct > 0
							? "in_progress"
							: "agreed"
					: plan.status === "Approved"
						? "agreed"
						: "draft",
			items: groupItems,
		});
	}
	return built;
}

/**
 * Pure helper creating an empty custom stage (zero phantom services or fabricated 2 500 RUB prices).
 */
export function buildEmptyCustomTreatmentPlanStage(params: {
	readonly nextStageNumber: number;
	readonly nowMs?: number | undefined;
}): TreatmentPlanStage {
	const stageId = `stage-custom-${params.nowMs ?? Date.now()}`;
	return {
		id: stageId,
		stageNumber: params.nextStageNumber,
		stageKind: "stage_custom",
		title: `Этап ${params.nextStageNumber}: Новый этап`,
		subtitle: "Добавьте услуги из прейскуранта",
		clinicalGoal: "",
		items: [],
		totalRub: 0,
		totalKopecks: 0,
		estimatedVisits: 1,
		estimatedWeeks: 1,
		status: "draft",
	};
}

/**
 * Resolves a single DSD apply event once so StrictMode updater replays never duplicate stages
 * and `stageNumber` / `id` stay consistent across state update and toast notification.
 */
export function applyDsdEventToStagesOnce(params: {
	readonly prevStages: readonly TreatmentPlanStage[];
	readonly dsdResult: ApplyDsdToPlanResult;
}): readonly TreatmentPlanStage[] {
	if (!params.dsdResult.accepted || !params.dsdResult.stage) {
		return params.prevStages;
	}
	const createdStage = params.dsdResult.stage;
	if (params.prevStages.some((stg) => stg.id === createdStage.id)) {
		return params.prevStages;
	}
	return [...params.prevStages, { ...createdStage, stageNumber: params.prevStages.length + 1 }];
}

export interface UseStudioPlanLifecycleProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientName: string;
	readonly patientId?: string | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly doctorFullName: string;
	readonly initialSelectedTierId?: TreatmentPlanTierId | undefined;
	readonly initialDepthMode?: StudioDepthMode | undefined;
	readonly initialActiveTab?: StudioTab | undefined;
	readonly initialStages?: readonly TreatmentPlanStage[] | undefined;
	readonly teeth?: readonly ToothData[] | undefined;
	readonly isDemo: boolean;
	readonly planId?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onApprovePlan?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onConfirmSelection?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onApproveAndSign?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onSaveDraft?: ((stages: readonly TreatmentPlanStage[], selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly mainRef: React.RefObject<HTMLElement | null>;
}

export function useStudioPlanLifecycle({
	isOpen,
	onClose,
	patientName,
	patientId,
	organizationId: propOrganizationId,
	doctorFullName,
	initialSelectedTierId = "optimum",
	initialDepthMode = "express",
	initialActiveTab = "tiers",
	initialStages,
	teeth,
	isDemo,
	planId: propPlanId,
	clinicTimezone,
	onApprovePlan,
	onConfirmSelection,
	onApproveAndSign,
	onSaveDraft,
	mainRef,
}: UseStudioPlanLifecycleProps) {
	const [depthMode, setDepthMode] = useState<StudioDepthMode>(initialDepthMode);
	const [activeTab, setActiveTab] = useState<StudioTab>(initialActiveTab);

	useEffect(() => {
		if (initialActiveTab) {
			setActiveTab(initialActiveTab);
		}
	}, [initialActiveTab]);

	const [selectedTierId, setSelectedTierId] = useState<TreatmentPlanTierId>(initialSelectedTierId);
	const [stages, setStages] = useState<readonly TreatmentPlanStage[]>(() => {
		if (initialStages && initialStages.length > 0) return initialStages;
		if (teeth && Array.isArray(teeth) && teeth.length > 0) {
			const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
			const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
			if (optTier && optTier.stages.length > 0) return optTier.stages;
		}
		return [];
	});
	const [doctorDiscountPercent, setDoctorDiscountPercent] = useState<number>(0);
	const [isDiscountBarOpen, setIsDiscountBarOpen] = useState<boolean>(false);
	const [discountMode, setDiscountMode] = useState<TreatmentPlanDiscountMode>("plan_fixed");
	const [discountModeError, setDiscountModeError] = useState<string | null>(null);
	const [failedDiscountModeRequest, setFailedDiscountModeRequest] = useState<{
		readonly mode: TreatmentPlanDiscountMode;
		readonly percent: number;
	} | null>(null);
	const [isUpdatingDiscountMode, setIsUpdatingDiscountMode] = useState<boolean>(false);
	const [isPriceFreezeBarOpen, setIsPriceFreezeBarOpen] = useState<boolean>(false);
	const [priceFreezeStatus, setPriceFreezeStatus] = useState<PlanPriceFreezeStatusResponse | null>(null);
	const [priceFreezeError, setPriceFreezeError] = useState<string | null>(null);
	const [isFreezingPrice, setIsFreezingPrice] = useState<boolean>(false);
	const [selectedFreezePolicy, setSelectedFreezePolicy] = useState<PriceLockPolicyKind>("standard_30_days");
	const [priceFreezeReloadNonce, setPriceFreezeReloadNonce] = useState<number>(0);
	const [currentPlanId, setCurrentPlanId] = useState<string | null>(propPlanId || null);
	const resolvedClinicTimezone = resolveClinicTimeZone(clinicTimezone);
	const [planStatus, setPlanStatus] = useState<ServerTreatmentPlanStatus>("Draft");
	const [savedPlansList, setSavedPlansList] = useState<readonly SavedTreatmentPlanOption[]>([]);
	const [expandedStageId, setExpandedStageId] = useState<string | null>(() => {
		if (initialStages && initialStages.length > 0 && initialStages[0]?.id) {
			return initialStages[0].id;
		}
		if (teeth && Array.isArray(teeth) && teeth.length > 0) {
			const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
			const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
			if (optTier && optTier.stages[0]?.id) return optTier.stages[0].id;
		}
		return "stage-1-hygiene";
	});
	const [approvedSuccessMessage, setApprovedSuccessMessage] = useState<string | null>(null);
	const [approvalErrorMessage, setApprovalErrorMessage] = useState<string | null>(null);
	const [synthesized3TierPlan, setSynthesized3TierPlan] = useState<Synthesize3TierPlanResponse | null>(null);
	const [hydratedAlternativeTiers, setHydratedAlternativeTiers] = useState<readonly TreatmentPlanTier[] | null>(null);
	const [hydratedAlternativePlanIds, setHydratedAlternativePlanIds] = useState<Partial<Record<TreatmentPlanTierId, string>>>({});
	const [isHydratingPlans, setIsHydratingPlans] = useState<boolean>(false);
	const [highlightedTooth, setHighlightedTooth] = useState<number | null>(null);
	const [hydratedPatientTeeth, setHydratedPatientTeeth] = useState<readonly OdontogramToothData[]>([]);
	const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
	const [exportSuccessNotice, setExportSuccessNotice] = useState<string | null>(null);

	useEffect(() => {
		if (!isOpen || !patientId || (teeth && teeth.length > 0)) {
			return;
		}
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId)) {
			return;
		}
		const ctrl = new AbortController();
		void fetchPatientToothStates(patientId, ctrl.signal).then((serverTeeth) => {
			if (!ctrl.signal.aborted && serverTeeth && serverTeeth.length > 0) {
				setHydratedPatientTeeth(serverTeeth);
			}
		});
		return () => ctrl.abort();
	}, [isOpen, patientId, teeth]);

	const toMobilityGrade = (raw: number): 0 | 1 | 2 | 3 => {
		if (raw <= 0) return 0;
		if (raw === 1) return 1;
		if (raw === 2) return 2;
		return 3;
	};

	const studioTeethData = useMemo<readonly OdontogramToothData[]>(() => {
		if (teeth && teeth.length > 0) {
			return teeth.map((t) => ({
				toothNumber: t.toothNumber,
				state: toCanonicalToothState(t.state),
				...(t.mobility !== undefined ? { mobility: toMobilityGrade(t.mobility) } : {}),
				...(t.boneLossLevel !== undefined ? { boneLossLevel: t.boneLossLevel } : {}),
			}));
		}
		return hydratedPatientTeeth;
	}, [teeth, hydratedPatientTeeth]);

	const resolvedOrganizationId = resolveActiveOfflineOrgScope(propOrganizationId);
	const stagesCountRef = useRef<number>(stages.length);
	stagesCountRef.current = stages.length;

	const prevPatientIdRef = useRef<string | null | undefined>(patientId);
	const fetchPlansReqSeqRef = useRef<number>(0);
	const selectPlanReqSeqRef = useRef<number>(0);

	// Мандат 8bn / 8zq: Zero-Leak Draft Reset при закрытии модалки, смене patientId и сбросе
	const resetDraft = useCallback(
		(overridePatientId?: string | null) => {
			fetchPlansReqSeqRef.current += 1;
			selectPlanReqSeqRef.current += 1;
			setStages([]);
			setCurrentPlanId(null);
			setPlanStatus("Draft");
			setSavedPlansList([]);
			setDoctorDiscountPercent(0);
			setIsDiscountBarOpen(false);
			setDiscountMode("plan_fixed");
			setDiscountModeError(null);
			setFailedDiscountModeRequest(null);
			setIsUpdatingDiscountMode(false);
			setIsPriceFreezeBarOpen(false);
			setPriceFreezeStatus(null);
			setPriceFreezeError(null);
			setIsFreezingPrice(false);
			setSelectedFreezePolicy("standard_30_days");
			setApprovedSuccessMessage(null);
			setApprovalErrorMessage(null);
			setDraftSavedNotice(null);
			setExportSuccessNotice(null);
			setSynthesized3TierPlan(null);
			setHydratedAlternativeTiers(null);
			setHydratedAlternativePlanIds({});
			setHydratedPatientTeeth([]);
			setIsHydratingPlans(false);
			setHighlightedTooth(null);
			if (typeof window !== "undefined") {
				try {
					const targetPatientId = overridePatientId !== undefined ? overridePatientId : patientId;
					if (targetPatientId) {
						localStorage.removeItem(buildPlanDraftStorageKey(targetPatientId, resolvedOrganizationId));
					}
					localStorage.removeItem(buildPlanDraftStorageKey(null, resolvedOrganizationId));
				} catch (storageErr) {
					clientLogger.warn("[useStudioPlanLifecycle] Storage cleanup non-blocking error", storageErr, { module: "TreatmentPlans" });
				}
			}
		},
		[patientId, resolvedOrganizationId],
	);

	useEffect(() => {
		if (!isOpen) {
			prevPatientIdRef.current = patientId;
			resetDraft();
			return;
		}
		if (prevPatientIdRef.current !== patientId) {
			const previousPatientId = prevPatientIdRef.current;
			prevPatientIdRef.current = patientId;
			resetDraft(previousPatientId ?? null);
		}
	}, [isOpen, patientId, resetDraft]);

	const handleCloseWithReset = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	// 0. Реактивная гидратация планов лечения пациента без F5 (Мандаты 8d, 8zq)
	useEffect(() => {
		if (!isOpen || !patientId) return;
		let isCancelled = false;
		const controller = new AbortController();

		const fetchPatientPlans = async () => {
			const seq = ++fetchPlansReqSeqRef.current;
			setIsHydratingPlans(true);
			try {
				const plansSource = await fetchPatientTreatmentPlansListApi(patientId, {
					signal: controller.signal,
				});
				if (isCancelled || controller.signal.aborted || seq !== fetchPlansReqSeqRef.current) return;

				if (plansSource && plansSource.length > 0) {
					const normalizeRemoteTierId = (rawTier?: string | null): TreatmentPlanTierId | null => {
						const normalized = (rawTier ?? "").trim().toLowerCase();
						if (normalized === "economy" || normalized === "econom" || normalized === "basic" || normalized === "base") return "economy";
						if (normalized === "optimum" || normalized === "standard" || normalized === "optimal") return "optimum";
						if (normalized === "premium" || normalized === "vip") return "premium";
						return null;
					};
					const plansList: RemotePlanLike[] = [];
					for (const entry of plansSource) {
						if (!isPlainRecord(entry)) continue;
						const parsedItems = Array.isArray(entry.items)
							? entry.items.map(parseRemotePlanItem).filter((x): x is RemotePlanItemLike => x !== null)
							: undefined;
						const parsedStages = parseRemotePlanStages(entry.stages);
						plansList.push({
							...(typeof entry.id === "string" ? { id: entry.id } : {}),
							...(typeof entry.name === "string" || entry.name === null ? { name: entry.name } : {}),
							...(typeof entry.status === "string" || entry.status === null ? { status: entry.status } : {}),
							...(typeof entry.planGroupId === "string" || entry.planGroupId === null ? { planGroupId: entry.planGroupId } : {}),
							...(typeof entry.alternativeTier === "string" || entry.alternativeTier === null ? { alternativeTier: entry.alternativeTier } : {}),
							...(typeof entry.isAlternative === "boolean" ? { isAlternative: entry.isAlternative } : {}),
							...(parsedItems ? { items: parsedItems } : {}),
							...(parsedStages ? { stages: parsedStages } : {}),
						});
					}
					const activePlan =
						(propPlanId ? plansList.find((p) => p.id === propPlanId) : undefined) ||
						plansList.find((p) => p.status === "Approved" || p.status === "InProgress") ||
						plansList[0];
					if (activePlan) {
						const hydrated = buildStagesFromRemotePlan(activePlan);

						// Собираем реальные альтернативные планы группы (economy / optimum / premium)
						const groupId = activePlan.planGroupId;
						const siblingCandidates = groupId
							? plansList.filter((p) => p.planGroupId === groupId && Array.isArray(p.items) && p.items.length > 0)
							: plansList.filter((p) => normalizeRemoteTierId(p.alternativeTier) !== null && Array.isArray(p.items) && p.items.length > 0);

						const tierOrder: readonly TreatmentPlanTierId[] = ["economy", "optimum", "premium"];
						const tierDefaults: Record<TreatmentPlanTierId, { title: string; subtitle: string; warrantyYears: number }> = {
							economy: { title: "Эконом", subtitle: "Базовый вариант из плана пациента", warrantyYears: 1 },
							standard: { title: "Оптимум", subtitle: "Рекомендуемый план пациента", warrantyYears: 3 },
							optimum: { title: "Оптимум", subtitle: "Рекомендуемый план пациента", warrantyYears: 3 },
							premium: { title: "Премиум", subtitle: "Расширенный вариант из плана пациента", warrantyYears: 5 },
						};
						const tiersByKey = new Map<TreatmentPlanTierId, TreatmentPlanTier>();
						const planIdsByKey: Partial<Record<TreatmentPlanTierId, string>> = {};
						for (const sibling of siblingCandidates) {
							const mappedTierId = normalizeRemoteTierId(sibling.alternativeTier) ?? (sibling.id === activePlan.id ? "optimum" : null);
							if (!mappedTierId || tiersByKey.has(mappedTierId)) continue;
							const siblingStages = buildStagesFromRemotePlan(sibling);
							if (siblingStages.length === 0) continue;
							const totalKopecks = siblingStages.reduce((acc, st) => acc + (st.totalKopecks ?? rublesToKopecks(st.totalRub)), 0);
							const meta = tierDefaults[mappedTierId];
							if (sibling.id) {
								planIdsByKey[mappedTierId] = sibling.id;
							}
							tiersByKey.set(mappedTierId, {
								tierId: mappedTierId,
								title: meta.title,
								subtitle: sibling.name?.trim() || meta.subtitle,
								isRecommended: mappedTierId === "optimum",
								totalRub: kopecksToRubles(totalKopecks),
								totalKopecks,
								amountKopecks: BigInt(totalKopecks),
								warrantyYears: meta.warrantyYears,
								stages: siblingStages,
							});
						}
						const sortedAltTiers = tierOrder
							.map((id) => tiersByKey.get(id))
							.filter((t): t is TreatmentPlanTier => Boolean(t));

						if (sortedAltTiers.length >= 2) {
							setHydratedAlternativeTiers(sortedAltTiers);
							setHydratedAlternativePlanIds(planIdsByKey);
							const activeTierKey = normalizeRemoteTierId(activePlan.alternativeTier);
							if (activeTierKey && tiersByKey.has(activeTierKey)) {
								setSelectedTierId(activeTierKey);
							}
						} else {
							setHydratedAlternativeTiers(null);
							setHydratedAlternativePlanIds({});
						}

						if (hydrated.length > 0) {
							if (activePlan.id) setCurrentPlanId(activePlan.id);
							setPlanStatus(normalizeServerPlanStatus(activePlan.status));
							setStages(hydrated);
							if (hydrated[0]?.id) setExpandedStageId(hydrated[0].id);
							return;
						}
						if (activePlan.id) {
							setCurrentPlanId(activePlan.id);
							setPlanStatus(normalizeServerPlanStatus(activePlan.status));
						}
					}
				}

				if (typeof window !== "undefined") {
					const draftStorageKey = buildPlanDraftStorageKey(patientId, resolvedOrganizationId);
					let localDraft: string | null = null;
					try {
						localDraft = localStorage.getItem(draftStorageKey);
					} catch (storageReadErr) {
						clientLogger.warn("[TreatmentPlanStudioModal] Ошибка чтения локального черновика плана лечения", storageReadErr, { module: "TreatmentPlans" });
					}
					if (localDraft) {
						try {
							const parsed = JSON.parse(localDraft);
							if (Array.isArray(parsed.stages) && parsed.stages.length > 0) {
								setHydratedAlternativeTiers(null);
								setStages(parsed.stages);
								if (parsed.selectedTierId) setSelectedTierId(parsed.selectedTierId);
								if (typeof parsed.doctorDiscountPercent === "number") setDoctorDiscountPercent(parsed.doctorDiscountPercent);
								return;
							}
						} catch (draftParseErr) {
							clientLogger.warn("[TreatmentPlanStudioModal] Ошибка парсинга локального черновика плана лечения", draftParseErr, { module: "TreatmentPlans" });
						}
					}
				}

				if (!isDemo) {
					setHydratedAlternativeTiers(null);
					setStages([]);
				}
			} catch (err) {
				clientLogger.warn("[TreatmentPlanStudioModal] Ошибка реактивной гидратации планов лечения", err, { module: "TreatmentPlans" });
			} finally {
				if (!isCancelled && seq === fetchPlansReqSeqRef.current) {
					setIsHydratingPlans(false);
				}
			}
		};

		void fetchPatientPlans();

		const handlePlanChanged = () => {
			void fetchPatientPlans();
		};

		const unsubClinicEv_0 = onClinicEvent("treatment-plan:status-changed", () => { handlePlanChanged(); });
		const unsubClinicEv_1 = onClinicEvent("treatment-plan:updated", () => { handlePlanChanged(); });
		const unsubApplyDsd = onClinicEvent("treatment-plan:apply-dsd", (payload) => {
			const res = buildDsdTreatmentPlanStage({
				payload,
				activeOrgId: resolvedOrganizationId,
				activePatientId: patientId,
				nextStageNumber: stagesCountRef.current + 1,
			});
			if (!res.accepted || !res.stage) {
				return;
			}
			setStages((prevStages) =>
				applyDsdEventToStagesOnce({ prevStages, dsdResult: res }),
			);
			setActiveTab("tiers");
			setDraftSavedNotice("Замеры улыбки добавлены черновиком этапа в план лечения.");
			showToast("Замеры улыбки добавлены черновиком этапа в план лечения.", "info", 3500);
		});

		return () => {
			isCancelled = true;
			controller.abort();
			unsubClinicEv_0();
			unsubClinicEv_1();
			unsubApplyDsd();
		};
	}, [isOpen, patientId, isDemo, propPlanId, resolvedOrganizationId]);

	// 0.1. Загрузка списка сохранённых планов лечения для быстрого переключения (listTreatmentPlansApi)
	useEffect(() => {
		if (!isOpen || typeof window === "undefined" || typeof window.fetch !== "function") return;
		const controller = new AbortController();
		const isValidPatient = Boolean(patientId && PLAN_UUID_REGEX.test(patientId));
		void listTreatmentPlansApi(
			isValidPatient && patientId ? { patientId, limit: 20 } : { limit: 20 },
			{ signal: controller.signal },
		)
			.then(({ plans }) => {
				if (controller.signal.aborted) return;
				const options: SavedTreatmentPlanOption[] = [];
				for (const item of plans) {
					if (!isPlainRecord(item) || typeof item.id !== "string") continue;
					const name =
						(typeof item.name === "string" && item.name.trim()) ||
						(typeof item.title === "string" && item.title.trim()) ||
						"План лечения";
					const status = typeof item.status === "string" ? item.status : "Draft";
					options.push({ id: item.id, name, status });
				}
				setSavedPlansList(options);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useStudioPlanLifecycle] Не удалось загрузить список планов лечения", err, {
					module: "TreatmentPlans",
				});
			});
		return () => controller.abort();
	}, [isOpen, patientId]);

	const hasSavedServerPlan = Boolean(
		patientId &&
			currentPlanId &&
			PLAN_UUID_REGEX.test(patientId) &&
			PLAN_UUID_REGEX.test(currentPlanId),
	);

	// 0.2. Загрузка статуса фиксации цен для сохранённого плана
	useEffect(() => {
		if (!isOpen || !hasSavedServerPlan || !patientId || !currentPlanId) {
			setPriceFreezeStatus(null);
			setPriceFreezeError(null);
			return;
		}
		if (typeof window === "undefined" || typeof window.fetch !== "function") {
			return;
		}
		const controller = new AbortController();
		setPriceFreezeStatus(null);
		setPriceFreezeError(null);
		void fetchPlanPriceFreezeApi(patientId, currentPlanId, {
			signal: controller.signal,
		})
			.then((status) => {
				if (controller.signal.aborted) return;
				setPriceFreezeStatus(status);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useStudioPlanLifecycle] Не удалось загрузить статус фиксации цен", err, {
					module: "TreatmentPlans",
				});
				setPriceFreezeError(
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить статус фиксации цен.",
				);
			});
		return () => controller.abort();
	}, [isOpen, hasSavedServerPlan, patientId, currentPlanId, priceFreezeReloadNonce]);

	const priceFrozenUntilLabel = useMemo(() => {
		const rawDate = priceFreezeStatus?.token?.validUntil;
		if (!rawDate) return null;
		try {
			return formatInClinicTz(rawDate, resolvedClinicTimezone, "DD.MM.YYYY");
		} catch (err: unknown) {
			clientLogger.warn("[useStudioPlanLifecycle] Некорректная дата окончания фиксации цен", err, {
				module: "TreatmentPlans",
			});
			return null;
		}
	}, [priceFreezeStatus?.token?.validUntil, resolvedClinicTimezone]);

	const handleRefreshPriceFreeze = useCallback(() => {
		setPriceFreezeReloadNonce((n) => n + 1);
	}, []);

	const handleFreezePrice = useCallback(
		async (policyKind: PriceLockPolicyKind = selectedFreezePolicy): Promise<boolean> => {
			if (!hasSavedServerPlan || !patientId || !currentPlanId) {
				setPriceFreezeError("Сначала сохраните план, чтобы зафиксировать цену.");
				return false;
			}
			if (isFreezingPrice) return false;
			setIsFreezingPrice(true);
			setPriceFreezeError(null);
			try {
				const issued = await freezePlanPriceApi(patientId, currentPlanId, { policyKind });
				setPriceFreezeStatus({
					success: true,
					hasActiveFreeze: true,
					token: {
						id: issued.tokenId,
						token: issued.token,
						policyKind: issued.policyKind,
						lockedAt: issued.lockedAt,
						validUntil: issued.validUntil,
						isExpired: false,
						isPriceLocked: true,
						daysRemaining: issued.validityDays,
						inflationThresholdPercent: issued.inflationThresholdPercent,
						status: issued.status,
					},
				});
				emitClinicEvent("treatment-plan:updated", { planId: currentPlanId, patientId });
				return true;
			} catch (err: unknown) {
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось зафиксировать цены плана. Повторите попытку.";
				clientLogger.warn("[useStudioPlanLifecycle] Ошибка фиксации цен плана", err, {
					module: "TreatmentPlans",
				});
				setPriceFreezeError(msg);
				return false;
			} finally {
				setIsFreezingPrice(false);
			}
		},
		[hasSavedServerPlan, patientId, currentPlanId, selectedFreezePolicy, isFreezingPrice],
	);

	const handleChangeDiscountMode = useCallback(
		async (nextMode: TreatmentPlanDiscountMode, overridePercent?: number): Promise<boolean> => {
			const prevMode = discountMode;
			const prevPercent = doctorDiscountPercent;
			const nextPercent = nextMode === "none" ? 0 : (overridePercent ?? doctorDiscountPercent);
			setDiscountMode(nextMode);
			setDoctorDiscountPercent(nextPercent);
			setDiscountModeError(null);
			setFailedDiscountModeRequest(null);

			if (!hasSavedServerPlan || !patientId || !currentPlanId) {
				return true;
			}
			setIsUpdatingDiscountMode(true);
			try {
				const res = await setPlanDiscountModeApi(patientId, currentPlanId, {
					discountMode: nextMode,
					...(nextMode === "plan_fixed" || nextMode === "on_selection"
						? { planDiscountPercent: nextPercent }
						: {}),
				});
				setDiscountMode(res.discountMode);
				setDoctorDiscountPercent(res.planDiscountPercent);
				emitClinicEvent("treatment-plan:updated", { planId: currentPlanId, patientId });
				return true;
			} catch (err: unknown) {
				setDiscountMode(prevMode);
				setDoctorDiscountPercent(prevPercent);
				setFailedDiscountModeRequest({ mode: nextMode, percent: nextPercent });
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось изменить режим скидки. Повторите попытку.";
				clientLogger.warn("[useStudioPlanLifecycle] Ошибка смены режима скидки плана", err, {
					module: "TreatmentPlans",
				});
				setDiscountModeError(msg);
				return false;
			} finally {
				setIsUpdatingDiscountMode(false);
			}
		},
		[discountMode, doctorDiscountPercent, hasSavedServerPlan, patientId, currentPlanId],
	);

	const handleRetryDiscountMode = useCallback(async (): Promise<boolean> => {
		if (failedDiscountModeRequest) {
			return handleChangeDiscountMode(
				failedDiscountModeRequest.mode,
				failedDiscountModeRequest.percent,
			);
		}
		return handleChangeDiscountMode(discountMode, doctorDiscountPercent);
	}, [failedDiscountModeRequest, handleChangeDiscountMode, discountMode, doctorDiscountPercent]);

	const handleSelectSavedPlanById = useCallback(async (planIdToLoad: string) => {
		const trimmed = planIdToLoad.trim();
		if (!trimmed) return;
		const seq = ++selectPlanReqSeqRef.current;
		setIsHydratingPlans(true);
		setApprovalErrorMessage(null);
		try {
			const raw = await getTreatmentPlanByIdApi(trimmed);
			if (seq !== selectPlanReqSeqRef.current) return;
			const planObj =
				isPlainRecord(raw) && isPlainRecord(raw.plan)
					? raw.plan
					: isPlainRecord(raw) && isPlainRecord(raw.treatmentPlan)
						? raw.treatmentPlan
						: isPlainRecord(raw)
							? raw
							: null;
			if (!planObj) return;
			const resolvedId = typeof planObj.id === "string" ? planObj.id : trimmed;
			setCurrentPlanId(resolvedId);
			setPlanStatus(
				normalizeServerPlanStatus(typeof planObj.status === "string" ? planObj.status : undefined),
			);
			if (
				planObj.discountMode === "none" ||
				planObj.discountMode === "plan_fixed" ||
				planObj.discountMode === "on_selection"
			) {
				setDiscountMode(planObj.discountMode);
			}
			if (typeof planObj.planDiscountPercent === "number" && Number.isFinite(planObj.planDiscountPercent)) {
				setDoctorDiscountPercent(planObj.planDiscountPercent);
			}
			const parsedStages = parseRemotePlanStages(planObj.stages);
			const parsedItems = Array.isArray(planObj.items)
				? planObj.items.map(parseRemotePlanItem).filter((x): x is RemotePlanItemLike => x !== null)
				: [];
			const mappedStages = buildStagesFromRemotePlan({
				id: resolvedId,
				status: typeof planObj.status === "string" ? planObj.status : null,
				...(parsedStages ? { stages: parsedStages } : {}),
				items: parsedItems,
			});
			setHydratedAlternativeTiers(null);
			setHydratedAlternativePlanIds({});
			setStages(mappedStages);
			setExpandedStageId(mappedStages[0]?.id ?? null);
		} catch (err: unknown) {
			if (seq !== selectPlanReqSeqRef.current) return;
			const msg = err instanceof Error ? err.message : "Не удалось загрузить выбранный план лечения.";
			setApprovalErrorMessage(msg);
		} finally {
			if (seq === selectPlanReqSeqRef.current) {
				setIsHydratingPlans(false);
			}
		}
	}, []);

	const handleUpdateStageStatus = useCallback(
		async (stage: TreatmentPlanStage, nextStatus: TreatmentPlanStageStatus) => {
			const stageKey = stage.id || String(stage.stageNumber);
			const previousStages = stages;
			setHydratedAlternativeTiers(null);
			setStages((prev) =>
				prev.map((stg) =>
					(stg.id && stage.id ? stg.id === stage.id : stg.stageNumber === stage.stageNumber)
						? { ...stg, status: nextStatus }
						: stg,
				),
			);
			if (!currentPlanId || !PLAN_UUID_REGEX.test(currentPlanId)) {
				return;
			}
			try {
				const apiStatus = nextStatus === "draft" ? "planned" : nextStatus;
				await updateTreatmentPlanStageApi(currentPlanId, stageKey, {
					status: apiStatus,
					isCompleted: nextStatus === "completed",
					completionPercentage:
						nextStatus === "completed" ? 100 : nextStatus === "in_progress" ? 50 : 0,
				});
				emitClinicEvent("treatment-plan:updated", { planId: currentPlanId, patientId });
			} catch (err: unknown) {
				setStages(previousStages);
				const msg = err instanceof Error ? err.message : "Не удалось обновить статус этапа плана.";
				setApprovalErrorMessage(msg);
			}
		},
		[stages, currentPlanId, patientId],
	);

	const handleUpdatePlanStatus = useCallback(
		async (nextStatus: ServerTreatmentPlanStatus) => {
			const prevStatus = planStatus;
			setPlanStatus(nextStatus);
			setApprovalErrorMessage(null);
			if (!currentPlanId || !PLAN_UUID_REGEX.test(currentPlanId)) {
				return;
			}
			try {
				await updateTreatmentPlanStatusApi(currentPlanId, {
					status: nextStatus,
					selectedTier: selectedTierId,
				});
				setApprovedSuccessMessage("Статус плана лечения обновлён.");
				emitClinicEvent("treatment-plan:status-changed", {
					planId: currentPlanId,
					status: nextStatus,
					selectedTier: selectedTierId,
					patientId,
				});
			} catch (err: unknown) {
				setPlanStatus(prevStatus);
				const msg = err instanceof Error ? err.message : "Не удалось обновить статус плана лечения.";
				setApprovalErrorMessage(msg);
			}
		},
		[planStatus, currentPlanId, selectedTierId, patientId],
	);

	// 1. Расчет 3 канонических тарифов с учетом текущих этапов, альтернативных планов БД и скидки врача
	const computedTiers = useMemo(() => {
		const baseTiers = synthesized3TierPlan
			? mapSynthesized3TierResponseToStudioTiers(synthesized3TierPlan)
			: hydratedAlternativeTiers && hydratedAlternativeTiers.length >= 2
				? hydratedAlternativeTiers
				: buildCanonical3TierPlans(stages);
		return applyDoctorDiscountToTiers(baseTiers, doctorDiscountPercent);
	}, [stages, doctorDiscountPercent, synthesized3TierPlan, hydratedAlternativeTiers]);

	const handleApplySynthesizedPlan = useCallback(
		(result: Synthesize3TierPlanResponse) => {
			setSynthesized3TierPlan(result);
			const preferredVariant =
				result.tiers.find((t) => t.tierId === "optimum") ?? result.tiers[0];
			setSelectedTierId(preferredVariant.tierId);
			const mappedStages = mapThreeTierVariantToStages(preferredVariant);
			setStages(mappedStages);
			if (mappedStages[0]?.id) {
				setExpandedStageId(mappedStages[0].id);
			}
		},
		[],
	);

	const handleSelectSynthesizedVariant = useCallback(
		(variant: TreatmentPlanTierVariant) => {
			setSelectedTierId(variant.tierId);
			const mappedStages = mapThreeTierVariantToStages(variant);
			setStages(mappedStages);
			if (mappedStages[0]?.id) {
				setExpandedStageId(mappedStages[0].id);
			}
		},
		[],
	);

	const handleSelectTierId = useCallback((nextTierId: TreatmentPlanTierId) => {
		setSelectedTierId(nextTierId);
		const linkedPlanId = hydratedAlternativePlanIds[nextTierId];
		if (linkedPlanId) {
			setCurrentPlanId(linkedPlanId);
		}
		const matchedAlt = hydratedAlternativeTiers?.find((t) => t.tierId === nextTierId);
		if (matchedAlt) {
			setStages(matchedAlt.stages);
			if (matchedAlt.stages[0]?.id) {
				setExpandedStageId(matchedAlt.stages[0].id);
			}
		}
	}, [hydratedAlternativePlanIds, hydratedAlternativeTiers]);

	// 2. Активный выбранный вариант
	const activeTier = useMemo(() => {
		return (
			computedTiers.find((t) => t.tierId === selectedTierId) ||
			computedTiers.find((t) => t.tierId === "optimum") ||
			computedTiers[0] || {
				tierId: "optimum" as const,
				title: "Оптимум",
				totalRub: 0,
				totalKopecks: 0,
				stages: [],
			}
		);
	}, [computedTiers, selectedTierId]);

	const sanitizedActiveTitle = activeTier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "");

	const resetScrollTop = useCallback(() => {
		if (typeof window !== "undefined") {
			window.requestAnimationFrame(() => {
				if (mainRef.current) mainRef.current.scrollTop = 0;
			});
		}
	}, [mainRef]);

	// 3. Быстрый выбор типового плана по коду диагноза МКБ-10 (Мандат 8n)
	const handleSelectDiagnosisPreset = useCallback((diagCode: string) => {
		setHydratedAlternativeTiers(null);
		const newStages = generateTreatmentPlanFromDiagnosis(diagCode);
		setStages(newStages);
		if (newStages.length > 0 && newStages[0]?.id) setExpandedStageId(newStages[0].id);
		resetScrollTop();
	}, [resetScrollTop]);

	// 3.1. Генерация плана из реальной зубной формулы пациента
	const handleGenerateFromTeeth = useCallback(() => {
		if (!teeth || teeth.length === 0) return;
		setHydratedAlternativeTiers(null);
		const tiersFromTeeth = buildPresenterTiersFromTeeth(teeth);
		const optTier = tiersFromTeeth.find((t) => t.tierId === "optimum") || tiersFromTeeth[0];
		if (optTier && optTier.stages.length > 0) {
			setStages(optTier.stages);
			if (optTier.stages[0]?.id) setExpandedStageId(optTier.stages[0].id);
		} else {
			const adaptive = buildAdaptiveCanonicalStages({
				pathologies: teeth.map((t) => ({
					toothNumber: t.toothNumber,
					state: t.state,
					mobility: t.mobility,
					boneLossLevel: t.boneLossLevel,
				})),
			});
			setStages(adaptive);
			if (adaptive[0]?.id) setExpandedStageId(adaptive[0].id);
		}
		resetScrollTop();
	}, [teeth, resetScrollTop]);

	// 3.2. Добавление пустого клинического этапа (0 фантомных услуг и выдуманных цен)
	const handleAddCustomStage = useCallback(() => {
		setHydratedAlternativeTiers(null);
		const newStage = buildEmptyCustomTreatmentPlanStage({
			nextStageNumber: stagesCountRef.current + 1,
		});
		setStages((prev) => [
			...prev,
			{ ...newStage, stageNumber: prev.length + 1, title: `Этап ${prev.length + 1}: Новый этап` },
		]);
		setExpandedStageId(newStage.id);
	}, []);

	// 4. Добавление клинического пакета в этапы плана (через POST /api/clinical-bundles/apply)
	const handleAddBundleToStages = useCallback(
		async (bundle: ClinicalBundleDefinition, toothNumber?: number) => {
			setApprovalErrorMessage(null);

			let serverItems: TreatmentPlanItem[] | null = null;
			let resolvedServerTotalKopecks: number | null = null;
			let resolvedTitle = bundle.title;
			let serverUnresolvedMessage: string | null = null;
			const validPlanId =
				currentPlanId && PLAN_UUID_REGEX.test(currentPlanId) ? currentPlanId : null;
			const validPatientId =
				patientId && PLAN_UUID_REGEX.test(patientId) ? patientId : null;

			if (typeof window !== "undefined" && typeof window.fetch === "function" && !isDemo) {
				try {
					const applied = await applyClinicalBundleApi({
						bundleId: bundle.id,
						...(toothNumber !== undefined ? { toothNumber } : {}),
						...(validPatientId ? { patientId: validPatientId } : {}),
						...(validPlanId ? { planId: validPlanId } : {}),
					});
					const resolved = resolveAppliedClinicalBundleItems(applied, bundle, toothNumber);
					if (!resolved.ok) {
						setApprovalErrorMessage(resolved.errorMessage);
						showToast(resolved.errorMessage, "error", 5000);
						return;
					}
					resolvedTitle = applied.bundleTitle || bundle.title;
					if (
						(applied.requiresManualPricing || (applied.unresolvedServices?.length ?? 0) > 0) &&
						applied.messageRu?.trim()
					) {
						serverUnresolvedMessage = applied.messageRu.trim();
					}
					serverItems = resolved.items;
					resolvedServerTotalKopecks = resolved.totalKopecks;
					if (validPlanId) {
						emitClinicEvent("treatment-plan:updated", {
							planId: validPlanId,
							patientId: validPatientId,
						});
						void denteQueryClient.invalidateQueries({ queryKey: ["treatment-plans"] });
					}
				} catch (err: unknown) {
					clientLogger.warn("[useStudioPlanLifecycle] Ошибка применения клинического пакета", err, {
						module: "TreatmentPlans",
						bundleId: bundle.id,
					});
					const msg =
						err instanceof Error && err.message.trim()
							? err.message
							: "Не удалось применить клинический пакет на сервере. Повторите попытку.";
					setApprovalErrorMessage(msg);
					return;
				}
			}

			const newItems: TreatmentPlanItem[] =
				serverItems ??
				bundle.items.map((it, idx) => ({
					id: `bundle-item-${Date.now()}-${idx}`,
					priceId:
						it.serviceCode ||
						it.code804n ||
						(it.id && !it.id.startsWith("bundle-") ? it.id : undefined),
					name: it.name,
					category: it.category || "Общие",
					code804n: it.code804n || "",
					serviceCode: it.serviceCode || it.code804n || "",
					priceRub: isDemo ? (it.priceRub ?? it.defaultPriceRub ?? 0) : 0,
					unitPriceRub: isDemo ? (it.unitPriceRub ?? it.defaultPriceRub ?? 0) : 0,
					discountRub: 0,
					quantity: 1,
					stageKind: "stage_custom",
					toothNumber: toothNumber || it.toothNumber,
					...(it.materials ? { materials: it.materials } : {}),
					fromCatalog: false,
					isDraft: !isDemo,
					requiresManualPricing: !isDemo,
					isCompleted: false,
				}));

			const stageTotalKopecks =
				resolvedServerTotalKopecks !== null
					? resolvedServerTotalKopecks
					: newItems.reduce(
							(acc, it) =>
								acc +
								(typeof it.amountKopecks === "number"
									? it.amountKopecks
									: rublesToKopecks(it.priceRub)),
							0,
						);

			const displayTitle = stripBundleTitlePrefix(resolvedTitle);
			setHydratedAlternativeTiers(null);
			setStages((prevStages) => {
				const stageTitle = `${displayTitle || "Клинический пакет"}${toothNumber ? ` (зуб ${toothNumber})` : ""}`;
				const newStage: TreatmentPlanStage = {
					id: `stage-bundle-${Date.now()}`,
					stageNumber: prevStages.length + 1,
					stageKind: "stage_custom",
					title: stageTitle,
					subtitle: bundle.description,
					clinicalGoal: bundle.description,
					items: newItems,
					totalRub: kopecksToRubles(stageTotalKopecks),
					totalKopecks: stageTotalKopecks,
					estimatedVisits: bundle.estimatedVisits ?? 1,
					estimatedWeeks: 1,
					status: "draft",
				};

				return [...prevStages, newStage];
			});
			setActiveTab("tiers");
			const addedNotice = serverUnresolvedMessage ?? formatBundleAddedNotice(displayTitle);
			setApprovedSuccessMessage(addedNotice);
			showToast(addedNotice, serverUnresolvedMessage ? "info" : "success", serverUnresolvedMessage ? 4500 : 3000);
		},
		[currentPlanId, patientId, isDemo],
	);

	// 4.1 Добавление и удаление процедур из этапов (связь с прейскурантом)
	const handleAddItemToStage = useCallback((stageId: string, item: TreatmentPlanItem) => {
		setHydratedAlternativeTiers(null);
		setStages((prevStages) =>
			prevStages.map((stg) => {
				if (stg.id !== stageId) return stg;
				const updatedItems = [...stg.items, item];
				const stageTotalRub = updatedItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
				return {
					...stg,
					items: updatedItems,
					totalRub: stageTotalRub,
					totalKopecks: rublesToKopecks(stageTotalRub),
				};
			})
		);
	}, []);

	const handleRemoveItemFromStage = useCallback((stageId: string, itemId: string) => {
		setHydratedAlternativeTiers(null);
		setStages((prevStages) =>
			prevStages.map((stg) => {
				if (stg.id !== stageId) return stg;
				const updatedItems = stg.items.filter((it) => it.id !== itemId);
				const stageTotalRub = updatedItems.reduce((acc, it) => acc + it.priceRub * (it.quantity || 1), 0);
				return {
					...stg,
					items: updatedItems,
					totalRub: stageTotalRub,
					totalKopecks: rublesToKopecks(stageTotalRub),
				};
			})
		);
	}, []);

	// 4.3 Выставить счёт на этап плана в кассу в 1 клик (DEF-04)
	const handleGenerateStageInvoice = useCallback(async (stage: TreatmentPlanStage): Promise<boolean> => {
		const isWalkInOrInvalid =
			!patientId ||
			patientId === "pat-walkin" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);

		if (isWalkInOrInvalid) {
			const msg =
				"Для выставления счёта в кассу выберите или зарегистрируйте реального пациента в картотеке.";
			setApprovalErrorMessage(msg);
			showToast(msg, "warning", 4000);
			return false;
		}

		if (typeof window === "undefined") {
			return false;
		}

		try {
			const invoiceItemsPayload = (stage.items || []).map((it) => ({
				itemId: it.id,
				toothNumber: it.toothNumber ?? null,
				nameRu: it.name || "Стоматологическая процедура",
				quantity: it.quantity || 1,
				unitPriceRub: it.unitPriceRub ?? it.priceRub,
				planUnitPriceRub: it.unitPriceRub ?? it.priceRub,
				effectiveUnitPriceRub: it.unitPriceRub ?? it.priceRub,
				discountRub: it.discountRub || 0,
				code804n: it.code804n || undefined,
				serviceId: (it.priceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.priceId)) ? it.priceId : undefined,
			}));

			if (invoiceItemsPayload.length === 0) {
				invoiceItemsPayload.push({
					itemId: stage.id || `stage-${stage.stageNumber}`,
					toothNumber: null,
					nameRu: stage.title || `Этап ${stage.stageNumber}`,
					quantity: 1,
					unitPriceRub: stage.totalRub,
					planUnitPriceRub: stage.totalRub,
					effectiveUnitPriceRub: stage.totalRub,
					discountRub: 0,
					code804n: undefined,
					serviceId: undefined,
				});
			}

			const resJson = await generateInvoiceFromPlanStageApi({
				patientId,
				planId: currentPlanId || undefined,
				planTitle: stage.title,
				documentType: "invoice",
				items: invoiceItemsPayload,
			});
			emitClinicEvent("invoice:created", { invoice: resJson, patientId });
			emitClinicEvent("cashbox:updated", { patientId });

			setApprovedSuccessMessage(`Счёт на «${stage.title}» (${stage.totalRub} ₽) выставлен в кассу.`);
			showToast(`Счёт на «${stage.title}» (${stage.totalRub} ₽) выставлен в кассу.`, "success", 4000);
			return true;
		} catch (err) {
			clientLogger.warn("[TreatmentPlanStudioModal] Ошибка выставления счета на этап", err, { module: "TreatmentPlans" });
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Сетевой сбой при выставлении счёта на этап в кассу.";
			setApprovalErrorMessage(msg);
			showToast(msg, "error", 4000);
			return false;
		}
	}, [patientId, currentPlanId]);

	// 4.2 Сохранение актуального состава плана на бэкенд (Мандаты 8b, 8e: ноль амнезии и потери этапов)
	const savePlanToApi = useCallback(async (targetStatus: "Draft" | "Approved" = "Draft"): Promise<string | null> => {
		const isValidUuid = typeof patientId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);
		if (typeof window === "undefined" || typeof window.fetch !== "function" || !isValidUuid) {
			return currentPlanId;
		}

		try {
			const allItems: Array<Record<string, unknown>> = [];
			const effectiveStages = activeTier.stages.length > 0 ? activeTier.stages : stages;
			const stagePayloads = effectiveStages.map((stg, stgIdx) => {
				const phaseNum = stg.stageNumber || stgIdx + 1;
				for (const it of stg.items) {
					const isSynthetic =
						!it.id ||
						it.id.startsWith("bundle-item-") ||
						it.id.startsWith("item-custom-") ||
						it.id.startsWith("plan-item-") ||
						it.id.startsWith("item-");
					const resolvedPriceId =
						(it.priceId && !it.priceId.startsWith("bundle-item-") && !it.priceId.startsWith("item-") ? it.priceId : null) ||
						(it.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.id) ? it.id : null) ||
						(it.serviceCode?.trim() || null) ||
						(it.code804n?.trim() || null) ||
						(!isSynthetic ? it.id : null) ||
						null;

					const quantity = it.quantity > 0 ? it.quantity : 1;
					const totalItemKopecks =
						typeof it.amountKopecks === "bigint"
							? Number(it.amountKopecks)
							: typeof it.amountKopecks === "number" && it.amountKopecks > 0
								? Math.round(it.amountKopecks)
								: rublesToKopecks(it.priceRub ?? 0);
					const unitPriceKopecks =
						typeof it.unitPriceRub === "number" && it.unitPriceRub > 0
							? rublesToKopecks(it.unitPriceRub)
							: Math.round(totalItemKopecks / quantity);
					const discountRub = it.discountRub || 0;
					const discountKopecks = rublesToKopecks(discountRub);
					const totalPriceKopecks = Math.max(0, unitPriceKopecks * quantity - discountKopecks);

					allItems.push({
						priceId: resolvedPriceId,
						isCustom: !resolvedPriceId,
						name: it.name || "Индивидуальная услуга",
						price: kopecksToRubles(unitPriceKopecks),
						discount: kopecksToRubles(discountKopecks),
						unitPriceKopecks,
						totalPriceKopecks,
						quantity,
						phase: phaseNum,
						toothNumber: it.toothNumber ?? null,
					});
				}

				return {
					id: stg.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stg.id) ? stg.id : undefined,
					stageOrder: phaseNum,
					stageName: stg.title || `Этап ${phaseNum}`,
					completionPercentage: 0,
				};
			});

			const bodyPayload = {
				id: currentPlanId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentPlanId) ? currentPlanId : undefined,
				name: `Комплексный план: ${activeTier.title}`,
				status: targetStatus,
				alternativeTier: activeTier.tierId,
				planDiscountPercent: doctorDiscountPercent,
				stages: stagePayloads,
				items: allItems,
			};

			const hasExistingServerPlan = Boolean(currentPlanId && PLAN_UUID_REGEX.test(currentPlanId));
			const saved = hasExistingServerPlan
				? await saveTreatmentPlanApi(patientId, bodyPayload)
				: await createTreatmentPlanApi({
					patientId,
					name: `Комплексный план: ${activeTier.title}`,
					alternativeTier: activeTier.tierId,
					planDiscountPercent: doctorDiscountPercent,
					items: allItems,
					stages: stagePayloads.map((st) => ({
						stageOrder: st.stageOrder,
						stageName: st.stageName,
						completionPercentage: st.completionPercentage,
					})),
				});
			const savedId = saved.planId || currentPlanId;
			if (savedId) {
				setCurrentPlanId(savedId);
				return savedId;
			}
			return currentPlanId;
		} catch (saveErr) {
			clientLogger.warn("[useStudioPlanLifecycle] Ошибка сохранения плана", saveErr, {
				module: "TreatmentPlans",
			});
			throw saveErr;
		}
	}, [patientId, currentPlanId, activeTier, stages, doctorDiscountPercent]);

	// 5. Утверждение плана (Мандат 8e: 0 disabled блокировок, честная контрактная обработка)
	const handleApprove = useCallback(async () => {
		setApprovalErrorMessage(null);

		const isWalkInOrInvalid =
			!patientId ||
			patientId === "pat-walkin" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);

		if (isWalkInOrInvalid) {
			setApprovalErrorMessage(
				"Для утверждения плана выберите или зарегистрируйте реального пациента в картотеке (план для незарегистрированного пациента не может быть активирован).",
			);
			return;
		}

		if (typeof window !== "undefined" && typeof window.fetch === "function") {
			try {
				// SEV-1.2: Сначала сохраняем обновленный состав плана и этапов в БД
				const savedPlanId = await savePlanToApi("Draft");
				const planIdToApprove = savedPlanId || currentPlanId;

				if (planIdToApprove) {
					const approved = await approveTreatmentPlanApi(planIdToApprove, activeTier.tierId);
					if (approved.invoice) {
						emitClinicEvent("invoice:created", { invoice: approved.invoice, patientId });
						emitClinicEvent("cashbox:updated", { patientId });
					}
				}
			} catch (networkErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Сетевой сбой при утверждении плана лечения", networkErr, {
					module: "TreatmentPlans",
				});
				const errMsg =
					networkErr instanceof Error && networkErr.message
						? networkErr.message
						: "Сетевая ошибка при обращении к серверу. Пожалуйста, повторите попытку.";
				setApprovalErrorMessage(errMsg);
				return;
			}
		}

		if (onApprovePlan && activeTier) onApprovePlan(activeTier);
		if (onConfirmSelection && activeTier) onConfirmSelection(activeTier);
		if (onApproveAndSign && activeTier) onApproveAndSign(activeTier);
		setApprovedSuccessMessage(`План «${activeTier?.title}» успешно утвержден и активирован в карте пациента!`);

		if (typeof window !== "undefined") {
			const detailPayload = {
				planId: currentPlanId || "plan-approved-active",
				status: "Approved",
				selectedTier: activeTier.tierId,
				totalRub: activeTier.totalRub,
				totalKopecks: rublesToKopecks(activeTier.totalRub),
				patientId,
				patientName,
				doctorFullName,
			};

			emitClinicEvent("treatment-plan:status-changed", detailPayload);
			emitClinicEvent("treatment-plan:approved", detailPayload);

			try {
				if (patientId) {
					localStorage.removeItem(buildPlanDraftStorageKey(patientId, resolvedOrganizationId));
				}
				localStorage.removeItem(buildPlanDraftStorageKey(null, resolvedOrganizationId));
			} catch (storageErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Storage cleanup non-blocking error", storageErr, { module: "TreatmentPlans" });
			}
		}

		onClose();
	}, [activeTier, currentPlanId, savePlanToApi, onApprovePlan, onConfirmSelection, onApproveAndSign, onClose, patientId, patientName, doctorFullName, resolvedOrganizationId]);

	// 6. Сохранение черновика (Мандат 8e: реальный сетевой вызов POST /api/patients/:id/treatment-plans)
	const handleSaveDraft = useCallback(async () => {
		if (onSaveDraft) onSaveDraft(stages, activeTier);

		// SEV-1.3: Реальный сетевой вызов к API вместо исключительно локального хранилища
		let savedId = currentPlanId;
		let serverSaveError: string | null = null;
		try {
			savedId = await savePlanToApi("Draft");
		} catch (err: unknown) {
			clientLogger.warn("[useStudioPlanLifecycle] Failed to save treatment plan draft to server", err, {
				module: "TreatmentPlans",
			});
			serverSaveError = err instanceof Error ? err.message : "Ошибка сохранения плана на сервере";
		}

		if (typeof window !== "undefined") {
			try {
				const draftStorageKey = buildPlanDraftStorageKey(patientId, resolvedOrganizationId);
				localStorage.setItem(
					draftStorageKey,
					JSON.stringify({ stages, selectedTierId, doctorDiscountPercent, planId: savedId, updatedAt: new Date().toISOString() })
				);
			} catch (storageErr) {
				clientLogger.warn("[useStudioPlanLifecycle] Ошибка записи локального черновика плана лечения", storageErr, {
					module: "TreatmentPlans",
				});
			}
			if (!serverSaveError) {
				emitClinicEvent("treatment-plan:status-changed", { planId: savedId || currentPlanId || "draft-saved", status: "Draft", selectedTier: selectedTierId, patientId });
				emitClinicEvent("treatment-plan:updated", { planId: savedId || currentPlanId, patientId });
			}
		}
		if (serverSaveError) {
			setDraftSavedNotice(null);
			setApprovalErrorMessage(`Черновик сохранён локально, но сервер вернул ошибку: ${serverSaveError}`);
			return;
		}
		setDraftSavedNotice("Черновик плана лечения сохранён на сервере и в карте.");
		showToast("Черновик плана лечения сохранён на сервере и в карте.", "success", 3000);
	}, [onSaveDraft, stages, activeTier, patientId, selectedTierId, doctorDiscountPercent, savePlanToApi, currentPlanId, resolvedOrganizationId]);

	const handlePrint = useCallback(() => {
		if (typeof window !== "undefined") window.print();
	}, []);

	const handleExportPdf = useCallback(() => {
		setExportSuccessNotice(`Смета и договор по тарифу «${sanitizedActiveTitle}» подготовлены к печати`);
		if (typeof window !== "undefined") {
			setTimeout(() => window.print(), 150);
			setTimeout(() => setExportSuccessNotice(null), 4000);
		}
	}, [sanitizedActiveTitle]);

	return {
		depthMode,
		setDepthMode,
		activeTab,
		setActiveTab,
		selectedTierId,
		setSelectedTierId: handleSelectTierId,
		stages,
		setStages,
		doctorDiscountPercent,
		setDoctorDiscountPercent,
		discountMode,
		discountModeError,
		isUpdatingDiscountMode,
		handleChangeDiscountMode,
		handleRetryDiscountMode,
		isDiscountBarOpen,
		setIsDiscountBarOpen,
		hasSavedServerPlan,
		isPriceFreezeBarOpen,
		setIsPriceFreezeBarOpen,
		priceFreezeStatus,
		priceFreezeError,
		isFreezingPrice,
		selectedFreezePolicy,
		setSelectedFreezePolicy,
		priceFrozenUntilLabel,
		handleFreezePrice,
		handleRefreshPriceFreeze,
		currentPlanId,
		planStatus,
		savedPlansList,
		handleSelectSavedPlanById,
		handleUpdateStageStatus,
		handleUpdatePlanStatus,
		expandedStageId,
		setExpandedStageId,
		approvedSuccessMessage,
		approvalErrorMessage,
		draftSavedNotice,
		exportSuccessNotice,
		computedTiers,
		activeTier,
		sanitizedActiveTitle,
		resetScrollTop,
		handleSelectDiagnosisPreset,
		handleGenerateFromTeeth,
		handleAddCustomStage,
		handleAddBundleToStages,
		handleAddItemToStage,
		handleRemoveItemFromStage,
		handleGenerateStageInvoice,
		handleApprove,
		handleSaveDraft,
		savePlanToApi,
		handlePrint,
		handleExportPdf,
		resetDraft,
		handleCloseWithReset,
		synthesized3TierPlan,
		isHydratingPlans,
		highlightedTooth,
		setHighlightedTooth,
		studioTeethData,
		handleApplySynthesizedPlan,
		handleSelectSynthesizedVariant,
	};
}
