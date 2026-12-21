import type React from "react";
import "./warrantyPassport.css";
import type { CompletedTreatmentStage, WarrantyPassportModalProps } from "./warrantyPassport/index";
import {
	detectCategoryFromServiceTitle,
	mapCompletedStagesToWarrantyItems,
	useWarrantyPassportState,
	WarrantyConditionsStep,
	WarrantyItemsStep,
	WarrantyPreviewPrint,
	WarrantySignatureStep,
} from "./warrantyPassport/index";
import { WarrantyModalTabs } from "./warrantyPassport/modalParts/WarrantyModalTabs";
import { WarrantyModalFooter } from "./warrantyPassport/modalParts/WarrantyModalFooter";
import { ResponsiveModalSurface } from "../ui";

export type { CompletedTreatmentStage, WarrantyPassportModalProps };
export { detectCategoryFromServiceTitle, mapCompletedStagesToWarrantyItems };

export const WarrantyPassportModal: React.FC<WarrantyPassportModalProps> = (props) => {
	const { isOpen, onClose, patient, completedStages } = props;
	const s = useWarrantyPassportState(props);

	if (!isOpen) return null;

	const handleIssueStandardOneClick = () => {
		if (s.items.length === 0) {
			if (completedStages && completedStages.length > 0) {
				s.handleImportCompletedStages();
			} else {
				s.handleAddItem();
			}
		}
		s.setRiskFactors((prev) => ({
			...prev,
			hygieneScore: 1.0,
			bruxism: false,
			nightGuardPrescribed: false,
			nightGuardUsed: false,
			malocclusion: false,
			smoking: "none",
			diabetes: "none",
			periodontitis: "none",
		}));
		s.handleAttachToClinicalNote();
		s.handlePrint();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Гарантийный паспорт"
			subtitle={`Карта № ${patient?.cardNumber || "б/н"} • Гарантия клиники`}
			size="xl"
			testId="warranty-passport-modal"
			footer={
				<WarrantyModalFooter
					certificateId={s.certificateId}
					integrityHash={s.certificateData.integrityHash}
					patientPhone={patient?.phone ?? undefined}
					shareMenuProps={s.shareMenuProps}
					onPrint={s.handlePrint}
					onAttachToClinicalNote={s.handleAttachToClinicalNote}
					onIssueStandardOneClick={handleIssueStandardOneClick}
					attachedStatus={s.attachedStatus}
				/>
			}
		>
			<div className="space-y-4 max-md:space-y-2.5">
				<WarrantyModalTabs
					activeTab={s.activeTab}
					setActiveTab={s.setActiveTab}
					checkupScheduleCount={s.calculation.checkupSchedule.length}
					remediationsCount={s.remediations.length}
				/>

				<div>
					{s.activeTab === "editor" && <WarrantyItemsStep completedStages={completedStages ?? undefined} {...s.itemsStepProps} />}
					{s.activeTab === "preview" && <WarrantyPreviewPrint certificateHtml={s.certificateHtml} onPrint={s.handlePrint} />}
					{s.activeTab === "schedule" && (
						<WarrantyConditionsStep
							mode="schedule"
							calculation={s.calculation}
							persistedCertificateId={s.persistedCertificateId}
							historicalCertificates={s.historicalCertificates}
						/>
					)}
					{s.activeTab === "conditions" && <WarrantyConditionsStep mode="conditions" calculation={s.calculation} />}
					{s.activeTab === "remediation" && <WarrantySignatureStep {...s.signatureStepProps} />}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
