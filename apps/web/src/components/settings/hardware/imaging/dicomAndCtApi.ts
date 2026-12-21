import {
	generateUuidV7,
	type DicomAeRouteDto,
	type DicomAeRouteUpsertInput,
	type DicomAutoBindPolicy,
	type DicomCharsetProfile,
	type ExternalCtImportResult,
	type ExternalCtScanResult,
} from "@dental/shared";
import { z } from "zod";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders";

export interface WorkstationOption {
	readonly id: string;
	readonly displayName: string;
	readonly platform: string;
	readonly nodeRole: string;
}

export interface DicomServerStatusSummary {
	readonly isRunning: boolean;
	readonly port: number;
	readonly calledAeTitle: string;
	readonly receivedStudiesCount: number;
}

export interface PatientSelectOption {
	readonly id: string;
	readonly fullName: string;
	readonly birthDate: string | null;
}

const dicomAeRouteSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	clinicId: z.string().nullable(),
	defaultWorkstationId: z.string().nullable(),
	calledAeTitle: z.string(),
	callingAeTitle: z.string().nullable(),
	displayLabel: z.string(),
	charsetProfile: z.enum(["utf8", "cyrillic_iso", "latin_translit"]),
	modalityOverride: z.string().nullable(),
	autoBindPolicy: z.enum([
		"patient_id_only",
		"patient_id_then_name_dob",
		"unassigned_inbox",
	]),
	isActive: z.boolean(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

const aeRoutesListSchema = z.object({
	routes: z.array(dicomAeRouteSchema),
});

const workstationsListSchema = z.object({
	workstations: z.array(
		z.object({
			id: z.string(),
			displayName: z.string(),
			platform: z.string(),
			nodeRole: z.string().optional().default("client_workstation"),
		}),
	),
});

const externalCtDetectedSeriesSchema = z.object({
	studyInstanceUid: z.string(),
	seriesInstanceUid: z.string(),
	modality: z.string(),
	dicomPatientName: z.string().nullable(),
	dicomPatientId: z.string().nullable(),
	dicomBirthDate: z.string().nullable(),
	studyDate: z.string().nullable(),
	seriesDescription: z.string().nullable(),
	voxelSpacing: z.string().nullable(),
	fileCount: z.number(),
	totalBytes: z.number(),
	sampleFilePath: z.string(),
	filePaths: z.array(z.string()),
});

const externalCtPatientCandidateSchema = z.object({
	patientId: z.string(),
	fullName: z.string(),
	birthDate: z.string().nullable(),
	confidence: z.number(),
	matchReason: z.string(),
});

const externalCtScanResultSchema = z.object({
	rootPath: z.string(),
	hasDicomDir: z.boolean(),
	detectedSeries: z.array(externalCtDetectedSeriesSchema),
	skippedExecutableFilesCount: z.number(),
	skippedSymlinkCount: z.number(),
	skippedArchiveEntriesCount: z.number(),
	patientMismatchWarning: z.string().nullable(),
	candidatePatients: z.array(externalCtPatientCandidateSchema),
});

const externalCtImportResultSchema = z.object({
	studyId: z.string(),
	studyInstanceUid: z.string(),
	seriesInstanceUid: z.string(),
	importedInstancesCount: z.number(),
	skippedExecutableFilesCount: z.number(),
	patientId: z.string().nullable(),
	bindingStatus: z.enum(["auto_bound", "pending_review", "ambiguous", "unassigned"]),
	previewThumbPath: z.string().nullable(),
	previewViewPath: z.string().nullable(),
});

export async function fetchDicomAeRoutes(
	fetchImpl: typeof fetch = fetch,
): Promise<readonly DicomAeRouteDto[]> {
	const res = await fetchImpl("/api/radiology/dicom/ae-routes", {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось загрузить маршруты приёма снимков"),
		);
	}
	const raw: unknown = await res.json();
	const parsed = aeRoutesListSchema.safeParse(unwrapApiEnvelope(raw));
	if (!parsed.success) {
		throw new Error("Некорректный формат ответа маршрутов приёма снимков");
	}
	return parsed.data.routes;
}

export async function saveDicomAeRoutes(
	routes: readonly DicomAeRouteUpsertInput[],
	fetchImpl: typeof fetch = fetch,
): Promise<readonly DicomAeRouteDto[]> {
	const res = await fetchImpl("/api/radiology/dicom/ae-routes", {
		method: "PUT",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ routes }),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось сохранить маршруты приёма снимков"),
		);
	}
	const raw: unknown = await res.json();
	const parsed = aeRoutesListSchema.safeParse(unwrapApiEnvelope(raw));
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера после сохранения маршрутов");
	}
	return parsed.data.routes;
}

export async function fetchWorkstationOptions(
	fetchImpl: typeof fetch = fetch,
): Promise<readonly WorkstationOption[]> {
	const res = await fetchImpl("/api/settings/v2/workstations", {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось загрузить список рабочих станций"),
		);
	}
	const raw: unknown = await res.json();
	const parsed = workstationsListSchema.safeParse(unwrapApiEnvelope(raw));
	if (!parsed.success) {
		return [];
	}
	return parsed.data.workstations;
}

