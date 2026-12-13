import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { validateSsrfSafeRecordingUrl } from "./telephonySecurity.js";

const downloadLogger = createApiLogger("streamingRecordingDownloader");

export const MAX_RECORDING_DOWNLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

export type FetchLike = (
	input: string | URL,
	init?: RequestInit,
) => Promise<Response>;

export interface RecordingDownloadSuccess {
	readonly ok: true;
	readonly filePath: string;
	readonly mimeType: string;
	readonly byteSize: number;
}

export interface RecordingDownloadFailure {
	readonly ok: false;
	readonly reason:
		| "ssrf_blocked"
		| "http_error"
		| "too_large"
		| "empty_body"
		| "circuit_open";
	readonly statusCode?: number | undefined;
	readonly message: string;
}

export type RecordingDownloadOutcome =
	| RecordingDownloadSuccess
	| RecordingDownloadFailure;

function resolveExtensionFromMime(mimeType: string): string {
	const lower = mimeType.toLowerCase();
	if (lower.includes("wav")) return ".wav";
	if (lower.includes("ogg") || lower.includes("opus")) return ".ogg";
	if (lower.includes("mp4") || lower.includes("m4a")) return ".m4a";
	return ".mp3";
}

async function closeWriteStreamSafely(stream: fs.WriteStream): Promise<void> {
	if (stream.closed || stream.destroyed) return;
	await new Promise<void>((resolve) => {
		stream.once("close", () => resolve());
		stream.once("error", () => resolve());
		stream.end();
	});
}

async function unlinkFileSafely(filePath: string): Promise<void> {
	try {
		await fs.promises.unlink(filePath);
	} catch (err) {
		const code =
			err && typeof err === "object" && "code" in err
				? String(Reflect.get(err, "code"))
				: "";
		if (code !== "ENOENT") {
			downloadLogger.warn(
				{ err: safeLogError(err), filePath },
				"[streamingRecordingDownloader] Failed to remove temporary recording file",
			);
		}
	}
}

/**
 * Streams a call recording to a temp file under os.tmpdir() with OutboundCircuitBreaker protection,
 * hard 25 MB byte ceiling (checked both by Content-Length and live byte counting), and cleanup.
 */
export async function withDownloadedRecordingFile<T>(
	params: {
		recordingUrl: string;
		provider?: string | undefined;
		maxBytes?: number | undefined;
		timeoutMs?: number | undefined;
		headers?: Record<string, string> | undefined;
		fetchFn?: FetchLike | undefined;
		skipSsrfValidation?: boolean | undefined;
	},
	onFile: (downloaded: RecordingDownloadOutcome) => Promise<T>,
): Promise<T> {
	const maxBytes = params.maxBytes ?? MAX_RECORDING_DOWNLOAD_BYTES;
	const timeoutMs = params.timeoutMs ?? 20_000;
	const providerKey = params.provider ?? "generic";
	let tempFilePath: string | null = null;

	try {
		if (!params.skipSsrfValidation) {
			const ssrf = await validateSsrfSafeRecordingUrl(params.recordingUrl);
			if (!ssrf.valid) {
				return await onFile({
					ok: false,
					reason: "ssrf_blocked",
					message: ssrf.error ?? "SSRF check failed",
				});
			}
		}

		const fetchImpl: FetchLike =
			params.fetchFn ??
			((url, init) =>
				fetch(url, {
					...init,
					signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
				}));

		let downloadOutcome: RecordingDownloadOutcome;
		try {
			downloadOutcome = await outboundCircuitBreakerRegistry.execute(
				`telephony_recording:${providerKey}`,
				async () => {
					const controller = new AbortController();
					const timer = setTimeout(() => controller.abort(), timeoutMs);
					let writeStream: fs.WriteStream | null = null;
					try {
						const resp = await fetchImpl(params.recordingUrl, {
							signal: controller.signal,
							redirect: "error",
							...(params.headers ? { headers: params.headers } : {}),
						});
						if (!resp.ok) {
							return {
								ok: false,
								reason: "http_error",
								statusCode: resp.status,
								message: `HTTP ${resp.status}`,
							} satisfies RecordingDownloadFailure;
						}

						const contentLenHeader = resp.headers.get("content-length");
						if (contentLenHeader) {
							const declared = Number(contentLenHeader);
							if (Number.isFinite(declared) && declared > maxBytes) {
								await resp.body?.cancel();
								return {
									ok: false,
									reason: "too_large",
									statusCode: 413,
									message: `Declared content-length ${declared} exceeds limit ${maxBytes}`,
								} satisfies RecordingDownloadFailure;
							}
						}

						if (!resp.body) {
							return {
								ok: false,
								reason: "empty_body",
								message: "Response body is empty",
							} satisfies RecordingDownloadFailure;
						}

						const mimeType = resp.headers.get("content-type") || "audio/mpeg";
						const ext = resolveExtensionFromMime(mimeType);
						tempFilePath = path.join(os.tmpdir(), `dente-stt-${randomUUID()}${ext}`);
						writeStream = fs.createWriteStream(tempFilePath, { flags: "wx" });

						const reader = resp.body.getReader();
						let byteSize = 0;

						while (true) {
							const { done, value } = await reader.read();
							if (done) break;
							if (!value || value.byteLength === 0) continue;

							byteSize += value.byteLength;
							if (byteSize > maxBytes) {
								await reader.cancel("Recording exceeds max bytes limit");
								await closeWriteStreamSafely(writeStream);
								writeStream = null;
								return {
									ok: false,
									reason: "too_large",
									statusCode: 413,
									message: `Stream exceeded limit of ${maxBytes} bytes`,
								} satisfies RecordingDownloadFailure;
							}

							const canContinue = writeStream.write(Buffer.from(value));
							if (!canContinue) {
								await new Promise<void>((resolve, reject) => {
									writeStream?.once("drain", resolve);
									writeStream?.once("error", reject);
								});
							}
						}

						await closeWriteStreamSafely(writeStream);
						writeStream = null;

						if (byteSize === 0) {
							return {
								ok: false,
								reason: "empty_body",
								message: "Downloaded 0 bytes",
							} satisfies RecordingDownloadFailure;
						}

						return {
							ok: true,
							filePath: tempFilePath,
							mimeType,
							byteSize,
						} satisfies RecordingDownloadSuccess;
					} finally {
						clearTimeout(timer);
						if (writeStream) {
							await closeWriteStreamSafely(writeStream);
						}
					}
				},
			);
		} catch (err) {
			downloadLogger.warn(
				{ err: safeLogError(err), provider: providerKey },
				"[streamingRecordingDownloader] Download failed or circuit open",
			);
			downloadOutcome = {
				ok: false,
				reason: "circuit_open",
				message: safeLogError(err).message,
			};
		}

		return await onFile(downloadOutcome);
	} finally {
		if (tempFilePath) {
			await unlinkFileSafely(tempFilePath);
		}
	}
}
