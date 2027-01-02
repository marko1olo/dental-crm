/**
 * offsiteDeltaPushService.ts — Offsite Master-PC Backup & Incremental Sync Delta Push (08V §6)
 *
 * Ensures local clinic Master PCs (`solo_local` / `server_host`) continuously push:
 *  1. Encrypted incremental `sync_change_log` deltas (`seq_id > lastConfirmedOffsiteSeq`,
 *     batches <= 250 rows) compressed (`gzip level 1`) and AEAD-encrypted (`AES-256-GCM`)
 *     on the Master PC BEFORE leaving the clinic (0 plaintext PHI over network or on relay).
 *  2. Encrypted full `DENTETB2` snapshots via `createCloudBackup` (GFS 7/4/12) to S3 Vault
 *     or streamed encrypted artifact to Cloud-Relay `/api/offsite-vault/ingest`.
 *
 * Atomicity invariants:
 * - No PG18 transaction is ever held open during S3 / HTTP network I/O (short `runReadTx` / `runWriteTx`).
 * - `sync_device_watermarks` for `client_id = "offsite_cloud_backup:<nodeId>"` advances STRICTLY
 *   AFTER confirmed remote persistence (S3 upload OK / HTTP 200 OK). On network/S3 failure,
 *   the watermark stays intact so `syncWatermarkMaintenanceService` never prunes unsent deltas.
 * - Fail-closed when `CLINIC_ENCRYPTION_KEY` is missing or placeholder.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import { isValidS3BucketName } from "@dental/shared";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { organizations, syncChangeLog, syncDeviceWatermarks } from "../../db/schema.js";
import { safeJsonStringify } from "../../core/safeJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	createCloudBackup,
	generateMnemonic,
	loadTenantBackupVaultStateInTx,
	NativeS3Adapter,
	validateMnemonic,
	type CloudBackupType,
	type IS3StorageAdapter,
	type S3StorageConfig,
	type TenantBackupVaultState,
} from "../cloudBackupEngine.js";
import { SyncQueueManager } from "../sync/syncGateway/syncQueueManager.js";
import { SyncStreamTransport } from "../sync/syncGateway/syncStreamTransport.js";
import {
	ENCRYPTION_ALGORITHM,
	GCM_AUTH_TAG_LENGTH,
	IV_LENGTH,
	resolveBackupCandidateKeys,
	resolveEncryptionKeyWithKid,
} from "./backupCryptoUtils.js";
import { createTenantEncryptedBackup } from "./tenantSnapshotSerializer.js";

const logger = createApiLogger("offsiteDeltaPushService");

export const OFFSITE_WATERMARK_PREFIX = "offsite_cloud_backup:";
export const OFFSITE_DELTA_MAGIC = Buffer.from("DENTEDL1", "ascii");
export const OFFSITE_DELTA_VERSION = 1;
export const DEFAULT_OFFSITE_DELTA_BATCH_SIZE = 250;
export const MAX_OFFSITE_DELTA_BATCH_SIZE = 250;
export const DEFAULT_OFFSITE_MAX_BATCHES = 10;
export const MAX_OFFSITE_MAX_BATCHES = 50;
export const MAX_OFFSITE_DELTA_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const SHRINK_ANOMALY_MIN_BASELINE_BYTES = 2048;
export const SHRINK_ANOMALY_RATIO_THRESHOLD = 0.5;
const DEFAULT_OFFSITE_HTTP_TIMEOUT_MS = 30_000;

export type OffsitePushTxRunner = <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;

export interface OffsiteDeltaHeader {
	readonly magic: "DENTEDL1";
	readonly version: 1;
	readonly organizationId: string;
	readonly nodeId: string;
	readonly fencingEpoch: number;
	readonly seqFrom: string;
	readonly seqTo: string;
	readonly rowCount: number;
	readonly createdAt: string;
	readonly algorithm: "aes-256-gcm";
	readonly compression: "gzip";
	readonly ivHex: string;
	readonly kid: string;
}

const offsiteDeltaHeaderSchema = z
	.object({
		magic: z.literal("DENTEDL1"),
		version: z.literal(1),
		organizationId: z.string().min(1),
		nodeId: z.string().min(1),
		fencingEpoch: z.number().int().nonnegative(),
		seqFrom: z.string().regex(/^\d+$/),
		seqTo: z.string().regex(/^\d+$/),
		rowCount: z.number().int().nonnegative(),
		createdAt: z.string().min(1),
		algorithm: z.literal("aes-256-gcm"),
		compression: z.literal("gzip"),
		ivHex: z.string().length(IV_LENGTH * 2),
		kid: z.string().min(1),
	})
	.strict();

const offsiteDeltaPayloadSchema = z
	.object({
		format: z.literal("DENTE_OFFSITE_DELTA_V1"),
		organizationId: z.string().min(1),
		nodeId: z.string().min(1),
		fencingEpoch: z.number().int().nonnegative(),
		seqFrom: z.string().regex(/^\d+$/),
		seqTo: z.string().regex(/^\d+$/),
		capturedAt: z.string().min(1),
		changes: z.array(
			z.object({
				seqId: z.string(),
				id: z.string(),
				entityKind: z.string(),
				entityId: z.string(),
				op: z.string(),
				changedAt: z.string(),
			}),
		),
		entities: z.record(z.string(), z.unknown()),
	})
	.strict();

export interface OffsiteDeltaPayload {
	readonly format: "DENTE_OFFSITE_DELTA_V1";
	readonly organizationId: string;
	readonly nodeId: string;
	readonly fencingEpoch: number;
	readonly seqFrom: string;
	readonly seqTo: string;
	readonly capturedAt: string;
	readonly changes: ReadonlyArray<{
		readonly seqId: string;
		readonly id: string;
		readonly entityKind: string;
		readonly entityId: string;
		readonly op: string;
		readonly changedAt: string;
	}>;
	readonly entities: Record<string, unknown>;
}

export interface OffsiteHttpUploadRequest {
	readonly url: string;
	readonly artifactKind: "snapshot" | "delta";
	readonly organizationId: string;
	readonly nodeId: string;
	readonly objectKey: string;
	readonly fencingEpoch: number;
	readonly idempotencyKey: string;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly seqFrom?: string | undefined;
	readonly seqTo?: string | undefined;
	readonly authToken?: string | undefined;
	readonly nodePrivateKeyPem?: string | undefined;
	readonly body: Buffer | string;
	readonly timeoutMs: number;
}

export interface OffsiteHttpUploadResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly key?: string | undefined;
	readonly etag?: string | undefined;
	readonly error?: string | undefined;
}

export type OffsiteHttpTransportFn = (
	req: OffsiteHttpUploadRequest,
) => Promise<OffsiteHttpUploadResponse>;

export type ResolvedOffsiteTarget =
	| { readonly kind: "s3_vault"; readonly storage: IS3StorageAdapter }
	| {
			readonly kind: "cloud_relay_http";
			readonly ingestUrl: string;
			readonly authToken?: string | undefined;
			readonly nodePrivateKeyPem?: string | undefined;
	  }
	| { readonly kind: "not_configured"; readonly reasonRu?: string | undefined };

export function sanitizeOffsiteNodeId(rawNodeId?: string | undefined): string {
	const cleaned = String(rawNodeId ?? "master-primary")
		.trim()
		.replace(/[^a-zA-Z0-9._:-]/g, "_")
		.slice(0, 96);
	return cleaned.length > 0 ? cleaned : "master-primary";
}

export function buildOffsiteWatermarkClientId(nodeId?: string | undefined): string {
	const clean = sanitizeOffsiteNodeId(nodeId);
	if (clean.toLowerCase().startsWith(OFFSITE_WATERMARK_PREFIX)) {
		return clean;
	}
	return `${OFFSITE_WATERMARK_PREFIX}${clean}`;
}

export function deriveOffsiteIdempotencyKey(parts: readonly string[]): string {
	const digest = crypto.createHash("sha256").update(parts.join("|"), "utf8").digest();
	const bytes = Buffer.from(digest.subarray(0, 16));
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function deriveDeterministicBackupMnemonic(
	encryptionKey: Buffer,
	organizationId: string,
): string {
	const derived = crypto.hkdfSync(
		"sha256",
		encryptionKey,
		Buffer.from(`DENTE_OFFSITE_BACKUP_BIP39_V1:${organizationId}`, "utf8"),
		Buffer.from("mnemonic-entropy-16b", "utf8"),
		16,
	);
	return generateMnemonic(Buffer.from(derived));
}

export function resolveOffsiteIngestUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim().replace(/\/+$/, "");
	if (trimmed.endsWith("/api/offsite-vault/ingest")) {
		return trimmed;
	}
	return `${trimmed}/api/offsite-vault/ingest`;
}

export function resolveOffsiteBackupTarget(options?: {
	readonly storage?: IS3StorageAdapter | undefined;
	readonly s3Config?: Partial<S3StorageConfig> | undefined;
	readonly vaultState?: TenantBackupVaultState | undefined;
	readonly offsiteBackupUrl?: string | undefined;
	readonly offsiteAuthToken?: string | undefined;
	readonly nodePrivateKeyPem?: string | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
}): ResolvedOffsiteTarget {
	if (options?.storage) {
		return { kind: "s3_vault", storage: options.storage };
	}
	const env = options?.env ?? process.env;
	const vault = options?.vaultState;
	const isYandexDisk = vault?.cloudTarget === "yandex_disk";
	const isVaultDisabled = vault?.cloudTarget === "none";
	const useVaultS3 = Boolean(vault && !isYandexDisk && !isVaultDisabled);

	const endpoint =
		options?.s3Config?.endpoint?.trim() ||
		(useVaultS3 ? vault?.s3EndpointUrl : "") ||
		env.S3_ENDPOINT?.trim() ||
		env.SELECTEL_S3_ENDPOINT?.trim() ||
		"";
	const bucket =
		options?.s3Config?.bucket?.trim() ||
		(useVaultS3 ? vault?.s3Bucket : "") ||
		env.S3_BUCKET?.trim() ||
		env.DENTE_CLOUD_BACKUP_BUCKET?.trim() ||
		"";
	const accessKeyId =
		options?.s3Config?.accessKeyId?.trim() ||
		(useVaultS3 ? vault?.s3AccessKey : "") ||
		env.S3_ACCESS_KEY_ID?.trim() ||
		env.AWS_ACCESS_KEY_ID?.trim() ||
		"";
	const secretAccessKey =
		options?.s3Config?.secretAccessKey?.trim() ||
		(useVaultS3 ? vault?.s3SecretKey : "") ||
		env.S3_SECRET_ACCESS_KEY?.trim() ||
		env.AWS_SECRET_ACCESS_KEY?.trim() ||
		"";
	const region = options?.s3Config?.region?.trim() || env.S3_REGION?.trim() || "ru-1";

	if (bucket && !isValidS3BucketName(bucket)) {
		return {
			kind: "not_configured",
			reasonRu:
				"Некорректное имя бакета S3 (разрешены 3–63 символа: строчные латинские буквы, цифры, точка и дефис без пробелов и путей).",
		};
	}

	if (endpoint && bucket && accessKeyId && secretAccessKey) {
		return {
			kind: "s3_vault",
			storage: new NativeS3Adapter({
				endpoint,
				bucket,
				accessKeyId,
				secretAccessKey,
				region,
				forcePathStyle: options?.s3Config?.forcePathStyle ?? true,
				requestTimeoutMs: options?.s3Config?.requestTimeoutMs,
			}),
		};
	}

	const rawUrl =
		options?.offsiteBackupUrl?.trim() || env.DENTE_OFFSITE_BACKUP_URL?.trim() || "";
	if (rawUrl) {
		// A40-12: NEVER fall back to shared CLOUD_RELAY_TOKEN; offsite uploads require
		// a dedicated DENTE_OFFSITE_BACKUP_TOKEN or clinic-bound Ed25519 signature.
		const token =
			options?.offsiteAuthToken?.trim() ||
			env.DENTE_OFFSITE_BACKUP_TOKEN?.trim() ||
			undefined;
		const explicitNodeKey =
			options?.nodePrivateKeyPem?.trim() ||
			env.DENTE_OFFSITE_NODE_PRIVATE_KEY_PEM?.trim() ||
			"";
		const fallbackRelayKey = !token ? (env.CLOUD_RELAY_PRIVATE_KEY_PEM?.trim() || "") : "";
		const nodePrivateKeyPem = explicitNodeKey || fallbackRelayKey || undefined;
		return {
			kind: "cloud_relay_http",
			ingestUrl: resolveOffsiteIngestUrl(rawUrl),
			...(token ? { authToken: token } : {}),
			...(nodePrivateKeyPem ? { nodePrivateKeyPem } : {}),
		};
	}

	if (isYandexDisk) {
		return {
			kind: "not_configured",
			reasonRu:
				"Автоматическая выгрузка в Яндекс Диск пока не поддерживается — сейчас Яндекс Диск работает только в проверке подключения. Для отправки копий настройте S3-хранилище или облачный шлюз.",
		};
	}

	if (useVaultS3 && (vault?.s3AccessKey || vault?.s3SecretKey || vault?.s3EndpointUrl || vault?.s3Bucket)) {
		const missingParts: string[] = [];
		if (!endpoint) missingParts.push("адрес хранилища");
		if (!bucket) missingParts.push("имя бакета S3 (настройка data.backup.s3_bucket или переменная S3_BUCKET)");
		if (!accessKeyId) missingParts.push("ключ доступа S3");
		if (!secretAccessKey) missingParts.push("секретный ключ S3");
		if (missingParts.length > 0) {
			return {
				kind: "not_configured",
				reasonRu: `Для выгрузки в S3 не хватает: ${missingParts.join(", ")}.`,
			};
		}
	}

	return { kind: "not_configured" };
}

/**
 * Compresses (`gzip level 1`) and AEAD-encrypts (`AES-256-GCM`) a sync delta payload
 * into the binary `DENTEDL1` container format with header authenticated as AAD.
 */
