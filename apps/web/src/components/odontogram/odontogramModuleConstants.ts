import { rublesToKopecks, type CatalogItemLike } from "@dental/shared";
import type { ToothState, ToothData } from "./ToothChart";
import {
	ALL_ADULT_TEETH_NUMBERS,
	PEDIATRIC_TOP_TEETH,
	PEDIATRIC_BOTTOM_TEETH,
	createDefaultAdultTeethData,
} from "./ToothChart";
import type { PanelSubject } from "../../lib/panelStateText";
import { DEMO_SHOWCASE_TEETH } from "../treatment-plans/treatmentPlanStagesEngine";
import {
	resolveClinicalServiceBundlesAgainstCatalog,
	type ClinicalServiceBundle,
} from "../visit/clinicalServiceBundles";
import {
	generateSoapFromOdontogramFinding,
	generateSoapFromOdontogramStates,
} from "../../lib/clinicalProtocols";

import { useVisitStore } from "../../store/visitStore";
import { toVisitToothUiState } from "../visit/useVisitEmkToothSync";
import { logger } from "../../utils/logger";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { buildOrgScopedStorageKey } from "../../lib/orgScope";

export interface GetClinicalBundleOptions {
	readonly catalog?: readonly CatalogItemLike[] | null | undefined;
	readonly isDemoMode?: boolean | undefined;
}

export function getClinicalBundleForToothState(
	state: ToothState,
	toothNumber?: number,
	options?: GetClinicalBundleOptions,
): ClinicalServiceBundle | null {
	const bundles = resolveClinicalServiceBundlesAgainstCatalog(
		options?.catalog ?? [],
		options?.isDemoMode !== undefined ? { isDemoMode: options.isDemoMode } : undefined,
	);
	if (state === "Caries") {
		return bundles.find((b) => b.id === "caries") ?? null;
	}
	if (state === "Defective_Restoration") {
		return (
			bundles.find((b) => b.id === "defective_restoration") ??
			bundles.find((b) => b.id === "caries") ??
			null
		);
	}
	if (state === "Calculus") {
		return (
			bundles.find((b) => b.id === "hygiene") ??
			bundles.find((b) => b.id === "caries") ??
			null
		);
	}
	if (
		state === "Periodontitis" ||
		state === "Periodontitis_Mild" ||
		state === "Periodontitis_Moderate" ||
		state === "Periodontitis_Severe"
	) {
		return (
			bundles.find((b) => b.id === "periodontitis") ??
			bundles.find((b) => b.id === "endo_1") ??
			null
		);
	}
	if (state === "Pulpitis") {
		const isMolar =
			toothNumber !== undefined &&
			[16, 17, 18, 26, 27, 28, 36, 37, 38, 46, 47, 48].includes(toothNumber);
		if (isMolar) {
			const mBundle = bundles.find((b) => b.id === "endo_3");
			if (mBundle) return mBundle;
		}
		return bundles.find((b) => b.id === "endo_1") ?? null;
	}
	if (
		state === "Missing" ||
		state === "Root" ||
		state === "Extracted"
	) {
		return (
			bundles.find((b) => b.id === "surgery_extraction") ?? null
		);
	}
	if (state === "Veneer") {
		return (
			bundles.find((b) => b.id === "veneer") ??
			bundles.find((b) => b.id === "crown") ??
			null
		);
	}
	if (state === "Inlay") {
		return (
			bundles.find((b) => b.id === "inlay") ??
			bundles.find((b) => b.id === "crown") ??
			null
		);
	}
	if (
		state === "Crown" ||
		state === "Bridge" ||
		state === "Bridge_Abutment" ||
		state === "Planned_Crown"
	) {
		return bundles.find((b) => b.id === "crown") ?? null;
	}
	return null;
}

