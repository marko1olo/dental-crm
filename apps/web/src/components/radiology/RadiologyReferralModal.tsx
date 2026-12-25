import React from "react";
import { ResponsiveModalSurface } from "../ui";
import { showToast } from "../GlobalToast.js";
import { copyToClinicClipboard } from "../ui/CopyableValue.js";
import { EMPTY_TEETH_LIST, type RadiologyReferralModalProps } from "./radiologyReferralPrintTemplate.js";
import {
	RadiologyReferralHeader, RadiologyReferralFooter,
	RadiologyReferralFovSection, RadiologyReferralTeethSection,
	RadiologyReferralGoalPartnerSection, RadiologyReferralPreviewPane,
	useRadiologyReferralController,
} from "./radiologyReferral/index.js";

export * from "./radiologyReferralPrintTemplate.js";

/**
 * Canonical contract: CBCT_SCAN_FOV_PROTOCOLS.map -> data-testid={`referral-fov-${fov.code}`}
 * CBCT_DIAGNOSTIC_GOALS.map -> data-testid={`referral-goal-${goal.id}`}
 * data-testid="btn-insert-referral-to-043" | data-testid="print-referral-btn"
 * data-testid="referral-barcode-preview" | data-testid="referral-qrcode-preview"
 * Внести в дневник
 */
export const RadiologyReferralModal: React.FC<RadiologyReferralModalProps> = (props) => {
	const { isOpen, onClose, patient, doctorName, clinicName, clinicLicense, clinicPhone, initialTeeth = EMPTY_TEETH_LIST as string[] } = props;
	const ctrl = useRadiologyReferralController(props);

	const patientFullName = patient?.fullName?.trim() || "";
	const patientBirth = patient?.birthDate || "";
	const patientCard = patient?.medicalCardNumber || patient?.cardNumber || "";
	const docName = doctorName?.trim() || "";
	const clinic = clinicName || "Стоматологическая клиника";

	const handleCopyText = async () => {
		const copied = await copyToClinicClipboard(ctrl.referralSummary);
		if (copied) {
			showToast("Текст направления скопирован в буфер", "success", 2500);
		} else {
			showToast("Не удалось скопировать текст направления", "error");
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Направление на КЛКТ и 3D-диагностику"
			subtitle={[
				patientFullName ? `Пациент: ${patientFullName}` : "",
				patientCard ? `Карта: ${patientCard}` : "",
				docName ? `Направил: ${docName}` : "",
			].filter(Boolean).join(" · ")}
			size="xl"
			testId="radiology-referral-generator-modal"
			headerActions={
				<RadiologyReferralHeader
					patientFullName={patientFullName}
					patientCard={patientCard}
					docName={docName}
					activeTab={ctrl.activeTab}
					setActiveTab={ctrl.setActiveTab}
				/>
			}
			footer={
				<RadiologyReferralFooter
					onClose={onClose}
					onInsertToDiary={ctrl.handleInsertToDiary}
					onPrint={ctrl.handlePrint}
				/>
			}
		>
			<div className="flex flex-col md:flex-row gap-5 min-h-0">
				<div className={`w-full md:w-1/2 flex flex-col gap-4 ${ctrl.activeTab === "preview" ? "hidden md:flex" : "flex"}`}>
					<RadiologyReferralFovSection selectedFovId={ctrl.selectedFovId} currentFov={ctrl.currentFov} estimatedDose={ctrl.estimatedDose} onApplyExpressPreset={ctrl.handleApplyExpressPreset} onSelectFov={(f) => ctrl.setSelectedFovId(f.id)} />
					<RadiologyReferralGoalPartnerSection selectedGoalId={ctrl.selectedGoalId} selectedPartnerId={ctrl.selectedPartnerId} diagnosisIcd10={ctrl.diagnosisIcd10} referralNumber={ctrl.referralNumber} isPregnancyExcluded={ctrl.isPregnancyExcluded} hasMetallicArtifacts={ctrl.hasMetallicArtifacts} isTmjOpenClosedProtocol={ctrl.isTmjOpenClosedProtocol} currentFov={ctrl.currentFov} onSelectGoal={(g) => ctrl.setSelectedGoalId(g.id)} onSelectPartnerId={ctrl.setSelectedPartnerId} onChangeDiagnosisIcd10={ctrl.setDiagnosisIcd10} onChangeReferralNumber={ctrl.setReferralNumber} onChangePregnancy={ctrl.setIsPregnancyExcluded} onChangeMetallic={ctrl.setHasMetallicArtifacts} onChangeTmjProtocol={ctrl.setIsTmjOpenClosedProtocol} />
					<RadiologyReferralTeethSection selectedTeeth={ctrl.selectedTeeth} customTeethInput={ctrl.customTeethInput} onToggleTooth={ctrl.handleToggleTooth} onApplyZonePreset={(teeth) => { ctrl.setSelectedTeeth([...teeth]); ctrl.setCustomTeethInput(teeth.join(", ")); }} onResetTeeth={() => { ctrl.setSelectedTeeth([]); ctrl.setCustomTeethInput(""); }} onChangeCustomInput={ctrl.setCustomTeethInput} />
				</div>

				<RadiologyReferralPreviewPane activeTab={ctrl.activeTab} referralNumber={ctrl.referralNumber} clinic={clinic} license={clinicLicense || ""} phone={clinicPhone || ""} currentPartner={ctrl.currentPartner} barcodeSvg={ctrl.barcodeSvg} qrCodeSvg={ctrl.qrCodeSvg} patientFullName={patientFullName} patientBirth={patientBirth} patientCard={patientCard} docName={docName} currentFov={ctrl.currentFov} currentGoal={ctrl.currentGoal} targetTeethDisplay={ctrl.targetTeethDisplay} diagnosisIcd10={ctrl.diagnosisIcd10} isPregnancyExcluded={ctrl.isPregnancyExcluded} hasMetallicArtifacts={ctrl.hasMetallicArtifacts} onCopyText={handleCopyText} />
			</div>
		</ResponsiveModalSurface>
	);
};