export function encryptOffsiteDeltaContainer(params: {
	readonly payload: OffsiteDeltaPayload;
	readonly encryptionKey32Bytes: Buffer;
	readonly kid: string;
}): {
	readonly buffer: Buffer;
	readonly header: OffsiteDeltaHeader;
	readonly sha256: string;
} {
	const iv = crypto.randomBytes(IV_LENGTH);
	const header: OffsiteDeltaHeader = {
		magic: "DENTEDL1",
		version: OFFSITE_DELTA_VERSION,
		organizationId: params.payload.organizationId,
		nodeId: params.payload.nodeId,
		fencingEpoch: params.payload.fencingEpoch,
		seqFrom: params.payload.seqFrom,
		seqTo: params.payload.seqTo,
		rowCount: params.payload.changes.length,
		createdAt: params.payload.capturedAt,
		algorithm: ENCRYPTION_ALGORITHM,
		compression: "gzip",
		ivHex: iv.toString("hex"),
		kid: params.kid,
	};

	const headerJsonBuf = Buffer.from(JSON.stringify(header), "utf8");
	const headerLenBuf = Buffer.alloc(4);
	headerLenBuf.writeUInt32BE(headerJsonBuf.length, 0);
	const headerPrefix = Buffer.concat([OFFSITE_DELTA_MAGIC, headerLenBuf, headerJsonBuf]);

	const serializedPlaintext = Buffer.from(safeJsonStringify(params.payload), "utf8");
	const compressed = zlib.gzipSync(serializedPlaintext, { level: 1 });
	if (compressed.byteLength > MAX_OFFSITE_DELTA_PAYLOAD_BYTES) {
		throw new Error(
			`OFFSITE_DELTA_BATCH_TOO_LARGE: compressed batch ${compressed.byteLength}B exceeds ${MAX_OFFSITE_DELTA_PAYLOAD_BYTES}B limit`,
		);
	}

	const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, params.encryptionKey32Bytes, iv);
	cipher.setAAD(headerPrefix);
	const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
	const authTag = cipher.getAuthTag();

	const container = Buffer.concat([headerPrefix, ciphertext, authTag]);
	const sha256 = crypto.createHash("sha256").update(container).digest("hex");

	return { buffer: container, header, sha256 };
}

