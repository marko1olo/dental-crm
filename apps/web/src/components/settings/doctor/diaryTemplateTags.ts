/**
 * apps/web/src/components/settings/doctor/diaryTemplateTags.ts
 *
 * Шаблоны дневников с автозаполнением клинических тегов:
 * {зуб}, {диагноз}, {материал}, {анестезия}, {изоляция}, {бонд}, {протравка}.
 * Decomposed strictly <= 120 lines following Mandate 8b.
 */

import type { DoctorPreferences } from "../../../store/doctorPreferencesStore";

function resolveNeutralAnestheticLabel(key?: string): string {
	switch (key) {
		case "scandonest_mepivacaine_3":
		case "mepivastesin_3":
			return "мепивакаин 3% без эпинефрина";
		case "lidocaine_2":
			return "лидокаин 2%";
		case "topical_lidoxor":
			return "аппликационная анестезия";
		case "articaine_100k":
		case "articaine_200k":
		case "septanest_100k":
		case "ubistesin_forte":
		case "articaine_binergia":
			return "артикаин 4% с эпинефрином";
		default:
			return "местный анестетик по выбору врача";
	}
}

function resolveNeutralIsolationLabel(key?: string): string {
	switch (key) {
		case "optragate":
			return "круговой ретрактор";
		case "cotton_rolls":
			return "относительная изоляция";
		case "liquid_dam":
			return "жидкий коффердам";
		default:
			return "коффердам";
	}
}

export interface DiaryTemplateTagsContext {
	readonly tooth?: string | number | undefined;
	readonly diagnosis?: string | undefined;
	readonly material?: string | undefined;
	readonly composite?: string | undefined;
	readonly anesthetic?: string | undefined;
	readonly adhesive?: string | undefined;
	readonly isolation?: string | undefined;
	readonly etchant?: string | undefined;
	readonly doctorName?: string | undefined;
}

export interface DiaryTemplateDefinition {
	readonly id: string;
	readonly title: string;
	readonly specialty:
		| "therapist"
		| "surgeon"
		| "orthopedist"
		| "orthodontist"
		| "periodontist"
		| "pediatric";
	readonly specialtyLabel: string;
	readonly defaultIcd10: string;
	readonly complaintTemplate: string;
	readonly objectiveTemplate: string;
	readonly treatmentTemplate: string;
}

export { STATUTORY_DIARY_TEMPLATES } from "./statutoryDiaryTemplates";

/**
 * Подстановка тегов в текст шаблона с сохранением регистра и дефолтными фолбэками.
 */
export function interpolateDiaryTemplateTags(
	templateText: string,
	context: DiaryTemplateTagsContext,
): string {
	if (!templateText) return "";

	const toothVal = context.tooth ? String(context.tooth).trim() : "[зуб]";
	const diagnosisVal = context.diagnosis ? String(context.diagnosis).trim() : "[диагноз]";
	const materialVal = context.material || context.composite || "светоотверждаемый композит";
	const compositeVal = context.composite || context.material || "светоотверждаемый композит";
	const anestheticVal = context.anesthetic || "артикаин 4% с эпинефрином";
	const adhesiveVal = context.adhesive || "адгезивная система";
	const isolationVal = context.isolation || "коффердам";
	const etchantVal = context.etchant || "травильный гель";
	const doctorVal = context.doctorName || "Врач-стоматолог";

	return templateText
		.replace(/\{зуб\}|\{tooth\}/gi, toothVal)
		.replace(/\{диагноз\}|\{diagnosis\}/gi, diagnosisVal)
		.replace(/\{материал\}|\{material\}/gi, materialVal)
		.replace(/\{композит\}/gi, compositeVal)
		.replace(/\{анестезия\}|\{анестетик\}|\{anesthetic\}/gi, anestheticVal)
		.replace(/\{изоляция\}|\{коффердам\}|\{isolation\}/gi, isolationVal)
		.replace(/\{бонд\}|\{адгезив\}|\{adhesive\}/gi, adhesiveVal)
		.replace(/\{протравка\}|\{etchant\}/gi, etchantVal)
		.replace(/\{доктор\}|\{врач\}|\{doctor\}/gi, doctorVal);
}

/**
 * Извлечение списка тегов, присутствующих в шаблоне.
 */
export function extractTemplateTags(text: string): string[] {
	if (!text) return [];
	const matches = text.match(/\{[^{}]+\}/g);
	if (!matches) return [];
	return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

/**
 * Формирование контекста тегов из текущих настроек врача и выбранного зуба/диагноза.
 */
export function buildContextFromDoctorPreferences(
	prefs: Partial<DoctorPreferences>,
	params: { tooth?: string; diagnosis?: string; doctorName?: string } = {},
): DiaryTemplateTagsContext {
	const cleanTooth = params.tooth?.trim();
	return {
		...(cleanTooth ? { tooth: cleanTooth } : {}),
		diagnosis: params.diagnosis?.trim() || "K02.1 Кариес дентина",
		doctorName: params.doctorName,
		material: "светоотверждаемый композит",
		composite: "светоотверждаемый композит",
		adhesive: "адгезивная система",
		anesthetic: resolveNeutralAnestheticLabel(prefs.favoriteAnesthetic),
		isolation: resolveNeutralIsolationLabel(prefs.defaultIsolation),
		etchant: "травильный гель",
	};
}
