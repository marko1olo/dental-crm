/**
 * apps/web/src/components/settings/doctor/DoctorPrescriptions107Card.tsx
 * Active Medication Latin Signature & Overdose Protection Card
 * Conforms to Mandate 8b (<= 120 lines).
 */

import { AlertTriangle, Copy, FileText, ShieldCheck } from "lucide-react";
import type React from "react";
import type { FavoriteMedicationOption } from "../../../store/doctorPreferencesStore";
import { DenteButton } from "../../ui";

export interface DoctorPrescriptions107CardProps {
	readonly currentMed: FavoriteMedicationOption;
	readonly onCopyLatin: () => void;
}

export const DoctorPrescriptions107Card: React.FC<
	DoctorPrescriptions107CardProps
> = ({ currentMed, onCopyLatin }) => {
	return (
		<div className="p-4 rounded-xl bg-[var(--paper-card)] border border-[var(--line)] space-y-3">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--line)] pb-2">
				<div className="flex items-center gap-2">
					<FileText size={16} className="text-[var(--teal-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)]">
						{currentMed.mnn !== currentMed.tradeName
							? `Рецептурный бланк: ${currentMed.tradeName} (${currentMed.mnn})`
							: `Рецептурный бланк: ${currentMed.tradeName}`}
					</span>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCopyLatin}
					className="self-start sm:self-auto"
					title="Скопировать латинскую пропись"
					leftIcon={<Copy size={12} className="text-current shrink-0" />}
				>
					<span>Копировать Rp.:</span>
				</DenteButton>
			</div>

			<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] font-mono text-xs leading-relaxed text-[var(--ink)] select-all whitespace-pre-line">
				{currentMed.rpLatin}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
				<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs space-y-1">
					<div className="flex items-center gap-1.5 font-bold text-[var(--teal-text)]">
						<ShieldCheck size={14} className="text-current shrink-0" />
						<span>Предельная суточная дозировка:</span>
					</div>
					<p className="m-0 text-[var(--ink)] font-semibold">
						{currentMed.maxDailyDose || "Согласно официальной инструкции"}
					</p>
					<span className="text-[11px] text-[var(--muted)] block">
						Максимальная длительность курса:{" "}
						<strong>
							{currentMed.maxDurationDays
								? `${currentMed.maxDurationDays} дней`
								: "3–5 дней"}
						</strong>
					</span>
				</div>

				<div className="p-3 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-border)] text-xs space-y-1">
					<div className="flex items-center gap-1.5 font-bold text-[var(--warn-fg)]">
						<AlertTriangle size={14} className="text-current shrink-0" />
						<span>Важные ограничения:</span>
					</div>
					<p className="m-0 text-[var(--ink)] text-[11px] leading-relaxed">
						{currentMed.overdoseWarning ||
							"Не превышать рекомендованную дозировку. Принимать после еды."}
					</p>
				</div>
			</div>
		</div>
	);
};
