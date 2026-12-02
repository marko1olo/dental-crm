import { CheckCircle2, MoreVertical, Printer } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { SeniorNurseDisposalActMoreMenu } from "./SeniorNurseDisposalActMoreMenu.js";

export interface SeniorNurseDisposalActFooterProps {
	readonly onClose: () => void;
	readonly onApproveAct: (paperJournalAcknowledged: boolean) => Promise<void>;
	readonly onPrint: () => void;
	readonly onDownloadHtml: () => void;
	readonly actNumber: string;
	readonly isApproved: boolean;
	readonly paperJournalAcknowledged: boolean;
	readonly showMoreActions: boolean;
	readonly setShowMoreActions: React.Dispatch<React.SetStateAction<boolean>>;
}

export const SeniorNurseDisposalActFooter: React.FC<SeniorNurseDisposalActFooterProps> = ({
	onClose,
	onApproveAct,
	onPrint,
	onDownloadHtml,
	actNumber,
	isApproved,
	paperJournalAcknowledged,
	showMoreActions,
	setShowMoreActions,
}) => {
	return (
		<footer className="min-h-16 py-2 px-6 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-wrap items-center justify-between gap-3 shrink-0">
			<div className="flex items-center gap-2">
				<DenteButton variant="secondary" size="md" onClick={onClose}>
					Закрыть
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={async () => {
						await onApproveAct(true);
						onClose();
					}}
					title="Утвердить списание в фоновом режиме"
				>
					Фоновое списание
				</DenteButton>
			</div>

			<div className="flex items-center gap-2 relative flex-wrap">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onPrint}
					leftIcon={<Printer className="w-4 h-4" />}
				>
					Печать акта списания
				</DenteButton>

				<div className="relative">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setShowMoreActions((v) => !v)}
						title="Дополнительные действия..."
						aria-label="Дополнительные действия"
						leftIcon={<MoreVertical className="w-4 h-4" />}
					/>

					{showMoreActions && (
						<SeniorNurseDisposalActMoreMenu
							actNumber={actNumber}
							onDownloadHtml={onDownloadHtml}
							onCloseMenu={() => setShowMoreActions(false)}
						/>
					)}
				</div>

				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					onClick={() => onApproveAct(paperJournalAcknowledged)}
					data-testid="approve-act-paper-journal-btn"
					title={
						paperJournalAcknowledged
							? "Утвердить списание (бумажный журнал учтён)"
							: "Утвердить акт списания материалов"
					}
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
				>
					{isApproved
						? paperJournalAcknowledged
							? "Списание утверждено (бумажный журнал учтён)"
							: "Акт списания утверждён"
						: paperJournalAcknowledged
							? "Утвердить списание (бумажный журнал учтён)"
							: "Утвердить акт списания"}
				</DenteButton>
			</div>
		</footer>
	);
};

export default SeniorNurseDisposalActFooter;
