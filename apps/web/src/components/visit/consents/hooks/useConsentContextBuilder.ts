import { useContext, useMemo } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { formatClinicDate } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../../lib/queryClient";
import { useAppStore } from "../../../../store/appStore";
import { isPlainRecord, readOptionalStringProp } from "../../../../utils/typeGuards";
import { type ConsentTemplateKey, type ConsentSubstitutionContext } from "../../../consents/consentTemplates";
import { detectConsentScopeMismatch, sanitizeConsentContext, type ConsentScopeMismatchResult } from "../../../consents/consentSummaryHelper";
import { detectRequiredVisitConsents } from "../../../consents/consentSsotEngine";
import type {
	VisitConsentsTabPatient,
	VisitConsentsTabDoctor,
	VisitConsentsTabNoteForm,
	VisitConsentsTabDashboard,
	ConsentRecordState,
} from "../visitConsentTypes";

interface UseConsentContextBuilderParams {
	activePatient?: VisitConsentsTabPatient | null | undefined;
	activeDoctor?: VisitConsentsTabDoctor | null | undefined;
	dashboard?: VisitConsentsTabDashboard | null | undefined;
	visitNoteForm?: VisitConsentsTabNoteForm | null | undefined;
	selectedToothForMenu?: number | string | { code?: string | undefined; [key: string]: unknown } | null | undefined;
	consentRecords: Record<string, ConsentRecordState>;
	isVisitClosed: boolean;
}

export function useConsentContextBuilder({
	activePatient, activeDoctor, dashboard, visitNoteForm,
	selectedToothForMenu, consentRecords, isVisitClosed,
}: UseConsentContextBuilderParams) {
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeEffectiveTimezone = useEffectiveClinicTimezone();
	const propDashboardTz =
		dashboard?.clinicSettings?.profile?.timezone ??
		dashboard?.organization?.timezone;
	const propOrgId = isPlainRecord(dashboard?.clinicSettings?.profile)
		? readOptionalStringProp(dashboard.clinicSettings.profile, "organizationId")
		: isPlainRecord(dashboard?.organization)
			? readOptionalStringProp(dashboard.organization, "id")
			: undefined;

	const substitutionContext = useMemo<ConsentSubstitutionContext>(() => {
		const docName =
			activeDoctor?.fullName?.trim() || activeDoctor?.name?.trim() || "";
		const clinicBrand =
			dashboard?.clinicSettings?.profile?.brandName?.trim() ||
			dashboard?.clinicSettings?.profile?.clinicName?.trim() ||
			dashboard?.organization?.name?.trim() ||
			"";
		const clinicLegal =
			dashboard?.clinicSettings?.profile?.legalEntityName?.trim() || clinicBrand;
		const storeState = useAppStore.getState();
		const clinicTimeZone = propDashboardTz
			? resolveEffectiveClinicTimezone({
					activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
						queryClient,
						storeState.activeClinicId,
						propOrgId ?? storeState.dashboard?.clinicSettings?.profile?.organizationId,
					),
					dashboardProfileTimezone: propDashboardTz,
					draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
				})
			: storeEffectiveTimezone;
		const toothLabel =
			typeof selectedToothForMenu === "number" || typeof selectedToothForMenu === "string"
				? String(selectedToothForMenu)
				: (selectedToothForMenu && typeof selectedToothForMenu === "object" && "code" in selectedToothForMenu && typeof selectedToothForMenu.code === "string" ? selectedToothForMenu.code : "По клиническому плану");

		return sanitizeConsentContext({
			patientName: activePatient?.fullName?.trim() || activePatient?.name?.trim() || "",
			birthDate: activePatient?.birthDate || "—",
			passport: activePatient?.passport || activePatient?.documentNumber || "—",
			doctorName: docName,
			clinicName: clinicBrand,
			clinicLegalName: clinicLegal,
			clinicAddress: dashboard?.clinicSettings?.profile?.address || (isDemoShowcaseMode() ? "г. Москва, ул. Большая Стоматологическая, д. 12" : "«________________________________________»"),
			clinicOgrn: dashboard?.clinicSettings?.profile?.ogrn || (isDemoShowcaseMode() ? "1217700123456" : "«________________»"),
			licenseNumber: dashboard?.clinicSettings?.profile?.medicalLicenseNumber?.trim() || "",
			diagnosisIcd: visitNoteForm?.diagnosis || (isDemoShowcaseMode() ? "Z01.2 Стоматологическое обследование" : "________________________________________"),
			toothNumbers: toothLabel,
			date: formatClinicDate(new Date(), {
				timeZone: clinicTimeZone,
				dateFormatStyle: "dmy_dot",
			}),
			snils: activePatient?.snils || null,
			phone: activePatient?.phone || null,
		});
	}, [
		activePatient,
		activeDoctor,
		dashboard,
		visitNoteForm?.diagnosis,
		selectedToothForMenu,
		propDashboardTz,
		propOrgId,
		queryClient,
		storeEffectiveTimezone,
	]);

	const requiredFlags = useMemo<Partial<Record<ConsentTemplateKey, boolean>>>(() => {
		const textContext = `${visitNoteForm?.diagnosis || ""} ${visitNoteForm?.treatmentPlan || ""} ${visitNoteForm?.complaint || ""} ${visitNoteForm?.anamnesis || ""}`.toLowerCase();
		const ssotFlags = detectRequiredVisitConsents({
			textContext, isVisitClosed, hasInspectionSigned: Boolean(consentRecords.CONSENT_INSPECTION_1051N?.isSigned),
		});
		return {
			CONSENT_INSPECTION_1051N: false, CONSENT_ANESTHESIA: false, CONSENT_THERAPY: false,
			CONSENT_SURGERY_IMPLANT: false, CONSENT_ORTHOPEDICS: false,
			CONSENT_PERSONAL_DATA: !consentRecords.CONSENT_PERSONAL_DATA?.isSigned,
			CONSENT_ORTHODONTICS: false, CONSENT_HYGIENE_BLEACHING: false, CONSENT_PEDIATRIC: false,
			...ssotFlags,
		};
	}, [visitNoteForm, consentRecords, isVisitClosed]);

	const signedConsentKeys = useMemo<ConsentTemplateKey[]>(() => {
		return Object.entries(consentRecords).filter(([_, rec]) => rec.isSigned).map(([k]) => k as ConsentTemplateKey);
	}, [consentRecords]);

	const consentScopeMismatch = useMemo<ConsentScopeMismatchResult>(() => {
		const combinedClinicalText = [
			visitNoteForm?.treatmentPlan || "",
			visitNoteForm?.diagnosis || "",
			visitNoteForm?.complaint || "",
			visitNoteForm?.anamnesis || "",
			visitNoteForm?.objectiveStatus || "",
		].filter(Boolean).join(" ");

		return detectConsentScopeMismatch({
			signedConsentKeys,
			...(combinedClinicalText ? { treatmentPlanText: combinedClinicalText } : {}),
			additionalProcedures: selectedToothForMenu
				? [typeof selectedToothForMenu === "number" || typeof selectedToothForMenu === "string" ? String(selectedToothForMenu) : (typeof selectedToothForMenu === "object" && "code" in selectedToothForMenu && typeof selectedToothForMenu.code === "string" ? selectedToothForMenu.code : "")]
				: [],
		});
	}, [signedConsentKeys, visitNoteForm, selectedToothForMenu]);

	return { substitutionContext, requiredFlags, signedConsentKeys, consentScopeMismatch };
}
