/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterTapeSection.tsx
 *
 * Dedicated Cash Register Tape View Section for CashRegisterStudioModal.
 * Displays monospace formatted 54-FZ thermal paper receipt logs.
 */

import React from "react";
import { Check, Copy } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

export interface CashRegisterTapeSectionProps {
	readonly tapeText: string;
	readonly isCopied: boolean;
	readonly onCopyTape: () => void;
}

export const CashRegisterTapeSection: React.FC<CashRegisterTapeSectionProps> = ({
	tapeText,
	isCopied,
	onCopyTape,
}) => {
	return (
		<div className="space-y-2.5">
			<div className="flex items-center justify-between">
				<span className="text-xs font-semibold text-[var(--muted)]">
					Контрольная лента операций
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onCopyTape}
					leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--success-ink)]" /> : <Copy className="w-3.5 h-3.5" />}
					className="text-xs font-medium"
				>
					{isCopied ? "Скопировано" : "Копировать"}
				</DenteButton>
			</div>
			<pre className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] font-mono text-xs text-[var(--ink)] overflow-x-auto max-h-64 whitespace-pre leading-relaxed">
				{tapeText}
			</pre>
		</div>
	);
};
