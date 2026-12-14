import React from "react";
import {
	CLINICAL_BOT_PRESETS,
	type BotPreset,
	type BotTone,
} from "../telegramBotPresets";
import { DenteButton, DenteInput, DenteTextarea } from "../../../ui";
import type { BotTemplatesStepProps } from "./types";

export function BotTemplatesStep({
	presetId,
	onSelectPreset,
	clinicName,
	onClinicNameChange,
	clinicPhone,
	onClinicPhoneChange,
	clinicAddress,
	onClinicAddressChange,
	selectedTone,
	onSelectTone,
	welcomeText,
	onWelcomeTextChange,
	onResetWelcomeText,
	primaryActionLabel,
	onPrimaryActionLabelChange,
	clinicNameId,
	clinicPhoneId,
	clinicAddressId,
	welcomeTextId,
	primaryActionId,
}: BotTemplatesStepProps) {
	return (
		<div className="bot-wizard-step-pane">
			<div className="bot-pane-header">
				<span className="bot-step-chip">Шаг 2 из 4</span>
				<h3 className="bot-pane-title">Профиль и брендинг клиники в боте</h3>
				<p className="bot-pane-subtitle">
					Укажите данные вашей стоматологии и выберите стиль общения с пациентами:
				</p>
			</div>

			{/* 1-Click Clinical Concept Selector */}
			<div className="bot-presets-selector-bar">
				<span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
					Готовые клинические концепции:
				</span>
				<div className="bot-preset-chips-row">
					{Object.values(CLINICAL_BOT_PRESETS).map((p) => {
						const isSelected = p.id === presetId;
						return (
							<DenteButton
								key={p.id}
								type="button"
								variant={isSelected ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onSelectPreset(p.id)}
								className={`bot-preset-chip ${isSelected ? "active" : ""}`}
							>
								<span>{p.icon}</span>
								<span>{p.name}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="bot-form-grid">
				<DenteInput
					id={clinicNameId}
					label="Название клиники / бота в шапке"
					type="text"
					value={clinicName}
					onChange={(e) => onClinicNameChange(e.target.value)}
					placeholder="Стоматология DENTE"
				/>

				<DenteInput
					id={clinicPhoneId}
					label="Телефон дежурного врача / ресепшена"
					type="tel"
					value={clinicPhone}
					onChange={(e) => onClinicPhoneChange(e.target.value)}
					placeholder="+7 (999) 000-00-00"
				/>
			</div>

			<DenteInput
				id={clinicAddressId}
				label="Адрес клиники для навигации пациентов"
				type="text"
				value={clinicAddress}
				onChange={(e) => onClinicAddressChange(e.target.value)}
				placeholder="Кутузовский проспект, 24"
			/>

			{/* Tone of voice quick selector */}
			<div className="bot-form-group">
				<span className="bot-field-label">Тон общения виртуального ассистента:</span>
				<div className="bot-tone-radio-row" role="radiogroup" aria-label="Тон общения виртуального ассистента">
					{[
						{ id: "premium" as BotTone, label: "Премиум и престиж", hint: "Забота, персональный координатор" },
						{ id: "caring" as BotTone, label: "Семейный и тёплый", hint: "Адаптационный прием, без боли" },
						{ id: "concise" as BotTone, label: "Лаконичный медицинский", hint: "Четкие факты, доказательный подход" },
					].map((toneItem) => (
						<DenteButton
							key={toneItem.id}
							type="button"
							variant="secondary"
							multiline
							role="radio"
							aria-checked={selectedTone === toneItem.id}
							onClick={() => onSelectTone(toneItem.id)}
							className={`bot-tone-choice-card h-auto text-left ${selectedTone === toneItem.id ? "selected border-[var(--primary)]" : ""}`}
						>
							<span className="block">
								<strong className="block text-xs font-semibold">{toneItem.label}</strong>
								<span className="text-[11px] text-slate-500 dark:text-slate-400">{toneItem.hint}</span>
							</span>
						</DenteButton>
					))}
				</div>
			</div>

			{/* Welcome Message Textarea */}
			<div className="bot-form-group">
				<div className="flex items-center justify-between mb-1">
					<label htmlFor={welcomeTextId} className="bot-field-label mb-0">
						Приветственное сообщение (/start)
					</label>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onResetWelcomeText}
						className="text-xs text-[var(--primary)]"
					>
						Сбросить на эталон
					</DenteButton>
				</div>
				<DenteTextarea
					id={welcomeTextId}
					rows={4}
					value={welcomeText}
					onChange={(e) => onWelcomeTextChange(e.target.value)}
				/>
			</div>

			<DenteInput
				id={primaryActionId}
				label="Текст главной кнопки на экране приветствия"
				type="text"
				value={primaryActionLabel}
				onChange={(e) => onPrimaryActionLabelChange(e.target.value)}
			/>
		</div>
	);
}
