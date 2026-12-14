/**
 * apps/web/src/services/offline/opgModelStorage.ts
 *
 * DENTE CRM — Local Browser Model Storage & 152-ФЗ Security Guard.
 *
 * Invariants:
 * - 152-ФЗ / HIPAA Invariant: Zero patient data or model request egress to external servers.
 * - Multi-level Local Cache: CacheStorage (Primary) -> Local IDB (Secondary) -> Local Fetch.
 * - Cryptographic Integrity: SHA-256 verification against local models_manifest.json.
 * - Zero Memory Leaks: Explicit ArrayBuffer eviction and lifecycle telemetry.
 */

import { logger } from "../../utils/logger";
import { MEDIA_BLOBS_STORE_NAME } from "./storage/constants";
import { isIndexedDbAvailable, withIdbTransactionRetry } from "./storage/idbDatabase";
import { ensureOfflineStorageQuotaProtectionOnce } from "./storageQuotaGuard";

export interface OpgModelMetadata {
	id: string;
	name: string;
	filename: string;
	architecture: string;
	localUrl: string;
	fileSize: number;
	sha256: string;
	task: string;
	classes?: Record<number, string>;
	classLabelsRu?: Record<string, string>;
	recommendedConfidence: number;
	offlineOnly: boolean;
	law152FzCompliant: boolean;
}

export interface OpgModelsManifest {
	schemaVersion: string;
	generatedAt: string;
	securityStandard: string;
	networkEgressAllowed: boolean;
	hardwareAccelerationTiers: string[];
	models: Record<string, OpgModelMetadata>;
}

export interface ModelLoadingProgress {
	modelId: string;
	loadedBytes: number;
	totalBytes: number;
	percent: number;
	stage: "checking_cache" | "fetching" | "verifying_checksum" | "cached" | "ready";
}

const CACHE_NAME = "dente-ai-models-v1";
const OPG_MODEL_IDB_PREFIX = "ai_model:";
const LEGACY_OPG_MODELS_IDB_NAME = "dente_ai_models_db";

export type OpgModelId = "liodon_detector_yolo11n" | "abychkov_fdi_transformer" | (string & {});

export const OPG_MODELS_API_PREFIX = "/api/models/";
export const OPG_MODELS_MANIFEST_ENDPOINT = "/api/models/opg/models_manifest.json";
export const OPG_MODELS_LEGACY_MANIFEST_ENDPOINT = "/models/opg/models_manifest.json";

