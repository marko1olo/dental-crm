import React from "react";
import type { DocumentAuditFacts } from "@dental/shared";
import { ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import { CANONICAL_DOCUMENT_STATUS_LABELS } from "../../documentAutonomy";

export interface DocumentAuditModalHeaderProps {
	facts: DocumentAuditFacts;
	documentLabels?: Record<string, string> | undefined;
	documentStatusLabels?: Record<string, string> | undefined;
	onClose: () => void;
}

export const DocumentAuditModalHeader: React.FC<DocumentAuditModalHeaderProps> = React.memo(
	function DocumentAuditModalHeader({ facts, documentLabels, documentStatusLabels, onClose }) {
		return (
			<div className="document-package-modal-header flex items-center justify-between p-3.5 px-4 border-b border-[var(--line)] bg-[var(--paper-soft)]">
				<div className="flex items-center gap-2.5">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<ShieldCheck className="w-5 h-5" />
					</div>
					<div>
						<h3 className="m-0 text-base font-bold text-[var(--ink)]" id="document-audit-facts-title">
							Журнал электронной подписи и проверки
						</h3>
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							{documentLabels?.[facts.kind] ?? facts.kind} ·{" "}
							{documentStatusLabels?.[facts.status] ?? CANONICAL_DOCUMENT_STATUS_LABELS[facts.status] ?? facts.status}
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть журнал проверки документа"
					title="Закрыть"
					data-testid="btn-close-audit-modal"
					className="min-w-[36px] min-h-[36px] px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		);
	},
);
