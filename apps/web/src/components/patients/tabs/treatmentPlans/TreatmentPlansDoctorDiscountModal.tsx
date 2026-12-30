/**
 * TreatmentPlansDoctorDiscountModal.tsx — Модалка скидок лечащего врача (0% - 100%).
 * Мандат 8e: Автономия врача — свобода скидок до 100% на гарантийные переделки без мастер-паролей.
 * Мандаты 8b, 8zi: Декомпозиция монолита TreatmentPlansTab.tsx по протоколу /decomposer.
 */

import React, { useState, useEffect } from "react";
import { CheckCircle2 } from "lucide-react";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../../../ui";

export interface TreatmentPlansDoctorDiscountModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly currentDiscountPercent: number;
	readonly onApplyDiscount: (percent: number) => void;
}

const DISCOUNT_PRESETS = [
	{ percent: 0, label: "0% — Базовая" },
	{ percent: 5, label: "5% — Семейная" },
	{ percent: 10, label: "10% — Постоянный" },
	{ percent: 15, label: "15% — Выходной день" },
	{ percent: 20, label: "20% — Комплекс" },
	{ percent: 50, label: "50% — Персонал" },
	{ percent: 100, label: "100% — Гарантия" },
] as const;

export const TreatmentPlansDoctorDiscountModal: React.FC<TreatmentPlansDoctorDiscountModalProps> = ({
	isOpen,
	onClose,
	currentDiscountPercent,
	onApplyDiscount,
}) => {
	const [tempDiscountPercent, setTempDiscountPercent] = useState<number>(currentDiscountPercent);
	const [discountInput, setDiscountInput] = useState<string>(String(currentDiscountPercent));
	const [discountError, setDiscountError] = useState<string | null>(null);

	useEffect(() => {
		if (isOpen) {
			setTempDiscountPercent(currentDiscountPercent);
			setDiscountInput(String(currentDiscountPercent));
			setDiscountError(null);
		}
	}, [isOpen, currentDiscountPercent]);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Скидка лечащего врача"
			subtitle="Автономия врача: от 0% до 100% без паролей администратора"
			size="sm"
			testId="doctor-discounts-modal"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => {
							onApplyDiscount(0);
							onClose();
						}}
						data-testid="btn-reset-discount"
					>
						Сбросить
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={() => {
							if (discountError) {
								showToast(discountError, "warning");
								return;
							}
							onApplyDiscount(tempDiscountPercent);
							onClose();
						}}
						data-testid="btn-apply-discount"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
					>
						<span>Применить ({tempDiscountPercent}%)</span>
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-3">
				<div className="text-xs font-semibold text-[var(--muted)]">
					Клинические пресеты скидок:
				</div>
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
					{DISCOUNT_PRESETS.map((preset) => (
						<DenteButton
							key={preset.percent}
							type="button"
							variant="secondary"
							size="md"
							onClick={() => {
								setTempDiscountPercent(preset.percent);
								setDiscountInput(String(preset.percent));
								setDiscountError(null);
							}}
							data-testid={`discount-preset-${preset.percent}`}
							className={`min-h-[40px] h-auto px-3 py-2 text-xs font-bold rounded-xl text-left justify-start ${
								tempDiscountPercent === preset.percent
									? "border-[var(--teal,var(--brand-primary))] bg-[var(--teal-soft)] text-[var(--ink)] ring-1 ring-[var(--teal)]/40"
									: "bg-[var(--paper-soft)] text-[var(--ink)] hover:bg-[var(--line-subtle)]"
							}`}
						>
							<span>{preset.label}</span>
						</DenteButton>
					))}
				</div>

				<div className="pt-2 flex items-start gap-2">
					<DenteInput
						id="custom-discount-input"
						label="Произвольный процент скидки:"
						type="text"
						inputMode="decimal"
						value={discountInput}
						error={discountError ?? undefined}
						onChange={(e) => {
							const raw = e.target.value;
							setDiscountInput(raw);
							if (raw.trim() === "") {
								setTempDiscountPercent(0);
								setDiscountError(null);
								return;
							}
							const parsed = parseStrictFiniteNumber(raw);
							if (parsed === null || parsed < 0 || parsed > 100) {
								setDiscountError("Укажите скидку от 0 до 100%, например 15 или 12,5.");
								return;
							}
							setDiscountError(null);
							setTempDiscountPercent(parsed);
						}}
						data-testid="input-custom-discount"
						containerClassName="flex-1"
						className="font-bold"
					/>
					<span className="text-sm font-bold text-[var(--muted)] pt-8">%</span>
				</div>

				<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--muted)] leading-relaxed">
					Врач имеет право применить скидку до 100% на гарантийные переделки и коррекцию работы без задержек и ввода мастер-паролей.
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
