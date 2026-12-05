import React from "react";
import { Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { CLINICAL_QUICK_REPLIES } from "./constants";

export interface QuickRepliesDrawerProps {
	onSelectReply: (text: string) => void;
}

export function QuickRepliesDrawer({ onSelectReply }: QuickRepliesDrawerProps) {
	return (
		<div className="px-3 py-1.5 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center gap-1.5">
			<span className="text-[11px] font-medium text-[var(--muted)] shrink-0 flex items-center gap-1 mr-0.5">
				<Sparkles size={11} className="text-[var(--primary)]" />
				<span>Шаблоны:</span>
			</span>
			{CLINICAL_QUICK_REPLIES.map((tpl) => (
				<DenteButton
					key={tpl.label}
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onSelectReply(tpl.text)}
					className="shrink-0 h-7 min-h-[28px] max-md:min-h-[44px] px-2.5 py-1 rounded-lg text-xs font-medium border-[var(--primary)]/25 bg-[var(--primary-soft)] text-[var(--primary)] hover:bg-[var(--primary-soft)]"
					title={tpl.text}
				>
					{tpl.label}
				</DenteButton>
			))}
		</div>
	);
}
