import { CheckCircle2, Clock } from "lucide-react";
import React from "react";
import { formatShortDate } from "../../../AppHelpers";

export function CatalogCardStatusBadge({
	isSigned,
	isDraft,
	isIssued,
	docDateStr,
}: {
	isSigned: boolean;
	isDraft: boolean;
	isIssued: boolean;
	docDateStr?: string | undefined;
}): React.JSX.Element {
	if (isSigned) {
		return (
			<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ok-fg)] bg-[var(--ok-bg)] px-2 py-0.5 rounded-md border border-[var(--ok-fg)]/20">
				<CheckCircle2 size={12} aria-hidden="true" />
				<span>Подписан {docDateStr ? formatShortDate(docDateStr) : ""}</span>
			</span>
		);
	}
	if (isDraft) {
		return (
			<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--warn-fg)] bg-[var(--warn-bg)] px-2 py-0.5 rounded-md border border-[var(--warn-fg)]/20">
				<Clock size={12} aria-hidden="true" />
				<span>Черновик {docDateStr ? formatShortDate(docDateStr) : ""}</span>
			</span>
		);
	}
	if (isIssued) {
		return (
			<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--primary-text)] bg-[var(--teal-soft)] px-2 py-0.5 rounded-md border border-[var(--teal-border)]">
				<CheckCircle2 size={12} aria-hidden="true" />
				<span>Оформлен {docDateStr ? formatShortDate(docDateStr) : ""}</span>
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted,#64748b)] bg-[var(--paper-soft,#f1f5f9)] px-2 py-0.5 rounded-md border border-[var(--line,#cbd5e1)]">
			Не оформлен
		</span>
	);
}
