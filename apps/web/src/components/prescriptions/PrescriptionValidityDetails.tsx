/**
 * PrescriptionValidityDetails.tsx — Blank Series, Validity & Address Selector
 * DENTE Dental CRM (Doctor Autonomy Mandates 8e, 8n, 8x, 8y & Mandate 8b Sweet Spot 200–350 lines).
 */

import React from "react";
import type { PrescriptionFormType } from "./prescriptionPreviewTypes";
import { DenteButton } from "../ui/DenteButton";
import { DenteCheckbox } from "../ui/DenteCheckbox";
import { DenteInput } from "../ui/DenteInput";

export interface PrescriptionChronicOptionsProps {
	readonly isChronicSpecialCare: boolean;
	readonly onToggleChronicSpecialCare: () => void;
	readonly chronicPeriodicity: string;
	readonly onChronicPeriodicityChange: (val: string) => void;
}

export const PrescriptionChronicOptions: React.FC<
	PrescriptionChronicOptionsProps
> = ({
	isChronicSpecialCare,
	onToggleChronicSpecialCare,
	chronicPeriodicity,
	onChronicPeriodicityChange,
}) => {
	return (
		<div className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 flex flex-col gap-1.5">
			<DenteCheckbox
				checked={isChronicSpecialCare}
				onChange={onToggleChronicSpecialCare}
				label={
					<span className="text-xs font-semibold text-amber-800 dark:text-amber-200">
						Спец. отметка «По специальному назначению» (хронические заболевания)
					</span>
				}
			/>
			{isChronicSpecialCare && (
				<DenteInput
					type="text"
					placeholder="Периодичность отпуска (напр. ежемесячно / 1 раз в 15 дней)..."
					value={chronicPeriodicity}
					onChange={(e) => onChronicPeriodicityChange(e.target.value)}
					className="border-amber-500/30 bg-[var(--paper)] text-xs"
				/>
			)}
		</div>
	);
};

export interface PrescriptionValidityDetailsProps {
	readonly customSeriesNumber: string;
	readonly onCustomSeriesNumberChange: (val: string) => void;
	readonly validityDays: "15" | "30" | "60" | "365";
	readonly onValidityDaysChange: (days: "15" | "30" | "60" | "365") => void;
	readonly isChronicSpecialCare: boolean;
	readonly onToggleChronicSpecialCare: () => void;
	readonly chronicPeriodicity: string;
	readonly onChronicPeriodicityChange: (val: string) => void;
	readonly patientAddress: string;
	readonly onPatientAddressChange: (val: string) => void;
	readonly activeForm: PrescriptionFormType;
}

const VALIDITY_OPTIONS = [
	{ days: "15" as const, label: "15 дней" },
	{ days: "30" as const, label: "30 дн." },
	{ days: "60" as const, label: "60 дн." },
	{ days: "365" as const, label: "1 год" },
];

export const PrescriptionValidityDetails: React.FC<PrescriptionValidityDetailsProps> = (
	props,
) => {
	const {
		customSeriesNumber,
		onCustomSeriesNumberChange,
		validityDays,
		onValidityDaysChange,
		isChronicSpecialCare,
		onToggleChronicSpecialCare,
		chronicPeriodicity,
		onChronicPeriodicityChange,
		patientAddress,
		onPatientAddressChange,
		activeForm,
	} = props;
	const isSpecial = activeForm === "special" || activeForm === "148-1u-88";

	return (
		<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
			<div className="grid grid-cols-2 gap-2">
				<div>
					<label
						htmlFor="prescription-series-input"
						className="text-xs font-medium text-[var(--muted)] block mb-1"
					>
						Серия и номер бланка:
					</label>
					<DenteInput
						id="prescription-series-input"
						type="text"
						value={customSeriesNumber}
						onChange={(e) => onCustomSeriesNumberChange(e.target.value)}
						className="rounded-xl font-mono text-xs"
					/>
				</div>
				<div>
					<label
						htmlFor="prescription-validity-selector"
						className="text-xs font-medium text-[var(--muted)] block mb-1"
					>
						Срок действия:
					</label>
					<div
						id="prescription-validity-selector"
						className="dente-segmented-bar w-full"
					>
						{VALIDITY_OPTIONS.map((opt) => (
							<DenteButton
								key={opt.days}
								type="button"
								variant={validityDays === opt.days ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onValidityDaysChange(opt.days)}
								className={`dente-segmented-item h-auto ${validityDays === opt.days ? "active" : ""}`}
								data-active={validityDays === opt.days}
							>
								{opt.label}
							</DenteButton>
						))}
					</div>
				</div>
			</div>

			{validityDays === "365" && (
				<PrescriptionChronicOptions
					isChronicSpecialCare={isChronicSpecialCare}
					onToggleChronicSpecialCare={onToggleChronicSpecialCare}
					chronicPeriodicity={chronicPeriodicity}
					onChronicPeriodicityChange={onChronicPeriodicityChange}
				/>
			)}

			{isSpecial && (
				<div>
					<label
						htmlFor="prescription-address-input"
						className="text-xs font-medium text-[var(--muted)] block mb-1"
					>
						Адрес проживания пациента (рецепт строгого учета):
					</label>
					<DenteInput
						id="prescription-address-input"
						type="text"
						placeholder="Город, улица, дом, кв..."
						value={patientAddress}
						onChange={(e) => onPatientAddressChange(e.target.value)}
						className="rounded-xl text-xs"
					/>
				</div>
			)}
		</div>
	);
};
