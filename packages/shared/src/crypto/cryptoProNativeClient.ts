/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CRYPTOPRO NATIVE FASTIFY CLI BRIDGE CLIENT (ГОСТ Р 34.10-2012 / УКЭП)
 * Transparent client for the backend Fastify native CLI bridge (/api/cryptopro/native/*)
 * Interacts with cryptcp.exe / csptest.exe when browser CAdESPlugin extension is absent.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import {
	type DigitalCertificateInfo,
	digitalCertificateInfoSchema,
} from "./cadespluginFacade.js";

export interface CryptoProNativeStatusResponse {
	success: boolean;
	installed: boolean;
	signingAvailable: boolean;
	paperFallbackAvailable: boolean;
	message: string;
	paths?: {
		csptest: string | null;
		cryptcp: string | null;
		certmgr: string | null;
	};
	code?: string;
}

export interface CryptoProNativeCertificatesResponse {
	success: boolean;
	certificates?: DigitalCertificateInfo[];
	total?: number;
	code?: string;
	message?: string;
	paperFallbackAvailable?: boolean;
}

export interface CryptoProNativeSignRequest {
	data: string;
	dataEncoding?: "utf8" | "base64" | "hex";
	thumbprint: string;
	pin?: string;
	requestId?: string;
	documentId?: string;
	documentKind?: string;
}

export interface CryptoProNativeSignResponse {
	success: boolean;
	signatureBase64?: string;
	thumbprint?: string;
	documentId?: string | null;
	documentKind?: string | null;
	algorithm?: string;
	containerFormat?: string;
	signedAt?: string;
	code?: string;
	message?: string;
	details?: unknown;
}

export class CryptoProNativeError extends Error {
	readonly code: string;
	readonly details?: unknown;

	constructor(message: string, code: string, details?: unknown) {
		super(message);
		this.name = "CryptoProNativeError";
		this.code = code;
		if (details !== undefined) {
			this.details = details;
		}
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(rec: Record<string, unknown>, key: string): string | undefined {
	const value = rec[key];
	return typeof value === "string" ? value : undefined;
}

function readOptionalNullableString(rec: Record<string, unknown>, key: string): string | null | undefined {
	const value = rec[key];
	if (value === null || typeof value === "string") return value;
	return undefined;
}

function readBoolean(rec: Record<string, unknown>, key: string, fallback = false): boolean {
	const value = rec[key];
	return typeof value === "boolean" ? value : fallback;
}

interface ParsedJsonBody {
	data: Record<string, unknown> | null;
	parseError?: string;
}

async function parseJsonBodySafe(res: Response): Promise<ParsedJsonBody> {
	if (typeof res.text === "function") {
		try {
			const raw = await res.text();
			if (!raw.trim()) return { data: {} };
			const parsed: unknown = JSON.parse(raw);
			return { data: isPlainRecord(parsed) ? parsed : {} };
		} catch (err: unknown) {
			return {
				data: null,
				parseError: err instanceof Error ? err.message : String(err),
			};
		}
	}
	if (typeof res.json === "function") {
		try {
			const parsed: unknown = await res.json();
			return { data: isPlainRecord(parsed) ? parsed : {} };
		} catch (err: unknown) {
			return {
				data: null,
				parseError: err instanceof Error ? err.message : String(err),
			};
		}
	}
	return { data: {} };
}

function parseCryptoProStatusPaths(
	raw: unknown,
): CryptoProNativeStatusResponse["paths"] | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		csptest: readOptionalNullableString(raw, "csptest") ?? null,
		cryptcp: readOptionalNullableString(raw, "cryptcp") ?? null,
		certmgr: readOptionalNullableString(raw, "certmgr") ?? null,
	};
}

function parseCryptoProStatusResponse(rec: Record<string, unknown>): CryptoProNativeStatusResponse {
	const paths = parseCryptoProStatusPaths(rec["paths"]);
	const code = readOptionalString(rec, "code");
	return {
		success: readBoolean(rec, "success"),
		installed: readBoolean(rec, "installed"),
		signingAvailable: readBoolean(rec, "signingAvailable"),
		paperFallbackAvailable: readBoolean(rec, "paperFallbackAvailable"),
		message: readOptionalString(rec, "message") ?? "",
		...(paths !== undefined ? { paths } : {}),
		...(code !== undefined ? { code } : {}),
	};
}

function parseCryptoProCertificates(raw: unknown): DigitalCertificateInfo[] {
	if (!Array.isArray(raw)) return [];
	const out: DigitalCertificateInfo[] = [];
	for (const item of raw) {
		const parsed = digitalCertificateInfoSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
}

function parseCryptoProSignResponse(rec: Record<string, unknown>): CryptoProNativeSignResponse {
	const signatureBase64 = readOptionalString(rec, "signatureBase64");
	const thumbprint = readOptionalString(rec, "thumbprint");
	const documentId = readOptionalNullableString(rec, "documentId");
	const documentKind = readOptionalNullableString(rec, "documentKind");
	const algorithm = readOptionalString(rec, "algorithm");
	const containerFormat = readOptionalString(rec, "containerFormat");
	const signedAt = readOptionalString(rec, "signedAt");
	const code = readOptionalString(rec, "code");
	const message = readOptionalString(rec, "message");
	return {
		success: readBoolean(rec, "success"),
		...(signatureBase64 !== undefined ? { signatureBase64 } : {}),
		...(thumbprint !== undefined ? { thumbprint } : {}),
		...(documentId !== undefined ? { documentId } : {}),
		...(documentKind !== undefined ? { documentKind } : {}),
		...(algorithm !== undefined ? { algorithm } : {}),
		...(containerFormat !== undefined ? { containerFormat } : {}),
		...(signedAt !== undefined ? { signedAt } : {}),
		...(code !== undefined ? { code } : {}),
		...(message !== undefined ? { message } : {}),
		...(rec["details"] !== undefined ? { details: rec["details"] } : {}),
	};
}

function createTimeoutSignal(ms: number): AbortSignal | undefined {
	if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
		return AbortSignal.timeout(ms);
	}
	return undefined;
}

/**
 * Проверяет доступность нативного CLI-моста КриптоПро на бэкенде.
 */
export async function fetchCryptoProNativeStatus(
	baseUrl: string = "",
): Promise<CryptoProNativeStatusResponse> {
	const url = `${baseUrl}/api/cryptopro/native/status`;
	try {
		const signal = createTimeoutSignal(15_000);
		const res = await fetch(url, {
			method: "GET",
			headers: { Accept: "application/json" },
			...(signal ? { signal } : {}),
		});
		const parsedBody = await parseJsonBodySafe(res);
		const data = parsedBody.data ?? {};
		const bodyMessage = readOptionalString(data, "message");
		const bodyCode = readOptionalString(data, "code");
		if (!res.ok) {
			return {
				success: false,
				installed: false,
				signingAvailable: false,
				paperFallbackAvailable: true,
				message:
					bodyMessage ||
					(parsedBody.parseError
						? `Некорректный JSON-ответ КриптоПро (HTTP ${res.status}): ${parsedBody.parseError}`
						: `Сервер вернул HTTP ${res.status}`),
				code: bodyCode || "NATIVE_STATUS_FAILED",
			};
		}
		if (parsedBody.parseError) {
			return {
				success: false,
				installed: false,
				signingAvailable: false,
				paperFallbackAvailable: true,
				message: `Некорректный JSON-ответ нативного сервиса КриптоПро: ${parsedBody.parseError}`,
				code: "INVALID_RESPONSE_JSON",
			};
		}
		return parseCryptoProStatusResponse(data);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			success: false,
			installed: false,
			signingAvailable: false,
			paperFallbackAvailable: true,
			message: `Нативный сервис КриптоПро недоступен: ${msg}`,
			code: "NETWORK_ERROR",
		};
	}
}

