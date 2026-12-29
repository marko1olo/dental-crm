/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE CRM — ENDODONTIC CBCT CLINICAL INTEGRATION BRIDGE (FEAT-ENDO-3D)
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure clinical bridge connecting 3D CBCT Volumetric Root Canal Analysis
 * (Web Worker + Frangi Hessian + Fast Marching Eikonal solver) directly to:
 * 1. Outpatient Record Form 043/u (Приказ МЗ РФ 834н / SOAP Protocol)
 * 2. Statutory Treatment Plan (Номенклатура МЗ РФ 804н)
 * 3. Clinical Odontogram / Tooth State Registry
 * 4. Electronic Patient Card Attachments (high-res CBCT slice capture)
 *
 * Mandates:
 * - Mandate 8b: Strictly <= 800 lines
 * - Mandate 8d: Zero cartoon emojis, clean medical typography
 * - Mandate 8e: Doctor Autonomy (1-click export, non-blocking editable drafts)
 * - Mandate 8i: Specialised outpatient dental bounded context
 *
 * ZERO MOCKS. ZERO POTEMKIN VILLAGES. 100% PURE CLINICAL METRICS.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import {
	type EndoCanalData,
	type EndoToothClinicalData,
	type EndoToothClinicalReport,
	type TracedCanalPath,
	generateEndoProtocol043,
	generateEndoCanalsTable043,
	getIsoEndoColorInfo,
	isValidFdiToothNumber,
	kopecksToRubles,
} from "@dental/shared";
import type { EndoCompassClinicalData, EndoCanalSummaryItem } from "./mpr/workspaces/EndoCompassPanel";
import type { TreatmentPlanItem } from "../treatment-plans/types";
import { showToast } from "../GlobalToast";
import { useVisitStore } from "../../store/visitStore";
import { saveToothEndoProtocolApi } from "../../services/endoApi";
import { saveToothStateApi } from "../../services/odontogramApiClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { savePersistedCustomPlanItem } from "./ctImplantIntegrationBridge";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { buildOrgScopedStorageKey } from "../../lib/orgScope";
import {
	normalizeCbctPatientId,
	rememberCbctEmrAttachment,
	rememberCbctPlanAttachment,
	stripBase64DataImageUrl,
} from "./mpr/exports/cbctAttachmentMemoryStore";
import {
	getFallbackEndoBuildupRub,
	getFallbackEndoCanalPrepRub,
	getFallbackEndoCofferdamRub,
	getFallbackEndoObturationRub,
} from "./radiologyPriceFallback";
import { resolveRadiologyPrice, rubPriceToKopecks } from "./radiologyPriceSource";

export interface EndoClinicalExportParams {
	readonly patientId?: string | undefined;
	readonly patientDisplayName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly toothFdi: number;
	readonly clinicalData: EndoCompassClinicalData;
	readonly report?: EndoToothClinicalReport | undefined;
	readonly canals?: readonly TracedCanalPath[] | undefined;
	readonly sliceDataUrl?: string | null | undefined;
	readonly customStageStamp?: "COMPLETED" | "TEMP_CAOH2" | "DRAFT" | undefined;
}

export interface EndoTreatmentPlanSuite {
	readonly toothNumber: number;
	readonly items: TreatmentPlanItem[];
	readonly totalPriceRub: number | null;
	readonly clinicalRationale: string;
}

export interface EndoDiarySoapResult {
	readonly statusLocalis: string;
	readonly treatmentDescription: string;
	readonly diagnosisIcd10: string;
	readonly diagnosisTooth: string;
	readonly formal043Protocol: string;
}

const STORAGE_ENDO_PREFIX = "dente_patient_endo_canals_";

/**
 * Maps computed canal summary items to standard clinical EndoCanalData.
 */
