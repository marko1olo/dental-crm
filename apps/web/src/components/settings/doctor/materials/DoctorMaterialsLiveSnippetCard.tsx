import { Copy, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";

interface DoctorMaterialsLiveSnippetCardProps {
	liveSoapSnippet: string;
	onCopy: () => void;
}

export function DoctorMaterialsLiveSnippetCard({
	liveSoapSnippet,
	onCopy,
}: DoctorMaterialsLiveSnippetCardProps) {
	return (
		<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--teal-border)] space-y-2 mt-2" data-testid="doctor-materials-live-snippet-card">
			<div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between">
				<span className="text-xs font-bold text-[var(--ink)] flex items-start sm:items-center gap-1.5 min-w-0 leading-snug">
					<Sparkles size={14} className="text-[var(--primary-text)] shrink-0 mt-0.5 sm:mt-0" />
					<span className="min-w-0 break-words">Автоматический фрагмент протокола для медкарты с вашими материалами</span>
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCopy}
					className="shrink-0 max-md:min-h-[44px]"
					title="Скопировать готовый текст для медкарты"
					leftIcon={<Copy size={12} />}
				>
					<span>Копировать</span>
				</DenteButton>
			</div>
			<p className="text-xs text-[var(--muted)] m-0 leading-relaxed font-mono p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] select-all">
				{liveSoapSnippet}
			</p>
		</div>
	);
}
