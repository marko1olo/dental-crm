/**
 * soapDiaryRenderer.ts — SOAP Clinical Diary Formatter and Text Renderer.
 *
 * Compliant with Mandate 8b / 8zi (Dense module, ~150 lines).
 * Formats clinical diary entries without Soviet bureaucracy jargon.
 */

import type { DentalClinicalDomain } from "@dental/shared";

/**
 * Клинический домен специализации — выведен из единого канона shared
 * (S18-3). Раньше здесь был hand-written union из 10 значений, расходившийся
 * с person-role каноном и с union-ом каталога МКБ-10; дословно совпадал
 * только "pediatric". Канон теперь один, расхождение — ошибка компиляции
 * (охрана: apps/api/src/tests/dentalSpecialtyUnionContract.test.ts).
 */
export type DentalSpecialty = DentalClinicalDomain;

// ─── TYPES & INTERFACES ───────────────────────────────────────────────────

export interface SoapNoteStructure {
	readonly specialty: DentalSpecialty;
	readonly toothNumber?: number | undefined;
	readonly subjective: {
		readonly complaints: string[];
		readonly anamnesis: string;
		readonly painCharacteristics?: string | undefined;
	};
	readonly objective: {
		readonly extraoralExam?: string | undefined;
		readonly intraoralExam?: string | undefined;
		readonly probing?: string | undefined;
		readonly percussion?: "positive" | "negative" | "slightly_positive" | undefined;
		readonly coldTest?: "positive" | "negative" | "lingering" | undefined;
		readonly xrayFindings?: string | undefined;
		readonly rawObjectiveText: string;
	};
	readonly assessment: {
		readonly icd10Code: string;
		readonly diagnosisTitleRu: string;
		readonly toothNumber?: number | undefined;
		readonly isToothSpecific: boolean;
		readonly validationStatus: "valid" | "invalid" | "draft";
		readonly validationError?: string | undefined;
		readonly clinicalReasoning?: string | undefined;
	};
	readonly plan: {
		readonly anesthesia?: {
			readonly drug?: string | undefined;
			readonly technique?: string | undefined;
			readonly volumeMl?: number | undefined;
			readonly carpules?: number | undefined;
		} | undefined;
		readonly isolation?: string | undefined;
		readonly procedures: string[];
		readonly materials: string[];
		readonly homeCareRecommendations: string[];
		readonly nextVisit?: string | undefined;
	};
	readonly form043Text: string;
}

// ─── CLINICAL SOAP DIARY TEXT RENDERER ─────────────────────────────────────

export function renderForm043Diary(diary: Omit<SoapNoteStructure, "form043Text">): string {
	const toothStr = diary.toothNumber ? `Зуб: ${diary.toothNumber}` : "Полость рта / Зубной ряд";
	const specialtyRuMap: Record<DentalSpecialty, string> = {
		therapy: "Терапевтическая стоматология",
		orthopedics: "Ортопедическая стоматология",
		surgery: "Хирургическая стоматология",
		orthodontics: "Ортодонтия",
		periodontics: "Пародонтология",
		pediatric: "Детская стоматология",
		endodontics: "Эндодонтия",
		implantology: "Дентальная имплантация",
		diagnosis: "Диагностический осмотр",
		administrative: "Административная запись",
		general: "Общая стоматология",
	};
	const specialtyRu = specialtyRuMap[diary.specialty] || "Стоматология";
	const complaintsText =
		diary.subjective.complaints.map((c) => c.trim()).filter(Boolean).join("; ") || "—";
	const anamnesisText = diary.subjective.anamnesis.trim() || "—";
	const objectiveText = diary.objective.rawObjectiveText.trim() || "—";

	const lines: string[] = [
		`ДНЕВНИК ВРАЧА-СТОМАТОЛОГА (МЕДИЦИНСКАЯ КАРТА)`,
		`Специальность: ${specialtyRu} | Локализация: ${toothStr}`,
		`─────────────────────────────────────────────────────────────────────────────`,
		`Жалобы и анамнез:`,
		`  • Жалобы: ${complaintsText}`,
		`  • Анамнез: ${anamnesisText}`,
	];

	if (diary.subjective.painCharacteristics) {
		lines.push(`  • Характер болей: ${diary.subjective.painCharacteristics}`);
	}

	lines.push(
		``,
		`Данные объективного обследования:`,
		`  • Объективный статус: ${objectiveText}`,
	);

	if (diary.objective.probing) {
		lines.push(`  • Зондирование: ${diary.objective.probing}`);
	}
	if (diary.objective.percussion) {
		const percMap = {
			positive: "положительная (+)",
			negative: "безболезненная (-)",
			slightly_positive: "слабоположительная (±)",
		};
		lines.push(`  • Перкуссия: ${percMap[diary.objective.percussion]}`);
	}
	if (diary.objective.coldTest) {
		const coldMap = {
			positive: "кратковременная реакция (+)",
			negative: "отрицательная (-)",
			lingering: "длительная ноющая боль (+)",
		};
		lines.push(`  • Холодовая проба: ${coldMap[diary.objective.coldTest]}`);
	}
	if (diary.objective.xrayFindings) {
		lines.push(`  • Рентгенологическое исследование: ${diary.objective.xrayFindings}`);
	}

	const diagCode = diary.assessment.icd10Code.trim();
	const diagTitle = diary.assessment.diagnosisTitleRu.trim();
	const diagLine =
		diagCode || diagTitle
			? `${diagCode ? `[${diagCode}] ` : ""}${diagTitle}`.trim()
			: "Заполнить врачом";
	lines.push(
		``,
		`Диагноз по МКБ-10:`,
		`  • ${diagLine}${
			diary.assessment.toothNumber ? ` (зуб ${diary.assessment.toothNumber})` : ""
		}`,
	);
	if (diary.assessment.clinicalReasoning) {
		lines.push(`  • Обоснование: ${diary.assessment.clinicalReasoning}`);
	}

	lines.push(``, `Лечение и рекомендации:`);
	if (diary.plan.anesthesia?.drug) {
		const volumePart =
			diary.plan.anesthesia.volumeMl !== undefined
				? `, ${diary.plan.anesthesia.volumeMl} мл`
				: "";
		const techniquePart = diary.plan.anesthesia.technique?.trim();
		const details = `${diary.plan.anesthesia.drug}${volumePart}`;
		lines.push(
			techniquePart
				? `  • Анестезия: ${techniquePart} (${details})`
				: `  • Анестезия: ${details}`,
		);
	}
	if (diary.plan.isolation) {
		lines.push(`  • Изоляция: ${diary.plan.isolation}`);
	}
	if (diary.plan.procedures.length > 0) {
		lines.push(`  • Протокол лечения:`);
		for (const proc of diary.plan.procedures) {
			lines.push(`      - ${proc}`);
		}
	}
	if (diary.plan.materials.length > 0) {
		lines.push(`  • Использованные материалы: ${diary.plan.materials.join(", ")}`);
	}
	if (diary.plan.homeCareRecommendations.length > 0) {
		lines.push(`  • Назначения и рекомендации пациенту:`);
		for (const rec of diary.plan.homeCareRecommendations) {
			lines.push(`      - ${rec}`);
		}
	}
	if (diary.plan.nextVisit) {
		lines.push(`  • Следующий визит: ${diary.plan.nextVisit}`);
	}

	return lines.join("\n");
}
