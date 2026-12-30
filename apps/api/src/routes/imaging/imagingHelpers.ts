import { setImmediate as yieldImmediate } from "node:timers/promises";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import {
	combineAbortSignals,
	createResponseCloseAbortScope,
} from "../../lib/outboundCircuitBreaker.js";
import {
	requireVerifiedPrincipal,
	type VerifiedPrincipal,
} from "../../security/unifiedAuthPerimeter.js";
import { getRequestIdentity, requireOrganizationId } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

export interface StudiesReadContext {
	principal: VerifiedPrincipal | null;
	organizationId: string;
	runReadTx: TenantTxRunner;
	runWriteTx?: TenantTxRunner | undefined;
	request: FastifyRequest;
	reply: FastifyReply;
}

export interface StudiesWriteContext {
	principal: VerifiedPrincipal | null;
	organizationId: string;
	runReadTx: TenantTxRunner;
	runWriteTx: TenantTxRunner;
	request: FastifyRequest;
	reply: FastifyReply;
}

export interface StudiesQueryContext {
	tx: TenantDb;
	principal: VerifiedPrincipal | null;
	organizationId: string;
	request: FastifyRequest;
	reply: FastifyReply;
}

export interface StudiesMutationContext {
	tx: TenantDb;
	principal: VerifiedPrincipal | null;
	organizationId: string;
	request: FastifyRequest;
	reply: FastifyReply;
}

export function extractRouteIdParam(params: unknown, key = "id"): string {
	if (typeof params !== "object" || params === null) return "";
	const val = Reflect.get(params, key);
	return typeof val === "string" ? val : "";
}

export function getImagingOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
): string | null {
	return requireOrganizationId(request, reply);
}

export type ImagingPayloadSchema<T> = {
	safeParse: (
		value: unknown,
	) => { success: true; data: T } | { success: false; error?: unknown };
};

export function parseImagingPayload<T>(
	schema: ImagingPayloadSchema<T>,
	value: unknown,
	message: string,
) {
	const parsed = schema.safeParse(value);
	if (parsed.success) return { ok: true as const, data: parsed.data };
	return {
		ok: false as const,
		response: {
			error: "ImagingValidationError",
			message,
		},
	};
}

export async function requireDicomWebSettingsAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		{ anyOf: ["clinical.read", "settings.read", "workstation.read"] },
		{
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
			allowAdminSecretBypass: false,
			permissionDeniedCode: "PermissionDenied",
			permissionDeniedPermission: "settings.read",
			permissionDeniedMessage:
				"Недостаточно прав для проверки архива снимков.",
		},
	);
	return principal !== null;
}

export type ApiDicomScanOptions = {
	signal?: AbortSignal;
};

export type ApiDicomFolderTraversalLimits = {
	maxFolders?: number;
	maxEntriesPerFolder?: number;
};

export type ApiDicomScanYieldState = {
	units: number;
	lastYieldAtMs: number;
};

export const apiDicomScanYieldEveryUnits = 64;
export const apiDicomScanYieldEveryMs = 20;
export const apiDicomDefaultMaxFolders = 900;
export const apiDicomDefaultMaxEntriesPerFolder = 2000;
export const apiDicomScanAbortErrorName = "AbortError";
export const apiDicomScanAbortMessage =
	"Сканирование локальных снимков остановлено: клиент закрыл запрос или отменил действие.";

export function createApiDicomScanYieldState(): ApiDicomScanYieldState {
	return { units: 0, lastYieldAtMs: Date.now() };
}

export interface ImagingRequestAbortScope {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

export function createImagingRequestAbortScope(
	request: FastifyRequest,
	reply?: FastifyReply | undefined,
): ImagingRequestAbortScope {
	const replyRaw = reply?.raw;
	if (
		replyRaw &&
		typeof replyRaw.once === "function" &&
		typeof replyRaw.removeListener === "function"
	) {
		return createResponseCloseAbortScope(replyRaw);
	}
	const controller = new AbortController();
	const onClose = (): void => {
		if (
			request.raw.destroyed ||
			request.raw.errored ||
			!request.raw.readableEnded
		) {
			controller.abort();
		}
	};
	request.raw.once("close", onClose);
	let cleaned = false;
	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		request.raw.removeListener("close", onClose);
	};
	return { signal: controller.signal, cleanup };
}

