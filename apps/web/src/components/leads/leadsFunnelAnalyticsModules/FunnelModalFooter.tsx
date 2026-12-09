import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Footer
 * Mandate 8b (<= 120 lines)
 */

export interface FunnelModalFooterProps {
	readonly onClose: () => void;
}

export function FunnelModalFooter(_props: FunnelModalFooterProps) {
	return (
		<div className="w-full flex items-center justify-between text-xs text-[var(--ink-muted)]">
			<span>Сквозная воронка ДЕНТЕ CRM • Расчёт в реальном времени</span>
		</div>
	);
}
