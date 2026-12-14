/**
 * @file CopilotSettingsPersonaTab.tsx
 * @description Clinical Doctor Persona tab: Specialization, Diary template,
 * and custom clinical instructions with 1-click doctor presets (Mandate 8b <= 200 lines, Mandate 8e).
 */

import React from "react";
import { Sparkles, Stethoscope } from "lucide-react";
import type { ClinicalSpecialization, DiaryTemplate } from "../../../store/copilotStore";
import { DenteButton, DenteSelect, DenteTextarea } from "../../ui/index.js";

export interface CopilotSettingsPersonaTabProps {
	clinicalSpecialization: ClinicalSpecialization;
	setClinicalSpecialization: (spec: ClinicalSpecialization) => void;
	diaryTemplate: DiaryTemplate;
	setDiaryTemplate: (tmpl: DiaryTemplate) => void;
	customInstructions: string;
	setCustomInstructions: (val: string) => void;
}

const CLINICAL_PRESETS: Array<{ label: string; text: string }> = [
	{
		label: "Микроскопист-эндодонтист",
		text: "Врач-микроскопист. При эндодонтии обязательный коффердам и ультразвуковая ирригация 3% NaOCl. Силер: AH Plus, обтурация термопластифицированной гуттаперчей. Временная повязка: Каласепт. Реставрация: Harmonize/Estelite.",
	},
	{
		label: "Хирург-имплантолог",
		text: "Хирург-имплантолог. Атипичные удаления с сепарацией корней и атравматичной люксацией. Премедикация: Амоксиклав 1000мг. Костная пластика: депротеинизированный ксенографт и резорбируемая мембрана, шовный материал монофиламент 5-0.",
	},
	{
		label: "Ортопед-гнатолог",
		text: "Врач стоматолог-ортопед. Анализ окклюзии и височно-нижнечелюстного сустава. Безметалловые реставрации E-max и диоксид циркония. Адгезивный протокол с фиксацией на композитный цемент двойного отверждения.",
	},
	{
		label: "Ортодонт",
		text: "Врач-ортодонт. Расчет ТРГ в боковой проекции, анализ дефицита места по Болтону. Самолигирующие брекет-системы Damon Q/Clear и элайнеры. Ретенционный протокол: несъемные ретейнеры 3-3 и ретенционные каппы.",
	},
	{
		label: "Детский стоматолог",
		text: "Детский стоматолог. Адаптационный приём и мягкое лечение без страха. Изоляция коффердамом. Биосовместимые материалы МТА для витальной пульпотомии. Цветные пломбы Twinky Star, коронки NuSmile на моляры.",
	},
	{
		label: "Пародонтолог",
		text: "Врач-пародонтолог. Перио-карта с замером глубин карманов в 6 точках, индексами кровоточивости BOP и гигиены PI. Ультразвуковой Vector-дебридмент, SRP кюретами Gracey, локальная антисептическая терапия.",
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
	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-persona-tab">
			<div className="p-3 rounded-xl border border-[var(--teal,#0d9488)]/30 bg-[var(--teal-soft,rgba(13,148,136,0.06))] flex items-start gap-2.5">
				<Stethoscope size={18} className="text-[var(--teal,#0d9488)] shrink-0 mt-0.5" />
				<div>
					<div className="font-bold text-[var(--ink)]">Клинический профиль и стиль врача</div>
					<p className="text-[11px] text-[var(--muted)] leading-relaxed">
						Ассистент адаптирует протоколы осмотра, язык дневников и формулировки под вашу специализацию и клинические привычки.
					</p>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteSelect
					label="Специализация врача"
					value={clinicalSpecialization}
					onChange={(val) => setClinicalSpecialization(val as ClinicalSpecialization)}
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
					onChange={(val) => setDiaryTemplate(val as DiaryTemplate)}
					options={[
						{ value: "soap", label: "Дневник приёма (стандартный)" },
						{ value: "treatment_diary", label: "Медицинская карта приёма" },
						{ value: "clinical_protocol", label: "Клинический протокол" },
						{ value: "express", label: "Краткий протокол" },
					]}
				/>
			</div>

			<section className="space-y-2">
				<DenteTextarea
					label="Индивидуальные рекомендации и стиль ведения записей"
					value={customInstructions}
					onChange={(e) => setCustomInstructions(e.target.value)}
					placeholder="Опишите любимые материалы, протокол препарирования или особенности ведения записей..."
					rows={3}
				/>

				<div className="space-y-1.5">
					<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1">
						<Sparkles size={12} className="text-[var(--primary)]" />
						<span>Готовые профили специализации:</span>
					</span>
					<div className="flex flex-wrap gap-1.5">
						{CLINICAL_PRESETS.map((p) => (
							<DenteButton
								key={p.label}
								variant="secondary"
								size="sm"
								onClick={() => setCustomInstructions(p.text)}
								className="px-2.5 text-xs"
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
