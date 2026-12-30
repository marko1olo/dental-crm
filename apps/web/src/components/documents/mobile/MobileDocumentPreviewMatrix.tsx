import React from "react";
import type { GeneratedDocument } from "@dental/shared";
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Shield } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { MobileDocumentMiniBlankCard } from "./MobileDocumentMiniBlankCard";

interface MobileDocumentPreviewMatrixProps {
	document: GeneratedDocument;
	docLabel: string;
	activePatientName?: string | undefined;
	activeDoctorName?: string | undefined;
	isEds: boolean;
	isDraft: boolean;
	isVoided: boolean;
	statusLabel: string;
	formatRub: (val: number | null | undefined) => string;
	formatDate: (val: string | null | undefined) => string;
	onOpenHtml?: ((doc: GeneratedDocument) => void) | undefined;
	onViewAuditFacts?: ((doc: GeneratedDocument) => void) | undefined;
}

export function MobileDocumentPreviewMatrix({
	document,
	docLabel,
	activePatientName,
	activeDoctorName,
	isEds,
	isDraft,
	isVoided,
	statusLabel,
	formatRub,
	formatDate,
	onOpenHtml,
	onViewAuditFacts,
}: MobileDocumentPreviewMatrixProps) {
	return (
		<div className="flex-1 overflow-y-auto px-5 py-4 overscroll-contain space-y-4">
			<div className="flex items-center justify-between p-3 rounded-[14px] bg-[var(--paper-soft)] border border-[var(--line)]">
				<div className="flex items-center gap-2.5">
					{isEds ? (
						<CheckCircle2 size={18} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					) : isDraft ? (
						<Clock size={18} className="text-amber-500 shrink-0" aria-hidden="true" />
					) : isVoided ? (
						<AlertCircle size={18} className="text-[var(--danger)] shrink-0" aria-hidden="true" />
					) : (
						<CheckCircle2 size={18} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					)}
					<div className="text-[13px] font-semibold text-[var(--ink)]">
						{isEds
							? "Подписан электронной подписью"
							: isDraft
								? "Требует подписи и выдачи"
								: isVoided
									? "Аннулирован (Архив)"
									: "Подписан и выдан пациенту"}
					</div>
				</div>
				<span
					className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
						isDraft
							? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
							: isVoided
								? "bg-[var(--danger-soft)] text-[var(--danger)]"
								: "bg-[var(--success-soft)] text-[var(--success)]"
					}`}
				>
					{statusLabel}
				</span>
			</div>

			<MobileDocumentMiniBlankCard
				document={document}
				docLabel={docLabel}
				activePatientName={activePatientName}
				activeDoctorName={activeDoctorName}
				isEds={isEds}
				formatRub={formatRub}
				formatDate={formatDate}
			/>

			<div className="grid grid-cols-2 gap-2 pt-1">
				{onOpenHtml && (
					<DenteButton
						type="button"
						variant="secondary"
						size="lg"
						onClick={() => onOpenHtml(document)}
						data-testid="mobile-btn-open-html"
						leftIcon={<ExternalLink className="w-4 h-4" aria-hidden="true" />}
					>
						Открыть HTML
					</DenteButton>
				)}
				{onViewAuditFacts && (
					<DenteButton
						type="button"
						variant="secondary"
						size="lg"
						onClick={() => onViewAuditFacts(document)}
						data-testid="mobile-btn-view-audit"
						leftIcon={<Shield className="w-4 h-4" aria-hidden="true" />}
					>
						Паспорт выдачи
					</DenteButton>
				)}
			</div>
		</div>
	);
}