/**
 * Verifies header AAD + GCM AuthTag and decrypts a `DENTEDL1` encrypted delta container.
 */
export function decryptOffsiteDeltaContainer(
	container: Buffer,
	candidateKeys?: readonly Buffer[] | undefined,
): {
	readonly header: OffsiteDeltaHeader;
	readonly payload: OffsiteDeltaPayload;
} {
	if (container.length < OFFSITE_DELTA_MAGIC.length + 4 + GCM_AUTH_TAG_LENGTH) {
		throw new Error("OFFSITE_DELTA_CONTAINER_TOO_SHORT");
	}
	if (!container.subarray(0, OFFSITE_DELTA_MAGIC.length).equals(OFFSITE_DELTA_MAGIC)) {
		throw new Error("OFFSITE_DELTA_INVALID_MAGIC");
	}
	const headerLen = container.readUInt32BE(OFFSITE_DELTA_MAGIC.length);
	if (headerLen <= 0 || headerLen > 256 * 1024) {
		throw new Error("OFFSITE_DELTA_INVALID_HEADER_LENGTH");
	}
	const headerEnd = OFFSITE_DELTA_MAGIC.length + 4 + headerLen;
	if (container.length <= headerEnd + GCM_AUTH_TAG_LENGTH) {
		throw new Error("OFFSITE_DELTA_TRUNCATED_PAYLOAD");
	}

	const headerPrefix = container.subarray(0, headerEnd);
	const rawHeaderJson = container.subarray(OFFSITE_DELTA_MAGIC.length + 4, headerEnd).toString("utf8");
	const parsedHeader = offsiteDeltaHeaderSchema.safeParse(JSON.parse(rawHeaderJson));
	if (!parsedHeader.success) {
		throw new Error("OFFSITE_DELTA_CORRUPTED_HEADER");
	}
	const header = parsedHeader.data;
	const iv = Buffer.from(header.ivHex, "hex");
	const ciphertext = container.subarray(headerEnd, container.length - GCM_AUTH_TAG_LENGTH);
	const authTag = container.subarray(container.length - GCM_AUTH_TAG_LENGTH);

	const keysToTry =
		candidateKeys && candidateKeys.length > 0
			? candidateKeys
			: resolveBackupCandidateKeys(undefined, header.kid);
	if (keysToTry.length === 0) {
		throw new Error("OFFSITE_DELTA_NO_DECRYPTION_KEYS");
	}

	let lastErr: unknown = new Error("Unable to authenticate offsite delta container");
	for (const key of keysToTry) {
		try {
			const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, key, iv);
			decipher.setAAD(headerPrefix);
			decipher.setAuthTag(authTag);
			const gunzipped = zlib.gunzipSync(Buffer.concat([decipher.update(ciphertext), decipher.final()]), {
				maxOutputLength: 32 * 1024 * 1024,
			});
			const parsed: unknown = JSON.parse(gunzipped.toString("utf8"));
			const validatedPayload = offsiteDeltaPayloadSchema.safeParse(parsed);
			if (!validatedPayload.success) {
				throw new Error("OFFSITE_DELTA_INVALID_PAYLOAD_FORMAT");
			}
			return { header, payload: validatedPayload.data };
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), kid: header.kid },
				"[offsiteDeltaPush] Candidate key failed GCM decryption; trying next key",
			);
			lastErr = err;
		}
	}
	throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function isOfflineNetworkError(err: unknown): boolean {
	if (!err) return false;
	const message = err instanceof Error ? err.message : String(err);
	const causeCode =
		typeof err === "object" && err !== null && "cause" in err && typeof err.cause === "object" && err.cause !== null
			? String(Reflect.get(err.cause, "code") ?? "")
			: "";
	const directCode =
		typeof err === "object" && err !== null ? String(Reflect.get(err, "code") ?? "") : "";
	const code = causeCode || directCode;
	if (
		code === "ECONNREFUSED" ||
		code === "ENOTFOUND" ||
		code === "EAI_AGAIN" ||
		code === "ETIMEDOUT" ||
		code === "ECONNRESET" ||
		code === "EHOSTUNREACH" ||
		code === "ENETUNREACH" ||
		code === "UND_ERR_CONNECT_TIMEOUT"
	) {
		return true;
	}
	return /fetch failed|network|timed out|abort|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT/i.test(
		message,
	);
}