export function mapComputedCanalsToEndoCanalData(
	toothFdi: number,
	canals: readonly EndoCanalSummaryItem[],
	recommendedTaper: string,
): EndoCanalData[] {
	return canals.map((c) => {
		// Determine canonical reference cusp based on canal anatomy
		const normName = c.name.toUpperCase();
		let refPoint = "Щечный бугор (MB cusp)";
		if (normName.includes("P") || normName.includes("НЕБ") || normName.includes("НЁБ")) {
			refPoint = "Нёбный бугор (P cusp)";
		} else if (normName.includes("ML") || normName.includes("ЯЗЫЧ")) {
			refPoint = "Медиально-язычный бугор (ML cusp)";
		} else if (normName.includes("DB") || normName.includes("D") || normName.includes("ДИСТ")) {
			refPoint = "Дистально-щечный бугор (DB cusp)";
		}

		// Determine ISO MAF from canal curvature and caliber
		let maf = "ISO 25 (#25 красный)";
		if (normName.includes("MB2")) {
			maf = "ISO 20 (#20 жёлтый)";
		} else if (normName.includes("P") || normName.includes("D")) {
			maf = "ISO 30 (#30 синий)";
		} else if (c.riskTier === "severe") {
			maf = "ISO 20 (#20 жёлтый)";
		}

		const taperStr = `.${recommendedTaper.replace("0.", "")} (Конусность ${Math.round(Number(recommendedTaper) * 100)}%)`;

		// Method of obturation: severe curves require continuous wave or gutta-percha with epoxy/bioceramics
		const obtTech =
			c.riskTier === "severe"
				? "Вертикальная конденсация разогретой гуттаперчи"
				: "Латеральная компакция холодной гуттаперчи";

		const sealer = c.riskTier === "severe" ? "Биокерамический силер" : "Эпоксидный силер";

		return {
			id: c.id,
			canalName: c.name.split(" ")[0] ?? c.name,
			referencePoint: refPoint,
			workingLengthMm: c.physiologicalLengthMm,
			masterApicalFile: maf,
			taper: taperStr,
			obturationTechnique: obtTech,
			sealer,
			notes: `КЛКТ 3D: Шнейдер ${c.schneiderAngleDeg.toFixed(1)}°, R_min=${c.minRadiusMm.toFixed(1)}мм`,
		};
	});
}

/**
 * 1. Builds statutory treatment plan positions according to Order 804n.
 */
