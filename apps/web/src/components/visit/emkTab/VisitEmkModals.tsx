import {
	generateQrCodeSvg,
	isValidOdontogramToothNumber,
	kopecksToRubles,
	parseStrictInteger,
	rublesToKopecks,
} from "@dental/shared";
import { formatInClinicTz, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { QueryClientContext } from "@tanstack/react-query";
import { Check, Zap } from "lucide-react";
import React, { useContext } from "react";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { InformedConsentModal } from "../../documents/DocumentsStudioModal";
import { MedicalRecordStudioModal } from "../../emr/MedicalRecordStudioModal";
import { showToast } from "../../GlobalToast";
import { ClinicalProtocolsCatalogModal } from "../clinicalCatalog/ClinicalProtocolsCatalogModal";
import { appendClinicalText } from "../emk";
import type { VisitEmkModalsProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { DenteButton, ResponsiveModalSurface } from "../../ui";

export function buildInitialVisitDiaryEntry(params: {
	readonly activeVisitId?: string | null | undefined;
	readonly diagnosisTooth?: string | number | null | undefined;
	readonly doctorFullName: string;
	readonly doctorSpecialty: string;
	readonly visitNoteForm: Record<string, unknown>;
	readonly clinicTimezone: string;
	readonly now?: Date | undefined;
}) {
	const {
		activeVisitId,
		diagnosisTooth,
		doctorFullName,
		doctorSpecialty,
		visitNoteForm,
		clinicTimezone,
		now = new Date(),
	} = params;
	return {
		id: `diary-${activeVisitId || "active"}`,
		entryDate: getClinicTodayYmd(clinicTimezone, now),
		entryTime: formatInClinicTz(now, clinicTimezone, "HH:mm"),
		doctorFullName,
		doctorSpecialty,
		toothNumber: diagnosisTooth ? String(diagnosisTooth) : null,
		subjectiveComplaints:
			typeof visitNoteForm?.complaint === "string" && visitNoteForm.complaint
				? visitNoteForm.complaint
				: typeof visitNoteForm?.complaints === "string" && visitNoteForm.complaints
					? visitNoteForm.complaints
					: "",
		objectiveStatusLocalis:
			typeof visitNoteForm?.objectiveStatus === "string" && visitNoteForm.objectiveStatus
				? visitNoteForm.objectiveStatus
				: typeof visitNoteForm?.objective === "string" && visitNoteForm.objective
					? visitNoteForm.objective
					: "",
		assessmentDiagnosisText:
			typeof visitNoteForm?.diagnosis === "string" ? visitNoteForm.diagnosis : "",
		assessmentIcd10Code:
			typeof visitNoteForm?.diagnosis === "string" && visitNoteForm.diagnosis
				? visitNoteForm.diagnosis.split(" ")[0] ?? ""
				: "",
		procedureProtocol:
			typeof visitNoteForm?.treatmentPlan === "string" && visitNoteForm.treatmentPlan
				? visitNoteForm.treatmentPlan
				: typeof visitNoteForm?.treatment === "string" && visitNoteForm.treatment
					? visitNoteForm.treatment
					: "",
		homeCareRecommendations:
			typeof visitNoteForm?.recommendations === "string"
				? visitNoteForm.recommendations
				: "",
	};
}

export function VisitEmkModals({
	isSbpQrModalOpen,
	setIsSbpQrModalOpen,
	completionResult,
	activePatient,
	activeDoctor,
	isStarProtocolsOpen,
	setIsStarProtocolsOpen,
	isSoapTemplatesModalOpen,
	setIsSoapTemplatesModalOpen,
	isConsentModalOpen,
	setIsConsentModalOpen,
	isPrintModalOpen,
	setIsPrintModalOpen,
	visitNoteForm,
	updateVisitNoteField,
	isSignedVisit,
	diaryRequiresResign,
	resignDiaryMeta,
	dashboard,
	onApplyCatalogPatch,
}: VisitEmkModalsProps) {
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeEffectiveTimezone = useEffectiveClinicTimezone();
	const propProfileTz = dashboard?.clinicSettings?.profile?.timezone;
	const storeState = useAppStore.getState();
	const effectiveClinicTimezone = propProfileTz
		? resolveEffectiveClinicTimezone({
				activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
					queryClient,
					storeState.activeClinicId,
					dashboard?.clinicSettings?.profile?.organizationId ??
						storeState.dashboard?.clinicSettings?.profile?.organizationId,
				),
				dashboardProfileTimezone: propProfileTz,
				draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
			})
		: storeEffectiveTimezone;

	const totalNetKopecks =
		completionResult?.totalNetKop ??
		rublesToKopecks(completionResult?.totalNetRub ?? 0);
	const totalNetRub = kopecksToRubles(totalNetKopecks);
	const receiptNumber = completionResult?.receiptNumber ?? "00001";
	const patientName = activePatient?.fullName?.trim() || "";
	const doctorFullName =
		activeDoctor?.fullName?.trim() || dashboard?.activeDoctor?.fullName?.trim() || "";
	const doctorSpecialty =
		activeDoctor?.specialty || dashboard?.activeDoctor?.specialty || "";

	const parsedDiagnosisTooth = parseStrictInteger(dashboard?.activeVisit?.diagnosisTooth);
	const activeVisitTooth =
		parsedDiagnosisTooth !== null && isValidOdontogramToothNumber(parsedDiagnosisTooth)
			? parsedDiagnosisTooth
			: null;

	const sbpPayloadUrl = completionResult?.sbpQrPayload || "";
	const sbpQrSvg = React.useMemo(() => {
		if (!sbpPayloadUrl) return "";
		return generateQrCodeSvg(sbpPayloadUrl, { size: 200 });
	}, [sbpPayloadUrl]);

	return (
		<>
			{/* Окно оплаты по СБП QR (Мандаты 8d, 8e) */}
			{isSbpQrModalOpen && completionResult && (
				<ResponsiveModalSurface
					open={Boolean(isSbpQrModalOpen && completionResult)}
					onClose={() => setIsSbpQrModalOpen(false)}
					size="md"
					title="Оплата через СБП (QR-код)"
					testId="visit-sbp-qr-modal"
					footer={
						<>
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => setIsSbpQrModalOpen(false)}
								className="min-h-[44px]"
							>
								Закрыть
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								onClick={() => {
									setIsSbpQrModalOpen(false);
									if (typeof window !== "undefined") {
										emitClinicEvent("cashbox:open", {
											mode: "checkout",
											amountKopecks: totalNetKopecks,
											amountRub: totalNetRub,
											patientId: activePatient?.id,
											patientName: patientName,
											patientPhone: activePatient?.phone ?? undefined,
										});
									}
									showToast("Переход в кассовую студию для чекаута", "info", 3000);
								}}
								className="flex-1 min-h-[48px]"
								data-testid="btn-confirm-sbp-paid"
								leftIcon={<Check className="w-4 h-4 shrink-0" />}
							>
								<span>Подтвердить оплату в кассе</span>
							</DenteButton>
						</>
					}
				>
					<div className="space-y-4 text-center">
						<div className="p-3 rounded-xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 text-xs text-[var(--ok-fg)] font-medium">
							Пациент сканирует QR-код камерой смартфона или в приложении любого банка РФ (0% комиссии)
						</div>

						<div className="flex flex-col items-center justify-center gap-2.5">
							<div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 text-xs font-bold text-[var(--ok-fg)]">
								<Zap className="w-3.5 h-3.5 shrink-0" />
								<span>СБП • НСПК ГОСТ Р 56042</span>
							</div>

							<div
								className={`flex items-center justify-center p-3 rounded-2xl border-2 border-[var(--line)] shadow-inner w-56 h-56 mx-auto ${
									sbpQrSvg ? "bg-white" : "bg-[var(--paper-soft)]"
								}`}
								data-preserve-white={sbpQrSvg ? "true" : undefined}
								data-testid="sbp-qr-svg-container"
							>
								{sbpQrSvg ? (
									<div className="w-full h-full flex items-center justify-center">
										<img
											src={`data:image/svg+xml;utf8,${encodeURIComponent(sbpQrSvg)}`}
											alt="QR-код оплаты СБП"
											className="w-full h-full object-contain"
										/>
									</div>
								) : (
									<div className="text-xs text-[var(--ink-muted)] font-medium p-4 flex flex-col items-center justify-center gap-1">
										<Zap className="w-6 h-6 text-[var(--primary-text)] mb-1" />
										<span>QR-код формируется платёжным шлюзом</span>
										<span className="text-xs text-[var(--ink-muted)]">Перейдите в кассу для чекаута</span>
									</div>
								)}
							</div>
						</div>

						<div className="space-y-1">
							<div className="text-xs text-[var(--muted)]">Сумма к оплате:</div>
							<div className="dente-money text-2xl font-black text-[var(--ok-fg)] font-sans tabular-nums">
								{totalNetRub.toLocaleString("ru-RU")} ₽
							</div>
							<div className="text-[11px] text-[var(--muted)]">
								{receiptNumber}{patientName ? ` • ${patientName}` : ""}
							</div>
						</div>
					</div>
				</ResponsiveModalSurface>
			)}

			{/* Полный каталог клинических протоколов */}
			<ClinicalProtocolsCatalogModal
				key={`clinical_protocols_catalog-${activePatient?.id || "draft"}`}
				isOpen={isSoapTemplatesModalOpen || isStarProtocolsOpen}
				onClose={() => {
					setIsSoapTemplatesModalOpen(false);
					setIsStarProtocolsOpen(false);
				}}
				activeTooth={activeVisitTooth}
				currentNoteForm={visitNoteForm}
				onApplyPatch={onApplyCatalogPatch}
				initialSpecialty={
					dashboard?.activeVisit?.specialty === "surgery"
						? "surgery"
						: dashboard?.activeVisit?.specialty === "orthopedics"
							? "orthopedics"
							: dashboard?.activeVisit?.specialty === "periodontics"
								? "periodontics"
								: dashboard?.activeVisit?.specialty === "pediatric"
									? "pediatric"
									: "all"
				}
			/>

			{/* Информированное добровольное согласие (ИДС) */}
			<InformedConsentModal
				key={`informed_consent-${activePatient?.id || "draft"}`}
				isOpen={isConsentModalOpen}
				onClose={() => setIsConsentModalOpen(false)}
				patientId={activePatient?.id}
				visitId={dashboard?.activeVisit?.id ?? undefined}
				patient={
					activePatient
						? (() => {
								const extra = isPlainRecord(activePatient) ? activePatient : null;
								const passportVal = extra && typeof extra.passport === "string" ? extra.passport : undefined;
								const snilsVal = extra && typeof extra.snils === "string" ? extra.snils : undefined;
								const medCardNum =
									extra && typeof extra.medicalCardNumber === "string" ? extra.medicalCardNumber : undefined;
								const cardNum = extra && typeof extra.cardNumber === "string" ? extra.cardNumber : undefined;
								return {
									id: activePatient.id || undefined,
									fullName: activePatient.fullName || undefined,
									birthDate: activePatient.birthDate ?? undefined,
									passport: passportVal,
									phone: activePatient.phone ?? undefined,
									snils: snilsVal,
									address: activePatient.address ?? undefined,
									cardNumber: medCardNum || cardNum || activePatient.id || undefined,
								};
							})()
						: undefined
				}
				doctorName={doctorFullName}
				doctorSpecialty={doctorSpecialty}
				diagnosisIcd={
					typeof visitNoteForm?.diagnosis === "string" && visitNoteForm.diagnosis
						? visitNoteForm.diagnosis.split(" ")[0]
						: undefined
				}
				toothNumbers={
					dashboard?.activeVisit?.diagnosisTooth != null
						? String(dashboard.activeVisit.diagnosisTooth)
						: undefined
				}
				isLocked={isSignedVisit}
				isSigned={isSignedVisit}
				status={isSignedVisit ? "signed" : "draft"}
				onConsentConfirmed={(payload) => {
					showToast(
						`ИДС «${payload.intervention || payload.consentType}» подтверждено`,
						"success",
						3000,
					);
					setIsConsentModalOpen(false);
				}}
			/>

			{/* Интерактивное модальное окно медицинской карты */}
			<MedicalRecordStudioModal
				key={`medical_record-${activePatient?.id || "empty-patient"}`}
				isOpen={isPrintModalOpen}
				onClose={() => setIsPrintModalOpen(false)}
				visitId={dashboard?.activeVisit?.id ?? undefined}
				patientId={activePatient?.id}
				onSave={async (updatedCard) => {
					const primaryDiary = updatedCard.visitDiaries?.[0];
					const complaint = updatedCard.anamnesis?.chiefComplaint || primaryDiary?.subjectiveComplaints;
					const anamnesis = updatedCard.anamnesis?.historyOfPresentIllness;
					const statusLocalis = primaryDiary?.objectiveStatusLocalis;
					const diagnosis = updatedCard.passport?.primaryDiagnosisText || primaryDiary?.assessmentDiagnosisText;
					const treatmentPlan = updatedCard.generalTreatmentPlan || primaryDiary?.procedureProtocol;
					const recommendations = primaryDiary?.homeCareRecommendations;

					if (typeof complaint === "string" && complaint) updateVisitNoteField("complaint", complaint);
					if (typeof anamnesis === "string" && anamnesis) updateVisitNoteField("anamnesis", anamnesis);
					if (typeof statusLocalis === "string" && statusLocalis) updateVisitNoteField("objectiveStatus", statusLocalis);
					if (typeof diagnosis === "string" && diagnosis) updateVisitNoteField("diagnosis", diagnosis);
					if (typeof treatmentPlan === "string" && treatmentPlan) updateVisitNoteField("treatmentPlan", treatmentPlan);
					if (typeof recommendations === "string" && recommendations) updateVisitNoteField("recommendations", recommendations);

					showToast("Медицинская карта приёма синхронизирована с приёмом", "success", 3000);
				}}
				initialData={{
					...(diaryRequiresResign ? { requiresResign: true } : {}),
					...(resignDiaryMeta?.id ? { diaryId: resignDiaryMeta.id, diaryHash: resignDiaryMeta.hash } : {}),
					...(activePatient
						? (() => {
								const extra = isPlainRecord(activePatient) ? activePatient : null;
								const medCardNum =
									extra && typeof extra.medicalCardNumber === "string" ? extra.medicalCardNumber : undefined;
								const cardNum = extra && typeof extra.cardNumber === "string" ? extra.cardNumber : undefined;
								return {
									passport: {
										patientFullName: activePatient.fullName || "",
										patientBirthDate: activePatient.birthDate || "",
										medicalCardNumber: medCardNum || cardNum || activePatient.id || "",
										patientPhone: activePatient.phone || "",
										primaryDiagnosisText:
											typeof visitNoteForm?.diagnosis === "string"
												? visitNoteForm.diagnosis
												: "",
										primaryDiagnosisIcd10:
											typeof visitNoteForm?.diagnosis === "string" && visitNoteForm.diagnosis
												? visitNoteForm.diagnosis.split(" ")[0] ?? ""
												: "",
										attendingDoctorFullName: doctorFullName,
										attendingDoctorSpecialty: doctorSpecialty,
									},
								};
							})()
						: {}),
					anamnesis: {
						chiefComplaint:
							typeof visitNoteForm?.complaint === "string" && visitNoteForm.complaint
								? visitNoteForm.complaint
								: typeof visitNoteForm?.complaints === "string" && visitNoteForm.complaints
									? visitNoteForm.complaints
									: "",
						historyOfPresentIllness:
							typeof visitNoteForm?.anamnesis === "string" ? visitNoteForm.anamnesis : "",
						medicalHistoryVitae: "",
						allergologicalHistory: "",
						concomitantSomaticDiseases: "",
						currentSystemicMedications: "",
						pregnancyLactationStatus: "",
						pastDentalInterventions: "",
						occupationalHazardsAndHabits: "",
					},
					generalTreatmentPlan:
						typeof visitNoteForm?.treatmentPlan === "string" && visitNoteForm.treatmentPlan
							? visitNoteForm.treatmentPlan
							: typeof visitNoteForm?.treatment === "string" && visitNoteForm.treatment
								? visitNoteForm.treatment
								: "",
					...((visitNoteForm?.complaint || visitNoteForm?.objectiveStatus || visitNoteForm?.treatmentPlan || visitNoteForm?.diagnosis)
						? {
								visitDiaries: [
									buildInitialVisitDiaryEntry({
										activeVisitId: dashboard?.activeVisit?.id,
										diagnosisTooth: dashboard?.activeVisit?.diagnosisTooth,
										doctorFullName,
										doctorSpecialty,
										visitNoteForm,
										clinicTimezone: effectiveClinicTimezone,
									}),
								],
						  }
						: {}),
				}}
				isLocked={isSignedVisit}
				status={isSignedVisit ? "signed" : "draft"}
			/>
		</>
	);
}
