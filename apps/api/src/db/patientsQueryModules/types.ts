import type { Patient } from "@dental/shared";

export interface PatientKeysetCursor {
	createdAt: Date | string;
	id: string;
}

export interface PatientUpdatedAtCursor {
	updatedAt: Date | string;
	id: string;
}

export interface GetPatientsOptions {
	includeMerged?: boolean | undefined;
	search?: string | undefined;
	limit?: number | undefined;
	cursor?: PatientKeysetCursor | undefined;
	updatedAtCursor?: PatientUpdatedAtCursor | undefined;
	sortBy?: "createdAt" | "updatedAt" | undefined;
	/**
	 * S57/Q4: явный отказ от защитного лимита чтения картотеки.
	 * Только для потоков, которым нужен ПОЛНЫЙ список (экспорт картотеки,
	 * сверка дублей по всей организации) — каждый такой вызов виден в коде.
	 * По умолчанию (undefined/false) getPatientsFromDb отдаёт не больше
	 * DEFAULT_PATIENTS_READ_LIMIT строк; всё остальное — keyset-пагинация
	 * через `cursor`.
	 */
	unbounded?: boolean | undefined;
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