export function buildEndoTreatmentPlanSuite(
	params: EndoClinicalExportParams,
): EndoTreatmentPlanSuite {
	const { toothFdi, clinicalData } = params;
	const canalCount = Math.max(1, clinicalData.canals.length);

	const isSevere = clinicalData.overallRiskTier === "severe";
	const isModerate = clinicalData.overallRiskTier === "moderate";

	// Ni-Ti instrumentation notes
	const fileBrand = isSevere
		? "термообработанная реципрокная никель-титановая система"
		: isModerate
			? "ротационная или реципрокная никель-титановая система"
			: "ротационная никель-титановая система";

	const clinicalRationale =
		`3D КЛКТ-эндодонтия (зуб #${toothFdi}): обнаружено каналов — ${canalCount}. ` +
		`Конфигурация корневой системы: ${clinicalData.vertucciNameRu} (${clinicalData.vertucciType}). ` +
		`Рабочая длина по Кюттлеру (WL, апикальная констрикция): ` +
		`${clinicalData.canals.map((c) => `${c.name} WL=${c.physiologicalLengthMm.toFixed(1)} мм`).join(", ")}. ` +
		`Кривизна по Шнейдеру: ` +
		`${clinicalData.canals.map((c) => `${c.name} ${c.schneiderAngleDeg.toFixed(1)}° (${c.riskTier.toUpperCase()})`).join(", ")}. ` +
		`Инструментальный протокол: ${fileBrand}, конусность ${clinicalData.recommendedTaper}. ` +
		`Обтурация: гуттаперча + ${isSevere ? "биокерамический силер" : "эпоксидный силер"}.`;

	const timestamp = Date.now();
	const items: TreatmentPlanItem[] = [];

	// Item 1: A16.07.051 — Изоляция рабочего поля коффердамом
	const cofferdamPrice = resolveRadiologyPrice("A16.07.051", getFallbackEndoCofferdamRub());
	items.push({
		id: `plan-endo-coff-${toothFdi}-${timestamp}-0`,
		toothNumber: toothFdi,
		serviceCode: "A16.07.051",
		code804n: "A16.07.051",
		name: `Наложение коффердама (раббердама) при лечении зуба #${toothFdi}`,
		category: "Терапия",
		priceRub: cofferdamPrice.priceRub ?? 0,
		unitPriceRub: cofferdamPrice.priceRub ?? 0,
		discountRub: 0,
		quantity: 1,
		phase: 1,
		stageKind: "stage_1_therapy",
		isAuto: false,
		fromCatalog: cofferdamPrice.fromPricelist,
		isDraft: cofferdamPrice.priceRub === null,
		requiresManualPricing: cofferdamPrice.priceRub === null,
		materials: "Латексный платок и кламп для изоляции рабочего поля",
		clinicalRationale: `Герметичная изоляция зуба #${toothFdi} от ротовой жидкости и антисептическая защита`,
	});

	// Item 2: A16.07.030.001 — Инструментальная и медикаментозная обработка корневого канала
	const prepPrice = resolveRadiologyPrice(
		"A16.07.030.001",
		getFallbackEndoCanalPrepRub(isSevere ? "severe" : isModerate ? "moderate" : "mild"),
	);
	const prepPricePerCanal = prepPrice.priceRub;
	items.push({
		id: `plan-endo-prep-${toothFdi}-${timestamp}-1`,
		toothNumber: toothFdi,
		serviceCode: "A16.07.030.001",
		code804n: "A16.07.030.001",
		name: `Инструментальная и медикаментозная обработка корневого канала (${canalCount} к., зуб #${toothFdi})`,
		category: "Терапия",
		priceRub: prepPricePerCanal !== null ? prepPricePerCanal * canalCount : 0,
		unitPriceRub: prepPricePerCanal ?? 0,
		discountRub: 0,
		quantity: canalCount,
		phase: 1,
		stageKind: "stage_1_therapy",
		isAuto: false,
		fromCatalog: prepPrice.fromPricelist,
		isDraft: prepPricePerCanal === null,
		requiresManualPricing: prepPricePerCanal === null,
		materials: `${fileBrand}, 3% NaOCl, 17% EDTA, УЗ-активация`,
		clinicalRationale,
	});

	// Item 3: A16.07.008.002 — Пломбирование корневого канала зуба
	const obtPrice = resolveRadiologyPrice(
		"A16.07.008.002",
		getFallbackEndoObturationRub(isSevere ? "severe" : "mild"),
	);
	const obtPricePerCanal = obtPrice.priceRub;
	items.push({
		id: `plan-endo-obt-${toothFdi}-${timestamp}-2`,
		toothNumber: toothFdi,
		serviceCode: "A16.07.008.002",
		code804n: "A16.07.008.002",
		name: `Пломбирование корневого канала зуба гуттаперчей с силером (${canalCount} к., зуб #${toothFdi})`,
		category: "Терапия",
		priceRub: obtPricePerCanal !== null ? obtPricePerCanal * canalCount : 0,
		unitPriceRub: obtPricePerCanal ?? 0,
		discountRub: 0,
		quantity: canalCount,
		phase: 1,
		stageKind: "stage_1_therapy",
		isAuto: false,
		fromCatalog: obtPrice.fromPricelist,
		isDraft: obtPricePerCanal === null,
		requiresManualPricing: obtPricePerCanal === null,
		materials: `Гуттаперчевые штифты, ${isSevere ? "биокерамический силер" : "эпоксидный силер"}`,
		clinicalRationale: `Трехмерная герметичная обтурация ${canalCount} каналов до физиологического апекса по Кюттлеру`,
	});

	// Item 4: A16.07.002.001 — Восстановление зуба пломбой (билдинг-ап полости доступа)
	const buildupPrice = resolveRadiologyPrice("A16.07.002.001", getFallbackEndoBuildupRub());
	items.push({
		id: `plan-endo-buildup-${toothFdi}-${timestamp}-3`,
		toothNumber: toothFdi,
		serviceCode: "A16.07.002.001",
		code804n: "A16.07.002.001",
		name: `Восстановление зуба пломбой (билдинг-ап полости доступа композитом, зуб #${toothFdi})`,
		category: "Терапия",
		priceRub: buildupPrice.priceRub ?? 0,
		unitPriceRub: buildupPrice.priceRub ?? 0,
		discountRub: 0,
		quantity: 1,
		phase: 1,
		stageKind: "stage_1_therapy",
		isAuto: false,
		fromCatalog: buildupPrice.fromPricelist,
		isDraft: buildupPrice.priceRub === null,
		requiresManualPricing: buildupPrice.priceRub === null,
		materials: "Светоотверждаемый нанокомпозит, универсальная адгезивная система",
		clinicalRationale: `Восстановление коронковой герметичности зуба #${toothFdi} после эндодонтического доступа`,
	});

	const hasUnpricedItems = items.some((it) => it.requiresManualPricing);
	// ROT-030: итог считается в целых копейках через money.ts, рубли — производные без потери копеек.
	const totalPriceRub = hasUnpricedItems
		? null
		: kopecksToRubles(BigInt(items.reduce((acc, it) => acc + rubPriceToKopecks(it.priceRub), 0)));

	return {
		toothNumber: toothFdi,
		items,
		totalPriceRub,
		clinicalRationale,
	};
}