async function computeFileSha256Streaming(filePath: string): Promise<string> {
	const hash = crypto.createHash("sha256");
	const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
	for await (const chunk of stream) {
		hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return hash.digest("hex");
}

type StreamFetchInit = RequestInit & { duplex?: "half" };

function buildFetchBodyFromFile(filePath: string): {
	readonly stream: fs.ReadStream;
	readonly body: NonNullable<RequestInit["body"]>;
} {
	const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
	const webBody = new Response(Readable.toWeb(stream)).body ?? new Uint8Array(0);
	return { stream, body: webBody };
}

export function buildOffsiteNodeSignatureHeaders(params: {
	readonly organizationId: string;
	readonly artifactKind: "snapshot" | "delta";
	readonly sha256: string;
	readonly idempotencyKey: string;
	readonly privateKeyPem: string;
	readonly timestampMs?: number | undefined;
	readonly nonce?: string | undefined;
}): {
	readonly "x-dente-node-signature": string;
	readonly "x-dente-node-timestamp": string;
	readonly "x-dente-node-nonce": string;
} {
	const keyObject = crypto.createPrivateKey({ key: params.privateKeyPem, format: "pem" });
	if (keyObject.asymmetricKeyType !== "ed25519") {
		throw new Error("OFFSITE_NODE_SIGNING_KEY_MUST_BE_ED25519");
	}
	const timestampMs = String(params.timestampMs ?? Date.now());
	const nonce = params.nonce ?? crypto.randomBytes(16).toString("hex");
	if (nonce.length < 8 || nonce.length > 128) {
		throw new Error("OFFSITE_NODE_NONCE_INVALID_LENGTH");
	}
	const canonical = Buffer.from(
		`DENTE_OFFSITE_VAULT_INGEST:${params.organizationId}:${params.artifactKind}:${params.sha256.toLowerCase()}:${params.idempotencyKey}:${timestampMs}:${nonce}`,
		"utf8",
	);
	const signature = crypto.sign(null, canonical, keyObject).toString("base64url");
	return {
		"x-dente-node-signature": signature,
		"x-dente-node-timestamp": timestampMs,
		"x-dente-node-nonce": nonce,
	};
}

export async function defaultOffsiteHttpUpload(
	req: OffsiteHttpUploadRequest,
): Promise<OffsiteHttpUploadResponse> {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort(new Error(`Offsite upload timed out after ${req.timeoutMs}ms`));
	}, req.timeoutMs);
	timer.unref?.();

	const sigHeaders = req.nodePrivateKeyPem
		? buildOffsiteNodeSignatureHeaders({
				organizationId: req.organizationId,
				artifactKind: req.artifactKind,
				sha256: req.sha256,
				idempotencyKey: req.idempotencyKey,
				privateKeyPem: req.nodePrivateKeyPem,
			})
		: undefined;

	const headers: Record<string, string> = {
		"content-type": "application/octet-stream",
		"idempotency-key": req.idempotencyKey,
		"x-dente-clinic-id": req.organizationId,
		"x-dente-node-id": req.nodeId,
		"x-dente-artifact-kind": req.artifactKind,
		"x-dente-object-key": req.objectKey,
		"x-dente-fencing-epoch": String(req.fencingEpoch),
		"x-dente-payload-sha256": req.sha256,
		...(req.seqFrom !== undefined ? { "x-dente-seq-from": req.seqFrom } : {}),
		...(req.seqTo !== undefined ? { "x-dente-seq-to": req.seqTo } : {}),
		...(req.authToken ? { authorization: `Bearer ${req.authToken}` } : {}),
		...(sigHeaders ?? {}),
	};

	let fileStream: fs.ReadStream | null = null;
	try {
		const fetchInit: StreamFetchInit = {
			method: "POST",
			headers,
			signal: controller.signal,
		};
		if (typeof req.body === "string") {
			const built = buildFetchBodyFromFile(req.body);
			fileStream = built.stream;
			fetchInit.body = built.body;
			fetchInit.duplex = "half";
		} else {
			fetchInit.body = new Uint8Array(req.body);
		}
		const res = await fetch(req.url, {
			...fetchInit,
			signal: controller.signal,
		});
		const rawText = await res.text();
		let parsed: Record<string, unknown> | null = null;
		if (rawText.trim()) {
			try {
				const rawJson: unknown = JSON.parse(rawText);
				if (typeof rawJson === "object" && rawJson !== null && !Array.isArray(rawJson)) {
					parsed = Object.fromEntries(Object.entries(rawJson));
				}
			} catch (parseErr: unknown) {
				logger.debug(
					{ err: safeLogError(parseErr), status: res.status },
					"[offsiteDeltaPush] Non-JSON response from offsite ingest endpoint",
				);
			}
		}
		if (!res.ok) {
			return {
				ok: false,
				status: res.status,
				error:
					(typeof parsed?.message === "string" && parsed.message) ||
					(typeof parsed?.error === "string" && parsed.error) ||
					`HTTP ${res.status}`,
			};
		}
		return {
			ok: true,
			status: res.status,
			...(typeof parsed?.key === "string" ? { key: parsed.key } : { key: req.objectKey }),
			...(typeof parsed?.etag === "string" ? { etag: parsed.etag } : {}),
		};
	} finally {
		clearTimeout(timer);
		fileStream?.destroy();
	}
}

