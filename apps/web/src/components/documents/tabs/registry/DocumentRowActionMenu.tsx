/**
 * tabs/registry/DocumentRowActionMenu.tsx
 * Dropdown menu for additional document actions (Mandate 8b <= 120 lines)
 */

import React from "react";
import { FileSignature, Loader2, MoreHorizontal, Shield } from "lucide-react";
import { DenteButton, DentePopover } from "../../../ui/index.js";
import type { DocumentRowProps } from "./documentRegistryTypes";
import { DocumentRowExportActions } from "./DocumentRowExportActions";

export const DocumentRowActionMenu: React.FC<DocumentRowProps & { actionContext: string }> = React.memo(
	function DocumentRowActionMenu(props) {
		const {
			document,
			actionContext,
			openDocActionMenuId,
			setOpenDocActionMenuId,
			documentAuditFactsLoadingId,
			loadDocumentAuditFacts,
		} = props;

		const isOpen = openDocActionMenuId === document.id;
		const isAuditLoading = documentAuditFactsLoadingId === document.id;
		const closeMenu = () => setOpenDocActionMenuId(null);

		return (
			<DentePopover
				open={isOpen}
				onOpenChange={(next) => setOpenDocActionMenuId(next ? document.id : null)}
				side="bottom"
				align="end"
				widthPx={236}
				ariaLabel={`Дополнительные действия с документом: ${actionContext}`}
				trigger={
					<DenteButton
						variant="ghost"
						size="sm"
						className="tactile-doc-btn tactile-doc-btn--icon doc-link document-row-actions-btn min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] sm:h-8 sm:w-8 px-1.5"
						type="button"
						aria-label={`Дополнительные действия с документом: ${actionContext}`}
						title="Дополнительные действия"
						leftIcon={<MoreHorizontal className="w-4 h-4" aria-hidden="true" />}
					/>
				}
			>
				{(close) => (
					<div className="document-row-actions-dropdown flex flex-col gap-0.5">
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="doc-dropdown-item justify-start px-2.5 text-xs font-normal min-h-[44px] sm:min-h-[36px]"
							type="button"
							onClick={() => {
								if (isAuditLoading) return;
								close();
								closeMenu();
								void loadDocumentAuditFacts(document.id);
							}}
							aria-busy={isAuditLoading || undefined}
							aria-label={`Журнал проверки: ${actionContext}`}
							data-testid={`btn-audit-doc-${document.id}`}
							leftIcon={
								isAuditLoading ? (
									<Loader2 className="w-3.5 h-3.5 text-[var(--primary-text)] animate-spin" aria-hidden="true" />
								) : (
									<Shield className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />
								)
							}
						>
							{isAuditLoading ? "Загрузка журнала..." : "Журнал проверки документа"}
						</DenteButton>

						{document.status === "issued" && !document.cryptoSignaturePkcs7 && !document.doctorSignedAt && (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="doc-dropdown-item justify-start px-2.5 text-xs text-[var(--primary-text)] font-semibold min-h-[44px] sm:min-h-[36px]"
								type="button"
								onClick={() => {
									close();
									closeMenu();
									void loadDocumentAuditFacts(document.id);
								}}
								aria-label={`Подписать ЭЦП: ${actionContext}`}
								leftIcon={<FileSignature className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />}
							>
								Подписать ЭЦП
							</DenteButton>
						)}

						<DocumentRowExportActions
							{...props}
							onClose={() => {
								close();
								closeMenu();
							}}
						/>
					</div>
				)}
			</DentePopover>
		);
	},
);
