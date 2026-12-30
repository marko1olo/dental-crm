/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Clinical Support & Safety Modals Section
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Модальные окна клинической безопасности и поддержки:
 * - Экстренная помощь (анафилаксия, шок, аптечка)
 * - Голосовой ассистент врача (SOAP-запись)
 * - Гарантийный паспорт на реставрации
 * - Мобильная смена врача (ассистент/кабинет)
 * - Информированное добровольное согласие (ИДС)
 */

import React, { useContext, useMemo } from "react";
import { QueryClientContext, type QueryClient } from "@tanstack/react-query";
import {
	WarrantyPassportModal,
	type CompletedTreatmentStage,
} from "../../../warranty/WarrantyPassportModal";
import type { WarrantyCertificateData } from "../../../warranty/warrantyRemediationTypes";
import { DoctorMobileShiftModal } from "../../../doctor-portal/DoctorMobileShiftModal";
import { InformedConsentModal } from "../../../documents/DocumentsStudioModal";
import { PrescriptionModal } from "../../../prescriptions/PrescriptionModal";
import { VisitSummaryModal } from "../../VisitSummaryModal";
import { useUiSurfaceStore } from "../../../../store/uiSurfaceStore";
import { useVisitStore } from "../../../../store/visit";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { resolveRealVisitId } from "../../../../lib/resolveRealVisitId";
import { isPlainRecord, readOptionalStringProp } from "../../../../utils/typeGuards";
import { isDemoShowcaseMode } from "../../../../utils/demoModeEngine";
import { formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../../lib/queryClient";
import { useAppStore } from "../../../../store/appStore";
import { showToast } from "../../../GlobalToast";
import type {
	VisitModalPatientEntity,
	VisitModalDoctorEntity,
	VisitModalAppointmentEntity,
	VisitModalDashboardEntity,
} from "./visitViewModalsTypes";
import type {
	VisitPatientEntity,
	VisitDoctorEntity,
	VisitAppointmentEntity,
	VisitDashboardEntity,
} from "../VisitViewProps";
import type { Dashboard } from "@dental/shared";

export interface ClinicalSupportPatient {
	readonly id?: string | undefined;
	readonly fullName?: string | undefined;
	readonly name?: string | undefined;
	readonly birthDate?: string | Date | undefined;
	readonly phone?: string | null | undefined;
	readonly passport?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly address?: string | null | undefined;
	readonly cardNumber?: string | null | undefined;
	readonly medCardNumber?: string | null | undefined;
	readonly medicalCardNumber?: string | null | undefined;
	readonly allergies?: readonly string[] | string | null | undefined;
	readonly chronicDiseases?: readonly string[] | string | null | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportDoctor {
	readonly id?: string | undefined;
	readonly fullName?: string | undefined;
	readonly name?: string | undefined;
	readonly specialty?: string | undefined;
	readonly snils?: string | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportClinicProfile {
	readonly brandName?: string | undefined;
	readonly address?: string | undefined;
	readonly phone?: string | undefined;
	readonly ogrn?: string | undefined;
	readonly inn?: string | undefined;
	readonly medicalLicenseNumber?: string | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportDashboard {
	readonly organization?: {
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly [key: string]: unknown;
	} | undefined;
	readonly clinicSettings?: {
		readonly profile?: ClinicalSupportClinicProfile | undefined;
		readonly [key: string]: unknown;
	} | undefined;
	readonly activeVisit?: {
		readonly id?: string | undefined;
		readonly completedServices?: unknown[] | undefined;
		readonly [key: string]: unknown;
	} | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportVisitNoteForm {
	readonly diagnosis?: string | undefined;
	readonly treatmentDescription?: string | undefined;
	readonly diary?: string | undefined;
	readonly anamnesis?: string | undefined;
	readonly statusLocalis?: string | undefined;
	readonly status?: string | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportAppointment {
	readonly id?: string | undefined;
	readonly status?: string | undefined;
	readonly completedServices?: readonly unknown[] | undefined;
	readonly services?: readonly unknown[] | undefined;
	readonly [key: string]: unknown;
}

export interface ClinicalSupportModalsProps {
	readonly effectiveActiveModal: string | null;
	readonly isEmergencyModalOpen: boolean;
	readonly setIsEmergencyModalOpen: (v: boolean) => void;
	readonly isVoiceDictationModalOpen: boolean;
	readonly setIsVoiceDictationModalOpen: (v: boolean) => void;
	readonly isWarrantyModalOpen: boolean;
	readonly setIsWarrantyModalOpen: (v: boolean) => void;
	readonly isDoctorShiftModalOpen: boolean;
	readonly setIsDoctorShiftModalOpen: (v: boolean) => void;
	readonly isInformedConsentModalOpen: boolean;
	readonly setIsInformedConsentModalOpen: (v: boolean) => void;
	readonly isVisitSummaryModalOpen?: boolean | undefined;
	readonly setIsVisitSummaryModalOpen?: ((v: boolean) => void) | undefined;
	readonly isPrescriptionModalOpen?: boolean | undefined;
	readonly setIsPrescriptionModalOpen?: ((v: boolean) => void) | undefined;
	readonly toothStateByCode?: Readonly<Record<string, string>> | undefined;
	readonly handlePrintForm043uFast?: (() => void) | undefined;
	readonly activePatient?: VisitPatientEntity | null | undefined;
	readonly activeDoctor?: VisitDoctorEntity | null | undefined;
	readonly dashboard?: VisitDashboardEntity | undefined;
	readonly patientAge?: string | number | null | undefined;
	readonly selectedToothForMenu?:
		| { code: string; label?: string | undefined; state?: string | undefined }
		| number
		| string
		| null
		| undefined;
	readonly visitNoteForm?: ClinicalSupportVisitNoteForm | null | undefined;
	readonly activeAppointment?: ClinicalSupportAppointment | VisitModalAppointmentEntity | VisitAppointmentEntity | null | undefined;
	readonly setToothState?: ((code: string, state: string) => void) | undefined;
	readonly appendToEMKField: (field: string, text: string) => void;
}

export function resolveClinicalSupportClinicTimezone(
	profile: Record<string, unknown> | undefined,
	organization: Record<string, unknown> | undefined,
	queryClient: QueryClient = denteQueryClient,
): string {
	const storeState = useAppStore.getState();
	const organizationId =
		readOptionalStringProp(profile, "organizationId") ??
		readOptionalStringProp(organization, "id") ??
		storeState.dashboard?.clinicSettings?.profile?.organizationId;
	return resolveEffectiveClinicTimezone({
		activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
			queryClient,
			storeState.activeClinicId,
			organizationId,
		),
		dashboardProfileTimezone:
			readOptionalStringProp(profile, "timezone") ??
			storeState.dashboard?.clinicSettings?.profile?.timezone ??
			null,
		draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
	});
}

export function buildCompletedStagesForWarranty(
	sourceList: unknown,
	clinicTimezone: string,
	now: Date = new Date(),
): CompletedTreatmentStage[] {
	const todayInClinicTz = formatDateIsoInTimeZone(now, clinicTimezone);
	return Array.isArray(sourceList)
		? sourceList.filter(isPlainRecord).map((s, idx: number) => {
				const title =
					readOptionalStringProp(s, "name") ||
					readOptionalStringProp(s, "title") ||
					readOptionalStringProp(s, "serviceTitle") ||
					readOptionalStringProp(s, "serviceName") ||
					"Стоматологическая услуга";
				const tooth = s.tooth ?? s.toothNumber ?? s.toothCode;
				const code = s.code ?? s.code804n ?? s.serviceCode;
				const rawDate = readOptionalStringProp(s, "date");
				return {
					stageNumber: idx + 1,
					stageTitle: title,
					serviceTitle: title,
					toothNumber: tooth !== undefined && tooth !== null ? String(tooth) : undefined,
					serviceCode804n: code !== undefined && code !== null ? String(code) : undefined,
					performedAt: rawDate || todayInClinicTz,
				};
			})
		: [];
}

export const ClinicalSupportModals: React.FC<ClinicalSupportModalsProps> = ({
	effectiveActiveModal,
	isEmergencyModalOpen,
	setIsEmergencyModalOpen,
	isVoiceDictationModalOpen,
	setIsVoiceDictationModalOpen,
	isWarrantyModalOpen,
	setIsWarrantyModalOpen,
	isDoctorShiftModalOpen,
	setIsDoctorShiftModalOpen,
	isInformedConsentModalOpen,
	setIsInformedConsentModalOpen,
	isVisitSummaryModalOpen,
	setIsVisitSummaryModalOpen,
	isPrescriptionModalOpen,
	setIsPrescriptionModalOpen,
	toothStateByCode,
	handlePrintForm043uFast,
	activePatient,
	activeDoctor,
	dashboard,
	patientAge,
	selectedToothForMenu,
	visitNoteForm,
	activeAppointment,
	setToothState,
	appendToEMKField,
}) => {
	const toRec = (val: unknown): Record<string, unknown> | undefined =>
		isPlainRecord(val) ? val : undefined;
	const dashboardRec = toRec(dashboard);
	const clinicSettingsRec = toRec(dashboardRec?.clinicSettings);
	const clinicProfileRec = toRec(clinicSettingsRec?.profile);
	const organizationRec = toRec(dashboardRec?.organization);
	const activeVisitRec = toRec(dashboardRec?.activeVisit);
	const activeApptRec = toRec(activeAppointment);
	const activePatientRec = toRec(activePatient);
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeEffectiveTimezone = useEffectiveClinicTimezone();
	const clinicTimezone = useMemo(
		() => resolveClinicalSupportClinicTimezone(clinicProfileRec, organizationRec, queryClient),
		[clinicProfileRec, organizationRec, queryClient, storeEffectiveTimezone],
	);

	return (
		<>
			{/* Emergency Rescue монтируется централизованно в ModalOrchestrator (Single-Door, Depth = 1) */}

			{/* Warranty Passport Modal (Мандаты 8e, 8k — Авто-заполнение из выполненных услуг визита и 0 ₽ переделка) */}
			{(effectiveActiveModal === "warranty_passport" || isWarrantyModalOpen) && (() => {
				const fromStore = useVisitStore.getState().completedServices || [];
				const fromAppt =
					activeApptRec?.completedServices ||
					activeApptRec?.services ||
					activeVisitRec?.completedServices ||
					[];
				const sourceList = fromStore.length > 0 ? fromStore : fromAppt;
				const completedStagesForWarranty = buildCompletedStagesForWarranty(
					sourceList,
					clinicTimezone,
				);

				const initialTeethForWarranty = Array.from(
					new Set(
						completedStagesForWarranty
							.map((st) => st.toothNumber)
							.filter((t): t is string => Boolean(t)),
					),
				);

				return (
					<WarrantyPassportModal
						key={`warranty-${activePatient?.id || "draft"}`}
						isOpen={isWarrantyModalOpen || effectiveActiveModal === "warranty_passport"}
						onClose={() => {
							setIsWarrantyModalOpen(false);
							useUiSurfaceStore.getState().closePrimaryModal("warranty_passport");
						}}
						patient={
							activePatient
								? {
										id: activePatient.id,
										fullName: activePatient.fullName?.trim() || activePatient.name?.trim() || "",
										birthDate: (typeof activePatient.birthDate === "string" ? activePatient.birthDate : undefined) || undefined,
										phone: activePatient.phone || undefined,
									}
								: null
						}
						doctorName={activeDoctor?.fullName?.trim() || activeDoctor?.name?.trim() || ""}
						doctorId={activeDoctor?.id}
						clinicName={
							readOptionalStringProp(clinicProfileRec, "brandName") ||
							readOptionalStringProp(organizationRec, "name") ||
							(isDemoShowcaseMode() ? "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»" : "Наименование клиники не указано")
						}
						initialDiagnosis={
							visitNoteForm?.diagnosis || "Z01.2 Стоматологическое обследование"
						}
						completedStages={completedStagesForWarranty}
						initialTeeth={initialTeethForWarranty}
						onRemediationCreated={(order) => {
							// 1-клик начисление гарантийной переделки со скидкой 100% (0 ₽) в текущий приём (Мандат 8e)
							try {
								useVisitStore.getState().addCompletedService({
									serviceId: order.id,
									code: "A16.07.002",
									serviceCode: "A16.07.002",
									name: `Гарантийный случай: ${order.defectTitle} (0 ₽)`,
									title: `Гарантийный случай: ${order.defectTitle} (0 ₽)`,
									price: 0,
									priceRub: 0,
									priceKopecks: 0,
									amountKopecks: 0,
									toothNumber: order.toothNumber,
									quantity: 1,
								});
							} catch (addErr) {
								clientLogger.warn("Non-blocking: could not add warranty service to visit store", addErr, { module: "ClinicalSupportModals" });
							}
							showToast(`Гарантийный случай ${order.orderNumber} (0 ₽) добавлен в визит`, "success");
						}}
						onCertificateIssued={(passport: WarrantyCertificateData) => {
							const num = passport.certificateId || "Б/Н";
							const months = passport.calculation?.adjustedWarrantyMonths ? ` (${passport.calculation.adjustedWarrantyMonths} мес.)` : "";
							const until = passport.calculation?.warrantyExpirationDate ? ` до ${passport.calculation.warrantyExpirationDate}` : "";
							appendToEMKField(
								"recommendations",
								`Оформлен гарантийный паспорт № ${num}${months}${until}.`,
							);
							showToast("Гарантийный паспорт оформлен и внесен в карту", "success");
						}}
					/>
				);
			})()}

			{/* Doctor Mobile Shift Modal */}
			{effectiveActiveModal === "doctor_mobile_shift" && (
				<DoctorMobileShiftModal
					key={activeDoctor?.id || "doctor_mobile_shift"}
					isOpen={isDoctorShiftModalOpen}
					onClose={() => {
						setIsDoctorShiftModalOpen(false);
						useUiSurfaceStore.getState().closePrimaryModal("doctor_mobile_shift");
					}}
					initialDoctorId={activeDoctor?.id || undefined}
					initialDoctorName={(activeDoctor?.fullName || activeDoctor?.name) || undefined}
				/>
			)}

			{/* Informed Consent Modal */}
			{effectiveActiveModal === "informed_consent" && (
				<InformedConsentModal
					key={`informed-consent-${activePatient?.id || "draft"}`}
					isOpen={isInformedConsentModalOpen}
					onClose={() => {
						setIsInformedConsentModalOpen(false);
						useUiSurfaceStore.getState().closePrimaryModal("informed_consent");
					}}
					patientId={activePatient?.id || undefined}
					visitId={resolveRealVisitId(dashboard, activeAppointment)}
					patient={
						activePatient
							? {
									id: activePatient.id,
									fullName: activePatient.fullName?.trim() || activePatient.name?.trim() || "",
									birthDate: (typeof activePatient.birthDate === "string" ? activePatient.birthDate : undefined) || undefined,
									phone: activePatient.phone || undefined,
									passport: readOptionalStringProp(activePatientRec, "passport") || undefined,
									snils: readOptionalStringProp(activePatientRec, "snils") || undefined,
									address: activePatient.address || undefined,
									cardNumber:
										(typeof activePatient.cardNumber === "string" ? activePatient.cardNumber : undefined) ||
										readOptionalStringProp(activePatientRec, "medCardNumber") ||
										activePatient.id,
								}
							: undefined
					}
					doctorName={(activeDoctor?.fullName || activeDoctor?.name) || undefined}
					clinicName={
						readOptionalStringProp(clinicProfileRec, "brandName") ||
						readOptionalStringProp(organizationRec, "name") ||
						(isDemoShowcaseMode() ? "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»" : "Наименование клиники не указано")
					}
					licenseNumber={
						readOptionalStringProp(clinicProfileRec, "medicalLicenseNumber") ||
						readOptionalStringProp(organizationRec, "licenseNumber") ||
						(isDemoShowcaseMode() ? "ЛО41-01137-77/00368421" : "")
					}
					diagnosisIcd={
						visitNoteForm?.diagnosis || "Z01.2 Стоматологическое обследование"
					}
					toothNumbers={
						typeof selectedToothForMenu === "number"
							? String(selectedToothForMenu)
							: undefined
					}
					isSigned={
						activeAppointment?.status === "completed" ||
						activeAppointment?.status === "signed" ||
						visitNoteForm?.status === "signed"
					}
					status={activeAppointment?.status}
					onConsentConfirmed={(payload) => {
						appendToEMKField(
							"recommendations",
							`Пациент ознакомлен и подписал ${payload.consentType} (${payload.intervention}, область: ${payload.toothOrArea || "по плану"}).`,
						);
						showToast(
							"Информированное согласие прикреплено к протоколу приёма",
							"success",
						);
					}}
				/>
			)}

			{/* Клиническая сводка приёма, детектив расходников, памятка пациенту и быстрая оплата у кресла */}
			{(effectiveActiveModal === "visit_summary" || isVisitSummaryModalOpen) && (
				<VisitSummaryModal
					key={`visit-summary-${activePatient?.id || "draft"}`}
					isOpen={true}
					onClose={() => {
						setIsVisitSummaryModalOpen?.(false);
						useUiSurfaceStore.getState().closePrimaryModal("visit_summary");
					}}
					patient={
						activePatient
							? {
									id: activePatient.id,
									fullName: activePatient.fullName?.trim() || activePatient.name?.trim() || "",
									birthDate: (typeof activePatient.birthDate === "string" ? activePatient.birthDate : undefined) || null,
									phone: activePatient.phone || null,
									cardNumber:
										(typeof activePatient.cardNumber === "string" ? activePatient.cardNumber : undefined) ||
										readOptionalStringProp(activePatientRec, "medCardNumber") ||
										null,
								}
							: null
					}
					diary={{
						anamnesis: readOptionalStringProp(toRec(visitNoteForm), "anamnesis") || "",
						statusLocalis:
							readOptionalStringProp(toRec(visitNoteForm), "objectiveStatus") ||
							readOptionalStringProp(toRec(visitNoteForm), "statusLocalis") ||
							"",
						diagnosisIcd10: readOptionalStringProp(toRec(visitNoteForm), "diagnosis") || "",
						diagnosisTooth:
							typeof selectedToothForMenu === "object" && selectedToothForMenu && "code" in selectedToothForMenu
								? selectedToothForMenu.code
								: typeof selectedToothForMenu === "string" || typeof selectedToothForMenu === "number"
									? String(selectedToothForMenu)
									: "",
						treatmentDescription:
							readOptionalStringProp(toRec(visitNoteForm), "treatmentPlan") ||
							readOptionalStringProp(toRec(visitNoteForm), "treatmentDescription") ||
							"",
						complications: readOptionalStringProp(toRec(visitNoteForm), "complications") || "",
						comorbidities: readOptionalStringProp(toRec(visitNoteForm), "comorbidities") || "",
					}}
					doctorName={(activeDoctor?.fullName || activeDoctor?.name)?.trim() || ""}
					doctorSpecialty={activeDoctor?.specialty || ""}
					clinicName={
						readOptionalStringProp(clinicProfileRec, "clinicName") ||
						readOptionalStringProp(clinicProfileRec, "brandName") ||
						readOptionalStringProp(organizationRec, "name") ||
						null
					}
					clinicAddress={
						readOptionalStringProp(clinicProfileRec, "address") ||
						readOptionalStringProp(organizationRec, "address") ||
						null
					}
					clinicPhone={
						readOptionalStringProp(clinicProfileRec, "phone") ||
						readOptionalStringProp(organizationRec, "phone") ||
						null
					}
					clinicTimezone={clinicTimezone}
					teethData={
						toothStateByCode
							? Object.entries(toothStateByCode)
									.map(([code, state]) => ({ toothNumber: Number(code), state }))
									.filter((t) => Number.isFinite(t.toothNumber) && t.toothNumber > 0)
							: []
					}
					{...(handlePrintForm043uFast ? { onPrint: handlePrintForm043uFast } : {})}
					{...(setIsPrescriptionModalOpen
						? { onOpenPrescription: () => setIsPrescriptionModalOpen(true) }
						: {})}
				/>
			)}

			{/* Рецептурный модуль (Приказы 1094н / 107-1/у и 148-1/у-88) — Мандаты 8e, 8x, 8y */}
			{(effectiveActiveModal === "prescription" || isPrescriptionModalOpen) && (
				<PrescriptionModal
					key={`prescription-${activePatient?.id || "draft"}`}
					isOpen={true}
					onClose={() => {
						setIsPrescriptionModalOpen?.(false);
						useUiSurfaceStore.getState().closePrimaryModal("prescription");
					}}
					patient={
						activePatient
							? {
									id: activePatient.id,
									fullName: activePatient.fullName?.trim() || activePatient.name?.trim() || "",
									name: activePatient.name || undefined,
									birthDate: (typeof activePatient.birthDate === "string" ? activePatient.birthDate : undefined) || undefined,
									cardNumber: (typeof activePatient.cardNumber === "string" ? activePatient.cardNumber : undefined),
									medicalCardNumber:
										readOptionalStringProp(activePatientRec, "medicalCardNumber") ||
										readOptionalStringProp(activePatientRec, "medCardNumber") ||
										undefined,
									allergies: activePatient.allergies || undefined,
									chronicDiseases: activePatient.chronicDiseases || undefined,
								}
							: undefined
					}
					patientName={(activePatient?.fullName || activePatient?.name) || undefined}
					allergies={activePatient?.allergies || undefined}
					doctorName={(activeDoctor?.fullName || activeDoctor?.name)?.trim() || ""}
					doctorSpecialty={activeDoctor?.specialty || ""}
					clinicName={
						readOptionalStringProp(clinicProfileRec, "brandName") ||
						readOptionalStringProp(organizationRec, "name") ||
						"Медицинская организация"
					}
					clinicAddress={
						readOptionalStringProp(clinicProfileRec, "address") ||
						readOptionalStringProp(organizationRec, "address") ||
						""
					}
					clinicPhone={
						readOptionalStringProp(clinicProfileRec, "phone") ||
						readOptionalStringProp(organizationRec, "phone") ||
						""
					}
					clinicOgrn={
						readOptionalStringProp(clinicProfileRec, "ogrn") ||
						readOptionalStringProp(organizationRec, "ogrn") ||
						""
					}
					diary={{
						diagnosisIcd10: visitNoteForm?.diagnosis || "",
						notes: visitNoteForm?.treatmentDescription || visitNoteForm?.diary || "",
						anamnesisVitae: visitNoteForm?.anamnesis || "",
					}}
					onInsertToDiary={(prescriptionText) => {
						appendToEMKField("recommendations", prescriptionText);
						showToast("Назначение рецепта добавлено в рекомендации приёма", "success");
					}}
				/>
			)}
		</>
	);
};