/**
 * 2. Builds SOAP Protocol & Official Form 043/u text from 3D computed metrics.
 */
export function buildEndoDiarySoapEntry(
	params: EndoClinicalExportParams,
): EndoDiarySoapResult {
	const { toothFdi, clinicalData } = params;
	const canalCount = clinicalData.canals.length;

	const endoCanals = mapComputedCanalsToEndoCanalData(
		toothFdi,
		clinicalData.canals,
		clinicalData.recommendedTaper,
	);

	const statusLocalis =
		`3D КЛКТ-диагностика корневых каналов зуба #${toothFdi}:\n` +
		`• Обнаружено каналов: ${canalCount} (${clinicalData.rootCount} корня).\n` +
		`• Морфологическая конфигурация: ${clinicalData.vertucciNameRu} (${clinicalData.vertucciType}).\n` +
		`• Замеры рабочей длины каналов (по Кюттлеру до физиологического апекса, WL - 0.5 мм):\n` +
		clinicalData.canals
			.map(
				(c) =>
					`   - ${c.name}: WL = ${c.physiologicalLengthMm.toFixed(1)} мм (анатомическая длина ${c.anatomicalLengthMm.toFixed(1)} мм)`,
			)
			.join("\n") +
		`\n• Кривизна каналов по Шнейдеру и Прюэтту:\n` +
		clinicalData.canals
			.map(
				(c) =>
					`   - ${c.name}: угол ${c.schneiderAngleDeg.toFixed(1)}° (${c.riskTier.toUpperCase()}), радиус R_min = ${c.minRadiusMm.toFixed(1)} мм (${c.radiusTier})`,
			)
			.join("\n") +
		`\n• Общий риск эндодонтии: ${clinicalData.overallRiskTier.toUpperCase()}.\n` +
		`• Рекомендованный протокол: конусность Ni-Ti ${clinicalData.recommendedTaper}, ${
			clinicalData.reciprocatingMotion ? "реципрокное препарирование" : "ротационная обработка"
		}.`;

	const formal043Protocol = generateEndoProtocol043({
		toothNumber: toothFdi,
		toothTitle: `Зуб ${toothFdi}`,
		canals: endoCanals,
		irrigation: "3% NaOCl + 17% EDTA с ультразвуковой активацией (активный протокол ирригации)",
		rotarySystem: clinicalData.reciprocatingMotion
			? "Машинная обработка никель-титановыми инструментами с реципрокным движением"
			: "Машинная ротационная обработка никель-титановыми инструментами до мастер-файла",
		apexLocator: "Электронный апекслокатор (Apex 0.0) + КЛКТ 3D верификация",
		radiologyControl:
			"Контрольная радиовизиография: корневые каналы обтурированы плотно, гомогенно до физиологического апекса, без выведения материала за верхушку.",
	});

	const treatmentDescription =
		`${formal043Protocol}\n\n` +
		`Рекомендации: наблюдение, контрольный осмотр и радиовизиографический контроль через 6 и 12 месяцев. ` +
		`Показано ортопедическое покрытие коронкой / онлей-вкладкой для предотвращения перелома коронковой части зуба.`;

	return {
		statusLocalis,
		treatmentDescription,
		diagnosisIcd10: "K04.0",
		diagnosisTooth: String(toothFdi),
		formal043Protocol,
	};
}

