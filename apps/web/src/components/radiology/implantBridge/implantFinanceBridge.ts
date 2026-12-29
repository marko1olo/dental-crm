/**
 * implantFinanceBridge.ts — интеграция КЛКТ с кассой, финансовым актом и сметой лечения.
 * Mandate 8b: Модульность.
 * Mandate 8e: Doctor Autonomy.
 * Mandate 8n: Суверенитет соло-врача (быстрое добавление в счёт без лишних шагов).
 */

import type { TreatmentPlanItem } from "../../treatment-plans/types";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { useVisitStore } from "../../../store/visitStore";
import { useDocumentStore } from "../../../store/documentStore";
import {
	type AddCbctToFinanceParams,
	type AddCbctSurgicalToFinanceParams,
	type SurgicalFinanceExportResult,
	STATUTORY_CBCT_804N,
	getImplantBrandTitle,
} from "./implantBridgeTypes";
import {
	getFallbackBoneGraftRub,
	getFallbackBoneGraftSmallRub,
	getFallbackCbctRub,
	getFallbackGbrRub,
	getFallbackHealingAbutmentStageRub,
	getFallbackImplantGenericRub,
	getFallbackImplantPriceRub,
	getFallbackSinusLiftClosedRub,
	getFallbackSinusLiftOpenRub,
} from "../radiologyPriceFallback";
import { resolveRadiologyPrice, rubPriceToKopecks } from "../radiologyPriceSource";
import { savePersistedCustomPlanItem } from "./implantPlanBuilder";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

function addRublesToStoredDocumentTotal(
	rawCurrent: string | undefined,
	deltaRub: number,
	fieldName: string,
): string | null {
	const trimmed = typeof rawCurrent === "string" ? rawCurrent.trim() : "";
	let currentKop = 0;
	if (trimmed !== "") {
		const parsedKop = parseStrictRublesToKopecks(trimmed);
		if (parsedKop === null) {
			clientLogger.warn("[implantFinanceBridge] Corrupted stored total, skipping silent zeroing", {
				module: "implantFinanceBridge",
				fieldName,
				rawCurrent,
				deltaRub,
			});
			return null;
		}
		currentKop = parsedKop;
	}
	const deltaKop = rublesToKopecks(deltaRub);
	return String(kopecksToRubles(BigInt(currentKop) + BigInt(deltaKop)));
}

/**
 * 1. Добавление услуги КЛКТ (A06.07.013) в финансовый акт визита:
 */
export function addCbctServiceToVisitFinanceAct(params: AddCbctToFinanceParams = {}): {
	code: string;
	title: string;
	priceRub: number | null;
	priceKopecks: number | null;
	amountKopecks: bigint | null;
} {
	const priceRub = params.priceRub ?? STATUTORY_CBCT_804N.basePriceRub;
	const priceKopecks =
		params.priceKopecks ?? (priceRub !== null ? rublesToKopecks(priceRub) : null);
	const amountKopecks =
		params.amountKopecks ?? (priceKopecks !== null ? BigInt(priceKopecks) : null);
	const priceLabel =
		priceRub !== null ? `— ${priceRub.toLocaleString("ru-RU")} ₽` : "(цена не задана в прейскуранте)";
	const toothCode = params.toothFdi ? String(params.toothFdi) : undefined;
	const toothSuffix = toothCode ? ` (область зуба #${toothCode})` : "";
	const serviceRecord = {
		code: STATUTORY_CBCT_804N.code804n,
		title: `${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix}`,
		priceRub,
		priceKopecks,
		amountKopecks,
	};

	let hasFailure = false;

	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const line = `[${STATUTORY_CBCT_804N.code804n}] ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} ${priceLabel}`;
				const prevPlan = (prev.treatmentPlan || "").trim();
				return { ...prev, treatmentPlan: prevPlan ? `${prevPlan}\n${line}` : line };
			});
		}
	} catch (error) {
		hasFailure = true;
		clientLogger.error("[implantFinanceBridge] Failed to update visit note form with CBCT service", error, {
			module: "implantFinanceBridge",
		});
	}

	try {
		const docState = useDocumentStore.getState();
		if (docState && typeof docState.setCompletedActServicesSummary === "function") {
			const actLine = `${STATUTORY_CBCT_804N.code804n} ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} ${priceLabel}`;
			const prevSummary = (docState.completedActServicesSummary || "").trim();
			docState.setCompletedActServicesSummary(prevSummary ? `${prevSummary}\n${actLine}` : actLine);
			if (priceRub !== null) {
				const nextActTotal = addRublesToStoredDocumentTotal(
					docState.completedActTotalRub,
					priceRub,
					"completedActTotalRub",
				);
				if (nextActTotal !== null) {
					docState.setCompletedActTotalRub(nextActTotal);
				}
			}
		}
	} catch (error) {
		hasFailure = true;
		clientLogger.error("[implantFinanceBridge] Failed to update document store completed act summary", error, {
			module: "implantFinanceBridge",
		});
	}

	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("billing:add-services-to-invoice", {
						toothNumber: params.toothFdi,
						toothCode,
						services: [
							{
								code: STATUTORY_CBCT_804N.code804n,
								title: `${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix}`,
								...(priceRub !== null ? { price: priceRub, priceRub } : {}),
								...(priceKopecks !== null ? { priceKopecks } : {}),
								...(amountKopecks !== null ? { amountKopecks } : {}),
								quantity: 1,
								toothCode,
								category: "radiology",
							},
						],
						source: "cbct_studio",
					});
		} catch (error) {
			hasFailure = true;
			clientLogger.error("[implantFinanceBridge] Failed to dispatch invoice service event", error, {
				module: "implantFinanceBridge",
			});
		}
	}

	if (hasFailure) {
		showToast("Не удалось полностью добавить услугу КЛКТ в финансовый акт", "error");
	}

	return serviceRecord;
}

