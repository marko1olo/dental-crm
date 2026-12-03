import { Check, RotateCcw } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

interface DoctorCbctModalFooterProps {
	onResetCanonical: () => void;
	onClose: () => void;
	onSaveDefaults: () => void;
}

export function DoctorCbctModalFooter({
	onResetCanonical,
	onClose,
	onSaveDefaults,
}: DoctorCbctModalFooterProps) {
	return (
		<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 px-5 py-3.5 border-t border-[var(--line)] bg-[var(--paper)]">
			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					onClick={onResetCanonical}
					className="px-3 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-xs font-semibold gap-1.5"
					title="Сбросить все параметры на канон (4025 HU / 525 HU)"
					leftIcon={<RotateCcw size={14} className="shrink-0" />}
				>
					<span>Сбросить на канон (4025/525)</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-2.5">
				<DenteButton
					variant="ghost"
					onClick={onClose}
					className="px-4 rounded-xl border border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)] text-xs font-semibold"
				>
					Отмена
				</DenteButton>

				<DenteButton
					variant="primary"
					onClick={onSaveDefaults}
					className="px-5 rounded-xl text-xs font-bold gap-1.5 shadow-sm"
					leftIcon={<Check size={14} className="stroke-[3] shrink-0" />}
				>
					<span>Сохранить как мой дефолт</span>
				</DenteButton>
			</div>
		</div>
	);
}
