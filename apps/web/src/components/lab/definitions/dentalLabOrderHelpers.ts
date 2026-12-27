/**
 * dentalLabOrderHelpers.ts — Хелперы названий конструкций, сканов и вспомогательные типы диалогов.
 */

import {
	CANONICAL_LAB_WORK_TYPES,
	DENTAL_LAB_CONSTRUCTIONS,
} from "@dental/shared";
import { isRecordKey } from "../../../utils/typeGuards";

function sanitizeLabDisplayText(raw: string): string {
	let text = raw
		.replace(/Керамика\s+IPS\s*e\.?max(?:\s+(?:CAD|Press))?/gi, "Пресс-керамика")
		.replace(/IPS\s*e\.?max(?:\s+(?:CAD|Press))?/gi, "Пресс-керамика")
		.replace(/Коронка\s+ZrO[2₂](?:\s+Prettau)?/gi, "Циркониевая коронка")
		.replace(/Мостовидный\s+протез\s+ZrO[2₂](?:\s+Prettau)?/gi, "Циркониевый мостовидный протез")
		.replace(/абатмент\s*\+\s*ZrO[2₂](?:\s+Prettau)?/gi, "абатмент и циркониевая коронка")
		.replace(/\(\s*ZrO[2₂](?:\s+Prettau)?\s*\)/gi, "")
		.replace(/\bZrO[2₂]\s+Prettau\b/gi, "диоксид циркония")
		.replace(/\bPrettau\b/gi, "");
	if (/циркони/i.test(text)) {
		text = text.replace(/\bZrO[2₂]\b/gi, "");
	} else {
		text = text.replace(/\bZrO[2₂]\b/gi, "диоксид циркония");
	}
	return text
		.replace(/\(\s*\)/g, "")
		.replace(/\s{2,}/g, " ")
		.replace(/\s+([,.)])/g, "$1")
		.trim();
}

export function formatLabConstructionTitle(type?: string | null, material?: string | null): string {
	const raw = (type || material || "").trim();
	if (!raw) return "Конструкция";
	if (isRecordKey(raw, DENTAL_LAB_CONSTRUCTIONS)) {
		return DENTAL_LAB_CONSTRUCTIONS[raw].shortNameRu;
	}
	const fromCatalog = CANONICAL_LAB_WORK_TYPES.find(
		(w) => w.id === raw || w.titleRu.toLowerCase() === raw.toLowerCase(),
	);
	if (fromCatalog) return fromCatalog.titleRu;
	const map: Record<string, string> = {
		crown_zirconia: "Коронка из диоксида циркония",
		crown_emax: "Коронка из дисиликата лития",
		metal_ceramic: "Металлокерамика",
		clasp_denture: "Бюгельный протез",
		aligner_splint: "Каппа / элайнер",
		surgical_guide: "Хирургический шаблон",
	};
	if (map[raw]) return map[raw];
	const formattedMaterial = formatLabMaterial(raw);
	return formattedMaterial || raw;
}

/**
 * Форматирует идентификатор материала ЗТЛ в понятный клинический термин на русском языке.
 * Запрещает утечку сырых dev-enum вроде crown_emax, pfm_cocr в интерфейс.
 */
export function formatLabMaterial(material?: string | null): string {
	const raw = (material || "").trim();
	if (!raw) return "";
	if (isRecordKey(raw, DENTAL_LAB_CONSTRUCTIONS)) {
		return (
			DENTAL_LAB_CONSTRUCTIONS[raw].defaultMaterialRu ||
			DENTAL_LAB_CONSTRUCTIONS[raw].nameRu ||
			DENTAL_LAB_CONSTRUCTIONS[raw].shortNameRu
		);
	}
	const map: Record<string, string> = {
		crown_emax: "Стеклокерамика (дисиликат лития, прессованная)",
		emax_lithium_disilicate: "Прессованная керамика (дисиликат лития)",
		crown_zirconia: "Диоксид циркония",
		zirconia_multilayer: "Диоксид циркония Multi-layer",
		metal_ceramic: "Металлокерамика",
		pfm_cocr: "Металлокерамика CoCr",
		clasp_denture: "Бюгельный сплав CoCr",
		aligner_splint: "Биосовместимый полимер",
		surgical_guide: "Фотополимер 3D",
		crown_temporary: "Временный полимер PMMA",
		pmma_temporary: "Временный полимер PMMA",
		inlay_onlay: "Керамика (дисиликат лития)",
		veneer: "Керамика полевошпатная / дисиликат лития",
	};
	if (map[raw]) return map[raw];
	if (/prettau/i.test(raw)) {
		return "Диоксид циркония";
	}
	return sanitizeLabDisplayText(raw);
}

/**
 * Валидатор URL или имени файла 3D-скана интраорального сканера или фото прикуса
 */
export function is3DScanUrl(url?: string | null): boolean {
	if (!url) return false;
	return /\.(stl|ply|obj|3mf)($|[?#])/i.test(url) || /scan/i.test(url);
}

export interface ReadyInClinicLabOrder {
	readonly id: string;
	readonly orderNumber?: string;
	readonly patientId?: string;
	readonly patientName?: string;
	readonly patientPhone?: string;
	readonly doctorName?: string;
	readonly doctorId?: string;
	readonly toothFdi?: string;
	readonly material?: string;
	readonly colorVita?: string;
	readonly constructionType?: string;
	readonly clinicName?: string;
}

export interface LabPromptDialogState {
	readonly orderId: string;
	readonly orderNumber: string;
	readonly currentStage: string;
	readonly nextStage: string;
	readonly patientName?: string;
	readonly note?: string;
}

export interface LabOrderMessengerParams {
	clinicName: string;
	clinicPhone?: string | undefined;
	gostOrderNumber: string;
	patientName: string;
	doctorName: string;
	teethOrJaw: string;
	constructionTypeTitle: string;
	materialTitle: string;
	shade: string;
	dueDate: string;
	frameworkTrialDate?: string | undefined;
	ceramicTrialDate?: string | undefined;
	clinicalNotes?: string | undefined;
}

export function buildLabOrderMessengerSummary(params: LabOrderMessengerParams): string {
	const lines: string[] = [
		`Заказ-наряд в зуботехническую лабораторию (клиника «${params.clinicName}»):`,
		`Наряд: ${params.gostOrderNumber}`,
		`Пациент: ${params.patientName}`,
		`Лечащий врач: ${params.doctorName}`,
		`Область: ${params.teethOrJaw}`,
		`Конструкция: ${params.constructionTypeTitle}`,
		`Материал: ${params.materialTitle}`,
		`Цвет: ${params.shade}`,
		`Срок готовности: ${params.dueDate}`,
	];

	if (params.frameworkTrialDate && params.frameworkTrialDate.trim()) {
		lines.push(`Примерка каркаса: ${params.frameworkTrialDate.trim()}`);
	}
	if (params.ceramicTrialDate && params.ceramicTrialDate.trim()) {
		lines.push(`Примерка керамики: ${params.ceramicTrialDate.trim()}`);
	}

	const notes = params.clinicalNotes?.trim() || "Без особенностей";
	lines.push(`Особые указания: ${notes}`);

	const phone = params.clinicPhone?.trim() || "не указан";
	const formattedPhone = phone.endsWith(".") ? phone : `${phone}.`;
	lines.push(`Связь с клиникой: ${formattedPhone}`);

	return lines.join("\n");
}