export function dispatchOdontogramSoapAndBundle(params: {
	targets: number[];
	state: ToothState;
	findings: Array<{ toothNumber: number; state: ToothState; surfaces?: readonly string[] }>;
	patientId: string;
	isTreatmentPerformedToday?: boolean;
	catalog?: readonly CatalogItemLike[] | null | undefined;
	isDemoMode?: boolean | undefined;
}): void {
	const { targets, state, findings, patientId, isTreatmentPerformedToday, catalog, isDemoMode } = params;
	if (findings.length === 0) return;
	try {
		// 1. Вся зубная формула санирована / интактна (Мандат 8e / 8k)
		if (state === "Healthy" && targets.length >= 28) {
			const sanitizedSoap = {
				diagnosisIcd10: "Z01.2",
				diagnosisTooth: "",
				diagnosisIcd10Label: "Стоматологическое обследование (Здоров / Санирован)",
				anamnesis:
					"Жалоб на момент приёма не предъявляет (профилактический осмотр). Соматически здоров. Аллергологический статус без особенностей.",
				statusLocalis:
					"Прикус физиологический. Зубные ряды интактны, твердые ткани зубов без кариозных поражений. Десна бледно-розовая, плотная, карманов нет. Полость рта санирована.",
				treatmentDescription:
					"Проведён плановый профилактический осмотр, онкоскрининг слизистой оболочки рта. Контролируемая гигиена полости рта, даны индивидуальные рекомендации.",
				recommendations:
					"Индивидуальная гигиена полости рта 2 раза в день. Профилактический осмотр через 6 месяцев.",
			};
			emitClinicEvent("soap:apply-protocol", {
						finding: { toothNumber: 0, state: "Healthy" },
						soap: sanitizedSoap,
						mode: "clean_replace",
						immediate: true,
					});
		} else {
			const firstFinding = findings[0];
			if (!firstFinding) return;
			const soap =
				findings.length > 1
					? generateSoapFromOdontogramStates(findings)
					: generateSoapFromOdontogramFinding(firstFinding);
			emitClinicEvent("soap:apply-protocol", {
						finding: firstFinding,
						soap,
						mode: "smart_append",
						immediate: true,
					});
		}

		// [CLN-02]: Разделение ПЕРВИЧНЫЙ СТАТУС / АНАМНЕЗ (0 ₽) vs ВЫПОЛНЕННОЕ СЕГОДНЯ ЛЕЧЕНИЕ
		// Старые коронки, пломбы, ранее леченные каналы и отсутствующие зубы пациента — это анамнез!
		// За них НИКОГДА автоматически не навязывается оплата в сегодняшний кассовый чек.
		const isAnamnesisState =
			state === "Crown" ||
			state === "Bridge" ||
			state === "Bridge_Abutment" ||
			state === "Filled" ||
			state === "Root_Canal_Treated" ||
			state === "Implant" ||
			state === "Veneer" ||
			state === "Inlay" ||
			state === "Missing" ||
			state === "Extracted" ||
			state === "Healthy" ||
			state === "Retained";

		const shouldAddToInvoice =
			isTreatmentPerformedToday === true ||
			(isTreatmentPerformedToday === undefined && !isAnamnesisState);

		// 2. Предварительная смета услуг по номенклатуре 804н (СТРОГО ПРИ ЛЕЧЕНИИ СЕГОДНЯ)
		if (shouldAddToInvoice) {
			const bundleOptions: GetClinicalBundleOptions = {
				...(catalog !== undefined ? { catalog } : {}),
				...(isDemoMode !== undefined ? { isDemoMode } : {}),
			};
			targets.forEach((tNum) => {
				const bundle = getClinicalBundleForToothState(state, tNum, bundleOptions);
				if (bundle) {
					emitClinicEvent("billing:add-services-to-invoice", {
								bundleId: bundle.id,
								bundleTitle: bundle.title,
								toothNumber: tNum,
								toothCode: String(tNum),
								patientId,
								source: "odontogram_bundle",
								services: bundle.services.map((s, idx) => ({
									id: `srv_${patientId || "pat"}_tooth_${tNum}_${bundle.id}_${s.code804n}_${idx}`,
									code: s.code804n,
									code804n: s.code804n,
									title: s.title,
									...(s.requiresManualPricing
										? { requiresManualPricing: true }
										: {
												price: s.priceRub,
												priceRub: s.priceRub,
												priceKopecks: s.priceKopecks ?? rublesToKopecks(s.priceRub),
												unitPriceRub: s.priceRub,
												unitPriceKopecks: s.priceKopecks ?? rublesToKopecks(s.priceRub),
											}),
									quantity: 1,
									toothCode: String(tNum),
									toothNumber: tNum,
								})),
							});
				}
			});
		}

		// 2.1. Автоматическая подготовка ортопедического черновика наряда ЗТЛ (без фантомных A2/24000/7500)
		// СТРОГО ЕСЛИ ЭТО НОВОЕ ЛЕЧЕНИЕ СЕГОДНЯ (а не осмотр существующей старой коронки)
		if (shouldAddToInvoice && patientId && (state === "Crown" || state === "Bridge" || state === "Veneer" || state === "Inlay")) {
			try {
				const draft = {
					toothFdi: targets.join(", "),
					toothNumber: targets.join(", "),
					material: state === "Veneer" ? "crown_emax" : "crown_zirconia",
					colorVita: "",
					patientId,
				};
				if (typeof sessionStorage !== "undefined") {
					sessionStorage.setItem(buildOrgScopedStorageKey("dente_chairside_ortho_order_draft"), JSON.stringify(draft));
				}
			} catch (storageErr: unknown) {
				logger.warn("[odontogramModuleConstants] Failed to persist chairside ortho draft:", storageErr);
			}
		}

		// 3. Синхронизация с VisitEmbeddedOdontogram и шиной событий
		targets.forEach((tNum) => {
			const toothFinding = findings.find((f) => f.toothNumber === tNum) || {
				toothNumber: tNum,
				state,
			};
			emitClinicEvent("odontogram:update-tooth", {
						toothNumber: tNum,
						state,
						surfaces: toothFinding.surfaces ? [...toothFinding.surfaces] : undefined,
						isTreatmentPerformedToday: shouldAddToInvoice,
					});
		});

		emitClinicEvent("odontogram:update", {
					patientId,
					states: targets.map((tNum) => {
						const f = findings.find((finding) => finding.toothNumber === tNum);
						return {
							toothNumber: tNum,
							state,
							surfaces: f?.surfaces ? [...f.surfaces] : undefined,
						};
					}),
				});

		// 4. Мгновенное обновление useVisitStore (Tooth records & toothStateByCode)
		try {
			const uiState = toVisitToothUiState(state);
			const store = useVisitStore.getState();
			targets.forEach((tNum) => {
				const code = String(tNum);
				store.setToothState(code, uiState);
				const f = findings.find((finding) => finding.toothNumber === tNum) || {
					toothNumber: tNum,
					state,
				};
				const singleSoap = generateSoapFromOdontogramFinding(f);
				store.setVisitToothRecord(code, {
					toothNumber: tNum,
					state: uiState,
					diagnosis: singleSoap.diagnosisIcd10Label || singleSoap.diagnosisTooth,
					diagnosisIcd10: singleSoap.diagnosisIcd10,
					treatmentPlan: singleSoap.treatmentDescription,
				});
			});
		} catch (storeErr: unknown) {
			logger.debug("[odontogramModuleConstants] Visit store sync skipped or unavailable:", storeErr);
		}
	} catch (dispatchErr: unknown) {
		logger.warn("[odontogramModuleConstants] Failed to dispatch odontogram SOAP/bundle events:", dispatchErr);
	}
}

