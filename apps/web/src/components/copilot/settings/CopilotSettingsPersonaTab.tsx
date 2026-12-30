/**
 * @file CopilotSettingsPersonaTab.tsx
 * @description Clinical Doctor Persona tab: Specialization, Diary template,
 * and custom clinical instructions with 1-click doctor presets (Mandate 8b <= 200 lines, Mandate 8e).
 */

import React, { useState } from "react";
import { ChevronDown, Sparkles, Stethoscope } from "lucide-react";
import type { ClinicalSpecialization, DiaryTemplate } from "../../../store/copilotStore";
import { DenteButton, DenteSelect, DenteTextarea } from "../../ui/index.js";

function isClinicalSpecialization(val: string): val is ClinicalSpecialization {
	return val === "therapy" || val === "orthopedics" || val === "surgery" || val === "orthodontics" || val === "perio" || val === "pediatric";
}

function isDiaryTemplate(val: string): val is DiaryTemplate {
	return val === "soap" || val === "treatment_diary" || val === "clinical_protocol" || val === "express";
}

export interface CopilotSettingsPersonaTabProps {
	clinicalSpecialization: ClinicalSpecialization;
	setClinicalSpecialization: (spec: ClinicalSpecialization) => void;
	diaryTemplate: DiaryTemplate;
	setDiaryTemplate: (tmpl: DiaryTemplate) => void;
	customInstructions: string;
	setCustomInstructions: (val: string) => void;
}

export const CLINICAL_PERSONA_PRESETS: ReadonlyArray<{ readonly label: string; readonly text: string }> = [
	{
		label: "Микроскопист-эндодонтист",
		text: "Врач-микроскопист. При эндодонтии обязательный коффердам и ультразвуковая ирригация 3% гипохлоритом натрия. Эпоксидный силер, обтурация термопластифицированной гуттаперчей. Временная кальцийсодержащая повязка. Реставрация светоотверждаемым нанокомпозитом.",
	},
	{
		label: "Хирург-имплантолог",
		text: "Хирург-имплантолог. Атипичные удаления с разделением корней и щадящим извлечением. Костная пластика: депротеинизированный ксенографт и резорбируемая мембрана, монофиламентный шовный материал 5-0.",
	},
	{
		label: "Ортопед-гнатолог",
		text: "Стоматолог-ортопед. Анализ окклюзии и височно-нижнечелюстного сустава. Безметалловые реставрации из прессованной керамики и диоксида циркония. Адгезивный протокол с фиксацией на композитный цемент двойного отверждения.",
	},
	{
		label: "Ортодонт",
		text: "Врач-ортодонт. Расчёт ТРГ в боковой проекции, анализ дефицита места по Болтону. Самолигирующие металлические и керамические брекет-системы, элайнеры. Ретенционный протокол: несъёмные ретейнеры 3–3 и ретенционные капы.",
	},
	{
		label: "Детский стоматолог",
		text: "Детский стоматолог. Адаптационный приём и бережное лечение без страха. Изоляция коффердамом. Биосовместимые цементы МТА для витальной пульпотомии. Цветные пломбировочные материалы и стандартные эстетические коронки на молочные моляры.",
	},
	{
		label: "Пародонтолог",
		text: "Врач-пародонтолог. Пародонтограмма с замером глубины карманов в 6 точках, индексами кровоточивости и гигиены. Ультразвуковая обработка и сглаживание поверхности корней зоноспецифическими кюретами, локальная антисептическая обработка.",
	},
];

export function CopilotSettingsPersonaTab({
	clinicalSpecialization,
	setClinicalSpecialization,
	diaryTemplate,
	setDiaryTemplate,
	customInstructions,
	setCustomInstructions,
}: CopilotSettingsPersonaTabProps) {
	const [showPresets, setShowPresets] = useState(false);

	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-persona-tab">
			<div className="p-3.5 rounded-xl border border-[var(--primary)]/25 bg-[var(--primary-soft)] flex items-start gap-2.5">
				<Stethoscope size={18} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
				<div>
					<div className="font-bold text-[var(--ink)]">Клинический профиль и стиль врача</div>
					<p className="text-xs text-[var(--muted)] leading-relaxed m-0 mt-0.5">
						Ассистент адаптирует протоколы осмотра, язык дневников и формулировки под вашу специализацию и клинические привычки.
					</p>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteSelect
					label="Специализация врача"
					value={clinicalSpecialization}
					onChange={(val) => {
						if (isClinicalSpecialization(val)) setClinicalSpecialization(val);
					}}
					options={[
						{ value: "therapy", label: "Терапевтическая стоматология" },
						{ value: "orthopedics", label: "Ортопедическая стоматология" },
						{ value: "surgery", label: "Хирургия и имплантология" },
						{ value: "orthodontics", label: "Ортодонтия" },
						{ value: "perio", label: "Пародонтология" },
						{ value: "pediatric", label: "Детская стоматология" },
					]}
				/>
				<DenteSelect
					label="Формат дневника приёма"
					value={String(diaryTemplate) === "form043" ? "clinical_protocol" : diaryTemplate}
					onChange={(val) => {
						if (isDiaryTemplate(val)) setDiaryTemplate(val);
					}}
					options={[
						{ value: "soap", label: "Дневник приёма (стандартный)" },
						{ value: "treatment_diary", label: "Медицинская карта приёма" },
						{ value: "clinical_protocol", label: "Клинический протокол" },
						{ value: "express", label: "Краткий протокол" },
					]}
				/>
			</div>

			<section className="space-y-2.5">
				<DenteTextarea
					label="Индивидуальные рекомендации и стиль ведения записей"
					value={customInstructions}
					onChange={(e) => setCustomInstructions(e.target.value)}
					placeholder="Опишите любимые материалы, протокол препарирования или особенности ведения записей..."
					rows={3}
				/>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						aria-expanded={showPresets}
						onClick={() => setShowPresets((prev) => !prev)}
						className="justify-between px-3 py-2 text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)] max-md:min-h-[44px] [&>span.truncate]:flex-1 [&>span.truncate]:text-left"
						leftIcon={<Sparkles size={13} className="text-[var(--primary-text)] shrink-0" />}
						rightIcon={
							<ChevronDown
								size={15}
								className={`text-[var(--muted)] transition-transform shrink-0 ${showPresets ? "rotate-180" : ""}`}
							/>
						}
					>
						{`Готовые профили специализации (${CLINICAL_PERSONA_PRESETS.length})`}
					</DenteButton>
					<div className={showPresets ? "flex flex-wrap gap-1.5 px-3 pb-3 pt-1.5 border-t border-[var(--line)]" : "hidden"}>
						{CLINICAL_PERSONA_PRESETS.map((p) => (
							<DenteButton
								key={p.label}
								variant="secondary"
								size="sm"
								onClick={() => setCustomInstructions(p.text)}
								className="px-2.5 text-xs max-md:min-h-[44px]"
							>
								{p.label}
							</DenteButton>
						))}
					</div>
				</div>
			</section>
		</div>
	);
}