export function createImagingRequestAbortSignal(
	request: FastifyRequest,
	reply?: FastifyReply | undefined,
): AbortSignal {
	return createImagingRequestAbortScope(request, reply).signal;
}

export function throwIfApiDicomScanAborted(signal?: AbortSignal) {
	if (!signal?.aborted) return;
	const error = new Error(apiDicomScanAbortMessage);
	error.name = apiDicomScanAbortErrorName;
	throw error;
}

export function isApiDicomScanAbortError(error: unknown) {
	if (error instanceof Error && error.name === apiDicomScanAbortErrorName)
		return true;
	if (error instanceof DOMException && error.name === "TimeoutError")
		return true;
	return false;
}

export async function maybeYieldApiDicomScan(
	state: ApiDicomScanYieldState,
	signal?: AbortSignal,
) {
	throwIfApiDicomScanAborted(signal);
	state.units += 1;
	const now = Date.now();
	if (
		state.units % apiDicomScanYieldEveryUnits !== 0 &&
		now - state.lastYieldAtMs < apiDicomScanYieldEveryMs
	)
		return;
	state.lastYieldAtMs = now;
	await yieldImmediate(undefined, { signal });
	throwIfApiDicomScanAborted(signal);
}

export function sendImagingScanCancelled(reply: FastifyReply) {
	return reply.code(499).send({
		error: "ImagingScanCancelled",
		message:
			"Сканирование локальных снимков остановлено. Повторите действие с более узкой папкой или меньшим лимитом.",
	});
}

export async function runAbortableImagingScan<T>(
	request: FastifyRequest,
	reply: FastifyReply,
	operation: (options: ApiDicomScanOptions) => Promise<T>,
) {
	const requestAbort = createImagingRequestAbortScope(request, reply);
	const { signal, cleanup: cleanupAbort } = combineAbortSignals(300_000, requestAbort.signal);

	try {
		return await operation({ signal });
	} catch (error) {
		if (isApiDicomScanAbortError(error)) return sendImagingScanCancelled(reply);
		throw error;
	} finally {
		cleanupAbort();
		requestAbort.cleanup();
	}
}

export const imagingStudyNotFoundError = "ImagingStudyNotFound" as const;
export const imagingStudyScopeError = "ImagingStudyScopeError" as const;

export function sendImagingStudyNotFound(reply: FastifyReply) {
	return reply.code(404).send({
		error: imagingStudyNotFoundError,
		message: "Снимок не найден.",
	});
}

export function ensureClinicalImagingAccess(
	principal: VerifiedPrincipal | null | undefined,
	request: FastifyRequest,
	reply: FastifyReply,
	areaLabel = "снимкам и исследованиям",
): boolean {
	const identity = getRequestIdentity(request);
	const staffRole = principal?.role ?? identity.role ?? request.user?.role ?? null;
	const userId = principal?.userId ?? identity.userId ?? null;
	if (staffRole === null && userId === null) {
		return true;
	}
	const clinicalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? identity.clinicalRole ?? null,
		canSignMedicalRecords:
			principal?.canSignMedicalRecords ?? identity.canSignMedicalRecords ?? false,
		specialties: identity.specialties ?? null,
		isMedicalWorker: principal?.isMedicalWorker ?? identity.isMedicalWorker,
	});
	if (!clinicalAccess.hasClinicalAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.imaging.read",
			role: staffRole,
			message: `Отказ в доступе к ${areaLabel}: ${clinicalAccess.reason}`,
		});
		return false;
	}
	return true;
}

export function inferMimeTypeFromStoragePath(
	storagePath: string | null | undefined,
	fallbackMimeType = "image/jpeg",
): string {
	if (!storagePath) return fallbackMimeType;
	const lower = storagePath.trim().toLowerCase();
	if (lower.endsWith(".dcm") || lower.endsWith(".dicom") || lower.endsWith(".ima")) {
		return "application/dicom";
	}
	if (lower.endsWith(".png")) return "image/png";
	if (lower.endsWith(".webp")) return "image/webp";
	if (lower.endsWith(".gif")) return "image/gif";
	if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "image/tiff";
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
	return fallbackMimeType;
}

export function sendImagingStudyScopeError(
	reply: FastifyReply,
	statusCode: 404 | 409,
	message: string,
) {
	return reply.code(statusCode).send({
		error: imagingStudyScopeError,
		message,
	});
}