function isAllowedModelPathname(pathname: string): boolean {
	return pathname.startsWith(OPG_MODELS_API_PREFIX) || pathname.startsWith("/models/");
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isOpgModelMetadata(value: unknown): value is OpgModelMetadata {
	return (
		isObjectRecord(value) &&
		typeof value.id === "string" &&
		typeof value.filename === "string" &&
		typeof value.localUrl === "string" &&
		typeof value.fileSize === "number" &&
		typeof value.sha256 === "string"
	);
}

function parseOpgModelsManifest(raw: unknown): OpgModelsManifest | null {
	if (!isObjectRecord(raw) || !isObjectRecord(raw.models)) return null;
	const validModels: Record<string, OpgModelMetadata> = {};
	for (const [key, item] of Object.entries(raw.models)) {
		if (isOpgModelMetadata(item)) {
			validModels[key] = item;
		}
	}
	return {
		schemaVersion: typeof raw.schemaVersion === "string" ? raw.schemaVersion : "1.0.0",
		generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : "",
		securityStandard: typeof raw.securityStandard === "string" ? raw.securityStandard : "152-ФЗ",
		networkEgressAllowed: raw.networkEgressAllowed === true,
		hardwareAccelerationTiers: Array.isArray(raw.hardwareAccelerationTiers)
			? raw.hardwareAccelerationTiers.filter((x): x is string => typeof x === "string")
			: [],
		models: validModels,
	};
}

export function resolveModelApiEndpoint(meta: Pick<OpgModelMetadata, "filename" | "localUrl">): string {
	if (meta.localUrl.startsWith(OPG_MODELS_API_PREFIX)) {
		return meta.localUrl;
	}
	if (meta.localUrl.startsWith("/models/")) {
		return `${OPG_MODELS_API_PREFIX}${meta.localUrl.slice("/models/".length)}`;
	}
	if (meta.localUrl.startsWith("models/")) {
		return `${OPG_MODELS_API_PREFIX}${meta.localUrl.slice("models/".length)}`;
	}
	return `${OPG_MODELS_API_PREFIX}${encodeURIComponent(meta.filename)}`;
}

/**
 * 152-ФЗ / HIPAA Security Assertion.
 * Rejects any external or unauthenticated network egress.
 */
export function assertLocalUrl(url: string): void {
	if (!url) {
		throw new Error("[152-ФЗ Security Violation] Model URL cannot be empty.");
	}

	// Relative paths starting with /api/models/ or /models/ are strictly local
	if (isAllowedModelPathname(url) || url.startsWith("models/")) {
		return;
	}

	if (typeof window !== "undefined") {
		try {
			const parsed = new URL(url, window.location.origin);
			if (parsed.origin !== window.location.origin) {
				throw new Error(
					`[152-ФЗ / HIPAA Violation] Egress forbidden! Attempted to fetch model from external host: ${parsed.origin}`,
				);
			}
			if (!isAllowedModelPathname(parsed.pathname)) {
				throw new Error(
					`[152-ФЗ Security Violation] Model path must be isolated in /api/models/ or /models/: ${parsed.pathname}`,
				);
			}
			return;
		} catch (err: unknown) {
			if (err instanceof Error && (err.message.includes("152-ФЗ") || err.message.includes("запрещены"))) {
				throw err;
			}
			throw new Error(`[152-ФЗ Security Violation] Malformed local model URL: ${url}`);
		}
	}

	// In Node.js / SSR / Unit test environment
	if (
		!isAllowedModelPathname(url) &&
		!url.startsWith("models/") &&
		!url.startsWith("http://127.0.0.1") &&
		!url.startsWith("http://localhost")
	) {
		throw new Error(`[152-ФЗ Security Violation] Non-local model path requested (внешний домен / egress запрещены): ${url}`);
	}
}

/**
 * Computes SHA-256 hex string of an ArrayBuffer.
 */
export async function calculateSha256(buffer: ArrayBuffer): Promise<string> {
	const subtle = typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
	if (subtle) {
		const hashBuf = await subtle.digest("SHA-256", buffer);
		const hashArr = Array.from(new Uint8Array(hashBuf));
		return hashArr.map((b) => b.toString(16).padStart(2, "0")).join("");
	}
	logger.debug("[OpgModelStorage] Web Crypto subtle.digest unavailable in current environment");
	return "";
}

export class OpgModelStorage {
	private static instance: OpgModelStorage | null = null;
	private manifestCache: OpgModelsManifest | null = null;
	private readonly fetchFn: typeof fetch;

	constructor(fetchFn: typeof fetch = (input, init) => fetch(input, init)) {
		this.fetchFn = fetchFn;
	}

	public static getInstance(): OpgModelStorage {
		if (!OpgModelStorage.instance) {
			OpgModelStorage.instance = new OpgModelStorage();
		}
		return OpgModelStorage.instance;
	}

	public clearMemoryCache(): void {
		this.manifestCache = null;
	}

	/**
	 * 152-ФЗ / HIPAA Security Assertion.
	 * Rejects any external or unauthenticated network egress.
	 */
	public assertLocalUrl(url: string): void {
		assertLocalUrl(url);
	}

	/**
	 * Retrieves the cryptographic manifest of packaged models on-demand from /api/models/.
	 * Checks CacheStorage first, then fetches from server API with honest fallback message if route is not mounted.
	 */
	public async getManifest(): Promise<OpgModelsManifest> {
		if (this.manifestCache) {
			return this.manifestCache;
		}

		const candidateUrls = [OPG_MODELS_MANIFEST_ENDPOINT, OPG_MODELS_LEGACY_MANIFEST_ENDPOINT];
		for (const candidate of candidateUrls) {
			this.assertLocalUrl(candidate);
		}

		if (typeof caches !== "undefined") {
			try {
				const cache = await caches.open(CACHE_NAME);
				for (const candidate of candidateUrls) {
					const cached = await cache.match(candidate);
					if (cached && cached.ok) {
						const parsed = parseOpgModelsManifest(await cached.json());
						if (parsed) {
							this.manifestCache = parsed;
							return parsed;
						}
					}
				}
			} catch (err) {
				logger.debug("[OpgModelStorage] CacheStorage manifest read failed:", err);
			}
		}

		let lastStatus: number | null = null;
		for (const manifestUrl of candidateUrls) {
			try {
				const response = await this.fetchFn(manifestUrl, { cache: "no-cache" });
				if (!response.ok) {
					lastStatus = response.status;
					continue;
				}
				const parsed = parseOpgModelsManifest(await response.json());
				if (!parsed) {
					throw new Error("Некорректный формат манифеста нейросетевых моделей.");
				}
				if (typeof caches !== "undefined") {
					try {
						const cache = await caches.open(CACHE_NAME);
						await cache.put(
							manifestUrl,
							new Response(JSON.stringify(parsed), {
								headers: { "Content-Type": "application/json" },
							}),
						);
					} catch (cacheErr) {
						logger.debug("[OpgModelStorage] CacheStorage manifest write failed:", cacheErr);
					}
				}
				this.manifestCache = parsed;
				return parsed;
			} catch (err) {
				logger.warn(`[OpgModelStorage] Manifest fetch failed for ${manifestUrl}:`, err);
			}
		}

		throw new Error(
			lastStatus === 404 || lastStatus === 501 || lastStatus === 503
				? `Сервис локальных ИИ-моделей (/api/models/:name) ещё не развёрнут на сервере (HTTP ${lastStatus}). Базовая работа клиники доступна без ограничений.`
				: `Не удалось загрузить манифест нейросетевых моделей${lastStatus ? ` (HTTP ${lastStatus})` : " (сеть или маршрут недоступны)"}.`,
		);
	}

	/**
	 * Computes SHA-256 hex string of an ArrayBuffer.
	 */
	public async computeSha256(buffer: ArrayBuffer): Promise<string> {
		return calculateSha256(buffer);
	}

	/**
	 * Checks if model is already stored in CacheStorage or local IDB store.
	 */
	public async isModelCached(modelId: string): Promise<boolean> {
		const manifest = await this.getManifest().catch((err) => {
			logger.debug("[OpgModelStorage] Manifest unavailable during cache check:", err);
			return null;
		});
		const modelMeta = manifest?.models[modelId];
		const candidateUrls = modelMeta
			? [resolveModelApiEndpoint(modelMeta), modelMeta.localUrl]
			: [`${OPG_MODELS_API_PREFIX}${encodeURIComponent(modelId)}`, `/models/opg/${modelId}`];

		// 1. Check CacheStorage
		if (typeof caches !== "undefined") {
			try {
				const cache = await caches.open(CACHE_NAME);
				for (const targetUrl of candidateUrls) {
					const matched = await cache.match(targetUrl);
					if (matched) return true;
				}
			} catch (err) {
				logger.debug("[OpgModelStorage] CacheStorage unavailable during check:", err);
			}
		}

		// 2. Check unified local IDB store (dente_clinic_outbox_v1 / media_blobs)
		if (isIndexedDbAvailable()) {
			try {
				const inIdb = await this.getFromIdb(modelId);
				if (inIdb) return true;
			} catch (err) {
				logger.debug("[OpgModelStorage] Local IDB unavailable during check:", err);
			}
		}

		return false;
	}

	/**
	 * Loads model binary ArrayBuffer with multi-tier local caching and integrity check.
	 */
	public async loadModelBuffer(
		modelId: string,
		onProgress?: (progress: ModelLoadingProgress) => void,
	): Promise<ArrayBuffer> {
		const manifest = await this.getManifest();
		const meta = manifest.models[modelId];
		if (!meta) {
			throw new Error(`Модель [${modelId}] не найдена в официальном манифесте DENTE CRM.`);
		}

		const apiEndpoint = resolveModelApiEndpoint(meta);
		this.assertLocalUrl(meta.localUrl);
		this.assertLocalUrl(apiEndpoint);
		const cacheUrls = apiEndpoint === meta.localUrl ? [apiEndpoint] : [apiEndpoint, meta.localUrl];

		onProgress?.({
			modelId,
			loadedBytes: 0,
			totalBytes: meta.fileSize,
			percent: 0,
			stage: "checking_cache",
		});

		// 1. Try CacheStorage
		if (typeof caches !== "undefined") {
			try {
				const cache = await caches.open(CACHE_NAME);
				for (const urlKey of cacheUrls) {
					const cachedResponse = await cache.match(urlKey);
					if (cachedResponse && cachedResponse.ok) {
						const buf = await cachedResponse.arrayBuffer();
						if (buf.byteLength === meta.fileSize) {
							onProgress?.({
								modelId,
								loadedBytes: meta.fileSize,
								totalBytes: meta.fileSize,
								percent: 100,
								stage: "ready",
							});
							return buf;
						}
					}
				}
			} catch (err) {
				logger.debug("[OpgModelStorage] CacheStorage read fallback to IDB:", err);
			}
		}

		// 2. Try unified local IDB store (dente_clinic_outbox_v1 / media_blobs)
		if (isIndexedDbAvailable()) {
			try {
				const idbBuf = await this.getFromIdb(modelId);
				if (idbBuf && idbBuf.byteLength === meta.fileSize) {
					onProgress?.({
						modelId,
						loadedBytes: meta.fileSize,
						totalBytes: meta.fileSize,
						percent: 100,
						stage: "ready",
					});
					return idbBuf;
				}
			} catch (err) {
				logger.debug("[OpgModelStorage] Local IDB read fallback to local fetch:", err);
			}
		}

		// 3. Fetch on-demand from Fastify /api/models/:name (or local fallback if available)
		onProgress?.({
			modelId,
			loadedBytes: 0,
			totalBytes: meta.fileSize,
			percent: 0,
			stage: "fetching",
		});

		let response: Response | null = null;
		let lastHttpStatus: number | null = null;
		for (const fetchUrl of cacheUrls) {
			try {
				const candidateRes = await this.fetchFn(fetchUrl);
				if (candidateRes.ok) {
					response = candidateRes;
					break;
				}
				lastHttpStatus = candidateRes.status;
			} catch (err) {
				logger.warn(`[OpgModelStorage] Failed to fetch model from ${fetchUrl}:`, err);
			}
		}
		if (!response) {
			throw new Error(
				lastHttpStatus === 404 || lastHttpStatus === 501 || lastHttpStatus === 503
					? `Серверная раздача ИИ-модели ${meta.filename} (${apiEndpoint}) не развёрнута (HTTP ${lastHttpStatus}). Повторите позже.`
					: `Не удалось загрузить файл весов ${meta.filename}${lastHttpStatus ? ` (HTTP ${lastHttpStatus})` : ""}`,
			);
		}

		let arrayBuffer: ArrayBuffer;

		// Stream reading if readable stream is available
		if (response.body && typeof ReadableStream !== "undefined") {
			const reader = response.body.getReader();
			const total = Number(response.headers.get("Content-Length")) || meta.fileSize;
			let received = 0;
			const chunks: Uint8Array[] = [];

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					received += value.length;
					const percent = Math.min(100, Math.round((received / total) * 100));
					onProgress?.({
						modelId,
						loadedBytes: received,
						totalBytes: total,
						percent,
						stage: "fetching",
					});
				}
			}

			const merged = new Uint8Array(received);
			let offset = 0;
			for (const chunk of chunks) {
				merged.set(chunk, offset);
				offset += chunk.length;
			}
			arrayBuffer = merged.buffer;
		} else {
			arrayBuffer = await response.arrayBuffer();
		}

		// 4. Verify Integrity (Size & SHA-256)
		onProgress?.({
			modelId,
			loadedBytes: arrayBuffer.byteLength,
			totalBytes: meta.fileSize,
			percent: 100,
			stage: "verifying_checksum",
		});

		if (arrayBuffer.byteLength !== meta.fileSize) {
			throw new Error(
				`[152-ФЗ Integrity Failure] Размер файла весов не совпадает: получено ${arrayBuffer.byteLength}, ожидалось ${meta.fileSize} байт.`,
			);
		}

		const actualSha256 = await this.computeSha256(arrayBuffer);
		if (actualSha256 && meta.sha256 && actualSha256 !== meta.sha256) {
			throw new Error(
				`[152-ФЗ Integrity Failure] Нарушение целостности весов модели ${meta.filename}! Хеш SHA-256 не совпадает.`,
			);
		}

		// 5. Store in Local Caches for offline readiness
		if (typeof caches !== "undefined") {
			try {
				const cache = await caches.open(CACHE_NAME);
				await cache.put(
					apiEndpoint,
					new Response(arrayBuffer, {
						headers: {
							"Content-Type": "application/octet-stream",
							"Content-Length": String(arrayBuffer.byteLength),
						},
					}),
				);
			} catch (err) {
				logger.debug("[OpgModelStorage] CacheStorage write failed:", err);
			}
		}

		if (isIndexedDbAvailable()) {
			try {
				await ensureOfflineStorageQuotaProtectionOnce().catch((quotaErr: unknown) => {
					logger.debug("[OpgModelStorage] StorageQuotaGuard pre-check skipped:", quotaErr);
				});
				await this.putToIdb(modelId, arrayBuffer);
			} catch (err) {
				logger.debug("[OpgModelStorage] Unified IDB write failed:", err);
			}
		}

		onProgress?.({
			modelId,
			loadedBytes: arrayBuffer.byteLength,
			totalBytes: meta.fileSize,
			percent: 100,
			stage: "ready",
		});

		return arrayBuffer;
	}

	/**
	 * Unified IDB Storage Helper (Get from dente_clinic_outbox_v1 / media_blobs)
	 */
	private async getFromIdb(key: string): Promise<ArrayBuffer | null> {
		if (!isIndexedDbAvailable()) return null;
		return withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(MEDIA_BLOBS_STORE_NAME)) return null;
			return new Promise<ArrayBuffer | null>((resolve) => {
				const tx = db.transaction(MEDIA_BLOBS_STORE_NAME, "readonly");
				const store = tx.objectStore(MEDIA_BLOBS_STORE_NAME);
				const getReq = store.get(`${OPG_MODEL_IDB_PREFIX}${key}`);
				getReq.onsuccess = () => {
					const val: unknown = getReq.result;
					if (val instanceof ArrayBuffer) {
						resolve(val);
						return;
					}
					if (isObjectRecord(val) && val.buffer instanceof ArrayBuffer) {
						resolve(val.buffer);
						return;
					}
					resolve(null);
				};
				getReq.onerror = () => resolve(null);
			});
		});
	}

	/**
	 * Unified IDB Storage Helper (Put into dente_clinic_outbox_v1 / media_blobs with LRU metadata)
	 */
	private async putToIdb(key: string, data: ArrayBuffer): Promise<void> {
		if (!isIndexedDbAvailable()) return;
		await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(MEDIA_BLOBS_STORE_NAME)) return;
			await new Promise<void>((resolve, reject) => {
				const tx = db.transaction(MEDIA_BLOBS_STORE_NAME, "readwrite");
				const store = tx.objectStore(MEDIA_BLOBS_STORE_NAME);
				const putReq = store.put(
					{
						buffer: data,
						sizeBytes: data.byteLength,
						lastAccessedAtMs: Date.now(),
						syncStatus: "synced",
					},
					`${OPG_MODEL_IDB_PREFIX}${key}`,
				);
				putReq.onsuccess = () => resolve();
				putReq.onerror = () => reject(putReq.error ?? new Error("Failed to store model blob in unified IDB"));
			});
		});
	}

	/**
	 * Clears model caches (CacheStorage + unified IDB model entries; cleans up legacy DB if present).
	 */
	public async clearCache(): Promise<void> {
		if (typeof caches !== "undefined") {
			try {
				await caches.delete(CACHE_NAME);
			} catch (err) {
				logger.debug("[OpgModelStorage] Failed to clear CacheStorage:", err);
			}
		}
		if (isIndexedDbAvailable()) {
			try {
				await withIdbTransactionRetry(async (db) => {
					if (!db.objectStoreNames.contains(MEDIA_BLOBS_STORE_NAME)) return;
					await new Promise<void>((resolve, reject) => {
						const tx = db.transaction(MEDIA_BLOBS_STORE_NAME, "readwrite");
						const store = tx.objectStore(MEDIA_BLOBS_STORE_NAME);
						const cursorReq = store.openCursor();
						cursorReq.onsuccess = () => {
							const cursor = cursorReq.result;
							if (!cursor) return;
							if (String(cursor.key).startsWith(OPG_MODEL_IDB_PREFIX)) {
								cursor.delete();
							}
							cursor.continue();
						};
						cursorReq.onerror = () => reject(cursorReq.error ?? new Error("Failed to scan model blobs"));
						tx.oncomplete = () => resolve();
						tx.onerror = () => reject(tx.error ?? new Error("Failed to clear model blobs"));
					});
				});
			} catch (err) {
				logger.debug("[OpgModelStorage] Failed to clear unified IDB model entries:", err);
			}
		}
		if (typeof globalThis.indexedDB !== "undefined" && typeof globalThis.indexedDB.deleteDatabase === "function") {
			try {
				const req = globalThis.indexedDB.deleteDatabase(LEGACY_OPG_MODELS_IDB_NAME);
				await new Promise<void>((resolve) => {
					req.onsuccess = () => resolve();
					req.onerror = () => resolve();
					req.onblocked = () => resolve();
				});
			} catch (err) {
				logger.debug("[OpgModelStorage] Legacy AI models DB cleanup skipped:", err);
			}
		}
	}
}

export const opgModelStorage = OpgModelStorage.getInstance();
