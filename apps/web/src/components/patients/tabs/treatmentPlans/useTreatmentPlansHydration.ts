/**
 * useTreatmentPlansHydration.ts — Хук гидратации планов лечения из PostgreSQL 18 и расчёта 3-уровневых тарифов.
 * Мандаты 8b, 8zi: Декомпозиция монолита TreatmentPlansTab.tsx по протоколу /decomposer.
 */

import { useState, useMemo, useEffect, useRef } from "react";
import {
	splitLaborAndMaterials,
	PLAN_TIER_CONFIGS,
	formatShortEntityCode,
	resolveClinicDisplayName,
	resolveClinicTimeZone,
	rublesToKopecks,
	kopecksToRubles,
	sumKopecks,
	percentageOfKopecks,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { basisPointsFromPercent } from "../../../treatment-plans/planInsuranceCoverage";
import { buildCanonical3TierPlans } from "../../../treatment-plans/treatmentPlanCatalogData";
import { generateCompletedWorksActAndWriteOff } from "../../../treatment-plans/treatmentPlanMaterialEngine";
import type {
	TreatmentPlanStage,
	TreatmentPlanTier,
	TreatmentPlanTierId,
	TreatmentPlanItem,
} from "../../../treatment-plans/types";
import type { AnyTreatmentPlanItem } from "../../plansList/treatmentPlansListTypes";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { fetchPatientTreatmentPlansRawApi } from "../../../../services/patientsApi";
import {
	type TierCategory,
	type TreatmentTierOption,
	type PatientTreatmentPlanDto,
	type PatientTreatmentPlanItemDto,
	type PatientTreatmentPlanStageDto,
	DEMO_CANONICAL_TREATMENT_PLAN,
	EMPTY_PLANS,
	EMPTY_ITEMS,
} from "./treatmentPlansTabConstants";
import type { PatientGeneralInfo } from "../PatientGeneralInfoTab";

function readItemStr(item: object, key: string): string | undefined {
	const v = Reflect.get(item, key);
	return typeof v === "string" && v ? v : undefined;
}

function readItemNum(item: object, key: string): number | undefined {
	const v = Reflect.get(item, key);
	return typeof v === "number" && !Number.isNaN(v) ? v : undefined;
}

function parseTierPrices(raw: unknown): TreatmentPlanItem["tierPrices"] {
	if (!isPlainRecord(raw)) return undefined;
	const result: Record<string, number | undefined> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "number") result[k] = v;
	}
	return result;
}

function parsePlanStageDto(raw: unknown): PatientTreatmentPlanStageDto | null {
	if (!isPlainRecord(raw) || typeof raw.stageOrder !== "number" || typeof raw.stageName !== "string") {
		return null;
	}
	return {
		stageOrder: raw.stageOrder,
		stageName: raw.stageName,
		...(typeof raw.id === "string" ? { id: raw.id } : {}),
		...(typeof raw.completionPercentage === "number" ? { completionPercentage: raw.completionPercentage } : {}),
	};
}

function parsePlanItemDto(raw: unknown): PatientTreatmentPlanItemDto | null {
	if (!isPlainRecord(raw) || typeof raw.id !== "string") return null;
	const tierPrices = parseTierPrices(raw.tierPrices);
	return {
		id: raw.id,
		...(typeof raw.toothNumber === "number" || raw.toothNumber === null ? { toothNumber: raw.toothNumber } : {}),
		...(typeof raw.priceId === "string" ? { priceId: raw.priceId } : {}),
		...(typeof raw.serviceCode === "string" && raw.serviceCode.trim()
			? { serviceCode: raw.serviceCode.trim() }
			: {}),
		...(typeof raw.code804n === "string" && raw.code804n.trim()
			? { code804n: raw.code804n.trim() }
			: {}),
		...(typeof raw.name === "string" ? { name: raw.name } : {}),
		...(typeof raw.quantity === "number" ? { quantity: raw.quantity } : {}),
		...(typeof raw.price === "number" ? { price: raw.price } : {}),
		...(typeof raw.priceKopecks === "number" ? { priceKopecks: raw.priceKopecks } : {}),
		...(typeof raw.discount === "number" ? { discount: raw.discount } : {}),
		...(typeof raw.phase === "number" ? { phase: raw.phase } : {}),
		...(typeof raw.status === "string" ? { status: raw.status } : {}),
		...(typeof raw.isCompleted === "boolean" ? { isCompleted: raw.isCompleted } : {}),
		...(typeof raw.doctorName === "string" || raw.doctorName === null ? { doctorName: raw.doctorName } : {}),
		...(typeof raw.doctorSpecialty === "string" || raw.doctorSpecialty === null
			? { doctorSpecialty: raw.doctorSpecialty }
			: {}),
		...(tierPrices !== undefined ? { tierPrices } : {}),
	};
}

