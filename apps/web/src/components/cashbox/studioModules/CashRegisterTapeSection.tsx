/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterTapeSection.tsx
 *
 * Dedicated Cash Register Tape View Section for CashRegisterStudioModal.
 * Displays monospace formatted 54-FZ thermal paper receipt logs.
 */

import React from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

export interface CashRegisterTapeSectionProps {
	readonly tapeText: string;
	readonly isCopied: boolean;
	readonly onCopyTape: () => void;
	readonly operationsError?: string | null | undefined;
	readonly onRetryOperations?: (() => void) | undefined;
}

export const CashRegisterTapeSection: React.FC<CashRegisterTapeSectionProps> = ({
	tapeText,
	isCopied,
	onCopyTape,
	operationsError,
	onRetryOperations,
}) => {
	return (
		<div className="space-y-2.5">
			{operationsError && (
				<div
					className="p-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
					role="alert"
					data-testid="cash-operations-load-error"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span>{operationsError}</span>
					</div>
					{onRetryOperations && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={onRetryOperations}>
							Повторить
						</DenteButton>
					)}
				</div>
			)}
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
