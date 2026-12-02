/**
 * PrescriptionModalFooter.tsx — Action Footer for Prescription Cockpit
 * Apple HIG Natural Thumb Zone (min-h >= 44px on touch, 36px desktop).
 * UI_STANDARDS.md: Primary CTA strictly 1 per block, rounded-xl (10-12px).
 */

import { Check, Copy, Printer } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface PrescriptionModalFooterProps {
	readonly isMemoCopied: boolean;
	readonly onCopyPatientMemo: () => void;
	readonly onInsertToDiary: () => void;
	readonly onPrintPatientMemo: () => void;
	readonly onPrintPrescription: () => void;
}

export const PrescriptionModalFooter: React.FC<PrescriptionModalFooterProps> = ({
	isMemoCopied, onCopyPatientMemo, onInsertToDiary, onPrintPatientMemo, onPrintPrescription,
}) => {
	return (
		<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 px-3 sm:px-6 py-2.5 sm:py-3 border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
			{/* Mobile layout: Secondary row (3 items) + Full-width Primary CTA in Thumb Zone */}
			<div className="flex sm:hidden flex-col gap-2 w-full">
				<div className="grid grid-cols-3 gap-1.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="med-rx-copy-patient-btn"
						onClick={onCopyPatientMemo}
						title="Скопировать памятку для пациента в мессенджер"
						leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
						className="secondary-button px-2 rounded-xl"
					>
						{isMemoCopied ? "Скопировано!" : "Копия"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="insert-to-diary-btn"
						onClick={onInsertToDiary}
						title="Сохранить назначения в карту пациента"
						leftIcon={<Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
						className="secondary-button px-1.5 font-semibold rounded-xl whitespace-nowrap"
					>
						В карту
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="print-patient-memo-btn"
						onClick={onPrintPatientMemo}
						title="Распечатать памятку пациенту"
						leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
						className="secondary-button px-2 rounded-xl"
					>
						Памятка
					</DenteButton>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					data-testid="print-prescription-btn"
					onClick={onPrintPrescription}
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					className="primary-button w-full h-12 min-h-[48px] px-4 text-sm font-bold rounded-xl shadow-sm"
				>
					Печать рецепта
				</DenteButton>
			</div>

			{/* Desktop layout: Left actions + Right actions */}
			<div className="hidden sm:flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="med-rx-copy-patient-btn-desktop"
					onClick={onCopyPatientMemo}
					title="Скопировать схему приёма и памятку для отправки пациенту в WhatsApp/Telegram"
					leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					className="secondary-button text-xs rounded-xl"
				>
					{isMemoCopied ? "Скопировано!" : "Скопировать для пациента"}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="insert-to-diary-btn-desktop"
					onClick={onInsertToDiary}
					title="Перенести назначения в дневник приёма"
					leftIcon={<Check className="w-4 h-4 text-emerald-600 shrink-0" />}
					className="secondary-button text-xs font-semibold rounded-xl hover:border-[var(--primary)]"
				>
					Перенести в дневник визита
				</DenteButton>
			</div>

			<div className="hidden sm:flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="print-patient-memo-btn-desktop"
					onClick={onPrintPatientMemo}
					title="Распечатать понятную памятку со схемой приёма для пациента"
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					className="secondary-button px-3 text-xs rounded-xl"
				>
					Печать памятки
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					data-testid="print-prescription-btn-desktop"
					onClick={onPrintPrescription}
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					className="primary-button px-4 text-xs font-bold rounded-xl shadow-sm"
				>
					Печать рецепта
				</DenteButton>
			</div>
		</div>
	);
};
