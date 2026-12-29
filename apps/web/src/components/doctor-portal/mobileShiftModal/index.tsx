import React, { useCallback, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { FastClinicalPrintEngine } from "../../documents/FastClinicalPrintEngine";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { DoctorShiftAppointment } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { calendarDayInTimeZone, formatTime } from "../../../utils/dateTimeUtils";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import { ClinicalAiPersonalizeModal } from "../../clinicalAiPersonalize";
import { useDoctorMobileShift } from "./useDoctorMobileShift";
import { DoctorShiftHeader } from "./DoctorShiftHeader";
import { DoctorShiftTimeline } from "./DoctorShiftTimeline";
import {
	DoctorShiftActions,
	DoctorShiftSmsConfirmView,
} from "./DoctorShiftActions";
import { DoctorPieceRateWalletView } from "../../doctor/DoctorPieceRateWalletView";
import {
	ReconciliationBody,
	ReconciliationFooter,
	formatRuDate,
} from "../../doctor/pieceRateWallet/ReconciliationModal.js";
import type {
	ReconciliationBridgeActions,
	ReconciliationBridgeState,
} from "../../doctor/pieceRateWallet/types.js";
import type { DoctorMobileShiftModalProps } from "./types";
import "../doctorMobileShift.css";

export function resolveShiftInsertVisitDateTime(
	startsAtIso: string,
	clinicTimezone?: string | null,
): { visitDate: string | undefined; visitTime: string } {
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const parsed = new Date(startsAtIso);
	const visitDate = Number.isNaN(parsed.getTime())
		? undefined
		: calendarDayInTimeZone(parsed, resolvedTz);
	const formattedTime = formatTime(startsAtIso, resolvedTz);
	return {
		visitDate,
		visitTime: formattedTime === "—" ? "" : formattedTime,
	};
}

export const DoctorMobileShiftModal: React.FC<DoctorMobileShiftModalProps> = (
	props,
) => {
	const {
		isOpen,
		onClose,
		initialDoctorName = "Врач не выбран",
		initialDoctorSpecialty = "",
	} = props;

	const storeClinicTimezone = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTimezone = resolveClinicTimeZone(
		props.clinicTimezone ?? storeClinicTimezone,
	);

	const shift = useDoctorMobileShift(props);
	const [printingAppointment, setPrintingAppointment] =
		useState<DoctorShiftAppointment | null>(null);
	const [walletFooterHost, setWalletFooterHost] =
		useState<HTMLDivElement | null>(null);
	const [reconcileState, setReconcileState] =
		useState<ReconciliationBridgeState | null>(null);
	const [isAiPersonalizeOpen, setIsAiPersonalizeOpen] = useState(false);
	const reconcileBridgeRef = useRef<ReconciliationBridgeActions | null>(null);

	const handleReconciliationStateChange = useCallback(
		(next: ReconciliationBridgeState) => {
			setReconcileState(next);
		},
		[],
	);

	if (!isOpen) return null;

	const isWalletView = shift.activeTab === "wallet" && !shift.isSoloDoctor;
	const isSmsView = Boolean(shift.signingSession);
	const isReconciling = Boolean(isWalletView && reconcileState?.isOpen);

	const modalTitle = isReconciling
		? "Сверка сдельной оплаты"
		: isSmsView
			? "Подтверждение подписи"
			: isWalletView
				? shift.isSoloDoctor
					? "Выручка и наряды ЗТЛ"
					: "Сдельная оплата и вычеты ЗТЛ"
				: "Смена врача";

	const modalMobileTitle = isReconciling
		? "Сверка оплаты"
		: isSmsView
			? "Подпись карт"
			: isWalletView
				? shift.isSoloDoctor
					? "Выручка и ЗТЛ"
					: "Сделка и ЗТЛ"
				: "Смена врача";

	const modalSubtitle = isReconciling
		? `Смена ${formatRuDate(reconcileState?.selectedDate || props.initialShiftDateIso || shift.formattedShiftDate)}`
		: [
				initialDoctorName,
				initialDoctorSpecialty,
				shift.chairLabel,
				shift.formattedShiftDate,
			]
				.filter(Boolean)
				.join(" · ");

	return (
		<>
			<ResponsiveModalSurface
				open={isOpen && !isAiPersonalizeOpen}
				onClose={
					isReconciling
						? () => reconcileBridgeRef.current?.close()
						: onClose
				}
				title={modalTitle}
				mobileTitle={modalMobileTitle}
				subtitle={modalSubtitle}
				size={isReconciling ? "sm" : isWalletView ? "xl" : "lg"}
				mobilePresentation={
					isReconciling ? "bottom-sheet" : "fullscreen-sheet"
				}
				testId={
					isReconciling
						? "dpr-reconciliation-modal"
						: "doctor-mobile-shift-modal"
				}
				headerActions={
					!isSmsView && !isReconciling ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setIsAiPersonalizeOpen(true)}
							data-testid="open-ai-personalize-btn"
							aria-label="Стиль записей"
							title="Стиль записей"
							className="max-md:w-11 max-md:px-0"
							leftIcon={<SlidersHorizontal className="w-4 h-4" />}
						>
							<span className="hidden sm:inline">Стиль записей</span>
						</DenteButton>
					) : undefined
				}
				footer={
					isReconciling ? (
						<ReconciliationFooter
							onClose={() => reconcileBridgeRef.current?.close()}
							onConfirm={() => reconcileBridgeRef.current?.confirm()}
						/>
					) : isSmsView ? undefined : isWalletView ? (
						<div ref={setWalletFooterHost} className="w-full" />
					) : (
						<DoctorShiftActions
							signedEmrCount={shift.earnings.signedEmr043Count}
							onCloseShift={shift.handleConfirmCloseShift}
						/>
					)
				}
			>
				<div
					className={`doctor-mobile-pwa-container ${isWalletView && !isReconciling ? "wallet-expanded-mode" : ""}`}
				>
					{shift.signingSession ? (
						<DoctorShiftSmsConfirmView
							signingSession={shift.signingSession}
							enteredSmsCode={shift.enteredSmsCode}
							onChangeSmsCode={shift.setEnteredSmsCode}
							smsCountdown={shift.smsCountdown}
							isSubmittingCode={shift.isSubmittingCode}
							onCloseSmsDrawer={() => shift.setSigningSession(null)}
							onConfirmSmsSigning={() => void shift.handleConfirmSmsSigning()}
							onSessionPepSigning={(ids) =>
								void shift.handleSessionPepSigning(ids)
							}
						/>
					) : isWalletView ? (
						<>
							{isReconciling && reconcileState ? (
								<ReconciliationBody
									selectedDate={reconcileState.selectedDate}
									data={reconcileState.data}
								/>
							) : null}
							<div
								className={isReconciling ? "hidden" : ""}
								data-testid="doctor-shift-wallet-tab-content"
							>
								<DoctorPieceRateWalletView
									doctorId={props.initialDoctorId}
									doctorName={initialDoctorName}
									doctorSpecialty={initialDoctorSpecialty}
									shiftDateIso={
										props.initialShiftDateIso || shift.formattedShiftDate
									}
									clinicTimezone={clinicTimezone}
									embeddedInModal={true}
									footerHost={walletFooterHost}
									reconcileBridgeRef={reconcileBridgeRef}
									onReconciliationStateChange={handleReconciliationStateChange}
									onClose={() => shift.setActiveTab("all")}
								/>
							</div>
						</>
					) : (
						<>
							<DoctorShiftHeader
								doctorName={initialDoctorName}
								doctorSpecialty={initialDoctorSpecialty}
								formattedShiftDate={shift.formattedShiftDate}
								chairLabel={shift.chairLabel}
								isSoloDoctor={shift.isSoloDoctor}
								earnings={shift.earnings}
								unsignedAppointmentIds={shift.unsignedAppointmentIds}
								chairStatus={shift.chairStatus}
								onChangeChairStatus={shift.setChairStatus}
								onSessionPepSigning={(ids) =>
									void shift.handleSessionPepSigning(ids)
								}
								onInitiateBatchSigning={shift.handleInitiateBatchSigning}
								onOpenWallet={
									shift.isSoloDoctor
										? undefined
										: () => shift.setActiveTab("wallet")
								}
							/>

							<DoctorShiftTimeline
								doctorAppointments={shift.doctorAppointments}
								filteredAppointments={shift.filteredAppointments}
								activeTab={shift.activeTab}
								setActiveTab={shift.setActiveTab}
								expandedAptId={shift.expandedAptId}
								setExpandedAptId={shift.setExpandedAptId}
								earnings={shift.earnings}
								unsignedAppointmentIds={shift.unsignedAppointmentIds}
								clinicTimezone={clinicTimezone}
								isSoloDoctor={shift.isSoloDoctor}
								loadError={shift.loadError}
								onRetryLoad={shift.retryLoad}
								onStatusChange={shift.handleStatusChange}
								onSessionPepSigning={(ids) =>
									void shift.handleSessionPepSigning(ids)
								}
								onInitiateSingleSmsSigning={
									shift.handleInitiateSingleSmsSigning
								}
								onEmergencyVisit={shift.handleEmergencyVisit}
								onPrintInsert={(apt) => setPrintingAppointment(apt)}
							/>
						</>
					)}
				</div>
			</ResponsiveModalSurface>

			<ClinicalAiPersonalizeModal
				open={isOpen && isAiPersonalizeOpen}
				onClose={() => setIsAiPersonalizeOpen(false)}
				context="visit"
				patientId={shift.doctorAppointments[0]?.patientId ?? null}
				doctorFullName={initialDoctorName}
			/>

			{printingAppointment ? (() => {
				const { visitDate, visitTime } = resolveShiftInsertVisitDateTime(
					printingAppointment.startsAtIso,
					clinicTimezone,
				);

				return (
					<FastClinicalPrintEngine
						isOpen={Boolean(printingAppointment)}
						onClose={() => setPrintingAppointment(null)}
						initialDocType="clinical_protocol_entry"
						patient={{
							fullName: printingAppointment.patientFullName,
							...(printingAppointment.patientBirthDate !== undefined
								? { birthDate: printingAppointment.patientBirthDate }
								: {}),
							...(printingAppointment.patientPhone !== undefined
								? { phone: printingAppointment.patientPhone }
								: {}),
							...(printingAppointment.cardNumber !== undefined
								? { cardNumber: printingAppointment.cardNumber }
								: {}),
						}}
						doctor={{
							fullName: initialDoctorName,
							specialty: initialDoctorSpecialty,
						}}
						visitData={{
							...(visitTime ? { time: visitTime } : {}),
							...(printingAppointment.diagnosisTooth
								? { toothNumber: printingAppointment.diagnosisTooth }
								: {}),
							...(printingAppointment.diagnosisIcd10 ||
							printingAppointment.treatmentDescription
								? {
										diagnosis:
											printingAppointment.diagnosisIcd10 ||
											printingAppointment.treatmentDescription ||
											"",
									}
								: {}),
							...(visitDate !== undefined ? { date: visitDate } : {}),
							...(printingAppointment.treatmentDescription !== undefined
								? { treatment: printingAppointment.treatmentDescription }
								: {}),
						}}
					/>
				);
			})() : null}
		</>
	);
};

export * from "./types";
export { useDoctorMobileShift } from "./useDoctorMobileShift";
export { DoctorShiftHeader } from "./DoctorShiftHeader";
export { DoctorShiftTimeline } from "./DoctorShiftTimeline";
export { DoctorShiftActions } from "./DoctorShiftActions";