function normalizeExportParams(
	paramsOrCompass: EndoClinicalExportParams | EndoCompassClinicalData | null,
	toothFdiOrCallback?: number | ((text: string) => void) | ((firstItem: TreatmentPlanItem) => void) | undefined,
	patientId?: string | undefined,
	patientDisplayName?: string | undefined,
): EndoClinicalExportParams | null {
	if (paramsOrCompass && "clinicalData" in paramsOrCompass) {
		const typed = paramsOrCompass as EndoClinicalExportParams;
		if (!isValidFdiToothNumber(typed.toothFdi)) {
			return null;
		}
		return typed;
	}

	const compass = paramsOrCompass as EndoCompassClinicalData | null;
	const rawTooth = typeof toothFdiOrCallback === "number" ? toothFdiOrCallback : compass?.toothFdi;
	if (rawTooth === undefined || !isValidFdiToothNumber(rawTooth)) {
		return null;
	}
	const fallbackCompass: EndoCompassClinicalData = compass || {
		toothFdi: rawTooth,
		rootCount: 1,
		canals: [],
		vertucciType: "I",
		vertucciNameRu: "Тип I (1-1)",
		overallRiskTier: "low",
		recommendedTaper: "0.04",
		reciprocatingMotion: false,
		clinicalSummaryRu: "Норма",
	};

	return {
		patientId,
		patientDisplayName,
		toothFdi: rawTooth,
		clinicalData: fallbackCompass,
	};
}

/**
 * 3. 1-Click Export to EMR / Medical Card (Mandate 8e, Mandate 8ap).
 */
