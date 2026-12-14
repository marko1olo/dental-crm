import React from "react";
import { Stethoscope } from "lucide-react";
import type { GeneratedDocument } from "@dental/shared";
import { DenteButton } from "../../../ui/index.js";

export interface DocumentHeadingBarProps {
	setIsSickLeaveElnOpen?: ((open: boolean) => void) | undefined;
	activeUsableDocuments?: GeneratedDocument[] | undefined;
	latestDocumentOpenGuidanceId: string;
	handleOpenLatestDocument: () => void;
}

export const DocumentHeadingBar: React.FC<DocumentHeadingBarProps> = React.memo(
	function DocumentHeadingBar({
		setIsSickLeaveElnOpen,
		activeUsableDocuments,
		latestDocumentOpenGuidanceId,
		handleOpenLatestDocument,
	}) {
		return (
			<>
				<style>{`
					.documents-panel .panel-heading button,
					.documents-panel .document-actions button { min-height: 36px; }
					@media (max-width: 768px) {
						.documents-panel .panel-heading button,
						.documents-panel .document-actions button { min-height: 44px; }
					}
					html.mobile-touch-shell .documents-panel .panel-heading button,
					html.mobile-touch-shell .documents-panel .document-actions button { min-height: 44px; }
				`}</style>
				<div className="panel-heading">
					<h2>Документы и реестр</h2>
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							variant="secondary"
							size="sm"
							className="min-h-[44px] sm:min-h-[36px]"
							type="button"
							data-testid="open-sick-leave-eln-modal-btn"
							onClick={() => setIsSickLeaveElnOpen?.(true)}
							leftIcon={<Stethoscope className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						>
							Больничный лист
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							className="min-h-[44px] sm:min-h-[36px]"
							type="button"
							data-testid="btn-open-latest-document"
							aria-describedby={!activeUsableDocuments?.[0] ? latestDocumentOpenGuidanceId : undefined}
							onClick={handleOpenLatestDocument}
						>
							Открыть последний
						</DenteButton>
					</div>
				</div>
			</>
		);
	},
);

DocumentHeadingBar.displayName = "DocumentHeadingBar";
