import type { MdlpCarpuleQueueItem, SeniorNurseDisposalActData } from "@dental/shared";
import React from "react";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { SeniorNurseDisposalActFooter } from "./seniorNurseAct/SeniorNurseDisposalActFooter.js";
import { SeniorNurseDisposalPassportBar } from "./seniorNurseAct/SeniorNurseDisposalPassportBar.js";
import { SeniorNurseDisposalSanpinBanner } from "./seniorNurseAct/SeniorNurseDisposalSanpinBanner.js";
import { SeniorNursePurchaseOrderModal } from "./seniorNurseAct/SeniorNursePurchaseOrderModal.js";
import { useSeniorNurseDisposalActLogic } from "./seniorNurseAct/useSeniorNurseDisposalActLogic.js";

export { executeSeniorNurseDisposalActInBackground, type BackgroundDisposalActOptions } from "./seniorNurseAct/seniorNurseDisposalEngine.js";

export interface SeniorNurseDisposalActModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly items: readonly MdlpCarpuleQueueItem[];
	readonly organizationName?: string | undefined;
	readonly organizationInn?: string | undefined;
	readonly organizationAddress?: string | undefined;
	readonly departmentName?: string | undefined;
	readonly cabinetName?: string | undefined;
	readonly initialSeniorNurseName?: string | undefined;
	readonly initialChiefDoctorName?: string | undefined;
	readonly initialDentistName?: string | undefined;
	readonly onApproveAct?: ((actData: SeniorNurseDisposalActData) => void | Promise<void>) | undefined;
	readonly initialApproverRole?: "doctor" | "senior_nurse" | "administrator" | "authorized_staff" | undefined;
	readonly initialPaperJournalAcknowledged?: boolean | undefined;
	readonly backgroundMode?: boolean | undefined;
	readonly autoApproveOnMount?: boolean | undefined;
}

export const SeniorNurseDisposalActModal: React.FC<SeniorNurseDisposalActModalProps> = (props) => {
	const { isOpen, onClose, items, backgroundMode = false, autoApproveOnMount = false } = props;
	const {
		actNumber, setActNumber, actDate, setActDate, approverRole, setApproverRole,
		paperJournalAcknowledged, setPaperJournalAcknowledged, approverName, setApproverName,
		isApproved, notes, setNotes, showPoModal, setShowPoModal, showMoreActions, setShowMoreActions,
		handleApproveAct, actHtml, generatedPurchaseOrder, handlePrint, handleDownloadHtml,
	} = useSeniorNurseDisposalActLogic(props);

	if (!isOpen || backgroundMode || autoApproveOnMount) return null;

	if (showPoModal && generatedPurchaseOrder) {
		return (
			<SeniorNursePurchaseOrderModal
				isOpen={showPoModal}
				onClose={() => setShowPoModal(false)}
				purchaseOrder={generatedPurchaseOrder}
			/>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={
				approverRole === "senior_nurse"
					? "Акт списания медикаментов и анестетиков (Старшая медсестра)"
					: "Акт списания медикаментов и анестетиков"
			}
			subtitle={`Санитарные нормы • Учет маркированных препаратов • Позиций: ${items.length}`}
			size="xl"
			testId="senior-nurse-disposal-act-modal"
			footer={(
				<div className="w-full">
					<SeniorNurseDisposalActFooter
						onClose={onClose}
						onApproveAct={handleApproveAct}
						onPrint={handlePrint}
						onDownloadHtml={handleDownloadHtml}
						actNumber={actNumber}
						isApproved={isApproved}
						paperJournalAcknowledged={paperJournalAcknowledged}
						showMoreActions={showMoreActions}
						setShowMoreActions={setShowMoreActions}
					/>
				</div>
			)}
		>
			<span className="sr-only">СанПиН 3.3686-21 • Честный ЗНАК (Схема 10560)</span>
					<SeniorNurseDisposalSanpinBanner
						paperJournalAcknowledged={paperJournalAcknowledged}
						onTogglePaperJournal={setPaperJournalAcknowledged}
						hasPurchaseOrder={Boolean(generatedPurchaseOrder)}
						onOpenPoModal={() => setShowPoModal(true)}
					/>

					<SeniorNurseDisposalPassportBar
						isApproved={isApproved}
						paperJournalAcknowledged={paperJournalAcknowledged}
						approverRole={approverRole}
						onApproverRoleChange={setApproverRole}
						approverName={approverName}
						onApproverNameChange={setApproverName}
						actNumber={actNumber}
						onActNumberChange={setActNumber}
						actDate={actDate}
						onActDateChange={setActDate}
						notes={notes}
						onNotesChange={setNotes}
					/>

			<div className="border border-[var(--line)] rounded-xl overflow-hidden bg-[var(--paper)] mt-3 shadow-inner">
				<iframe title="Предпросмотр акта списания" srcDoc={actHtml} className="w-full h-[380px] border-0" />
			</div>
		</ResponsiveModalSurface>
	);
};

export default SeniorNurseDisposalActModal;