/**
 * 2. Добавление услуги КЛКТ (A06.07.013) в смету плана лечения:
 */
export function addCbctServiceToTreatmentPlan(params: AddCbctToFinanceParams = {}): TreatmentPlanItem {
	const resolvedFromBook =
		params.priceRub !== undefined
			? { priceRub: params.priceRub, fromPricelist: false }
			: resolveRadiologyPrice(STATUTORY_CBCT_804N.code804n, getFallbackCbctRub());
	const resolvedPriceRub = resolvedFromBook.priceRub;
	const priceRub = resolvedPriceRub ?? 0;
	const requiresManualPricing = resolvedPriceRub === null;
	const toothCode = params.toothFdi ? String(params.toothFdi) : undefined;
	const toothSuffix = toothCode ? ` (область зуба #${toothCode})` : "";

	const planItem: TreatmentPlanItem = {
		id: `plan-cbct-${Date.now()}`,
		toothNumber: params.toothFdi,
		serviceCode: STATUTORY_CBCT_804N.code804n,
		code804n: STATUTORY_CBCT_804N.code804n,
		name: `${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix}`,
		category: "Диагностика",
		priceRub,
		unitPriceRub: priceRub,
		discountRub: 0,
		quantity: 1,
		phase: 1,
		stageKind: "stage_1_therapy",
		isAuto: false,
		fromCatalog: params.priceRub === undefined ? resolvedFromBook.fromPricelist : false,
		isDraft: requiresManualPricing,
		requiresManualPricing,
		materials: "Конусно-лучевой компьютерный томограф (КЛКТ)",
		clinicalRationale: "3D-томография челюстно-лицевой области для оценки плотности кости, топографии нижнечелюстного канала / верхнечелюстного синуса и анатомических ориентиров перед имплантацией/вмешательством",
	};

	if (params.patientId) {
		savePersistedCustomPlanItem(params.patientId, planItem);
	}

	let hasFailure = false;
	try {
		const docState = useDocumentStore.getState();
		if (docState && typeof docState.setTreatmentPlanStages === "function") {
			const currentStages = docState.treatmentPlanStages || "";
			const stagePriceText = resolvedPriceRub !== null ? ` (${resolvedPriceRub} ₽)` : "";
			const stageLine = `Диагностика и КЛКТ | ${STATUTORY_CBCT_804N.code804n} ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} | 1-й день | 3D-планирование и анатомическая безопасность | ${resolvedPriceRub ?? ""}`;

			if (currentStages.includes("Диагностика")) {
				const updatedStages = currentStages.replace(/(Диагностика[^\n|]*\|)([^|]+)(\|[^\n]*)/, (_match, p1, p2, p3) => {
					const cleanP2 = p2.trim();
					return cleanP2.includes(STATUTORY_CBCT_804N.code804n)
						? `${p1} ${cleanP2} ${p3}`
						: `${p1} ${cleanP2}, ${STATUTORY_CBCT_804N.code804n} КЛКТ 3D${stagePriceText} ${p3}`;
				});
				docState.setTreatmentPlanStages(updatedStages);
			} else {
				docState.setTreatmentPlanStages(currentStages ? `${currentStages}\n${stageLine}` : stageLine);
			}

			if (resolvedPriceRub !== null) {
				const nextPlanTotal = addRublesToStoredDocumentTotal(
					docState.treatmentPlanEstimatedTotalRub,
					resolvedPriceRub,
					"treatmentPlanEstimatedTotalRub",
				);
				if (nextPlanTotal !== null) {
					docState.setTreatmentPlanEstimatedTotalRub(nextPlanTotal);
				}
			}
		}
	} catch (error) {
		hasFailure = true;
		clientLogger.error("[implantFinanceBridge] Failed to update document store treatment plan stages", error, {
			module: "implantFinanceBridge",
		});
	}

	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("treatment-plan:add-item", {
						item: planItem,
						toothNumber: params.toothFdi,
						patientId: params.patientId,
					});
		} catch (error) {
			hasFailure = true;
			clientLogger.error("[implantFinanceBridge] Failed to dispatch treatment plan item event", error, {
				module: "implantFinanceBridge",
			});
		}
	}

	if (hasFailure) {
		showToast("Не удалось полностью добавить услугу КЛКТ в план лечения", "error");
	}

	return planItem;
}