function parsePatientTreatmentPlanDto(raw: unknown): PatientTreatmentPlanDto | null {
	if (
		!isPlainRecord(raw) ||
		typeof raw.id !== "string" ||
		typeof raw.patientId !== "string" ||
		typeof raw.name !== "string" ||
		typeof raw.status !== "string" ||
		typeof raw.totalPrice !== "number" ||
		typeof raw.createdAt !== "string"
	) {
		return null;
	}
	const stages = Array.isArray(raw.stages)
		? raw.stages.map(parsePlanStageDto).filter((s): s is PatientTreatmentPlanStageDto => s !== null)
		: undefined;
	const items = Array.isArray(raw.items)
		? raw.items.map(parsePlanItemDto).filter((i): i is PatientTreatmentPlanItemDto => i !== null)
		: undefined;
	return {
		id: raw.id,
		patientId: raw.patientId,
		name: raw.name,
		status: raw.status,
		totalPrice: raw.totalPrice,
		createdAt: raw.createdAt,
		...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
		...(stages !== undefined ? { stages } : {}),
		...(items !== undefined ? { items } : {}),
		...(typeof raw.isAlternative === "boolean" ? { isAlternative: raw.isAlternative } : {}),
		...(typeof raw.alternativeTier === "string" || raw.alternativeTier === null
			? { alternativeTier: raw.alternativeTier }
			: {}),
		...(typeof raw.alternativeStatus === "string" ? { alternativeStatus: raw.alternativeStatus } : {}),
	};
}

function parseFetchedPlansResponse(data: unknown): PatientTreatmentPlanDto[] {
	const list = isPlainRecord(data) && Array.isArray(data.plans)
		? data.plans
		: Array.isArray(data)
			? data
			: [];
	return list
		.map(parsePatientTreatmentPlanDto)
		.filter((p): p is PatientTreatmentPlanDto => p !== null);
}

function parseTierCategory(raw: string | null | undefined): TierCategory | null {
	if (raw === "economy" || raw === "optimum" || raw === "premium") return raw;
	return null;
}

export interface UseTreatmentPlansHydrationParams {
	patient?: PatientGeneralInfo | null | undefined;
	patientId?: string | undefined;
	items?: readonly (TreatmentPlanItem | AnyTreatmentPlanItem)[] | undefined;
	plans?: readonly PatientTreatmentPlanDto[] | PatientTreatmentPlanDto[] | undefined;
	tiers?: readonly TreatmentTierOption[] | TreatmentTierOption[] | undefined;
	clinicName?: string | null | undefined;
	clinicTimezone?: string | null | undefined;
}