export interface PushOffsiteSyncDeltaOptions {
	readonly organizationId: string;
	readonly nodeId?: string | undefined;
	readonly fencingEpoch?: number | undefined;
	readonly batchSize?: number | undefined;
	readonly maxBatches?: number | undefined;
	readonly timeoutMs?: number | undefined;
	readonly storage?: IS3StorageAdapter | undefined;
	readonly s3Config?: Partial<S3StorageConfig> | undefined;
	readonly offsiteBackupUrl?: string | undefined;
	readonly offsiteAuthToken?: string | undefined;
	readonly nodePrivateKeyPem?: string | undefined;
	readonly httpTransport?: OffsiteHttpTransportFn | undefined;
	readonly runReadTx?: OffsitePushTxRunner | undefined;
	readonly runWriteTx?: OffsitePushTxRunner | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
}

export interface OffsiteDeltaBatchReceipt {
	readonly objectKey: string;
	readonly seqFrom: string;
	readonly seqTo: string;
	readonly rowCount: number;
	readonly sizeBytes: number;
	readonly sha256: string;
	readonly idempotencyKey: string;
}

export interface PushOffsiteSyncDeltaResult {
	readonly status:
		| "synced"
		| "up_to_date"
		| "not_configured"
		| "deferred_offline"
		| "upload_failed"
		| "encryption_key_missing";
	readonly transport: "s3_vault" | "cloud_relay_http" | "none";
	readonly clientId: string;
	readonly nodeId: string;
	readonly fencingEpoch: number;
	readonly watermarkBefore: string;
	readonly watermarkAfter: string;
	readonly uploadedBatches: number;
	readonly uploadedRows: number;
	readonly hasMore: boolean;
	readonly batches: readonly OffsiteDeltaBatchReceipt[];
	readonly error?: string | undefined;
}

function clampBoundedInt(value: number | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(value)));
}

/**
 * Pushes encrypted incremental `sync_change_log` deltas (`<= 250` rows per batch)
 * to S3 Vault or Cloud-Relay and advances `sync_device_watermarks` for
 * `offsite_cloud_backup:<nodeId>` strictly AFTER confirmed remote persistence.
 */