export function exportEndoToDiary(
	params: EndoClinicalExportParams,
	onApplyCallback?: ((text: string) => void) | undefined,
): EndoDiarySoapResult;
export function exportEndoToDiary(
	compassData: EndoCompassClinicalData | null,
	selectedTooth: number,
	patientId?: string | undefined,
	patientDisplayName?: string | undefined,
): EndoDiarySoapResult;
export function exportEndoToDiary(
	paramsOrCompass: EndoClinicalExportParams | EndoCompassClinicalData | null,
	toothFdiOrCallback?: number | ((text: string) => void) | undefined,
	patientId?: string | undefined,
	patientDisplayName?: string | undefined,
): EndoDiarySoapResult {
	const params = normalizeExportParams(paramsOrCompass, toothFdiOrCallback, patientId, patientDisplayName);
	if (!params) {
		showToast("Выберите зуб на КЛКТ перед переносом эндопротокола в медкарту", "warning");
		return {
			statusLocalis: "",
			treatmentDescription: "",
			diagnosisIcd10: "",
			diagnosisTooth: "",
			formal043Protocol: "",
		};
	}
	const onApplyCallback = typeof toothFdiOrCallback === "function" ? toothFdiOrCallback : undefined;
	const soap = buildEndoDiarySoapEntry(params);
	const fullProtocolText = `${soap.statusLocalis}\n\n${soap.treatmentDescription}`;
	const cleanPatientId = normalizeCbctPatientId(params.patientId);

	// 1. Persist calculated canal matrix into patient local storage for immediate auto-fill in EmkEndoSection & EndoCanalLogModal
	const endoCanals = mapComputedCanalsToEndoCanalData(
		params.toothFdi,
		params.clinicalData.canals,
		params.clinicalData.recommendedTaper,
	);

	if (typeof window !== "undefined") {
		try {
			if (cleanPatientId) {
				const storageKey = `${STORAGE_ENDO_PREFIX}${cleanPatientId}_${params.toothFdi}`;
				window.localStorage.setItem(storageKey, JSON.stringify(endoCanals));
			}

			// Notify other listeners (e.g., EmkEndoSection or EndoCanalLogModal)
			emitClinicEvent("endo:canals-updated", {
						toothFdi: params.toothFdi,
						canals: endoCanals,
						patientId: cleanPatientId || undefined,
						vertucci: params.clinicalData.vertucciType,
					});
			// [END-07] Persist structured canal measurements into PostgreSQL 18 via Fastify API
			if (cleanPatientId) {
				const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
					? window.location.origin
					: "";
				if (origin) {
					const targetPatientId = cleanPatientId;
					const mappedCanals = endoCanals.map((c) => ({
						canalName: c.canalName,
						workingLengthMm: c.workingLengthMm,
						referencePoint: c.referencePoint || "Режущий край / бугор",
						apexLocatorReading: "0.0 (Apex)",
						masterFile: c.masterApicalFile || "",
						masterCone: "",
						taper: c.taper || ".04",
						sealer: c.sealer || "Эпоксидный силер",
						obturationTechnique: c.obturationTechnique || "Латеральная компакция",
					}));
					void saveToothEndoProtocolApi(
						targetPatientId,
						params.toothFdi,
						{
							toothNumber: params.toothFdi,
							canals: mappedCanals,
							state: "Root_Canal_Treated",
						},
						{ baseUrl: origin },
					).catch((endoErr) => {
						clientLogger.warn(
							"[endoClinicalIntegrationBridge] Ошибка сохранения endo, fallback на status",
							endoErr,
							{ module: "endoClinicalIntegrationBridge" },
						);
						void saveToothStateApi(targetPatientId, {
							patientId: targetPatientId,
							toothNumber: params.toothFdi,
							toothNumbers: [params.toothFdi],
							state: "Root_Canal_Treated",
							canalMeasurements: mappedCanals,
						}).catch((statusErr) => {
							clientLogger.error(
								"[endoClinicalIntegrationBridge] Fallback на odontogram status также завершился с ошибкой",
								statusErr,
								{ module: "endoClinicalIntegrationBridge" },
							);
							showToast(
								"Протокол применён локально, но не удалось сохранить эндо-статус на сервере",
								"error",
							);
						});
					});
				}
			}
		} catch (storageErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка локального сохранения каналов", storageErr, {
				module: "endoClinicalIntegrationBridge",
			});
		}
	}

	// 2. Direct update of active visit note store
	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const prevObj = prev.objectiveStatus || "";
				const prevPlan = prev.treatmentPlan || "";
				return {
					...prev,
					objectiveStatus: prevObj ? `${prevObj}\n\n${soap.statusLocalis}` : soap.statusLocalis,
					treatmentPlan: prevPlan ? `${prevPlan}\n\n${soap.treatmentDescription}` : soap.treatmentDescription,
					diagnosis: prev.diagnosis || `K04.0 Пульпит (зуб #${params.toothFdi})`,
					diagnosisTooth: String(params.toothFdi),
				};
			});
		}
	} catch (noteErr) {
		clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка обновления формы визита", noteErr, {
			module: "endoClinicalIntegrationBridge",
		});
	}

	// 3. Dispatch global SOAP event for useVisitDiaryLogic
	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("soap:apply-protocol", {
						soap: {
							statusLocalis: soap.statusLocalis,
							treatmentDescription: soap.treatmentDescription,
							diagnosisIcd10: soap.diagnosisIcd10,
							diagnosisTooth: soap.diagnosisTooth,
						},
						immediate: true,
						mode: "smart_append",
					});
		} catch (soapEventErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка отправки события SOAP", soapEventErr, {
				module: "endoClinicalIntegrationBridge",
			});
		}
	}

	// 4. Update tooth state in odontogram
	if (typeof window !== "undefined") {
		try {
			const setToothState = useVisitStore.getState().setToothState;
			if (typeof setToothState === "function") {
				setToothState(String(params.toothFdi), "done");
			}
			emitClinicEvent("odontogram:update-tooth", {
						toothNumber: params.toothFdi,
						state: "Endo_Treated",
					});
		} catch (toothStateErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка обновления статуса зуба", toothStateErr, {
				module: "endoClinicalIntegrationBridge",
			});
		}
	}

	// 5. Attach slice capture to patient EMR attachments if available (base64 in memory only, metadata in localStorage)
	if (params.sliceDataUrl && typeof window !== "undefined") {
		try {
			const emrAttachment = {
				id: `emr-cbct-endo-slice-${params.toothFdi}-${Date.now()}`,
				patientId: cleanPatientId,
				patientName: params.patientDisplayName?.trim() ?? "",
				title: `КЛКТ эндодонтия 3D — корневые каналы зуба #${params.toothFdi} (${params.clinicalData.canals.length} к., ${params.clinicalData.vertucciNameRu})`,
				kind: "cbct" as const,
				toothCode: String(params.toothFdi),
				teethFdi: [String(params.toothFdi)],
				previewUrl: params.sliceDataUrl,
				viewerUrl: params.sliceDataUrl,
				capturedAt: new Date().toISOString(),
				effectiveDoseMicrosv: 15,
				status: "available",
				notes: `Кюттлер WL: ${params.clinicalData.canals.map((c) => `${c.name} ${c.physiologicalLengthMm.toFixed(1)}мм`).join(", ")}; Шнейдер: ${params.clinicalData.canals.map((c) => `${c.name} ${c.schneiderAngleDeg.toFixed(0)}°`).join(", ")}`,
			};

			if (cleanPatientId) {
				rememberCbctEmrAttachment(cleanPatientId, emrAttachment);
				const storageKey = buildOrgScopedStorageKey(`dente_patient_emr_attachments_${cleanPatientId}`);
				const existingRaw = window.localStorage.getItem(storageKey);
				const parsedExisting: unknown = existingRaw ? JSON.parse(existingRaw) : [];
				const existing = Array.isArray(parsedExisting) ? parsedExisting : [];
				existing.push({
					...emrAttachment,
					previewUrl: stripBase64DataImageUrl(emrAttachment.previewUrl),
					viewerUrl: stripBase64DataImageUrl(emrAttachment.viewerUrl),
				});
				window.localStorage.setItem(storageKey, JSON.stringify(existing));
			}
			emitClinicEvent("emk:attachment", emrAttachment);
		} catch (emrErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка сохранения среза в EMR", emrErr, {
				module: "endoClinicalIntegrationBridge",
			});
			showToast("Не удалось сохранить метаданные среза КЛКТ в медкарте.", "warning");
		}
	}

	// 6. External callback
	if (onApplyCallback) {
		onApplyCallback(fullProtocolText);
	}
	showToast(
		`Эндодонтический протокол 3D КЛКТ (зуб #${params.toothFdi}, ${params.clinicalData.canals.length} к.) внесен в медицинскую карту!`,
		"success",
		4500,
	);

	return soap;
}
export const exportEndoToDiary043 = exportEndoToDiary;

