import { Copy, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";

interface DoctorLiveAnesthesiaProtocolCardProps {
	liveAnesthesiaNote: string;
	onCopy: () => void;
}

export function DoctorLiveAnesthesiaProtocolCard({
	liveAnesthesiaNote,
	onCopy,
}: DoctorLiveAnesthesiaProtocolCardProps) {
	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--teal-border)] space-y-2">
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Sparkles size={14} className="text-[var(--primary-text)]" />
					<span>
						Фрагмент протокола анестезии для медицинской карты (готовый текст)
					</span>
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onCopy}
					className="text-[var(--primary-text)] hover:underline p-0 h-auto min-h-0"
					title="Скопировать готовый текст для медицинской карты"
					leftIcon={<Copy size={13} />}
				>
					<span>Копировать в карту</span>
				</DenteButton>
			</div>
			<p className="text-xs text-[var(--ink)] m-0 leading-relaxed font-mono p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] select-all">
				{liveAnesthesiaNote}
			</p>
		</div>
	);
}
