import React from "react";
import {
	DenteCard,
	DenteCheckbox,
	DenteSelect,
	type DenteSelectOption,
} from "../ui";
import type {
	DoctorVoiceConciseness,
	DoctorVoiceSettings,
	Mkb10AutoMode,
	ToneOfVoice,
	XrayDetailLevel,
} from "./types";

export interface DoctorVoiceStyleCardProps {
	settings: DoctorVoiceSettings;
	onChange: (next: DoctorVoiceSettings) => void;
	disabled?: boolean;
}

const CONCISENESS_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "concise", label: "Лаконичный (тезисы и факты)" },
	{ value: "standard", label: "Стандартный (клинический)" },
	{ value: "detailed", label: "Развёрнутый (подробный протокол)" },
];

const XRAY_DETAIL_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "basic", label: "Базовое (зона поражения и статус)" },
	{ value: "detailed", label: "Детальное (корни, каналы, периодонт)" },
	{ value: "expert", label: "Расширенное (плотность кости, анатомия)" },
];

const MKB_MODE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "suggest", label: "Подсказки кодов в интерфейсе" },
	{ value: "require_confirm", label: "Подстановка по подтверждению" },
	{ value: "auto_insert", label: "Авто-подстановка в диагноз" },
];

const TONE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "clinical_partner", label: "Клинический партнёр" },
	{ value: "academic", label: "Академический" },
	{ value: "patient_friendly", label: "Доступный для пациента" },
];

function isConciseness(value: string): value is DoctorVoiceConciseness {
	return value === "concise" || value === "standard" || value === "detailed";
}

function isXrayDetail(value: string): value is XrayDetailLevel {
	return value === "basic" || value === "detailed" || value === "expert";
}

function isMkb10Mode(value: string): value is Mkb10AutoMode {
	return value === "suggest" || value === "require_confirm" || value === "auto_insert";
}

function isToneOfVoice(value: string): value is ToneOfVoice {
	return (
		value === "academic" ||
		value === "clinical_partner" ||
		value === "patient_friendly"
	);
}

export const DoctorVoiceStyleCard: React.FC<DoctorVoiceStyleCardProps> = ({
	settings,
	onChange,
	disabled = false,
}) => {
	return (
		<DenteCard
			title="Стиль клинических записей врача"
			subtitle="Определяет объём протокола и подачу текста"
			padding="sm"
			className="border-0 shadow-none bg-[var(--paper-soft)]"
			data-testid="doctor-voice-style-card"
		>
			<div className="space-y-2">
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
					<DenteSelect
						id="conciseness-select"
						testId="conciseness-select"
						label="Лаконичность записей"
						value={settings.conciseness}
						options={CONCISENESS_OPTIONS}
						disabled={disabled}
						onChange={(val) => {
							if (isConciseness(val)) {
								onChange({ ...settings, conciseness: val });
							}
						}}
					/>

					<DenteSelect
						id="xray-detail-select"
						testId="xray-detail-select"
						label="Детализация описания снимков"
						value={settings.xrayDetail}
						options={XRAY_DETAIL_OPTIONS}
						disabled={disabled}
						onChange={(val) => {
							if (isXrayDetail(val)) {
								onChange({ ...settings, xrayDetail: val });
							}
						}}
					/>

					<DenteSelect
						id="mkb10-mode-select"
						testId="mkb10-mode-select"
						label="Подстановка МКБ-10"
						value={settings.mkb10Mode}
						options={MKB_MODE_OPTIONS}
						disabled={disabled}
						onChange={(val) => {
							if (isMkb10Mode(val)) {
								onChange({ ...settings, mkb10Mode: val });
							}
						}}
					/>

					<DenteSelect
						id="tone-select"
						testId="tone-select"
						label="Тональность изложения"
						value={settings.tone}
						options={TONE_OPTIONS}
						disabled={disabled}
						onChange={(val) => {
							if (isToneOfVoice(val)) {
								onChange({ ...settings, tone: val });
							}
						}}
					/>
				</div>

				<div className="pt-2 border-t border-[var(--line)] flex flex-wrap gap-x-6 gap-y-1.5">
					<DenteCheckbox
						data-testid="highlight-allergies-checkbox"
						checked={settings.highlightAllergies}
						disabled={disabled}
						onCheckedChange={(checked) =>
							onChange({ ...settings, highlightAllergies: checked })
						}
						label="Выделять аллергии и соматические риски"
					/>

					<DenteCheckbox
						data-testid="auto-complaints-checkbox"
						checked={settings.autoComplaintsExtraction}
						disabled={disabled}
						onCheckedChange={(checked) =>
							onChange({ ...settings, autoComplaintsExtraction: checked })
						}
						label="Собирать жалобы из свободной речи"
					/>
				</div>
			</div>
		</DenteCard>
	);
};