export function useTreatmentPlansHydration(params: UseTreatmentPlansHydrationParams) {
	const {
		patient,
		patientId: propPatientId,
		items: propItems = EMPTY_ITEMS,
		plans: propPlans = EMPTY_PLANS,
		tiers: propTiers,
		clinicName,
		clinicTimezone,
	} = params;

	const effectivePatientId = propPatientId || patient?.id;
	const [loadedPlans, setLoadedPlans] = useState<PatientTreatmentPlanDto[]>(
		Array.isArray(propPlans) ? [...propPlans] : []
	);
	const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [fetchError, setFetchError] = useState<string | null>(null);
	const [reloadTrigger, setReloadTrigger] = useState<number>(0);

	const [selectionState, setSelectionState] = useState<{
		planId: string | null;
		tier: TierCategory;
	} | null>(null);
	const [doctorDiscountPercent, setDoctorDiscountPercent] = useState<number>(0);
	const [bonusPointsToUseRub] = useState<number>(0);
	const fetchedPatientIdRef = useRef<string | null>(null);

	// Асинхронная гидратация планов лечения пациента из PostgreSQL 18
	useEffect(() => {
		if (propPlans && propPlans.length > 0) {
			setLoadedPlans([...propPlans]);
			setSelectedPlanId((prev) => prev ?? propPlans[0]?.id ?? null);
			return;
		}
		if (!effectivePatientId) {
			setIsLoading(false);
			return;
		}

		if (fetchedPatientIdRef.current === effectivePatientId && loadedPlans.length > 0 && reloadTrigger === 0) {
			return;
		}
		fetchedPatientIdRef.current = effectivePatientId;

		let isMounted = true;
		setIsLoading(true);
		setFetchError(null);

		fetchPatientTreatmentPlansRawApi(effectivePatientId)
			.then((data: unknown) => {
				if (!isMounted) return;
				const fetchedPlans = parseFetchedPlansResponse(data);
				if (fetchedPlans.length > 0) {
					setLoadedPlans(fetchedPlans);
					setSelectedPlanId((prev) => {
						if (prev && fetchedPlans.some((p) => p.id === prev)) return prev;
						return fetchedPlans[0]?.id ?? null;
					});
				} else if (isDemoShowcaseMode()) {
					setLoadedPlans([DEMO_CANONICAL_TREATMENT_PLAN]);
					setSelectedPlanId(DEMO_CANONICAL_TREATMENT_PLAN.id);
				} else {
					setLoadedPlans([]);
				}
			})
			.catch((err: unknown) => {
				if (!isMounted) return;
				if (isDemoShowcaseMode()) {
					setLoadedPlans([DEMO_CANONICAL_TREATMENT_PLAN]);
					setSelectedPlanId(DEMO_CANONICAL_TREATMENT_PLAN.id);
				} else {
					setFetchError(err instanceof Error ? err.message : "Не удалось загрузить планы лечения");
				}
			})
			.finally(() => {
				if (isMounted) setIsLoading(false);
			});

		return () => {
			isMounted = false;
		};
	}, [effectivePatientId, propPlans, reloadTrigger]);

	const activePlan = useMemo(() => {
		if (loadedPlans.length === 0) return null;
		return loadedPlans.find((p) => p.id === selectedPlanId) || loadedPlans[0] || null;
	}, [loadedPlans, selectedPlanId]);

	const activePlanId = activePlan?.id ?? null;
	const selectedTier: TierCategory | null =
		selectionState !== null && selectionState.planId === activePlanId
			? selectionState.tier
			: parseTierCategory(activePlan?.alternativeTier);
	const setSelectedTier = (tier: TierCategory | null) => {
		setSelectionState(tier === null ? null : { planId: activePlanId, tier });
	};

	// Динамические позиции плана лечения
	const effectiveItems: TreatmentPlanItem[] = useMemo(() => {
		if (propItems && propItems.length > 0) {
			return propItems.map((it, idx) => {
				const unitPrice =
					readItemNum(it, "unitPriceRub") ??
					readItemNum(it, "priceRub") ??
					readItemNum(it, "snapshotUnitPriceRub") ??
					0;
				const discount = readItemNum(it, "discountRub") ?? 0;
				const rawQty = readItemNum(it, "quantity");
				const quantity = rawQty !== undefined && rawQty > 0 ? rawQty : 1;
				const name =
					readItemStr(it, "name") ??
					readItemStr(it, "snapshotServiceName") ??
					"Услуга плана лечения";
				const category =
					readItemStr(it, "category") ??
					readItemStr(it, "snapshotServiceCategory") ??
					"Терапия";
				const code804n =
					readItemStr(it, "code804n") ?? readItemStr(it, "snapshotCode804n");
				const serviceCode =
					readItemStr(it, "serviceCode") ??
					readItemStr(it, "serviceId") ??
					readItemStr(it, "id") ??
					"SRV-ITEM";

				const parsedTierPrices = parseTierPrices(Reflect.get(it, "tierPrices"));
				const rawStageKind = readItemStr(it, "stageKind") ?? "stage_1_therapy";
				const rawStageNumber = readItemNum(it, "stageNumber") ?? 1;
				const rawStatus = readItemStr(it, "status") ?? "proposed";
				const isCompleted = Reflect.get(it, "isCompleted") === true || rawStatus === "completed";

				const itemRecord: TreatmentPlanItem = {
					id: readItemStr(it, "id") ?? `item-${idx}`,
					toothNumber: readItemNum(it, "toothNumber"),
					code804n,
					serviceCode: String(serviceCode),
					name,
					category,
					stageKind: rawStageKind,
					stageNumber: rawStageNumber,
					priceRub: unitPrice,
					unitPriceRub: unitPrice,
					discountRub: discount,
					quantity,
					isCompleted,
					status: rawStatus,
					doctorName: readItemStr(it, "doctorName") ?? null,
					doctorSpecialty: readItemStr(it, "doctorSpecialty") ?? null,
					...(parsedTierPrices ? { tierPrices: parsedTierPrices } : {}),
				};
				return itemRecord;
			});
		}
		const planItems = activePlan?.items && activePlan.items.length > 0
			? activePlan.items
			: (isDemoShowcaseMode() ? DEMO_CANONICAL_TREATMENT_PLAN.items : []);
		if (!planItems || planItems.length === 0) return [];

		return planItems.map((it) => {
			const rawPrice = it.price !== undefined ? Number(it.price) : 0;
			const unitPrice =
				rawPrice > 0
					? rawPrice
					: typeof it.priceKopecks === "number" && it.priceKopecks > 0
						? kopecksToRubles(it.priceKopecks)
						: rawPrice;
			const discount = it.discount !== undefined ? Number(it.discount) : 0;
			const quantity = it.quantity || 1;
			const toothNum = it.toothNumber ? parseInt(String(it.toothNumber), 10) : undefined;

			const resolvedCode804n = it.code804n || it.serviceCode || it.priceId || undefined;
			const resolvedServiceCode =
				it.serviceCode || it.code804n || it.priceId || it.id || "SRV-ITEM";

			const itemRecord: TreatmentPlanItem = {
				id: it.id,
				toothNumber: toothNum && !Number.isNaN(toothNum) ? toothNum : undefined,
				code804n: resolvedCode804n,
				serviceCode: resolvedServiceCode,
				name: it.name || "Услуга плана лечения",
				category: it.phase === 2 ? "Хирургия" : it.phase === 3 ? "Ортопедия" : "Терапия",
				stageKind: it.phase === 2 ? "stage_2_surgery" : it.phase === 3 ? "stage_3_orthopedics" : "stage_1_therapy",
				stageNumber: it.phase === 1 || it.phase === 2 || it.phase === 3 ? it.phase : 1,
				priceRub: unitPrice,
				unitPriceRub: unitPrice,
				discountRub: discount,
				quantity,
				isCompleted: Boolean(it.isCompleted),
				status: it.status || (it.isCompleted ? "completed" : "proposed"),
				doctorName: it.doctorName || null,
				doctorSpecialty: it.doctorSpecialty || null,
				tierPrices: it.tierPrices,
			};
			return itemRecord;
		});
	}, [propItems, activePlan]);

	// Базовые клинические этапы плана лечения для канонического 3-уровневого калькулятора и печати
	const planStages: TreatmentPlanStage[] = useMemo(() => {
		if (!effectiveItems || effectiveItems.length === 0) return [];

		const STAGE_DEFAULTS: Record<number, {
			stageKind: "stage_1_therapy" | "stage_2_surgery" | "stage_3_orthopedics" | "stage_custom";
			title: string;
			subtitle: string;
			clinicalGoal: string;
		}> = {
			1: {
				stageKind: "stage_1_therapy",
				title: "Этап 1: Неотложная помощь и терапевтическая санация",
				subtitle: "Терапевтический протокол",
				clinicalGoal: "Ликвидация болевого синдрома, купирование воспаления, лечение кариеса и корневых каналов",
			},
			2: {
				stageKind: "stage_2_surgery",
				title: "Этап 2: Хирургия и дентальная имплантация",
				subtitle: "Хирургический протокол",
				clinicalGoal: "Атравматичное удаление, костная пластика и установка имплантатов",
			},
			3: {
				stageKind: "stage_3_orthopedics",
				title: "Этап 3: Ортопедия и функциональная реабилитация",
				subtitle: "Ортопедический протокол",
				clinicalGoal: "Восстановление окклюзии, анатомической эстетики и артикуляции",
			},
		};

		// 1. Если в плане лечения из БД явно заданы этапы (stages) — отображаем их
		if (activePlan?.stages && activePlan.stages.length > 0) {
			const sortedStages = [...activePlan.stages].sort((a, b) => a.stageOrder - b.stageOrder);
			const stageOrderSet = new Set(sortedStages.map((s) => s.stageOrder));

			return sortedStages.map((stageDto) => {
				const order = stageDto.stageOrder;
				// Элементы, принадлежащие данному этапу (или неразмеченные элементы попадают в 1-й этап)
				const stageItems = effectiveItems.filter((it) => {
					if (it.stageNumber === order) return true;
					if (order === 1 && (!it.stageNumber || !stageOrderSet.has(it.stageNumber))) return true;
					return false;
				});

				const stageKopecks = sumKopecks(
					stageItems.map((it) =>
						rublesToKopecks(Math.max(0, (it.unitPriceRub || it.priceRub || 0) * (it.quantity || 1) - (it.discountRub || 0)))
					)
				);
				const stageRub = kopecksToRubles(stageKopecks);
				const def = STAGE_DEFAULTS[order] ?? {
					stageKind: "stage_custom" as const,
					title: stageDto.stageName || `Этап ${order}`,
					subtitle: "Клинический протокол",
					clinicalGoal: "Стоматологическая санация и реабилитация",
				};

				return {
					id: stageDto.id || `stage-${order}`,
					stageNumber: order,
					stageKind: def.stageKind,
					title: stageDto.stageName || def.title,
					subtitle: def.subtitle,
					clinicalGoal: def.clinicalGoal,
					totalRub: stageRub,
					totalKopecks: stageKopecks,
					estimatedVisits: Math.max(1, stageItems.length),
					estimatedWeeks: order,
					status: stageDto.completionPercentage === 100 ? ("completed" as const) : ("draft" as const),
					items: stageItems.map((it, idx) => ({
						id: it.id || `item-${order}-${idx}`,
						toothNumber: typeof it.toothNumber === "number" && !Number.isNaN(it.toothNumber) ? it.toothNumber : undefined,
						code804n: it.code804n || it.serviceCode || undefined,
						name: it.name || "Стоматологическая процедура",
						priceRub: typeof it.unitPriceRub === "number" && it.unitPriceRub > 0 ? it.unitPriceRub : (it.priceRub || 0),
						unitPriceRub: typeof it.unitPriceRub === "number" && it.unitPriceRub > 0 ? it.unitPriceRub : (it.priceRub || 0),
						discountRub: it.discountRub || 0,
						quantity: it.quantity || 1,
						stageKind: def.stageKind,
						isCompleted: it.isCompleted === true || it.status === "completed",
						tierPrices: it.tierPrices,
					})),
				};
			});
		}

		// 2. Если этапов в плане нет — группируем элементы по клиническим фазам (phase 1: терапия, 2: хирургия, 3: ортопедия)
		const uniquePhases = Array.from(new Set(effectiveItems.map((it) => it.stageNumber || 1))).sort((a, b) => a - b);
		const targetPhases = uniquePhases.length > 0 ? uniquePhases : [1];

		return targetPhases.map((phaseNum) => {
			const stageItems = effectiveItems.filter((it) => (it.stageNumber || 1) === phaseNum);
			const stageKopecks = sumKopecks(
				stageItems.map((it) =>
					rublesToKopecks(Math.max(0, (it.unitPriceRub || it.priceRub || 0) * (it.quantity || 1) - (it.discountRub || 0)))
				)
			);
			const stageRub = kopecksToRubles(stageKopecks);
			const def = STAGE_DEFAULTS[phaseNum] ?? {
				stageKind: "stage_custom" as const,
				title: `Этап ${phaseNum}: Клинический этап`,
				subtitle: "Клинический протокол",
				clinicalGoal: "Стоматологическая санация и реабилитация",
			};

			return {
				id: activePlan?.id ? `${activePlan.id}-phase-${phaseNum}` : `phase-${phaseNum}`,
				stageNumber: phaseNum,
				stageKind: def.stageKind,
				title: def.title,
				subtitle: def.subtitle,
				clinicalGoal: def.clinicalGoal,
				totalRub: stageRub,
				totalKopecks: stageKopecks,
				estimatedVisits: Math.max(1, stageItems.length),
				estimatedWeeks: phaseNum,
				status: "draft" as const,
				items: stageItems.map((it, idx) => ({
					id: it.id || `item-${phaseNum}-${idx}`,
					toothNumber: typeof it.toothNumber === "number" && !Number.isNaN(it.toothNumber) ? it.toothNumber : undefined,
					code804n: it.code804n || it.serviceCode || undefined,
					name: it.name || "Стоматологическая процедура",
					priceRub: typeof it.unitPriceRub === "number" && it.unitPriceRub > 0 ? it.unitPriceRub : (it.priceRub || 0),
					unitPriceRub: typeof it.unitPriceRub === "number" && it.unitPriceRub > 0 ? it.unitPriceRub : (it.priceRub || 0),
					discountRub: it.discountRub || 0,
					quantity: it.quantity || 1,
					stageKind: def.stageKind,
					isCompleted: it.isCompleted === true || it.status === "completed",
					tierPrices: it.tierPrices,
				})),
			};
		});
	}, [effectiveItems, activePlan]);

	// Канонический расчет 3 альтернативных тарифов без синтетических множителей (Мандат 8e)
	const canonicalTiers: readonly TreatmentPlanTier[] = useMemo(() => {
		if (planStages.length > 0) {
			return buildCanonical3TierPlans(planStages);
		}
		if (propTiers && propTiers.length > 0) {
			return propTiers.map((t) => {
				const tierId: TreatmentPlanTierId =
					t.id === "economy" || t.id === "premium" ? t.id : "optimum";
				return {
					tierId,
					title: t.title,
					subtitle: t.tagline,
					badge: t.badgeText || "",
					isRecommended: Boolean(t.isRecommended),
					totalRub: t.totalRub,
					totalKopecks: rublesToKopecks(t.totalRub),
					amountKopecks: BigInt(rublesToKopecks(t.totalRub)),
					warrantyYears: typeof t.warrantyYears === "number" ? t.warrantyYears : 1,
					keyAdvantages: [],
					stages: [],
				};
			});
		}
		return [];
	}, [planStages, propTiers]);

	// Динамический расчет тарифов на основе реальных позиций или переданных тарифов
	const effectiveTiers: TreatmentTierOption[] = useMemo(() => {
		if (propTiers && propTiers.length > 0) {
			return propTiers.map((t) => ({
				...t,
				tagline: t.tagline.replace(/E\.max/gi, "Премиальная безметалловая керамика"),
			}));
		}
		if (canonicalTiers && canonicalTiers.length > 0) {
			const planTitle = activePlan?.name || "Утверждённый план";
			const economyTier = canonicalTiers.find((t) => t.tierId === "economy");
			const optimumTier = canonicalTiers.find((t) => t.tierId === "optimum");
			const premiumTier = canonicalTiers.find((t) => t.tierId === "premium");

			return [
				{
					id: "economy",
					title: "Базовый вариант",
					tagline: PLAN_TIER_CONFIGS.economy.descriptionRu,
					totalRub: economyTier?.totalRub || 0,
					warrantyYears: typeof PLAN_TIER_CONFIGS.economy.warrantyYears === "number" ? PLAN_TIER_CONFIGS.economy.warrantyYears : 1,
					isRecommended: false,
					accentClass: "border-[var(--line)] bg-[var(--paper-soft)]",
					badgeText: PLAN_TIER_CONFIGS.economy.badgeRu,
				},
				{
					id: "optimum",
					title: planTitle,
					tagline: PLAN_TIER_CONFIGS.optimum.descriptionRu,
					totalRub: optimumTier?.totalRub || 0,
					warrantyYears: typeof PLAN_TIER_CONFIGS.optimum.warrantyYears === "number" ? PLAN_TIER_CONFIGS.optimum.warrantyYears : 3,
					isRecommended: true,
					accentClass: "border-[var(--teal,var(--brand-primary))] bg-[var(--teal-soft)] ring-1 ring-[var(--teal)]/30",
					badgeText: "Рекомендация клиники",
				},
				{
					id: "premium",
					title: "Премиум VIP",
					tagline: PLAN_TIER_CONFIGS.premium.descriptionRu,
					totalRub: premiumTier?.totalRub || 0,
					warrantyYears: 10,
					isRecommended: false,
					accentClass: "border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--teal)]/40",
					badgeText: PLAN_TIER_CONFIGS.premium.badgeRu,
				},
			];
		}
		return [];
	}, [propTiers, canonicalTiers, activePlan]);

	const hasActivePlans = effectiveTiers.length > 0 || loadedPlans.length > 0;

	const activeTierData = useMemo(() => {
		if (effectiveTiers.length === 0 || !selectedTier) return null;
		return effectiveTiers.find((t) => t.id === selectedTier) ?? null;
	}, [effectiveTiers, selectedTier]);

	const activeCanonicalTier: TreatmentPlanTier = useMemo(() => {
		const found = selectedTier
			? canonicalTiers.find((t) => t.tierId === selectedTier)
			: undefined;
		const resolvedFallback = found ?? canonicalTiers[0];
		if (resolvedFallback) return resolvedFallback;
		return {
			tierId: selectedTier ?? "economy",
			title: activeTierData?.title || activePlan?.name || "План лечения",
			subtitle: activeTierData?.tagline || "",
			badge: activeTierData?.badgeText || "",
			isRecommended: activeTierData?.isRecommended ?? false,
			totalRub: activeTierData?.totalRub || 0,
			totalKopecks: rublesToKopecks(activeTierData?.totalRub || 0),
			amountKopecks: BigInt(rublesToKopecks(activeTierData?.totalRub || 0)),
			warrantyYears: activeTierData?.warrantyYears || 1,
			keyAdvantages: [],
			stages: planStages,
		};
	}, [canonicalTiers, selectedTier, activeTierData, activePlan?.name, planStages]);

	// Данные для печатного Акта выполненных работ и списания ТМЦ (Мандат 8aq)
	const completedActData = useMemo(() => {
		const targetStage = planStages[0] || {
			id: activePlan?.id || "stage-1",
			stageNumber: 1,
			stageKind: "stage_1_therapy" as const,
			title: activePlan?.name || "План лечения",
			subtitle: "Терапевтический протокол",
			clinicalGoal: "Санация полости рта",
			totalRub: activeTierData?.totalRub || 0,
			totalKopecks: rublesToKopecks(activeTierData?.totalRub || 0),
			estimatedVisits: 1,
			estimatedWeeks: 1,
			status: "completed" as const,
			items: [],
		};

		const resolvedTz = resolveClinicTimeZone(clinicTimezone);
		const contractYear = getClinicWallClockParts(new Date(), resolvedTz).year;
		const patientCode = formatShortEntityCode(effectivePatientId, 6);
		const contractNumber = patientCode ? `D-${contractYear}-${patientCode}` : `D-${contractYear}`;
		const resolvedClinicName = resolveClinicDisplayName(clinicName, {
			isDemo: isDemoShowcaseMode(),
			demoFallback: "Клиника DENTE",
		});
		return generateCompletedWorksActAndWriteOff({
			stage: targetStage,
			contractNumber,
			patientId: effectivePatientId || "",
			patientName: patient?.fullName?.trim() || "",
			doctorFullName: "",
			clinicName: resolvedClinicName,
			clinicTimezone: resolvedTz,
		});
	}, [planStages, activePlan, activeTierData, effectivePatientId, patient, clinicName, clinicTimezone]);

	const discountedTotalKopecks = useMemo(() => {
		if (!activeTierData) return 0;
		const baseKopecks = rublesToKopecks(activeTierData.totalRub);
		const clampedPercent = Math.min(100, Math.max(0, doctorDiscountPercent));
		const bp = clampedPercent > 0 ? basisPointsFromPercent(clampedPercent) : null;
		const doctorDiscountKopecks = bp !== null ? percentageOfKopecks(baseKopecks, bp) : 0;
		const bonusPointsKopecks = rublesToKopecks(bonusPointsToUseRub);
		return Math.max(0, baseKopecks - doctorDiscountKopecks - bonusPointsKopecks);
	}, [activeTierData, doctorDiscountPercent, bonusPointsToUseRub]);

	const discountedTotalRub = useMemo(() => {
		return kopecksToRubles(discountedTotalKopecks);
	}, [discountedTotalKopecks]);

	return {
		effectivePatientId,
		loadedPlans,
		selectedPlanId,
		setSelectedPlanId,
		isLoading,
		fetchError,
		setReloadTrigger,
		activePlan,
		effectiveItems,
		planStages,
		canonicalTiers,
		effectiveTiers,
		hasActivePlans,
		activeTierData,
		activeCanonicalTier,
		completedActData,
		selectedTier,
		setSelectedTier,
		doctorDiscountPercent,
		setDoctorDiscountPercent,
		discountedTotalKopecks,
		discountedTotalRub,
	};
}
