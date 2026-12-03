import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import type { DocumentAuditFacts, DocumentKind, DocumentSourceStatus, DocumentStatus } from "@dental/shared";
import { DocumentAuditModalHeader } from "./auditFacts/DocumentAuditModalHeader";
import { DocumentAuditRequisitesSection } from "./auditFacts/DocumentAuditRequisitesSection";
import { DocumentAuditSignatureSection } from "./auditFacts/DocumentAuditSignatureSection";
import { DocumentAuditClinicalLinksSection } from "./auditFacts/DocumentAuditClinicalLinksSection";
import { DocumentAuditModalFooter } from "./auditFacts/DocumentAuditModalFooter";

export interface DocumentAuditFactsModalProps {
	documentAuditFacts?: DocumentAuditFacts | null | undefined;
	documentLabels?: Record<DocumentKind, string> | undefined;
	documentStatusLabels?: Record<DocumentStatus, string> | undefined;
	formatShortDate?: ((date: string | null | undefined) => string) | undefined;
	documentSourceStatusClassNames?: Record<DocumentSourceStatus, string> | undefined;
	documentSourceStatusLabels?: Record<DocumentSourceStatus, string> | undefined;
	documentIssueSignatureModeLabels: Record<string, string>;
	documentVoidReasonLabels: Record<string, string>;
	loadDocumentAuditFacts: (id: string) => Promise<void> | void;
	setDocumentAuditFacts: (facts: DocumentAuditFacts | null) => void;
	openIssuedDocumentHtml: (id: string) => Promise<void> | void;
	downloadIssuedDocumentHtml: (id: string) => Promise<void> | void;
	downloadIssuedDocumentPdf: (id: string) => Promise<void> | void;
}

export const DocumentAuditFactsModalContent: React.FC<DocumentAuditFactsModalProps> = React.memo(
	function DocumentAuditFactsModalContent(props) {
		const {
			documentAuditFacts, documentLabels, documentStatusLabels, formatShortDate,
			documentSourceStatusLabels, documentIssueSignatureModeLabels,
			loadDocumentAuditFacts, setDocumentAuditFacts, openIssuedDocumentHtml,
			downloadIssuedDocumentHtml, downloadIssuedDocumentPdf,
		} = props;

		if (!documentAuditFacts) return null;

		return (
			<div
				className="document-package-modal-overlay"
				role="dialog"
				aria-modal="true"
				aria-labelledby="document-audit-facts-title"
				onClick={(e) => { if (e.target === e.currentTarget) setDocumentAuditFacts(null); }}
				data-testid="modal-document-audit-facts"
			>
				<div className="document-package-modal-content max-w-3xl w-full bg-[var(--paper)] text-[var(--ink)] rounded-2xl border border-[var(--line)] shadow-2xl">
					<DocumentAuditModalHeader
						facts={documentAuditFacts}
						documentLabels={documentLabels}
						documentStatusLabels={documentStatusLabels}
						onClose={() => setDocumentAuditFacts(null)}
					/>
					<div className="document-package-modal-body p-4 overflow-y-auto max-h-[calc(88vh-130px)] flex flex-col gap-3.5">
						<DocumentAuditRequisitesSection
							facts={documentAuditFacts}
							documentLabels={documentLabels}
							documentStatusLabels={documentStatusLabels}
							formatShortDate={formatShortDate}
						/>
						<DocumentAuditSignatureSection
							facts={documentAuditFacts}
							documentSourceStatusLabels={documentSourceStatusLabels}
							documentIssueSignatureModeLabels={documentIssueSignatureModeLabels}
							formatShortDate={formatShortDate}
							onReloadFacts={loadDocumentAuditFacts}
						/>
						<DocumentAuditClinicalLinksSection facts={documentAuditFacts} />
					</div>
					<DocumentAuditModalFooter
						documentId={documentAuditFacts.documentId}
						hasHtmlDownloadUrl={Boolean(documentAuditFacts.htmlDownloadUrl)}
						onClose={() => setDocumentAuditFacts(null)}
						onOpenHtml={openIssuedDocumentHtml}
						onDownloadHtml={downloadIssuedDocumentHtml}
						onDownloadPdf={downloadIssuedDocumentPdf}
					/>
				</div>
			</div>
		);
	},
);

DocumentAuditFactsModalContent.displayName = "DocumentAuditFactsModalContent";

export const DocumentAuditFactsModal: React.FC<DocumentAuditFactsModalProps> = React.memo(
	function DocumentAuditFactsModal(props) {
		const { documentAuditFacts, setDocumentAuditFacts } = props;

		useEffect(() => {
			if (!documentAuditFacts) return;
			const handleKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") setDocumentAuditFacts(null);
			};
			window.addEventListener("keydown", handleKeyDown);
			return () => window.removeEventListener("keydown", handleKeyDown);
		}, [documentAuditFacts, setDocumentAuditFacts]);

		if (!documentAuditFacts) return null;

		return typeof document !== "undefined"
			? createPortal(<DocumentAuditFactsModalContent {...props} />, document.body)
			: null;
	},
);

DocumentAuditFactsModal.displayName = "DocumentAuditFactsModal";
export default DocumentAuditFactsModal;
