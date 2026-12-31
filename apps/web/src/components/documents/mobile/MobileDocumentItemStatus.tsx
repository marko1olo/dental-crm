import React from "react";
import type { GeneratedDocument } from "@dental/shared";
import { AlertCircle, CheckCircle2, Clock } from "lucide-react";

export function MobileDocumentItemStatus({ doc }: { doc: GeneratedDocument }) {
	const isEds = Boolean(doc.doctorSignedAt || doc.cryptoSignaturePkcs7);
	const isDraft = doc.status === "draft";
	const isVoided = doc.status === "voided";

	if (isEds) {
		return (
			<span
				className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]"
				title="Подписан простой электронной подписью"
			>
				<CheckCircle2 size={12} aria-hidden="true" />
				<span>Подписан</span>
			</span>
		);
	}
	if (isDraft) {
		return (
			<span
				className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"
				title="Черновик, ожидает подписи"
			>
				<Clock size={12} aria-hidden="true" />
				<span>Черновик</span>
			</span>
		);
	}
	if (isVoided) {
		return (
			<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]">
				<AlertCircle size={12} aria-hidden="true" />
				<span>Аннулирован</span>
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/20">
			<CheckCircle2 size={12} aria-hidden="true" />
			<span>Подписан</span>
		</span>
	);
}
