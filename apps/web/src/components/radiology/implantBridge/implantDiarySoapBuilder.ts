/**
 * implantDiarySoapBuilder.ts — синтез дневника приёма (SOAP), одонтограммы и расписания из КЛКТ.
 * Mandate 8b: Модульность, строго < 150 строк.
 * Mandate 8x & 8ap: Чистый медицинский язык без советских форм ("Медицинская карта приёма").
 * Mandate 8d: Ноль мультяшных эмодзи.
 */

import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useVisitStore } from "../../../store/visitStore";
import {
	type CtImplantBridgeParams,
	type ImplantDiarySoapPayload,
	type QuickScheduleDraftPayload,
	getImplantBrandTitle,
} from "./implantBridgeTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { buildScheduleQuickBookingDraftStorageKey } from "../../../lib/orgScope";

/**
 * 1. Формирует клинический протокол планирования и операции для медицинской карты (SOAP).
 */
export function buildImplantDiarySoapEntry(params: CtImplantBridgeParams): ImplantDiarySoapPayload {
	const brandTitle = getImplantBrandTitle(params.implantSpec.brand);
	const diameterStr = params.implantSpec.diameterMm.toFixed(1);
	const lengthStr = params.implantSpec.lengthMm.toFixed(1);
	const tiltStr = params.angulationDeg !== 0 ? `${params.angulationDeg > 0 ? "+" : ""}${params.angulationDeg}°` : "0.0°";

	const ridgeH = params.ridgeHeightMm;
	const ridgeW = params.ridgeWidthMm;
	const ridgeW2 = params.ridgeW2Mm;
	const ridgeW6 = params.ridgeW6Mm;
	const hasH = typeof ridgeH === "number";
	const hasW = typeof ridgeW === "number";
	const hasW2 = typeof ridgeW2 === "number";
	const hasW6 = typeof ridgeW6 === "number";

	const ridgeLocalis =
		hasW2 && hasW6 && hasH
			? `морфометрия альвеолярного гребня: ширина W2 (на 2 мм апикальнее вершины) = ${ridgeW2.toFixed(1)} мм, базальная ширина W6 (на 6 мм) = ${ridgeW6.toFixed(1)} мм, высота кости H = ${ridgeH.toFixed(1)} мм`
			: hasH && hasW
				? `высота альвеолярного гребня ${ridgeH.toFixed(1)} мм, ширина ${ridgeW.toFixed(1)} мм`
				: hasH
					? `высота альвеолярного гребня ${ridgeH.toFixed(1)} мм, ширина не измерялась (—)`
					: hasW
						? `высота альвеолярного гребня не измерялась (—), ширина ${ridgeW.toFixed(1)} мм`
						: "замеры альвеолярного гребня штангенциркулем не проводились (—)";

	const nerveLocalis =
		params.nerveClearanceMm !== null
			? `Расстояние от апекса до нижнечелюстного канала / дна верхнечелюстного синуса: ${params.nerveClearanceMm.toFixed(1)} мм.`
			: "дистанция до нижнечелюстного канала не измерялась (—) (Канал не размечен).";

	const statusLocalis =
		`КЛКТ-диагностика области отсутствующего зуба #${params.toothFdi}: ` +
		`${ridgeLocalis}. Тип архитектоники костной ткани по Misch: ` +
		`${params.mischClass ?? "не измерялась"} (${params.meanHU !== null ? `${params.meanHU} HU` : "не измерялась"}). ` +
		nerveLocalis;

	const treatmentDescription =
		`Протокол 3D КЛКТ-планирования дентальной имплантации (зуб #${params.toothFdi}):\n` +
		`1. Выбрана имплантационная система: ${brandTitle}.\n` +
		`2. Геометрические параметры имплантата: диаметр Ø${diameterStr} мм, длина L=${lengthStr} мм, наклон оси ${tiltStr}.\n` +
		`3. Остеотомия ложа: ${params.drillingProtocol}.\n` +
		`4. Ожидаемый торк первичной стабильности: ${params.recommendedTorqueNcm}.\n` +
		`5. Рекомендована установка формирователя десны / винта-заглушки с последующей интеграцией 3-4 мес.`;

	return { statusLocalis, treatmentDescription, diagnosisIcd10: "K08.1", diagnosisTooth: String(params.toothFdi) };
}

/**
 * 2. Экспорт замеров и протокола КТ в дневник визита / медкарту:
 * - Генерирует SOAP протокол
 * - Диспатчит 'soap:apply-protocol' с immediate: true
 * - Обновляет объективный статус в useVisitStore
 * - Вызывает опциональный callback
 */