/**
 * Состояния зуба, доступные врачу в контекстном меню.
 *
 * Порядок — по частоте записи на приёме: сначала находки, затем
 * выполненные работы, затем план и «здоров».
 *
 * Набор обязан покрывать весь тип ToothState и перечисление
 * toothStateValues на сервере: раньше в меню было шесть состояний из
 * восьми, и «Пломба» с «Имплантат в плане» выставить было нельзя,
 * хотя сервер их принимал и одонтограмма их рисовала.
 */
export const TOOTH_STATE_ACTIONS: ReadonlyArray<{
	state: ToothState;
	label: string;
	className: string;
}> = [
	{
		state: "Healthy",
		label: "Здоров (Зд)",
		className:
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]/35 hover:opacity-90",
	},
	{
		state: "Caries",
		label: "Кариес (C)",
		className:
			"bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)] hover:opacity-90",
	},
	{
		state: "Defective_Restoration",
		label: "Дефект пломбы (Дп)",
		className:
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/70 hover:opacity-90",
	},
	{
		state: "Filled",
		label: "Пломба (П)",
		className:
			"bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]/40 hover:opacity-90",
	},
	{
		state: "Calculus",
		label: "Зубной камень (Зк)",
		className:
			"bg-[var(--paper-soft)] text-[var(--warn-fg)] border-[var(--warn-fg)]/50 border-dashed hover:bg-[var(--warn-bg)]",
	},
	{
		state: "Pulpitis",
		label: "Пульпит (P)",
		className:
			"bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/60 font-semibold hover:opacity-90",
	},
	{
		state: "Periodontitis",
		label: "Периодонтит (Pt)",
		className:
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)] font-semibold hover:opacity-90",
	},
	{
		state: "Root_Canal_Treated",
		label: "Лечены каналы (Кл)",
		className:
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]/35 hover:opacity-90",
	},
	{
		state: "Root",
		label: "Корень (R)",
		className:
			"bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)] border-dashed hover:opacity-90",
	},
	{
		state: "Missing",
		label: "Отсутствует (0)",
		className:
			"bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line-strong)] hover:bg-[var(--paper-strong)]",
	},
	{
		state: "Implant",
		label: "Имплантат (Им)",
		className:
			"bg-[var(--teal-surface)] text-[var(--primary-text)] border-[var(--teal-border)] font-semibold hover:bg-[var(--teal-soft)]",
	},
	{
		state: "Planned_Implant",
		label: "Имплант в плане",
		className:
			"bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)] border-dashed hover:opacity-90",
	},
	{
		state: "Crown",
		label: "Коронка (К)",
		className:
			"bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] hover:opacity-90",
	},
	{
		state: "Planned_Crown",
		label: "Коронка в плане (Кп)",
		className:
			"bg-[var(--teal-surface)] text-[var(--primary-text)] border-[var(--teal-border)] border-dashed hover:bg-[var(--teal-soft)]",
	},
	{
		state: "Bridge",
		label: "Искусственный (мост) (И)",
		className:
			"bg-[var(--paper-soft)] text-[var(--primary-text)] border-[var(--teal-border)] hover:bg-[var(--teal-soft)]",
	},
	{
		state: "Veneer",
		label: "Винир (В)",
		className:
			"bg-[var(--paper-soft)] text-[var(--info-fg)] border-[var(--info-border)]/45 hover:bg-[var(--info-bg)]",
	},
	{
		state: "Inlay",
		label: "Вкладка (ВК)",
		className:
			"bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]/50 border-dashed hover:opacity-90",
	},
	{
		state: "Retained",
		label: "Ретинированный (Р)",
		className:
			"bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)] hover:opacity-90",
	},
];