export async function pushOffsiteSyncDelta(
	options: PushOffsiteSyncDeltaOptions,
): Promise<PushOffsiteSyncDeltaResult> {
	const organizationId = options.organizationId;
	const nodeId = sanitizeOffsiteNodeId(options.nodeId);
	const clientId = buildOffsiteWatermarkClientId(nodeId);
	const fencingEpoch = Math.max(1, Math.trunc(options.fencingEpoch ?? 1));
	const batchSize = clampBoundedInt(
		options.batchSize,
		DEFAULT_OFFSITE_DELTA_BATCH_SIZE,
		1,
		MAX_OFFSITE_DELTA_BATCH_SIZE,
	);
	const maxBatches = clampBoundedInt(
		options.maxBatches,
		DEFAULT_OFFSITE_MAX_BATCHES,
		1,
		MAX_OFFSITE_MAX_BATCHES,
	);
	const timeoutMs = clampBoundedInt(options.timeoutMs, DEFAULT_OFFSITE_HTTP_TIMEOUT_MS, 1000, 120_000);

	const runReadTx: OffsitePushTxRunner =
		options.runReadTx ?? ((fn) => withTenantReadCtx(organizationId, fn));
	const runWriteTx: OffsitePushTxRunner =
		options.runWriteTx ?? ((fn) => withTenantWriteCtx(organizationId, fn));

	const keyResult = resolveEncryptionKeyWithKid();
	if ("error" in keyResult) {
		logger.warn(
			{ organizationId, nodeId, reason: keyResult.error },
			"[offsiteDeltaPush] Refusing offsite delta push without valid CLINIC_ENCRYPTION_KEY",
		);
		return {
			status: "encryption_key_missing",
			transport: "none",
			clientId,
			nodeId,
			fencingEpoch,
			watermarkBefore: "0",
			watermarkAfter: "0",
			uploadedBatches: 0,
			uploadedRows: 0,
			hasMore: false,
			batches: [],
			error: keyResult.error,
		};
	}

	const { initialWatermark, vaultState } = await runReadTx(async (tx) => {
		const [wm] = await tx
			.select({ lastSyncedSeqId: syncDeviceWatermarks.lastSyncedSeqId })
			.from(syncDeviceWatermarks)
			.where(
				and(
					eq(syncDeviceWatermarks.organizationId, organizationId),
					eq(syncDeviceWatermarks.clientId, clientId),
				),
			)
			.limit(1);
		const loadedVault = options.storage
			? undefined
			: await loadTenantBackupVaultStateInTx(tx, organizationId);
		return {
			initialWatermark: wm?.lastSyncedSeqId ?? 0n,
			vaultState: loadedVault,
		};
	});

	const target = resolveOffsiteBackupTarget({
		storage: options.storage,
		s3Config: options.s3Config,
		vaultState,
		offsiteBackupUrl: options.offsiteBackupUrl,
		offsiteAuthToken: options.offsiteAuthToken,
		nodePrivateKeyPem: options.nodePrivateKeyPem,
		env: options.env,
	});

	if (target.kind === "not_configured") {
		return {
			status: "not_configured",
			transport: "none",
			clientId,
			nodeId,
			fencingEpoch,
			watermarkBefore: initialWatermark.toString(),
			watermarkAfter: initialWatermark.toString(),
			uploadedBatches: 0,
			uploadedRows: 0,
			hasMore: false,
			batches: [],
			...(target.reasonRu ? { error: target.reasonRu } : {}),
		};
	}

	const httpUploadFn = options.httpTransport ?? defaultOffsiteHttpUpload;
	let cursorSeq = initialWatermark;
	let uploadedRows = 0;
	let hasMore = false;
	const batches: OffsiteDeltaBatchReceipt[] = [];

	for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
		const page = await runReadTx(async (tx) => {
			const logRows = await tx
				.select({
					seqId: syncChangeLog.seqId,
					id: syncChangeLog.id,
					entityKind: syncChangeLog.entityKind,
					entityId: syncChangeLog.entityId,
					op: syncChangeLog.op,
					changedAt: syncChangeLog.changedAt,
				})
				.from(syncChangeLog)
				.where(
					and(
						eq(syncChangeLog.organizationId, organizationId),
						gt(syncChangeLog.seqId, cursorSeq),
					),
				)
				.orderBy(asc(syncChangeLog.seqId))
				.limit(batchSize + 1);

			if (logRows.length === 0) {
				return null;
			}

			const pageHasMore = logRows.length > batchSize;
			const slice = logRows.slice(0, batchSize);
			const hydrated = await SyncStreamTransport.pullChanges(organizationId, undefined, {
				sinceSeq: Number(cursorSeq),
				limit: batchSize,
				tx,
			});

			return {
				rows: slice,
				pageHasMore,
				hydrated,
			};
		});

		if (!page || page.rows.length === 0) {
			hasMore = false;
			break;
		}

		const firstRow = page.rows[0];
		const lastRow = page.rows[page.rows.length - 1];
		if (!firstRow || !lastRow) {
			hasMore = false;
			break;
		}

		const seqFrom = firstRow.seqId.toString();
		const seqTo = lastRow.seqId.toString();
		const idempotencyKey = deriveOffsiteIdempotencyKey([
			"offsite-delta",
			organizationId,
			nodeId,
			String(fencingEpoch),
			seqFrom,
			seqTo,
		]);
		const objectKey = `offsite-deltas/${organizationId}/${nodeId}/epoch_${fencingEpoch}_seq_${seqFrom}_${seqTo}.dentedl1.enc`;

		const deltaPayload: OffsiteDeltaPayload = {
			format: "DENTE_OFFSITE_DELTA_V1",
			organizationId,
			nodeId,
			fencingEpoch,
			seqFrom,
			seqTo,
			capturedAt: new Date().toISOString(),
			changes: page.rows.map((r) => ({
				seqId: r.seqId.toString(),
				id: r.id,
				entityKind: r.entityKind,
				entityId: r.entityId,
				op: r.op,
				changedAt: r.changedAt.toISOString(),
			})),
			entities: {
				patients: page.hydrated.patients,
				visits: page.hydrated.visits,
				visitDiaries: page.hydrated.visitDiaries,
				payments: page.hydrated.payments,
				appointments: page.hydrated.appointments,
				toothStates: page.hydrated.toothStates,
				tombstones: page.hydrated.tombstones,
				invoices: page.hydrated.invoices ?? [],
				treatmentPlans: page.hydrated.treatmentPlans ?? [],
				treatmentItems: page.hydrated.treatmentItems ?? [],
				clinicalTasks: page.hydrated.clinicalTasks ?? [],
				serviceCatalogItems: page.hydrated.serviceCatalogItems ?? [],
				chairs: page.hydrated.chairs ?? [],
				users: page.hydrated.users ?? [],
				familyGroups: page.hydrated.familyGroups ?? [],
				dmsGuaranteeLetters: page.hydrated.dmsGuaranteeLetters ?? [],
			},
		};

		const encrypted = encryptOffsiteDeltaContainer({
			payload: deltaPayload,
			encryptionKey32Bytes: keyResult.key,
			kid: keyResult.kid,
		});

		try {
			if (target.kind === "s3_vault") {
				await target.storage.upload(
					objectKey,
					encrypted.buffer,
					"application/octet-stream",
				);
			} else {
				const uploadRes = await httpUploadFn({
					url: target.ingestUrl,
					artifactKind: "delta",
					organizationId,
					nodeId,
					objectKey,
					fencingEpoch,
					idempotencyKey,
					sha256: encrypted.sha256,
					sizeBytes: encrypted.buffer.length,
					seqFrom,
					seqTo,
					authToken: target.authToken,
					nodePrivateKeyPem: target.nodePrivateKeyPem,
					body: encrypted.buffer,
					timeoutMs,
				});
				if (!uploadRes.ok) {
					logger.warn(
						{
							organizationId,
							nodeId,
							seqFrom,
							seqTo,
							status: uploadRes.status,
							error: uploadRes.error,
						},
						"[offsiteDeltaPush] Remote offsite vault rejected encrypted delta batch; watermark preserved",
					);
					return {
						status: uploadRes.status >= 500 || uploadRes.status === 0 ? "deferred_offline" : "upload_failed",
						transport: target.kind,
						clientId,
						nodeId,
						fencingEpoch,
						watermarkBefore: initialWatermark.toString(),
						watermarkAfter: cursorSeq.toString(),
						uploadedBatches: batches.length,
						uploadedRows,
						hasMore: true,
						batches,
						error: uploadRes.error ?? `HTTP ${uploadRes.status}`,
					};
				}
			}
		} catch (err: unknown) {
			const offline = isOfflineNetworkError(err);
			logger.warn(
				{ err: safeLogError(err), organizationId, nodeId, seqFrom, seqTo, offline },
				"[offsiteDeltaPush] Offsite delta upload failed; watermark strictly NOT advanced",
			);
			return {
				status: offline ? "deferred_offline" : "upload_failed",
				transport: target.kind,
				clientId,
				nodeId,
				fencingEpoch,
				watermarkBefore: initialWatermark.toString(),
				watermarkAfter: cursorSeq.toString(),
				uploadedBatches: batches.length,
				uploadedRows,
				hasMore: true,
				batches,
				error: err instanceof Error ? err.message : String(err),
			};
		}

		// STRICT ATOMICITY: advance watermark ONLY after confirmed remote persistence!
		await runWriteTx(async (tx) => {
			await SyncQueueManager.upsertDeviceWatermark({
				tx,
				organizationId,
				clientId,
				lastSyncedSeqId: lastRow.seqId,
			});
		});

		cursorSeq = lastRow.seqId;
		uploadedRows += page.rows.length;
		hasMore = page.pageHasMore;
		batches.push({
			objectKey,
			seqFrom,
			seqTo,
			rowCount: page.rows.length,
			sizeBytes: encrypted.buffer.length,
			sha256: encrypted.sha256,
			idempotencyKey,
		});

		if (!page.pageHasMore) {
			break;
		}
	}

	return {
		status: batches.length > 0 ? "synced" : "up_to_date",
		transport: target.kind,
		clientId,
		nodeId,
		fencingEpoch,
		watermarkBefore: initialWatermark.toString(),
		watermarkAfter: cursorSeq.toString(),
		uploadedBatches: batches.length,
		uploadedRows,
		hasMore,
		batches,
	};
}

