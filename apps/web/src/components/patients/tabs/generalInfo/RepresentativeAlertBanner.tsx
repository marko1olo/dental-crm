import React from "react";
import { AlertTriangle, ShieldAlert, ShieldCheck } from "lucide-react";
import type { RepresentativeRelationshipMeta } from "./types";

interface RepresentativeAlertBannerProps {
	isMinorChild: boolean;
	selectedRep: RepresentativeRelationshipMeta | null;
	compact?: boolean;
}

export const RepresentativeAlertBanner: React.FC<RepresentativeAlertBannerProps> = ({
	isMinorChild,
	selectedRep,
	compact = false,
}) => {
	return (
		<>
			{isMinorChild && (
				<div
					className={`rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-xs font-semibold flex items-center justify-between gap-3 shadow-2xs ${compact ? "p-2.5" : "p-3"}`}
					data-testid="minor-323fz-alert"
				>
					<div className="flex items-center gap-2">
						<ShieldAlert className="w-4 h-4 text-current shrink-0" />
						<span>
							<strong>Родственник / Сопровождающий:</strong> Пациент младше 15 лет. Согласие на приём подписывает законный представитель (родитель / опекун).
							<span className="sr-only">Основание: ст. 20 323-ФЗ, ст. 64 СК РФ</span>
						</span>
					</div>
					<span className="px-2 py-0.5 rounded text-[10px] font-bold border border-[var(--warn-border)] bg-[var(--paper)] text-[var(--warn-fg)] shrink-0">
						Младше 15 лет
					</span>
				</div>
			)}

			{selectedRep && (
				<div
					className={`rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${compact ? "p-2.5 rounded-lg" : "p-3"} ${
						selectedRep.isLegalRepresentative
							? "bg-[var(--ok-bg)] border-[var(--ok-border)] text-[var(--ok-fg)]"
							: "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"
					}`}
					data-testid="representative-ids-signing-badge"
				>
					<div className="flex items-center gap-2">
						{selectedRep.isLegalRepresentative ? (
							<ShieldCheck size={compact ? 15 : 16} className="text-current shrink-0" />
						) : (
							<AlertTriangle size={compact ? 15 : 16} className="text-current shrink-0" />
						)}
						<span className={compact ? "text-[11px]" : ""}>
							{selectedRep.isLegalRepresentative ? (
								<>
									<strong>Законный представитель ребёнка:</strong> Имеет право подписывать согласие на приём и лечение.
								</>
							) : (
								<>
									<strong>Родственник (не является законным представителем):</strong> Для подписания согласий за несовершеннолетнего требуется доверенность.
								</>
							)}
						</span>
					</div>
					<span
						className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 border ${
							selectedRep.isLegalRepresentative
								? "bg-[var(--paper)] text-[var(--ok-fg)] border-[var(--ok-border)]"
								: "bg-[var(--paper)] text-[var(--warn-fg)] border-[var(--warn-border)]"
						}`}
					>
						{selectedRep.isLegalRepresentative ? "Право подписи: ДА" : "По доверенности"}
					</span>
				</div>
			)}
		</>
	);
};
