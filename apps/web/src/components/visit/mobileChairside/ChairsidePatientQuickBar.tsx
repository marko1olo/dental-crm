import React from "react";
import { ChevronLeft, Phone } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatPhoneDisplay } from "../../../utils/formatters";
import { sanitizeTelHref } from "../../../utils/inputSanitation";
import type { ChairsidePatientQuickBarProps } from "./types";
import { ChairsidePatientHeaderActions } from "./ChairsidePatientHeaderActions";
import { ChairsidePatientSubRow } from "./ChairsidePatientSubRow";

export const ChairsidePatientQuickBar: React.FC<ChairsidePatientQuickBarProps> = ({
	activePatient,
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
	const patientName = activePatient?.fullName?.trim() || activePatient?.name?.trim() || "";
	const nameParts = patientName.split(/\s+/).filter(Boolean);
	const shortName =
		nameParts.length >= 2
			? `${nameParts[0]} ${nameParts[1]?.[0] ?? ""}.${nameParts[2]?.[0] ? ` ${nameParts[2][0]}.` : ""}`
			: patientName;
	const onPrintMedicalCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast;

	return (
		<header className="mobile-chairside-hud" data-testid={`${testId}-hud`}>
			<div className="mobile-chairside-hud-main-row">
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onPrevStep}
					className="mobile-chairside-icon-btn shrink-0 !p-0"
					leftIcon={<ChevronLeft className="w-5 h-5 shrink-0" aria-hidden="true" />}
					aria-label="Назад"
					data-testid={`${testId}-back-btn`}
				/>

				<div className="min-w-0 flex-1 px-0.5 text-left">
					<span className="block truncate text-[13px] font-bold text-[var(--ink)]" title={patientName || undefined}>
						{shortName}
					</span>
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
		</header>
	);
};

export const ChairsidePatientSummaryCard: React.FC<
	Pick<
		ChairsidePatientQuickBarProps,
		"activePatient" | "activeAppointment" | "patientAge" | "consolidatedAllergyChip" | "testId"
	> & {
		readonly evidenceChip?: React.ReactNode | undefined;
	}
> = ({
	activePatient,
	activeAppointment,
	patientAge,
	consolidatedAllergyChip,
	evidenceChip,
	testId = "mobile-chairside-workspace",
}) => {
	const phoneTelHref = sanitizeTelHref(activePatient?.phone);
	const hasTopMeta = Boolean(patientAge || activePatient?.phone || evidenceChip);
	const hasSubRow = Boolean(activeAppointment?.startsAt || consolidatedAllergyChip);
	if (!hasTopMeta && !hasSubRow) {
		return null;
	}
	return (
		<section className="mobile-chairside-grouped-card px-3 py-1 space-y-0.5" aria-label="Сведения о пациенте приёма">
			{hasTopMeta && (
				<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
					<div className="mobile-chairside-patient-subtext min-w-0 flex-1">
						{patientAge && <span>{patientAge}</span>}
						{Boolean(patientAge && activePatient?.phone) && <span className="opacity-40">·</span>}
						{activePatient?.phone ? (
							phoneTelHref ? (
								<a
									href={phoneTelHref}
									className="mobile-chairside-phone-link"
									data-testid={`${testId}-phone-link`}
								>
									<Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									<span>{formatPhoneDisplay(String(activePatient.phone))}</span>
								</a>
							) : (
								<span
									className="mobile-chairside-phone-link"
									data-testid={`${testId}-phone-text`}
								>
									<Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									<span>{formatPhoneDisplay(String(activePatient.phone))}</span>
								</span>
							)
						) : null}
					</div>
					{evidenceChip ? <div className="shrink-0">{evidenceChip}</div> : null}
				</div>
			)}

			{hasSubRow && (
				<ChairsidePatientSubRow
					activeAppointment={activeAppointment}
					consolidatedAllergyChip={consolidatedAllergyChip}
					testId={testId}
				/>
			)}
		</section>
	);
};