export interface PushOffsiteEncryptedSnapshotOptions {
	readonly organizationId: string;
	readonly nodeId?: string | undefined;
	readonly fencingEpoch?: number | undefined;
	readonly backupType?: CloudBackupType | undefined;
	readonly mnemonic?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly storage?: IS3StorageAdapter | undefined;
	readonly s3Config?: Partial<S3StorageConfig> | undefined;
	readonly offsiteBackupUrl?: string | undefined;
	readonly offsiteAuthToken?: string | undefined;
	readonly nodePrivateKeyPem?: string | undefined;
	readonly httpTransport?: OffsiteHttpTransportFn | undefined;
	readonly runReadTx?: OffsitePushTxRunner | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
	readonly backupDir?: string | undefined;
	readonly confirmShrinkAnomaly?: boolean | undefined;
	readonly allowLegacyDerivedMnemonic?: boolean | undefined;
}

export type OffsiteKeyDerivationMode = "explicit_bip39" | "legacy_clinic_key_hkdf";

export interface PushOffsiteEncryptedSnapshotResult {
	readonly status:
		| "uploaded"
		| "not_configured"
		| "deferred_offline"
		| "upload_failed"
		| "encryption_key_missing";
	readonly transport: "s3_vault" | "cloud_relay_http" | "none";
	readonly backupId?: string | undefined;
	readonly remoteKey?: string | undefined;
	readonly sizeBytes?: number | undefined;
	readonly sha256?: string | undefined;
	readonly keyDerivationMode?: OffsiteKeyDerivationMode | undefined;
	readonly rotatedDeleted?: readonly string[] | undefined;
	readonly shrinkAnomalyDetected?: boolean | undefined;
	readonly previousHealthySizeBytes?: number | undefined;
	readonly error?: string | undefined;
}

/**
 * Creates a streaming `DENTETB2` encrypted tenant snapshot and uploads it offsite:
 * - to S3 Vault via `createCloudBackup` (`AES-256-GCM` + GFS 7/4/12 rotation), OR
 * - streamed directly (0 `readFileSync`) to Cloud-Relay `/api/offsite-vault/ingest`.
 */