export async function fetchDicomServerStatus(
	fetchImpl: typeof fetch = fetch,
): Promise<DicomServerStatusSummary | null> {
	const res = await fetchImpl("/api/radiology/dicom/server/status", {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		return null;
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped) || !isPlainRecord(unwrapped.scpServer)) {
		return null;
	}
	const scp = unwrapped.scpServer;
	return {
		isRunning: Boolean(scp.isRunning),
		port: typeof scp.port === "number" && Number.isFinite(scp.port) ? scp.port : 11112,
		calledAeTitle:
			typeof scp.calledAeTitle === "string" && scp.calledAeTitle
				? scp.calledAeTitle
				: "DENTE_PACS",
		receivedStudiesCount:
			typeof scp.receivedStudiesCount === "number" ? scp.receivedStudiesCount : 0,
	};
}

export async function scanExternalCtDirectory(
	input: { readonly rootPath: string; readonly patientId?: string | undefined },
	fetchImpl: typeof fetch = fetch,
): Promise<ExternalCtScanResult> {
	const res = await fetchImpl("/api/radiology/external-media/scan", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			rootPath: input.rootPath.trim(),
			...(input.patientId ? { patientId: input.patientId } : {}),
		}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось просканировать носитель с КТ"),
		);
	}
	const raw: unknown = await res.json();
	const parsed = externalCtScanResultSchema.safeParse(unwrapApiEnvelope(raw));
	if (!parsed.success) {
		throw new Error("Некорректный формат ответа сканера носителя КТ");
	}
	return parsed.data;
}

export interface ExternalCtImportError extends Error {
	readonly statusCode?: number;
	readonly candidates?: ExternalCtScanResult["candidatePatients"];
}

export async function importExternalCtSeries(
	input: {
		readonly rootPath: string;
		readonly seriesInstanceUid?: string | undefined;
		readonly patientId?: string | undefined;
		readonly confirmMismatch?: boolean | undefined;
	},
	fetchImpl: typeof fetch = fetch,
): Promise<ExternalCtImportResult> {
	const res = await fetchImpl("/api/radiology/external-media/import", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			rootPath: input.rootPath.trim(),
			...(input.seriesInstanceUid ? { seriesInstanceUid: input.seriesInstanceUid } : {}),
			...(input.patientId ? { patientId: input.patientId } : {}),
			...(input.confirmMismatch !== undefined ? { confirmMismatch: input.confirmMismatch } : {}),
		}),
	});
	if (!res.ok) {
		let message = "Не удалось импортировать КТ-исследование";
		let candidates: ExternalCtScanResult["candidatePatients"] = [];
		try {
			const errJson: unknown = await res.json();
			if (isPlainRecord(errJson)) {
				if (typeof errJson.message === "string" && errJson.message) {
					message = errJson.message;
				}
				if (Array.isArray(errJson.candidates)) {
					candidates = errJson.candidates.filter(
						(c): c is ExternalCtScanResult["candidatePatients"][number] =>
							externalCtPatientCandidateSchema.safeParse(c).success,
					);
				}
			}
		} catch {
			message = await readApiErrorMessage(res, message);
		}
		const err: ExternalCtImportError = Object.assign(new Error(message), {
			statusCode: res.status,
			candidates,
		});
		throw err;
	}
	const raw: unknown = await res.json();
	const parsed = externalCtImportResultSchema.safeParse(unwrapApiEnvelope(raw));
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера после импорта исследования");
	}
	return parsed.data;
}

export async function fetchClinicPatientsForCtBind(
	fetchImpl: typeof fetch = fetch,
): Promise<readonly PatientSelectOption[]> {
	const res = await fetchImpl("/api/patients?limit=30", {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		return [];
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const list = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.patients)
			? unwrapped.patients
			: [];
	const out: PatientSelectOption[] = [];
	for (const row of list) {
		if (!isPlainRecord(row) || typeof row.id !== "string") continue;
		const fullName =
			typeof row.fullName === "string" && row.fullName.trim()
				? row.fullName.trim()
				: "Пациент";
		const birthDate = typeof row.birthDate === "string" ? row.birthDate : null;
		out.push({ id: row.id, fullName, birthDate });
	}
	return out;
}

export const CHARSET_LABELS: Readonly<Record<DicomCharsetProfile, string>> = {
	utf8: "Юникод (современные аппараты)",
	cyrillic_iso: "Кириллица ISO (российские/европейские)",
	latin_translit: "Латинская транслитерация (старые аппараты)",
};

export const AUTOBIND_LABELS: Readonly<Record<DicomAutoBindPolicy, string>> = {
	patient_id_then_name_dob: "По номеру карты, ФИО и дате рождения",
	patient_id_only: "Только по номеру карты",
	unassigned_inbox: "Во входящие снимки без привязки",
};
