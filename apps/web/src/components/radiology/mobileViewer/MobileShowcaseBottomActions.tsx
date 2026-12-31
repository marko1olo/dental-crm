import { Check, FileText, Layers } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface MobileShowcaseBottomActionsProps {
	comparisonMode: "single" | "split";
	onToggleMode: () => void;
	attachedTo043: boolean;
	onToggleAttach: () => void;
}

export const MobileShowcaseBottomActions: React.FC<
	MobileShowcaseBottomActionsProps
> = ({ comparisonMode, onToggleMode, attachedTo043, onToggleAttach }) => {
	return (
		<div className="space-y-2.5 pt-2 border-t border-white/10">
			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onToggleMode}
					className={`flex-1 min-h-[46px] rounded-xl px-3 font-semibold text-xs ${
						comparisonMode === "split"
							? "bg-[var(--palette-teal-700)] text-white shadow-md border-[var(--palette-teal-300)] hover:bg-[var(--palette-teal-800)]"
							: "bg-white/10 text-slate-200 border-white/15 hover:bg-white/15"
					}`}
					data-testid="btn-toggle-showcase-split"
					leftIcon={<Layers size={16} />}
				>
					<span>
						{comparisonMode === "split"
							? "Одиночный вид"
							: "Сравнение 'До/После'"}
					</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					aria-pressed={attachedTo043}
					onClick={onToggleAttach}
					className={`flex-1 min-h-[46px] rounded-xl px-3 font-semibold text-xs ${
						attachedTo043
							? "bg-[var(--ok-bg)] text-[var(--ok-fg)] shadow-md border-[var(--ok-fg)]/70 hover:opacity-90"
							: "bg-white/10 text-slate-200 border-white/15 hover:bg-white/15"
					}`}
					data-testid="btn-toggle-attach-protocol-043"
					leftIcon={attachedTo043 ? <Check size={16} className="text-current shrink-0" /> : <FileText size={16} className="text-current shrink-0" />}
				>
					<span>
						{attachedTo043 ? "В медкарте приёма" : "+ В медкарту приёма"}
					</span>
				</DenteButton>
			</div>
		</div>
	);
};
