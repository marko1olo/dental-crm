/**
 * implantFinanceBridge.ts — интеграция КЛКТ с кассой, финансовым актом и сметой лечения.
 * Mandate 8b: Модульность.
 * Mandate 8e: Doctor Autonomy.
 * Mandate 8n: Суверенитет соло-врача (1-клик биллинг, ноль бюрократии).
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
	FALLBACK_BONE_GRAFT_RUB,
	FALLBACK_BONE_GRAFT_SMALL_RUB,
	FALLBACK_CBCT_RUB,
	FALLBACK_GBR_RUB,
	FALLBACK_HEALING_ABUTMENT_STAGE_RUB,
	FALLBACK_IMPLANT_GENERIC_RUB,
	FALLBACK_IMPLANT_PRICES_RUB,
	FALLBACK_SINUS_LIFT_CLOSED_RUB,
	FALLBACK_SINUS_LIFT_OPEN_RUB,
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
 * 1. Добавление услуги КЛКТ (A06.07.013) в финансовый акт визита (1-клик):
 */
export function addCbctServiceToVisitFinanceAct(params: AddCbctToFinanceParams = {}): {
	code: string;
	title: string;
	priceRub: number;
	priceKopecks: number;
	amountKopecks: bigint;
} {
	const priceRub = params.priceRub ?? STATUTORY_CBCT_804N.basePriceRub;
	const priceKopecks = params.priceKopecks ?? rublesToKopecks(priceRub);
	const amountKopecks = params.amountKopecks ?? BigInt(priceKopecks);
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
				const line = `[${STATUTORY_CBCT_804N.code804n}] ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} — ${priceRub.toLocaleString("ru-RU")} ₽`;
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
			const actLine = `${STATUTORY_CBCT_804N.code804n} ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} — ${priceRub.toLocaleString("ru-RU")} ₽`;
			const prevSummary = (docState.completedActServicesSummary || "").trim();
			docState.setCompletedActServicesSummary(prevSummary ? `${prevSummary}\n${actLine}` : actLine);
			const nextActTotal = addRublesToStoredDocumentTotal(
				docState.completedActTotalRub,
				priceRub,
				"completedActTotalRub",
			);
			if (nextActTotal !== null) {
				docState.setCompletedActTotalRub(nextActTotal);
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
								price: priceRub,
								priceRub,
								priceKopecks,
								amountKopecks,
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
 * 2. Добавление услуги КЛКТ (A06.07.012) в смету плана лечения (1-клик):
 */
export function addCbctServiceToTreatmentPlan(params: AddCbctToFinanceParams = {}): TreatmentPlanItem {
	const priceRub = params.priceRub ?? STATUTORY_CBCT_804N.basePriceRub;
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
			const stageLine = `Диагностика и КЛКТ | ${STATUTORY_CBCT_804N.code804n} ${STATUTORY_CBCT_804N.statutoryTitle804n}${toothSuffix} | 1-й день | 3D-планирование и анатомическая безопасность | ${priceRub}`;

			if (currentStages.includes("Диагностика")) {
				const updatedStages = currentStages.replace(/(Диагностика[^\n|]*\|)([^|]+)(\|[^\n]*)/, (_match, p1, p2, p3) => {
					const cleanP2 = p2.trim();
					return cleanP2.includes(STATUTORY_CBCT_804N.code804n)
						? `${p1} ${cleanP2} ${p3}`
						: `${p1} ${cleanP2}, ${STATUTORY_CBCT_804N.code804n} КЛКТ 3D (${priceRub} ₽) ${p3}`;
				});
				docState.setTreatmentPlanStages(updatedStages);
			} else {
				docState.setTreatmentPlanStages(currentStages ? `${currentStages}\n${stageLine}` : stageLine);
			}

			const nextPlanTotal = addRublesToStoredDocumentTotal(
				docState.treatmentPlanEstimatedTotalRub,
				priceRub,
				"treatmentPlanEstimatedTotalRub",
			);
			if (nextPlanTotal !== null) {
				docState.setTreatmentPlanEstimatedTotalRub(nextPlanTotal);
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

	// FALLBACK_UNTIL_PRICEBOOK: цена имплантации — из прайс-листа PG18 по A16.07.054.001,
	// брендовый фолбэк — в radiologyPriceFallback.ts.
	const implantPrice = resolveRadiologyPrice(
		"A16.07.054.001",
		FALLBACK_IMPLANT_PRICES_RUB[params.implantSpec.brand] ?? FALLBACK_IMPLANT_GENERIC_RUB,
	).priceRub;
	const cbctPrice = resolveRadiologyPrice(STATUTORY_CBCT_804N.code804n, FALLBACK_CBCT_RUB).priceRub;
	const abutmentPrice = resolveRadiologyPrice("A16.07.054.002", FALLBACK_HEALING_ABUTMENT_STAGE_RUB).priceRub;

	// ROT-030: копейки всегда выводятся из итоговой цены через money.ts, без float-умножений.
	const financeService = (code: string, title: string, priceRub: number) => ({
		code,
		title,
		priceRub,
		priceKopecks: rubPriceToKopecks(priceRub),
		amountKopecks: BigInt(rubPriceToKopecks(priceRub)),
	});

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
				resolveRadiologyPrice("A16.07.041.001", FALLBACK_SINUS_LIFT_OPEN_RUB).priceRub,
			),
			financeService(
				"A16.07.041",
				`Костная пластика: остеопластический ксенографт (1.0 г)${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", FALLBACK_BONE_GRAFT_RUB).priceRub,
			),
		);
	} else if (isMaxillaSinus && h !== null && h < 10.0) {
		services.push(
			financeService(
				"A16.07.041.002",
				`Закрытый транскрестальный синус-лифтинг${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041.002", FALLBACK_SINUS_LIFT_CLOSED_RUB).priceRub,
			),
			financeService(
				"A16.07.041",
				`Костная пластика: остеопластический ксенографт (0.5 см³)${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", FALLBACK_BONE_GRAFT_SMALL_RUB).priceRub,
			),
		);
	} else if (w !== null && w < 5.5) {
		services.push(
			financeService(
				"A16.07.041",
				`Направленная костная регенерация (НКР) альвеолярного гребня ксенографтом${toothSuffix}`,
				resolveRadiologyPrice("A16.07.041", FALLBACK_GBR_RUB).priceRub,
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

	const totalRub = services.reduce((acc, s) => acc + s.priceRub, 0);
	const totalKopecks = BigInt(services.reduce((acc, s) => acc + s.priceKopecks, 0));

	let hasFailure = false;

	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const lines = services.map((s) => `[${s.code}] ${s.title} — ${s.priceRub.toLocaleString("ru-RU")} ₽`).join("\n");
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
			const actLines = services.map((s) => `${s.code} ${s.title} — ${s.priceRub.toLocaleString("ru-RU")} ₽`).join("\n");
			const prevSummary = (docState.completedActServicesSummary || "").trim();
			docState.setCompletedActServicesSummary(prevSummary ? `${prevSummary}\n${actLines}` : actLines);
			const nextSurgicalActTotal = addRublesToStoredDocumentTotal(
				docState.completedActTotalRub,
				totalRub,
				"completedActTotalRub",
			);
			if (nextSurgicalActTotal !== null) {
				docState.setCompletedActTotalRub(nextSurgicalActTotal);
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
							price: s.priceRub,
							priceRub: s.priceRub,
							priceKopecks: s.priceKopecks,
							amountKopecks: s.amountKopecks,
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
	} else {
		showToast(
			`Операция имплантации #${params.toothFdi} (${brandTitle}) и костная пластика (${totalRub.toLocaleString("ru-RU")} ₽) добавлены в смету визита!`,
			"success",
			5000,
		);
	}
	return { services, totalRub, totalKopecks };
}

/**
 * 4. Комбинированное добавление услуги КЛКТ (A06.07.012) в 1 клик
 * одновременно в финансовый акт визита И в смету плана лечения (Мандаты 8e, 8n).
 */
export function addCbctToFinanceAndPlan(params: AddCbctToFinanceParams = {}): {
	actService: { code: string; title: string; priceRub: number };
	planItem: TreatmentPlanItem;
} {
	const actService = addCbctServiceToVisitFinanceAct(params);
	const planItem = addCbctServiceToTreatmentPlan(params);

	showToast(
		`Услуга КЛКТ [${STATUTORY_CBCT_804N.code804n}] (${actService.priceRub.toLocaleString("ru-RU")} ₽) добавлена в финансовый акт и смету плана лечения!`,
		"success",
		4500,
	);

	return { actService, planItem };
}
