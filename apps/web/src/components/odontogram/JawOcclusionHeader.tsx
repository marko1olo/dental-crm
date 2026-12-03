import React from "react";
import { Compass, X, Zap } from "lucide-react";
import { DenteButton } from "../ui";

export interface JawOcclusionHeaderProps {
	readonly targetLabelRu: string;
	readonly onApplyNorm: () => void;
	readonly onClose: () => void;
}

export const JawOcclusionHeader: React.FC<JawOcclusionHeaderProps> = ({
	targetLabelRu,
	onApplyNorm,
	onClose,
}) => {
	return (
		<div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)]">
			<div className="flex items-center gap-3 min-w-0">
				<div className="w-10 h-10 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.1))] border border-[var(--teal,#0d9488)]/25 text-[var(--teal,#0d9488)] flex items-center justify-center shrink-0">
					<Compass size={20} />
				</div>
				<div className="flex flex-col min-w-0">
					<h3 className="text-base font-bold text-[var(--ink,#0f172a)] truncate">
						{targetLabelRu}
					</h3>
					<span className="text-xs text-[var(--ink-muted,#64748b)]">
						Челюстно-окклюзионная диагностика и внесение в медицинскую карту
					</span>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyNorm}
					title="Физиологическая норма (ортогнатический прикус)"
					data-testid="jaw-1click-norm-btn"
					leftIcon={<Zap className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<span>Физиологическая норма</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="!px-2 shrink-0"
					title="Закрыть (Esc)"
					aria-label="Закрыть"
					data-testid="jaw-modal-close-btn"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>
		</div>
	);
};