/**
 * Запрашивает список установленных сертификатов УКЭП через нативный CLI-мост Fastify.
 */
export async function fetchCryptoProNativeCertificates(
	baseUrl: string = "",
): Promise<DigitalCertificateInfo[]> {
	const url = `${baseUrl}/api/cryptopro/native/certificates`;
	const signal = createTimeoutSignal(15_000);
	const res = await fetch(url, {
		method: "GET",
		headers: { Accept: "application/json" },
		...(signal ? { signal } : {}),
	});

	const parsedBody = await parseJsonBodySafe(res);
	const data = parsedBody.data ?? {};
	const bodyMessage = readOptionalString(data, "message");
	const bodyCode = readOptionalString(data, "code");

	if (!res.ok || !readBoolean(data, "success")) {
		const errorMsg =
			bodyMessage ||
			(parsedBody.parseError
				? `Некорректный ответ сервиса сертификатов (HTTP ${res.status}): ${parsedBody.parseError}`
				: `Не удалось получить сертификаты КриптоПро (HTTP ${res.status})`);
		throw new CryptoProNativeError(
			errorMsg,
			bodyCode || "CERTIFICATES_FETCH_FAILED",
		);
	}

	return parseCryptoProCertificates(data["certificates"]);
}

/**
 * Формирует отсоединенную подпись CAdES-BES ГОСТ Р 34.10-2012 через нативный CLI-мост Fastify.
 */
export async function signWithCryptoProNative(
	params: CryptoProNativeSignRequest,
	baseUrl: string = "",
): Promise<CryptoProNativeSignResponse> {
	const url = `${baseUrl}/api/cryptopro/native/sign`;
	const signal = createTimeoutSignal(30_000);
	const res = await fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
		},
		body: JSON.stringify(params),
		...(signal ? { signal } : {}),
	});

	const parsedBody = await parseJsonBodySafe(res);
	const data = parsedBody.data ?? {};
	const bodyMessage = readOptionalString(data, "message");
	const bodyCode = readOptionalString(data, "code");

	if (!res.ok || !readBoolean(data, "success")) {
		const errorMsg =
			bodyMessage ||
			(parsedBody.parseError
				? `Некорректный ответ сервиса подписания (HTTP ${res.status}): ${parsedBody.parseError}`
				: `Ошибка формирования подписи КриптоПро (HTTP ${res.status})`);
		throw new CryptoProNativeError(
			errorMsg,
			bodyCode || "SIGNING_FAILED",
			data["details"],
		);
	}

	return parseCryptoProSignResponse(data);
}