export async function pushOffsiteEncryptedSnapshot(
	options: PushOffsiteEncryptedSnapshotOptions,
): Promise<PushOffsiteEncryptedSnapshotResult> {
	const organizationId = options.organizationId;
	const nodeId = sanitizeOffsiteNodeId(options.nodeId);
	const fencingEpoch = Math.max(1, Math.trunc(options.fencingEpoch ?? 1));
	const timeoutMs = clampBoundedInt(options.timeoutMs, DEFAULT_OFFSITE_HTTP_TIMEOUT_MS * 2, 1000, 180_000);

	const keyResult = resolveEncryptionKeyWithKid();
	if ("error" in keyResult) {
		return {
			status: "encryption_key_missing",
			transport: "none",
			error: keyResult.error,
		};
	}

	const runReadTx: OffsitePushTxRunner =
		options.runReadTx ?? ((fn) => withTenantReadCtx(organizationId, fn));
	const { orgMeta, vaultState } = await runReadTx(async (tx) => {
		const [org] = await tx
			.select({ ogrn: organizations.ogrn, inn: organizations.inn })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		const loadedVault = options.storage
			? undefined
			: await loadTenantBackupVaultStateInTx(tx, organizationId);
		return { orgMeta: org ?? null, vaultState: loadedVault };
	});
	const target = resolveOffsiteBackupTarget({
		storage: options.storage,
		s3Config: options.s3Config,
		vaultState,
		offsiteBackupUrl: options.offsiteBackupUrl,
		offsiteAuthToken: options.offsiteAuthToken,
		nodePrivateKeyPem: options.nodePrivateKeyPem,
		env: options.env,
	});
	if (target.kind === "not_configured") {
		return {
			status: "not_configured",
			transport: "none",
			...(target.reasonRu ? { error: target.reasonRu } : {}),
		};
	}
	const ogrn = orgMeta?.ogrn?.trim() || orgMeta?.inn?.trim() || organizationId;

	const localSnapshot = await createTenantEncryptedBackup(organizationId, {
		backupDir: options.backupDir,
	});
	if (!localSnapshot.success || !localSnapshot.filePath) {
		return {
			status: "upload_failed",
			transport: target.kind,
			error: localSnapshot.error ?? "Не удалось сформировать зашифрованный снимок DENTETB2.",
		};
	}

	const localPath = localSnapshot.filePath;
	const localSha256 = localSnapshot.sha256 ?? (await computeFileSha256Streaming(localPath));
	const localSizeBytes = localSnapshot.sizeBytes ?? (await fsp.stat(localPath)).size;

	try {
		if (target.kind === "s3_vault") {
			const env = options.env ?? process.env;
			const explicitMnemonic =
				options.mnemonic?.trim() || env.DENTE_CLOUD_BACKUP_MNEMONIC?.trim() || "";
			let mnemonic: string;
			let keyDerivationMode: OffsiteKeyDerivationMode;
			if (explicitMnemonic) {
				if (!validateMnemonic(explicitMnemonic)) {
					logger.warn(
						{ organizationId, nodeId },
						"[offsiteDeltaPush] Refusing S3 snapshot upload: explicit DENTE_CLOUD_BACKUP_MNEMONIC failed BIP39 validation",
					);
					return {
						status: "encryption_key_missing",
						transport: "none",
						error:
							"Указанная резервная фраза (DENTE_CLOUD_BACKUP_MNEMONIC) некорректна. Загрузка отменена, чтобы не зашифровать копию другим ключом.",
					};
				}
				mnemonic = explicitMnemonic;
				keyDerivationMode = "explicit_bip39";
			} else if (
				env.NODE_ENV === "production" &&
				options.allowLegacyDerivedMnemonic !== true &&
				env.DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION !== "1"
			) {
				logger.warn(
					{ organizationId, nodeId },
					"[offsiteDeltaPush] Refusing S3 snapshot upload in production without explicit DENTE_CLOUD_BACKUP_MNEMONIC (key separation)",
				);
				return {
					status: "encryption_key_missing",
					transport: "none",
					error:
						"Для выгрузки снимков в S3 в рабочем режиме задайте отдельную резервную фразу DENTE_CLOUD_BACKUP_MNEMONIC (для миграции старых копий можно явно включить DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION=1).",
				};
			} else {
				logger.warn(
					{ organizationId, nodeId },
					"[offsiteDeltaPush] DENTE_CLOUD_BACKUP_MNEMONIC is unset; using legacy HKDF derivation from CLINIC_ENCRYPTION_KEY",
				);
				mnemonic = deriveDeterministicBackupMnemonic(keyResult.key, organizationId);
				keyDerivationMode = "legacy_clinic_key_hkdf";
			}

			// Anti-Ransomware Shrink Guard: if previous healthy snapshot was significantly larger (>50% drop),
			// keep ALL previous healthy GFS versions intact (skipRotation=true) and flag anomaly!
			let previousHealthySizeBytes: number | undefined;
			let shrinkAnomalyDetected = false;
			try {
				const existingBackups = await target.storage.list(`backups/${organizationId}/`);
				if (existingBackups.length > 0) {
					const maxPrevSize = existingBackups.reduce((max, obj) => Math.max(max, obj.size), 0);
					if (
						maxPrevSize >= SHRINK_ANOMALY_MIN_BASELINE_BYTES &&
						localSizeBytes < Math.floor(maxPrevSize * SHRINK_ANOMALY_RATIO_THRESHOLD) &&
						options.confirmShrinkAnomaly !== true
					) {
						shrinkAnomalyDetected = true;
						previousHealthySizeBytes = maxPrevSize;
						logger.warn(
							{
								organizationId,
								nodeId,
								localSizeBytes,
								previousHealthySizeBytes: maxPrevSize,
							},
							"[offsiteDeltaPush] Anti-ransomware shrink anomaly (>50% drop); preserving previous GFS snapshots (skipRotation=true)",
						);
					}
				}
			} catch (listErr: unknown) {
				logger.warn(
					{ err: safeLogError(listErr), organizationId },
					"[offsiteDeltaPush] Could not list prior S3 backups for shrink check; continuing upload safely",
				);
			}

			const uploaded = await createCloudBackup({
				mnemonic,
				orgId: organizationId,
				ogrn,
				payload: localPath,
				backupType: options.backupType,
				storage: target.storage,
				compression: "none",
				skipRotation: shrinkAnomalyDetected,
				meta: {
					sourceFormat: "DENTETB2",
					nodeId,
					fencingEpoch,
					localSha256,
					localSizeBytes,
					keyDerivationMode,
					...(shrinkAnomalyDetected
						? { shrinkAnomalyDetected: true, previousHealthySizeBytes }
						: {}),
				},
			});
			return {
				status: "uploaded",
				transport: "s3_vault",
				backupId: uploaded.backupId,
				remoteKey: uploaded.key,
				sizeBytes: uploaded.size,
				sha256: localSha256,
				keyDerivationMode,
				rotatedDeleted: uploaded.rotation.deleted,
				...(shrinkAnomalyDetected
					? { shrinkAnomalyDetected: true, previousHealthySizeBytes }
					: {}),
			};
		}

		const idempotencyKey = deriveOffsiteIdempotencyKey([
			"offsite-snapshot",
			organizationId,
			nodeId,
			String(fencingEpoch),
			localSha256,
		]);
		const objectKey = `offsite-snapshots/${organizationId}/${nodeId}/snapshot_${localSha256.slice(0, 16)}.dentalbackup`;
		const httpUploadFn = options.httpTransport ?? defaultOffsiteHttpUpload;
		const uploadRes = await httpUploadFn({
			url: target.ingestUrl,
			artifactKind: "snapshot",
			organizationId,
			nodeId,
			objectKey,
			fencingEpoch,
			idempotencyKey,
			sha256: localSha256,
			sizeBytes: localSizeBytes,
			authToken: target.authToken,
			nodePrivateKeyPem: target.nodePrivateKeyPem,
			body: localPath,
			timeoutMs,
		});
		if (!uploadRes.ok) {
			return {
				status: uploadRes.status >= 500 || uploadRes.status === 0 ? "deferred_offline" : "upload_failed",
				transport: "cloud_relay_http",
				error: uploadRes.error ?? `HTTP ${uploadRes.status}`,
			};
		}
		return {
			status: "uploaded",
			transport: "cloud_relay_http",
			backupId: `snap_${localSha256.slice(0, 12)}`,
			remoteKey: uploadRes.key ?? objectKey,
			sizeBytes: localSizeBytes,
			sha256: localSha256,
		};
	} catch (err: unknown) {
		const offline = isOfflineNetworkError(err);
		logger.warn(
			{ err: safeLogError(err), organizationId, nodeId, offline },
			"[offsiteDeltaPush] Offsite encrypted snapshot upload failed",
		);
		return {
			status: offline ? "deferred_offline" : "upload_failed",
			transport: target.kind,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}
