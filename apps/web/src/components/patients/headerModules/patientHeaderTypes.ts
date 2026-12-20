/**
 * DENTE CRM — Patient Header Types & Utilities
 * (DOMAIN: macOS/iOS Clinical HIG, Patient Profile Header)
 */

import type { Patient } from "@dental/shared";
import { formatBirthDate } from "../../../utils/formatters";

export interface PatientHeaderAppointment {
	startsAt?: string | null | undefined;
	status?: string | null | undefined;
}

export interface PatientHeaderRecord {
	id: string;
	fullName: string;
	phone?: string | null | undefined;
	birthDate?: string | null | undefined;
	birthDateIso?: string | null | undefined;
	gender?: "other" | "male" | "female" | null | undefined;
	status?: "active" | "archived" | undefined;
	notes?: string | null | undefined;
	organizationId?: string | undefined;
	balanceRub?: number | undefined;
	balanceKopecks?: number | bigint | undefined;
	hasSignedContract?: boolean | undefined;
	contractStatus?: "issued" | "draft" | "none" | string | undefined;
	hasSignedConsent?: boolean | undefined;
	consentStatus?: "issued" | "draft" | "none" | string | undefined;
	cardNumber?: string | number | undefined;
	medicalCardNumber?: string | number | undefined;
	allergies?: string | string[] | null | undefined;
	anamnesis?: {
		allergies?: string | string[] | null | undefined;
		clinicalSafetyProfile?: Record<string, unknown> | null | undefined;
	} | null | undefined;
	[key: string]: unknown;
}

export interface PatientHeaderCardProps {
	patientId?: string | null | undefined;
	patient?: PatientHeaderRecord | Patient | null | undefined;
	onEditPatient?: (() => void) | undefined;
	onOpenAnamnesis?: (() => void) | undefined;
	className?: string | undefined;
}

export interface SomaticFlagItem {
	id: string;
	titleRu?: string | undefined;
	shortBadge?: string | undefined;
	description?: string | undefined;
	category?: string | undefined;
}

export interface PatientHeaderQuickActionsProps {
	resolvedPatient: PatientHeaderRecord | Patient;
	fullName: string;
	phone: string;
	clinicLegalName?: string | undefined;
	onOpenAnamnesis?: (() => void) | undefined;
	onEditPatient?: (() => void) | undefined;
	onOpenFamilyWallet: () => void;
	isActiveVisit: boolean;
	nextAppointment?: PatientHeaderAppointment | null | undefined;
}

export function formatPatientBirthAndAge(
	birthDateIso?: string | null,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): string {
	if (!birthDateIso) return "";
	const formatted = formatBirthDate(
		birthDateIso,
		true,
		clinicTimezone,
		referenceDate,
	);
	return formatted === "—" ? "" : formatted;
}
