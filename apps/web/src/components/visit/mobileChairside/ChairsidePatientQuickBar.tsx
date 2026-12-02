import React from "react";
import { ChevronLeft, Phone } from "lucide-react";
import { DenteButton } from "../../ui";
import type { ChairsidePatientQuickBarProps } from "./types";
import { ChairsidePatientHeaderActions } from "./ChairsidePatientHeaderActions";
import { ChairsidePatientSubRow } from "./ChairsidePatientSubRow";

export const ChairsidePatientQuickBar: React.FC<ChairsidePatientQuickBarProps> = ({
	activePatient,
	activeAppointment,
	patientAge,
	consolidatedAllergyChip,
	handlePrintMedicalCardFast,
	handlePrintForm043uFast,
	handleOpenPrescription,
	handleOpenLabOrder,
	onOpenWarrantyModal,
	onOpenDiarySheet,
	onClose,
	onPrevStep,
	testId = "mobile-chairside-workspace",
}) => {
	const patientName = activePatient?.fullName || activePatient?.name || "Пациент";
	const onPrintMedicalCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast;

	return (
		<header className="mobile-chairside-hud" data-testid={`${testId}-hud`}>
			<div className="mobile-chairside-hud-main-row">
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onPrevStep}
					className="mobile-chairside-icon-btn shrink-0 !p-0"
					aria-label="Назад"
					data-testid={`${testId}-back-btn`}
				>
					<ChevronLeft className="w-6 h-6 shrink-0" aria-hidden="true" />
				</DenteButton>

				<div className="mobile-chairside-patient-title-box">
					<div className="mobile-chairside-patient-name" title={patientName}>
						{patientName}
					</div>
				</div>

				<ChairsidePatientHeaderActions
					handlePrintMedicalCardFast={onPrintMedicalCard}
					handlePrintForm043uFast={onPrintMedicalCard}
					handleOpenPrescription={handleOpenPrescription}
					handleOpenLabOrder={handleOpenLabOrder}
					onOpenWarrantyModal={onOpenWarrantyModal}
					onOpenDiarySheet={onOpenDiarySheet}
					onClose={onClose}
					testId={testId}
				/>
			</div>

			{(patientAge || activePatient?.phone) && (
				<div className="mobile-chairside-patient-meta-row">
					<div className="mobile-chairside-patient-subtext">
						{patientAge && <span>{patientAge}</span>}
						{Boolean(patientAge && activePatient?.phone) && <span className="opacity-40">·</span>}
						{activePatient?.phone ? (
							<a
								href={`tel:${String(activePatient.phone)}`}
								className="mobile-chairside-phone-link"
								data-testid={`${testId}-phone-link`}
							>
								<Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								<span>{String(activePatient.phone)}</span>
							</a>
						) : null}
					</div>
				</div>
			)}

			<ChairsidePatientSubRow
				activeAppointment={activeAppointment}
				consolidatedAllergyChip={consolidatedAllergyChip}
				testId={testId}
			/>
		</header>
	);
};
