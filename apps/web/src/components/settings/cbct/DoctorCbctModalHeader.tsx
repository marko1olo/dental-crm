import { Scan, X } from "lucide-react";
import React from "react";
import { CANONICAL_CBCT_SETTINGS } from "../../radiology/cbctLutMath";
import { DenteButton } from "../../ui";

interface DoctorCbctModalHeaderProps {
	titleId: string;
	isCanonical: boolean;
	onClose: () => void;
}

export function DoctorCbctModalHeader({
	titleId,
	isCanonical,
	onClose,
}: DoctorCbctModalHeaderProps) {
	return (
		<div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--line)] bg-[var(--paper)]">
			<div className="flex items-center gap-2.5">
				<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center border border-[var(--primary)]/30">
					<Scan size={18} className="w-[18px] h-[18px] text-current shrink-0" />
				</div>
				<div>
					<h3 id={titleId} className="m-0 text-sm sm:text-base font-bold text-[var(--ink)] flex items-center gap-2">
						<span>Интерактивный тюнер КЛКТ</span>
						{isCanonical ? (
							<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
								{`Канон (${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel})`}
							</span>
						) : (
							<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
								Личный профиль
							</span>
						)}
					</h3>
					<p className="m-0 text-[11px] text-[var(--ink-muted)]">
						Калибровка резкости и контраста срезов для всех КТ-исследований клиники
					</p>
				</div>
			</div>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="w-8 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
				aria-label="Закрыть окно тюнера"
				leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
			/>
		</div>
	);
}
