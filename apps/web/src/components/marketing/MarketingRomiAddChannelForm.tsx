/**
 * MarketingRomiAddChannelForm.tsx — Add Channel Inline Form for ROMI Table.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e, 8am (Consistent Design System).
 */

import React, { useState } from "react";
import {
	type AdvertisingChannelInput,
	majorToMinorUnits,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import type { QuickChannelPreset } from "./marketingRomiPresets.js";
import { MarketingRomiQuickPresets } from "./MarketingRomiQuickPresets.js";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

type RomiFormErrors = Partial<Record<"name" | "spent" | "leads" | "patients" | "repeatVisits" | "revenue", string>>;

function parseOptionalNonNegativeInt(raw: string): { readonly kind: "empty" } | { readonly kind: "valid"; readonly value: number } | { readonly kind: "invalid" } {
	if (raw.trim() === "") return { kind: "empty" };
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0 || !Number.isInteger(parsed)) {
		return { kind: "invalid" };
	}
	return { kind: "valid", value: parsed };
}

export interface MarketingRomiAddChannelFormProps {
	readonly channelsCount: number;
	readonly onSaveChannel: (channel: AdvertisingChannelInput) => void;
	readonly onCancel: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function MarketingRomiAddChannelForm({
	channelsCount,
	onSaveChannel,
	onCancel,
	currencyCode,
}: MarketingRomiAddChannelFormProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [name, setName] = useState("");
	const [category, setCategory] = useState("Таргет / Медиа");
	const [spentInput, setSpentInput] = useState("");
	const [leads, setLeads] = useState("");
	const [patients, setPatients] = useState("");
	const [repeatVisits, setRepeatVisits] = useState("");
	const [revenueInput, setRevenueInput] = useState("");
	const [errors, setErrors] = useState<RomiFormErrors>({});

	const clearFieldError = (key: keyof RomiFormErrors) => {
		setErrors((prev) => {
			if (!prev[key]) return prev;
			const next = { ...prev };
			delete next[key];
			return next;
		});
	};

	const handleAddPreset = (preset: QuickChannelPreset) => {
		onSaveChannel({
			id: `ch_preset_${Date.now()}_${channelsCount + 1}`,
			channelKey: preset.channelKey,
			nameRu: preset.nameRu,
			categoryRu: preset.categoryRu,
			spentKopecks: Number(majorToMinorUnits(preset.spentRub, effectiveCurrency)),
			leadsCount: preset.leadsCount,
			primaryPatientsCount: preset.patients,
			repeatVisitsCount: preset.repeatVisits,
			revenueKopecks: Number(majorToMinorUnits(preset.revenueRub, effectiveCurrency)),
		});
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const nextErrors: RomiFormErrors = {};
		if (!name.trim()) {
			nextErrors.name = "Укажите название рекламного канала.";
		}

		const spentParsed = parseNonNegativeMajorDraft(spentInput, effectiveCurrency);
		if (spentParsed.kind === "invalid") {
			nextErrors.spent = `Введите сумму цифрами, например ${inputMeta.example}.`;
		}

		const patParsed = parseOptionalNonNegativeInt(patients);
		if (patParsed.kind === "invalid") {
			nextErrors.patients = "Укажите целое число, например 12.";
		}

		const leadsParsed = parseOptionalNonNegativeInt(leads);
		if (leadsParsed.kind === "invalid") {
			nextErrors.leads = "Укажите целое число, например 25.";
		}

		const repParsed = parseOptionalNonNegativeInt(repeatVisits);
		if (repParsed.kind === "invalid") {
			nextErrors.repeatVisits = "Укажите целое число, например 8.";
		}

		const revParsed = parseNonNegativeMajorDraft(revenueInput, effectiveCurrency);
		if (revParsed.kind === "invalid") {
			nextErrors.revenue = `Введите сумму цифрами, например ${inputMeta.example}.`;
		}

		if (Object.keys(nextErrors).length > 0) {
			setErrors(nextErrors);
			return;
		}

		setErrors({});
		const spentKopecks = spentParsed.kind === "valid" ? Number(spentParsed.minorUnits) : 0;
		const patVal = patParsed.kind === "valid" ? patParsed.value : 0;
		const leadVal =
			leadsParsed.kind === "valid"
				? Math.max(patVal, leadsParsed.value)
				: Math.max(patVal, Math.round(patVal * 1.25));
		const repVal = repParsed.kind === "valid" ? repParsed.value : 0;
		const revenueKopecks = revParsed.kind === "valid" ? Number(revParsed.minorUnits) : 0;

		onSaveChannel({
			id: `ch_custom_${Date.now()}`,
			channelKey: `custom_${Date.now()}`,
			nameRu: name.trim(),
			categoryRu: category.trim() || "Реклама",
			spentKopecks,
			leadsCount: leadVal,
			primaryPatientsCount: patVal,
			repeatVisitsCount: repVal,
			revenueKopecks,
		});
	};

	return (
		<form onSubmit={handleSubmit} className="romi-add-form" data-testid="romi-add-form" noValidate>
			<h4 className="romi-add-title">Добавление рекламного канала</h4>
			<MarketingRomiQuickPresets onSelectPreset={handleAddPreset} />
			<div className="romi-add-grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
				<DenteInput
					label="Название канала"
					type="text"
					required
					placeholder="Например: Telegram-канал"
					value={name}
					error={errors.name}
					onChange={(e) => {
						setName(e.target.value);
						clearFieldError("name");
					}}
				/>
				<DenteInput
					label="Категория"
					type="text"
					placeholder="Соцсети / Промо"
					value={category}
					onChange={(e) => setCategory(e.target.value)}
				/>
				<DenteInput
					label={`Расход, ${inputMeta.symbol}`}
					type="text"
					inputMode={inputMeta.inputMode}
					placeholder={inputMeta.placeholder}
					value={spentInput}
					error={errors.spent}
					onChange={(e) => {
						setSpentInput(e.target.value);
						clearFieldError("spent");
					}}
				/>
				<DenteInput
					label="Лидов (чел)"
					type="text"
					inputMode="numeric"
					placeholder="0"
					value={leads}
					error={errors.leads}
					onChange={(e) => {
						setLeads(e.target.value);
						clearFieldError("leads");
					}}
				/>
				<DenteInput
					label="Первичных (чел)"
					type="text"
					inputMode="numeric"
					placeholder="0"
					value={patients}
					error={errors.patients}
					onChange={(e) => {
						setPatients(e.target.value);
						clearFieldError("patients");
					}}
				/>
				<DenteInput
					label="Повторных (чел)"
					type="text"
					inputMode="numeric"
					placeholder="0"
					value={repeatVisits}
					error={errors.repeatVisits}
					onChange={(e) => {
						setRepeatVisits(e.target.value);
						clearFieldError("repeatVisits");
					}}
				/>
				<DenteInput
					label={`Выручка, ${inputMeta.symbol}`}
					type="text"
					inputMode={inputMeta.inputMode}
					placeholder={inputMeta.placeholder}
					value={revenueInput}
					error={errors.revenue}
					onChange={(e) => {
						setRevenueInput(e.target.value);
						clearFieldError("revenue");
					}}
				/>
			</div>
			<div className="romi-add-actions">
				<DenteButton type="submit" variant="primary" size="md">
					Сохранить канал
				</DenteButton>
				<DenteButton variant="secondary" size="md" onClick={onCancel}>
					Отмена
				</DenteButton>
			</div>
		</form>
	);
}