/**
 * 3. Добавление полного хирургического пакета в финансовый наряд визита.
 */
export function addCbctSurgicalToVisitFinance(params: AddCbctSurgicalToFinanceParams): SurgicalFinanceExportResult {
	const brandTitle = getImplantBrandTitle(params.implantSpec.brand);
	const diamStr = params.implantSpec.diameterMm.toFixed(1);
	const lenStr = params.implantSpec.lengthMm.toFixed(1);
	const toothCode = String(params.toothFdi);
	const toothSuffix = ` (область зуба #${toothCode})`;

	const implantPrice = resolveRadiologyPrice(
		"A16.07.054.001",
		getFallbackImplantPriceRub(params.implantSpec.brand) ?? getFallbackImplantGenericRub(),
	).priceRub;
	const cbctPrice = resolveRadiologyPrice(STATUTORY_CBCT_804N.code804n, getFallbackCbctRub()).priceRub;
	const abutmentPrice = resolveRadiologyPrice(
		"A16.07.054.002",
		getFallbackHealingAbutmentStageRub(),
	).priceRub;

	// ROT-030: копейки всегда выводятся из итоговой цены через money.ts, без float-умножений.
	const financeService = (code: string, title: string, priceRub: number | null) => {
		const priceKopecks = priceRub !== null ? rubPriceToKopecks(priceRub) : null;
		return {
			code,
			title,
			priceRub,
			priceKopecks,
			amountKopecks: priceKopecks !== null ? BigInt(priceKopecks) : null,
		};
	};

	const services: ReturnType<typeof financeService>[] = [
		financeService(
			STATUTORY_CBCT_804N.code804n,
			`${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix}`,
			cbctPrice,
		),
		financeService(
			"A16.07.054.001",
			`Внутрикостная дентальная имплантация: ${brandTitle} (Ø${diamStr} × ${lenStr} мм)${toothSuffix}`,
			implantPrice,
		),
	];

	const isMaxillaSinus = params.toothFdi >= 14 && params.toothFdi <= 27;
	const h = typeof params.ridgeHeightMm === "number" ? params.ridgeHeightMm : null;
	const w = typeof params.ridgeWidthMm === "number" ? params.ridgeWidthMm : null;

	if (isMaxillaSinus && h !== null && h < 5.0) {
		services.push(
			financeService(
				"A16.07.041.001",
				`Открытый синус-лифтинг с латеральным костным окном${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041.001", getFallbackSinusLiftOpenRub()).priceRub,
			),
			financeService(
				"A16.07.041",
				`Костная пластика: остеопластический ксенографт (1.0 г)${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", getFallbackBoneGraftRub()).priceRub,
			),
		);
	} else if (isMaxillaSinus && h !== null && h < 10.0) {
		services.push(
			financeService(
				"A16.07.041.002",
				`Закрытый транскрестальный синус-лифтинг${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041.002", getFallbackSinusLiftClosedRub()).priceRub,
			),
			financeService(
				"A16.07.041",
				`Костная пластика: остеопластический ксенографт (0.5 см³)${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", getFallbackBoneGraftSmallRub()).priceRub,
			),
		);
	} else if (w !== null && w < 5.5) {
		services.push(
			financeService(
				"A16.07.041",
				`Направленная костная регенерация (НКР) альвеолярного гребня ксенографтом${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", getFallbackGbrRub()).priceRub,
			),
		);
	}

	services.push(
		financeService(
			"A16.07.054.002",
			`Установка титанового формирователя десны Healing Abutment${toothSuffix}`,
			abutmentPrice,
		),
	);

	const hasUnpricedServices = services.some((s) => s.priceRub === null || s.priceKopecks === null);
	const pricedServices = services.filter(
		(s): s is typeof s & { priceRub: number; priceKopecks: number } =>
			s.priceRub !== null && s.priceKopecks !== null,
	);
	const totalRub: number | null = hasUnpricedServices
		? null
		: pricedServices.reduce((acc, s) => acc + s.priceRub, 0);
	const totalKopecks: bigint | null = hasUnpricedServices
		? null
		: BigInt(pricedServices.reduce((acc, s) => acc + s.priceKopecks, 0));
	const formatSvcLine = (s: (typeof services)[number]) =>
		s.priceRub !== null
			? `${s.title} — ${s.priceRub.toLocaleString("ru-RU")} ₽`
			: `${s.title} (цена не задана в прейскуранте)`;

	let hasFailure = false;

	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const lines = services.map((s) => `[${s.code}] ${formatSvcLine(s)}`).join("\n");
				const prevPlan = (prev.treatmentPlan || "").trim();
				return { ...prev, treatmentPlan: prevPlan ? `${prevPlan}\n${lines}` : lines };
			});
		}
	} catch (error) {
		hasFailure = true;
		clientLogger.error("[implantFinanceBridge] Failed to update visit note form with surgical package", error, {
			module: "implantFinanceBridge",
		});
	}

	try {
		const docState = useDocumentStore.getState();
		if (docState && typeof docState.setCompletedActServicesSummary === "function") {
			const actLines = services.map((s) => `${s.code} ${formatSvcLine(s)}`).join("\n");
			const prevSummary = (docState.completedActServicesSummary || "").trim();
			docState.setCompletedActServicesSummary(prevSummary ? `${prevSummary}\n${actLines}` : actLines);
			if (totalRub !== null) {
				const nextSurgicalActTotal = addRublesToStoredDocumentTotal(
					docState.completedActTotalRub,
					totalRub,
					"completedActTotalRub",
				);
				if (nextSurgicalActTotal !== null) {
					docState.setCompletedActTotalRub(nextSurgicalActTotal);
				}
			}
		}
	} catch (error) {
		hasFailure = true;
		clientLogger.error("[implantFinanceBridge] Failed to update document store with surgical act", error, {
			module: "implantFinanceBridge",
		});
	}

	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("billing:add-services-to-invoice", {
						toothNumber: params.toothFdi,
						toothCode,
						source: "cbct_studio_surgery",
						services: services.map((s) => ({
							code: s.code,
							title: s.title,
							...(s.priceRub !== null ? { price: s.priceRub, priceRub: s.priceRub } : {}),
							...(s.priceKopecks !== null ? { priceKopecks: s.priceKopecks } : {}),
							...(s.amountKopecks !== null ? { amountKopecks: s.amountKopecks } : {}),
							quantity: 1,
							toothCode,
							category: "surgery",
						})),
					});
		} catch (error) {
			hasFailure = true;
			clientLogger.error("[implantFinanceBridge] Failed to dispatch surgical invoice services", error, {
				module: "implantFinanceBridge",
			});
		}
	}

	if (typeof window !== "undefined") {
		try {
			const setToothState = useVisitStore.getState().setToothState;
			if (typeof setToothState === "function") {
				setToothState(toothCode, "planned");
			}
			emitClinicEvent("odontogram:update-tooth", {
						toothNumber: params.toothFdi,
						toothCode,
						state: "Implant",
						brand: params.implantSpec.brand,
						diameterMm: params.implantSpec.diameterMm,
						lengthMm: params.implantSpec.lengthMm,
					});
		} catch (error) {
			hasFailure = true;
			clientLogger.error("[implantFinanceBridge] Failed to update tooth state", error, {
				module: "implantFinanceBridge",
			});
		}
	}

	if (hasFailure) {
		showToast("Не удалось добавить операцию в смету визита", "error", 6000);
	} else if (totalRub !== null) {
		showToast(
			`Операция имплантации #${params.toothFdi} (${brandTitle}) и костная пластика (${totalRub.toLocaleString("ru-RU")} ₽) добавлены в смету визита!`,
			"success",
			5000,
		);
	} else {
		showToast(
			`Операция имплантации #${params.toothFdi} (${brandTitle}) добавлена в смету визита — часть цен не задана в прейскуранте`,
			"success",
			5000,
		);
	}
	return { services, totalRub, totalKopecks, hasUnpricedServices };
}

/**
 * 4. Комбинированное добавление услуги КЛКТ (A06.07.013) одновременно в акт визита и план лечения.
 */
export function addCbctToFinanceAndPlan(params: AddCbctToFinanceParams = {}): {
	actService: { code: string; title: string; priceRub: number | null };
	planItem: TreatmentPlanItem;
} {
	const actService = addCbctServiceToVisitFinanceAct(params);
	const planItem = addCbctServiceToTreatmentPlan(params);

	showToast(
		actService.priceRub !== null
			? `Услуга КЛКТ [${STATUTORY_CBCT_804N.code804n}] (${actService.priceRub.toLocaleString("ru-RU")} ₽) добавлена в финансовый акт и смету плана лечения!`
			: `Услуга КЛКТ [${STATUTORY_CBCT_804N.code804n}] добавлена в финансовый акт и смету плана лечения — цена не задана в прейскуранте`,
		"success",
		4500,
	);

	return { actService, planItem };
}
