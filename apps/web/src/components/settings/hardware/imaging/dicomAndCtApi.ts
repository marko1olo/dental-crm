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
import { searchPatientsList } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";

export interface WorkstationOption {
	readonly id: string;
	readonly displayName: string;
	readonly platform: string;
	readonly nodeRole: string;
}

export interface DicomBridgeStatusSummary {
	readonly isWatching: boolean;
	readonly watchedDirectory: string | null;
	readonly totalFilesDetected: number;
	readonly totalFilesIngested: number;
}

export interface DicomServerStatusSummary {
	readonly isRunning: boolean;
	readonly port: number;
	readonly calledAeTitle: string;
	readonly receivedStudiesCount: number;
	readonly bridge?: DicomBridgeStatusSummary | undefined;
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

function parseScpServerSummary(raw: unknown): DicomServerStatusSummary | null {
	if (!isPlainRecord(raw)) return null;
	return {
		isRunning: Boolean(raw.isRunning),
		port: typeof raw.port === "number" && Number.isFinite(raw.port) ? raw.port : 11112,
		calledAeTitle:
			typeof raw.calledAeTitle === "string" && raw.calledAeTitle
				? raw.calledAeTitle
				: "DENTE_PACS",
		receivedStudiesCount:
			typeof raw.receivedStudiesCount === "number" ? raw.receivedStudiesCount : 0,
	};
}

function parseBridgeSummary(raw: unknown): DicomBridgeStatusSummary | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		isWatching: Boolean(raw.isWatching),
		watchedDirectory: typeof raw.watchedDirectory === "string" ? raw.watchedDirectory : null,
		totalFilesDetected:
			typeof raw.totalFilesDetected === "number" && Number.isFinite(raw.totalFilesDetected)
				? raw.totalFilesDetected
				: 0,
		totalFilesIngested:
			typeof raw.totalFilesIngested === "number" && Number.isFinite(raw.totalFilesIngested)
				? raw.totalFilesIngested
				: 0,
	};
}

export async function fetchDicomServerStatus(
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<DicomServerStatusSummary | null> {
	const res = await fetchImpl("/api/radiology/dicom/server/status", {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		clientLogger.warn("[dicomAndCtApi] Failed to fetch DICOM receiver status", {
			status: res.status,
		});
		return null;
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped) || !isPlainRecord(unwrapped.scpServer)) {
		return null;
	}
	const scp = parseScpServerSummary(unwrapped.scpServer);
	if (!scp) return null;
	const bridge = parseBridgeSummary(unwrapped.vatechBridge);
	return bridge ? { ...scp, bridge } : scp;
}

export async function startDicomServer(
	input: { readonly port?: number | undefined } = {},
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<DicomServerStatusSummary> {
	const res = await fetchImpl("/api/radiology/dicom/server/start", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify(input.port !== undefined ? { port: input.port } : {}),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось запустить сетевой приёмник снимков"),
		);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = isPlainRecord(unwrapped) ? parseScpServerSummary(unwrapped.status) : null;
	if (!parsed) {
		throw new Error("Некорректный ответ сервера после запуска приёмника снимков");
	}
	return parsed;
}

export async function stopDicomServer(
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<DicomServerStatusSummary> {
	const res = await fetchImpl("/api/radiology/dicom/server/stop", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({}),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось остановить сетевой приёмник снимков"),
		);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = isPlainRecord(unwrapped) ? parseScpServerSummary(unwrapped.status) : null;
	if (!parsed) {
		throw new Error("Некорректный ответ сервера после остановки приёмника снимков");
	}
	return parsed;
}

export async function startHotFolderBridge(
	input: { readonly watchDirectory?: string | undefined } = {},
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<DicomBridgeStatusSummary> {
	const trimmedDir = input.watchDirectory?.trim();
	const res = await fetchImpl("/api/radiology/dicom/bridge/start", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify(trimmedDir ? { watchDirectory: trimmedDir } : {}),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось запустить наблюдение за папкой снимков"),
		);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = isPlainRecord(unwrapped) ? parseBridgeSummary(unwrapped.status) : undefined;
	if (!parsed) {
		throw new Error("Некорректный ответ сервера после запуска наблюдения за папкой");
	}
	return parsed;
}

export async function stopHotFolderBridge(
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<DicomBridgeStatusSummary> {
	const res = await fetchImpl("/api/radiology/dicom/bridge/stop", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({}),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось остановить наблюдение за папкой снимков"),
		);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = isPlainRecord(unwrapped) ? parseBridgeSummary(unwrapped.status) : undefined;
	if (!parsed) {
		throw new Error("Некорректный ответ сервера после остановки наблюдения за папкой");
	}
	return parsed;
}

export async function scanHotFolderBridgeNow(
	input: { readonly directoryPath?: string | undefined } = {},
	fetchImpl: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<{
	readonly scannedCount: number;
	readonly message?: string | undefined;
	readonly status?: DicomBridgeStatusSummary | undefined;
}> {
	const trimmedDir = input.directoryPath?.trim();
	const res = await fetchImpl("/api/radiology/dicom/bridge/scan-now", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify(trimmedDir ? { directoryPath: trimmedDir } : {}),
		...(signal !== undefined ? { signal } : {}),
	});
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось проверить папку снимков"),
		);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const rec = isPlainRecord(unwrapped) ? unwrapped : {};
	return {
		scannedCount:
			typeof rec.scannedCount === "number" && Number.isFinite(rec.scannedCount)
				? rec.scannedCount
				: 0,
		message: typeof rec.message === "string" ? rec.message : undefined,
		status: parseBridgeSummary(rec.status),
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
		} catch (parseErr: unknown) {
			clientLogger.warn("[dicomAndCtApi] Failed to parse 4xx/5xx error JSON", parseErr, {
				status: res.status,
			});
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
	fetchImpl?: typeof fetch,
): Promise<readonly PatientSelectOption[]> {
	if (!fetchImpl || fetchImpl === fetch) {
		const candidates = await searchPatientsList("", 30);
		return candidates.map((row) => ({
			id: row.id,
			fullName: row.fullName.trim() || "Пациент",
			birthDate: null,
		}));
	}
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