/**
 * Как называется содержимое схемы в трёх её состояниях.
 *
 * Пустоты у формулы своей нет: схема рисует все зубы всегда, и «нет отметок»
 * означает лишь то, что диагнозов пока не ставили. Опасно здесь другое —
 * непрочитанная формула, которая выглядит ровно как формула здорового рта.
 */
export const TEETH_SUBJECT: PanelSubject = {
	notLoadedTitle: "Зубная формула не прочитана",
	accusative: "формулу пациента",
	emptyTitle: "Отметок на зубах пока нет",
	emptyHint: "Нажмите на зуб и выберите состояние — оно попадёт в карту сразу.",
	failureConsequence:
		"Схема ниже показывает зубы БЕЗ отметок — это не значит, что зубы здоровы: диагнозы, пломбы и коронки не прочитаны. Не считайте формулу полной и не печатайте её пациенту, пока она не загрузится.",
};

export function getInitialShowcaseTeeth(pediatricMode?: boolean): ToothData[] {
	const healthyState: ToothState = "Healthy";
	const base = pediatricMode
		? [...PEDIATRIC_TOP_TEETH, ...PEDIATRIC_BOTTOM_TEETH].map((toothNumber) => ({
				toothNumber,
				state: healthyState,
			}))
		: createDefaultAdultTeethData();
	if (pediatricMode) return base;
	return base.map((t) => {
		const demo = DEMO_SHOWCASE_TEETH.find((d) => d.toothNumber === t.toothNumber);
		return demo ? { ...t, ...demo } : t;
	});
}
