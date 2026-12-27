import type { Patient } from "@dental/shared";

export interface PatientKeysetCursor {
	createdAt: Date | string;
	tsIsoUs?: string | undefined;
	id: string;
}

export interface PatientUpdatedAtCursor {
	updatedAt: Date | string;
	tsIsoUs?: string | undefined;
	id: string;
}

export interface PatientCursorTimestampsUs {
	readonly createdAtUs: string;
	readonly updatedAtUs: string;
}

export interface PatientsKeysetPage {
	readonly patients: Patient[];
	readonly cursorsById: Map<string, PatientCursorTimestampsUs>;
}

export interface GetPatientsOptions {
	includeMerged?: boolean | undefined;
	includeArchived?: boolean | undefined;
	search?: string | undefined;
	limit?: number | undefined;
	cursor?: PatientKeysetCursor | undefined;
	updatedAtCursor?: PatientUpdatedAtCursor | undefined;
	sortBy?: "createdAt" | "updatedAt" | undefined;
}

export interface PatientConsentRecordInput {
	templateKey?: string | undefined;
	code?: string | undefined;
	title?: string | undefined;
	fullTextContent?: string | undefined;
	patientName?: string | undefined;
	birthDate?: string | undefined;
	passport?: string | undefined;
	doctorName?: string | undefined;
	clinicName?: string | undefined;
	diagnosisIcd?: string | undefined;
	toothNumbers?: string | undefined;
	signatureSvg: string;
	signaturePngBase64?: string | undefined;
	vectorData?: unknown;
	integrityHash: string;
	signedAt?: string | undefined;
	verificationMethod?: string | undefined;
	smsOtpCode?: string | null | undefined;
	attachedToForm043u?: boolean | undefined;
	visitId?: string | null | undefined;
}

export type CreatePatientSafeResult<TDup = unknown> =
	| { type: "duplicate"; duplicate: TDup }
	| { type: "success"; patient: Patient };