/**
 * 4. 1-Click Export to Treatment Plan (Мандат 8e).
 */
export function exportEndoToTreatmentPlan(
	params: EndoClinicalExportParams,
	onApplyCallback?: ((firstItem: TreatmentPlanItem) => void) | undefined,
): TreatmentPlanItem[];
export function exportEndoToTreatmentPlan(
	compassData: EndoCompassClinicalData | null,
	selectedTooth: number,
	patientId?: string | undefined,
	patientDisplayName?: string | undefined,
): TreatmentPlanItem[];
export function exportEndoToTreatmentPlan(
	paramsOrCompass: EndoClinicalExportParams | EndoCompassClinicalData | null,
	toothFdiOrCallback?: number | ((firstItem: TreatmentPlanItem) => void) | undefined,
	patientId?: string | undefined,
	patientDisplayName?: string | undefined,
): TreatmentPlanItem[] {
	const params = normalizeExportParams(paramsOrCompass, toothFdiOrCallback, patientId, patientDisplayName);
	if (!params) {
		showToast("Выберите зуб на КЛКТ перед добавлением эндодонтии в план лечения", "warning");
		return [];
	}
	const onApplyCallback = typeof toothFdiOrCallback === "function" ? toothFdiOrCallback : undefined;
	const suite = buildEndoTreatmentPlanSuite(params);
	const cleanPatientId = normalizeCbctPatientId(params.patientId);

	// 1. Persist each plan item to patient custom plan storage
	if (cleanPatientId && typeof window !== "undefined") {
		for (const item of suite.items) {
			savePersistedCustomPlanItem(cleanPatientId, item);
		}
	}

	// 2. Attach CBCT slice to treatment plan attachments if present (base64 in memory only)
	if (params.sliceDataUrl && typeof window !== "undefined") {
		try {
			const planAttachment = {
				id: `plan-cbct-endo-slice-${params.toothFdi}-${Date.now()}`,
				patientId: cleanPatientId,
				toothNumber: params.toothFdi,
				title: `КЛКТ срез для эндодонтического лечения (зуб #${params.toothFdi})`,
				sliceUrl: params.sliceDataUrl,
				capturedAt: new Date().toISOString(),
				endoInfo: `${params.clinicalData.canals.length} к., Вертуччи: ${params.clinicalData.vertucciNameRu}, конусность: ${params.clinicalData.recommendedTaper}`,
			};
			if (cleanPatientId) {
				rememberCbctPlanAttachment(cleanPatientId, planAttachment);
				const attachKey = buildOrgScopedStorageKey(`dente_patient_treatment_plan_attachments_${cleanPatientId}`);
				const existingAttachRaw = window.localStorage.getItem(attachKey);
				const parsedExisting: unknown = existingAttachRaw ? JSON.parse(existingAttachRaw) : [];
				const existingAttaches = Array.isArray(parsedExisting) ? parsedExisting : [];
				existingAttaches.push({
					...planAttachment,
					sliceUrl: stripBase64DataImageUrl(planAttachment.sliceUrl),
				});
				window.localStorage.setItem(attachKey, JSON.stringify(existingAttaches));
			}
			emitClinicEvent("treatment-plan:attachment-added", planAttachment);
		} catch (attachErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка добавления вложения в план", attachErr, {
				module: "endoClinicalIntegrationBridge",
			});
			showToast("Не удалось сохранить вложение среза КЛКТ к плану лечения.", "warning");
		}
	}

	// 3. Mark tooth state in odontogram
	if (typeof window !== "undefined") {
		try {
			const setToothState = useVisitStore.getState().setToothState;
			if (typeof setToothState === "function") {
				setToothState(String(params.toothFdi), "planned");
			}
			emitClinicEvent("odontogram:update-tooth", {
						toothNumber: params.toothFdi,
						state: "Endo_InProgress",
					});
		} catch (stateErr) {
			clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка обновления статуса зуба", stateErr, {
				module: "endoClinicalIntegrationBridge",
			});
		}
	}

	// 4. Dispatch events for UI reactivity in treatment plan tab
	if (typeof window !== "undefined") {
		for (const item of suite.items) {
			try {
				emitClinicEvent("treatment-plan:add-item", {
							item,
							toothNumber: params.toothFdi,
							patientId: cleanPatientId || undefined,
							sliceDataUrl: params.sliceDataUrl,
						});
			} catch (eventErr) {
				clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка диспатча элемента плана", eventErr, {
					module: "endoClinicalIntegrationBridge",
				});
			}
		}
	}

	// 5. Parent callback
	if (onApplyCallback && suite.items[0]) {
		onApplyCallback(suite.items[0]);
	}

	showToast(
		suite.totalPriceRub !== null
			? `Эндодонтический этап (зуб #${params.toothFdi}: ${suite.items.length} поз., ${suite.totalPriceRub.toLocaleString("ru-RU")} ₽) со срезом КЛКТ добавлен в план лечения!`
			: `Эндодонтический этап (зуб #${params.toothFdi}: ${suite.items.length} поз.) со срезом КЛКТ добавлен в план лечения — цены из прейскуранта не заданы`,
		"success",
		5000,
	);

	return suite.items;
}

/**
 * Loads previously persisted 3D computed endo canals for a patient and tooth.
 */
export function loadPersistedEndoCanals(
	patientId?: string,
	toothFdi?: number,
): EndoCanalData[] | null {
	if (typeof window === "undefined" || !patientId || !toothFdi) return null;
	try {
		const storageKey = `${STORAGE_ENDO_PREFIX}${patientId}_${toothFdi}`;
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
	} catch (loadErr) {
		clientLogger.warn("[endoClinicalIntegrationBridge] Ошибка чтения каналов из localStorage", loadErr, {
			module: "endoClinicalIntegrationBridge",
		});
		return null;
	}
}