export function exportImplantToDiary(
	params: CtImplantBridgeParams,
	onApplyCallback?: ((diaryText: string) => void) | undefined,
): ImplantDiarySoapPayload {
	const soap = buildImplantDiarySoapEntry(params);
	const fullProtocolText = `${soap.statusLocalis}\n\n${soap.treatmentDescription}`;

	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const prevObj = prev.objectiveStatus || "";
				return {
					...prev,
					objectiveStatus: prevObj ? `${prevObj}\n\n${fullProtocolText}` : fullProtocolText,
					diagnosis: prev.diagnosis || `K08.1 Частичная потеря зубов (зуб #${params.toothFdi})`,
					diagnosisTooth: String(params.toothFdi),
				};
			});
		}
	} catch (err) {
		clientLogger.warn("[implantDiarySoapBuilder] Failed to update visitStore objectiveStatus", err);
	}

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
		} catch (err) {
			clientLogger.warn("[implantDiarySoapBuilder] Failed to emit soap:apply-protocol", err);
		}
	}

	if (onApplyCallback) {
		onApplyCallback(fullProtocolText);
	}

	showToast(
		`КТ-протокол имплантации (зуб #${params.toothFdi}) занесен в медицинскую карту приёма!`,
		"success",
		4000,
	);

	return soap;
}

/**
 * Экспорт дневника визита (Мандат 8x / Мандат 8ap — чистый клинический язык без советских номеров)
 */
export const exportImplantToVisitDiary = exportImplantToDiary;

/**
 * Обратная совместимость для устаревших вызовов с суффиксом 043 (Мандат 8ap)
 */
export const exportImplantToDiary043 = exportImplantToDiary;

/**
 * 3. Обновление зубной формулы (одонтограммы):
 * Ставит статус "Planned_Implant" на выбранный зуб.
 */
export function updateOdontogramToothToPlannedImplant(toothFdi: number): void {
	if (!toothFdi) return;

	try {
		const setToothState = useVisitStore.getState().setToothState;
		if (typeof setToothState === "function") {
			setToothState(String(toothFdi), "planned");
		}
	} catch (err) {
		clientLogger.warn("[implantDiarySoapBuilder] Failed to update tooth state in visitStore", err);
	}

	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("odontogram:update-tooth", {
						toothNumber: toothFdi,
						state: "Planned_Implant",
					});
		} catch (err) {
			clientLogger.warn("[implantDiarySoapBuilder] Failed to emit odontogram:update-tooth", err);
		}
	}
}

/**
 * 4. Экспорт в расписание:
 * Создает быстрый черновик записи на операцию имплантации.
 */
export function exportImplantToScheduleDraft(params: CtImplantBridgeParams): QuickScheduleDraftPayload {
	const brandTitle = getImplantBrandTitle(params.implantSpec.brand);
	const ridgeH = params.ridgeHeightMm;
	const ridgeW = params.ridgeWidthMm;
	const hasH = typeof ridgeH === "number";
	const hasW = typeof ridgeW === "number";
	const ridgeDraftStr =
		hasH && hasW
			? `гребень H=${ridgeH.toFixed(1)} мм, W=${ridgeW.toFixed(1)} мм`
			: hasH
				? `гребень H=${ridgeH.toFixed(1)} мм, W: — (не измерялась)`
				: hasW
					? `гребень H: — (не измерялась), W=${ridgeW.toFixed(1)} мм`
					: "гребень: — (не измерялся)";

	const draft: QuickScheduleDraftPayload = {
		toothNumber: params.toothFdi,
		title: `Имплантация #${params.toothFdi} (${brandTitle})`,
		procedureName: `Внутрикостная дентальная имплантация ${brandTitle}`,
		durationMinutes: 60,
		stageKind: "stage_2_surgery",
		notes: `КЛКТ запланировано: ${ridgeDraftStr}, плотность ${params.mischClass ?? "не измерялась"}.`,
	};

	if (typeof window !== "undefined") {
		try {
			window.localStorage.setItem(buildScheduleQuickBookingDraftStorageKey(), JSON.stringify(draft));
			emitClinicEvent("schedule:quick-appointment-draft", draft);
		} catch (err) {
			clientLogger.warn("[implantDiarySoapBuilder] Failed to store schedule quick booking draft", err);
		}
	}

	showToast(
		`Черновик операции (зуб #${params.toothFdi}, 60 мин) отправлен в расписание!`,
		"success",
		4000,
	);

	return draft;
}
