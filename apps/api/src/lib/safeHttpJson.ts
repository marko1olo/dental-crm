import { sanitizeString } from "@dental/shared";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const defaultLogger = createApiLogger("safeHttpJson");

export interface SafeResponseLogger {
	warn: (obj: unknown, msg?: string) => void;
}

export interface SafeResponseJsonContext {
	readonly provider?: string | undefined;
	readonly model?: string | undefined;
	readonly operation?: string | undefined;
	readonly logger?: SafeResponseLogger | undefined;
}

export interface SafeResponseJsonResult {
	readonly data: unknown;
	readonly rawText: string;
	readonly parseFailed: boolean;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns `value` as a plain string-keyed record when it is a non-null, non-array object,
 * or `null` otherwise.
 */
export function toPlainRecordOrNull(value: unknown): Record<string, unknown> | null {
	return isPlainRecord(value) ? value : null;
}

/**
 * Returns `value` as a plain string-keyed record, or an empty `{}` if absent/non-object.
 */
export function toPlainRecord(value: unknown): Record<string, unknown> {
	return isPlainRecord(value) ? value : {};
}

/**
 * Safely reads and parses an HTTP Response body as JSON without swallowing
 * stream or parse errors. Logs failures via Pino (`logger.warn`) with
 * sanitized previews and preserves compatibility with minimal test Response mocks.
 */
export async function parseResponseJsonSafe(
	response: {
		ok: boolean;
		status: number;
		statusText?: string | undefined;
		text?: (() => Promise<string>) | undefined;
		json: () => Promise<unknown>;
	},
	context: SafeResponseJsonContext = {},
): Promise<SafeResponseJsonResult> {
	const log = context.logger ?? defaultLogger;

	if (typeof response.text === "function") {
		let rawText = "";
		try {
			rawText = await response.text();
		} catch (readErr: unknown) {
			log.warn(
				{
					err: safeLogError(readErr),
					status: response.status,
					provider: context.provider,
					model: context.model,
					operation: context.operation,
				},
				"Failed to read HTTP response body",
			);
			return { data: null, rawText: "", parseFailed: true };
		}

		const trimmed = rawText.trim();
		if (!trimmed) {
			return { data: null, rawText, parseFailed: false };
		}

		try {
			const parsed: unknown = JSON.parse(trimmed);
			return { data: parsed, rawText, parseFailed: false };
		} catch (parseErr: unknown) {
			log.warn(
				{
					err: safeLogError(parseErr),
					status: response.status,
					provider: context.provider,
					model: context.model,
					operation: context.operation,
					rawPreview: sanitizeString(trimmed.slice(0, 200)),
				},
				"Failed to parse HTTP response JSON",
			);
			return { data: null, rawText, parseFailed: true };
		}
	}

	try {
		const parsed: unknown = await response.json();
		return { data: parsed, rawText: "", parseFailed: false };
	} catch (parseErr: unknown) {
		log.warn(
			{
				err: safeLogError(parseErr),
				status: response.status,
				provider: context.provider,
				model: context.model,
				operation: context.operation,
			},
			"Failed to parse HTTP response JSON",
		);
		return { data: null, rawText: "", parseFailed: true };
	}
}

/**
 * Safely reads HTTP response text, logging stream read failures instead of
 * silently returning an empty string.
 */
export async function readResponseTextSafe(
	response: {
		status: number;
		text: () => Promise<string>;
	},
	context: SafeResponseJsonContext = {},
): Promise<string> {
	const log = context.logger ?? defaultLogger;
	try {
		return await response.text();
	} catch (readErr: unknown) {
		log.warn(
			{
				err: safeLogError(readErr),
				status: response.status,
				provider: context.provider,
				model: context.model,
				operation: context.operation,
			},
			"Failed to read HTTP error response text",
		);
		return "";
	}
}

/**
 * Extracts a human-readable error message from a parsed JSON response or raw
 * text fallback when an HTTP provider returns a non-2xx response.
 */
export function extractResponseErrorMessage(
	data: unknown,
	rawText: string,
): string | undefined {
	if (isPlainRecord(data)) {
		const errField = data.error;
		if (typeof errField === "string" && errField.trim()) {
			return errField.trim();
		}
		if (
			isPlainRecord(errField) &&
			typeof errField.message === "string" &&
			errField.message.trim()
		) {
			return errField.message.trim();
		}
		if (typeof data.err_msg === "string" && data.err_msg.trim()) {
			return data.err_msg.trim();
		}
		if (
			typeof data.error_message === "string" &&
			data.error_message.trim()
		) {
			return data.error_message.trim();
		}
		if (typeof data.message === "string" && data.message.trim()) {
			return data.message.trim();
		}
		if (Array.isArray(data.errors) && data.errors.length > 0) {
			const first = data.errors[0];
			if (
				isPlainRecord(first) &&
				typeof first.message === "string" &&
				first.message.trim()
			) {
				return first.message.trim();
			}
		}
	}

	const trimmed = rawText.trim();
	return trimmed ? trimmed.slice(0, 300) : undefined;
}

/**
 * Reads an HTTP Response body as UTF-8 text while enforcing a strict byte ceiling
 * to avoid unbounded RAM buffering on 4 GB RAM clinic hosts.
 */
export async function readResponseTextBounded(
	response: {
		readonly body?: ReadableStream<Uint8Array> | null | undefined;
		readonly text?: (() => Promise<string>) | undefined;
	},
	maxBytes = 1024 * 1024,
): Promise<string> {
	const safeLimit = Math.max(1, Math.trunc(maxBytes));
	if (response.body && typeof response.body.getReader === "function") {
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let totalBytes = 0;
		try {
			while (true) {
				const step = await reader.read();
				if (step.done) break;
				const chunk = step.value;
				if (!chunk || chunk.byteLength === 0) continue;
				totalBytes += chunk.byteLength;
				if (totalBytes > safeLimit) {
					await reader.cancel("response_body_limit_exceeded").catch((cancelErr: unknown) => {
						defaultLogger.debug(
							{ err: safeLogError(cancelErr), maxBytes: safeLimit },
							"Failed to cancel oversized HTTP response stream",
						);
					});
					throw new Error(`Response body exceeded maximum allowed size (${safeLimit} bytes)`);
				}
				chunks.push(chunk);
			}
		} finally {
			reader.releaseLock();
		}
		return Buffer.concat(chunks, totalBytes).toString("utf8");
	}

	if (typeof response.text === "function") {
		const text = await response.text();
		if (Buffer.byteLength(text, "utf8") > safeLimit) {
			throw new Error(`Response body exceeded maximum allowed size (${safeLimit} bytes)`);
		}
		return text;
	}

	return "";
}

/**
 * Safely parses a JSON string with structured warning logging on failure.
 */
export function parseJsonStringSafe(
	raw: string,
	context: SafeResponseJsonContext = {},
): { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly error: unknown } {
	try {
		const parsed: unknown = JSON.parse(raw);
		return { ok: true, data: parsed };
	} catch (err: unknown) {
		(context.logger ?? defaultLogger).warn(
			{
				err: safeLogError(err),
				provider: context.provider,
				model: context.model,
				operation: context.operation,
			},
			"Failed to parse JSON string",
		);
		return { ok: false, error: err };
	}
}
