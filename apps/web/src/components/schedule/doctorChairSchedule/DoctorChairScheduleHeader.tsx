/**
 * DENTE Dental CRM — Doctor Chair Schedule Header (Layer 4)
 *
 * Header strip with chair identity, date indicator, close button,
 * and 1-Click Fast Solo Doctor Anchor Card (Mandate 8n).
 */

import React from "react";
import { Check, X, Zap } from "lucide-react";
import { DenteButton } from "../../ui";
import { DentalChairUnit } from "../../icons/DentalIcons";
import { formatDoctorShortName } from "../chairRosterMath";
import type { ChairModalChairItem, ChairModalDoctorItem } from "./types";

export interface DoctorChairScheduleHeaderProps {
	activeChair: ChairModalChairItem;
	dateKey: string;
	onClose: () => void;
	isSoloDoctor?: boolean | undefined;
	doctors: readonly ChairModalDoctorItem[];
	onSoloDoctorQuickAnchor: () => void;
	hideHeaderBar?: boolean | undefined;
}

export const DoctorChairScheduleHeader: React.FC<DoctorChairScheduleHeaderProps> = ({
	activeChair,
	dateKey,
	onClose,
	isSoloDoctor = false,
	doctors,
	onSoloDoctorQuickAnchor,
	hideHeaderBar = false,
}) => {
	const soloDoctor = doctors[0];

	if (hideHeaderBar && (!isSoloDoctor || !soloDoctor)) {
		return null;
	}

	return (
		<div className="space-y-3">
			{!hideHeaderBar && (
				<div className="flex items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
					<div className="flex items-center gap-2.5">
						<div className="w-10 h-10 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/30 flex items-center justify-center text-[var(--primary-text)] shrink-0">
							<DentalChairUnit size={20} />
						</div>
						<div className="min-w-0">
							<h3
								id="chair-doctor-modal-title"
								className="text-base sm:text-lg font-bold text-[var(--ink)] truncate leading-tight"
							>
								Закрепление врача за установкой
							</h3>
							<p className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
								{activeChair.name} · {dateKey}
							</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть окно назначения"
						data-testid="btn-close-chair-doctor-modal"
						leftIcon={<X />}
					/>
				</div>
			)}

			{isSoloDoctor && soloDoctor && (
				<div
					className="p-3 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/40 flex items-center justify-between gap-3"
					data-testid="solo-doctor-quick-anchor-card"
				>
					<div className="flex items-center gap-2 min-w-0">
						<Zap className="w-5 h-5 text-[var(--primary-text)] shrink-0" />
						<div className="min-w-0">
							<span className="text-xs font-bold text-[var(--ink)] block">
								Соло-врач:
							</span>
							<span className="text-[11px] text-[var(--ink-muted)]">
								Закрепить {formatDoctorShortName(soloDoctor.fullName || soloDoctor.name || "Врача")} на весь день
							</span>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onSoloDoctorQuickAnchor}
						data-testid="btn-solo-doctor-quick-anchor"
						leftIcon={<Check />}
						className="border-[var(--primary)]/40 text-[var(--primary-text)] shrink-0"
					>
						Закрепить меня
					</DenteButton>
				</div>
			)}
		</div>
	);
};
