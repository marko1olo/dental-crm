/**
 * offlineDictationSpool.ts — Шифрованный локальный буфер голосовой диктовки
 * для экранированных рентген-кабинетов и нестабильного соединения.
 *
 * - Хранилище: локальная база браузера (`dente_offline_dictation_spool_v1`) с in-memory fallback для тестов.
 * - Шифрование: WebCrypto AES-256-GCM с эфемерным ключом в памяти сессии и 96-битным IV.
 * - Конечный автомат: recording_offline -> spooled_encrypted -> draining -> merged_to_draft -> crypto_shredded.
 * - Автоочистка: крипто-уничтожение после подписи визита или по истечении 24 часов.
 */

import { generateUuidV7 } from "@dental/shared";
import { clientLogger } from "../logging/clientLogger";
import { onClinicEvent } from "../../lib/clinicEventBus";

export const OFFLINE_DICTATION_SPOOL_DB_NAME = "dente_offline_dictation_spool_v1";
export const OFFLINE_DICTATION_SPOOL_DB_VERSION = 1;
export const OFFLINE_DICTATION_SPOOL_STORE = "spool_chunks";
export const SPOOL_TTL_MS = 24 * 60 * 60 * 1000;

export type SpoolChunkState =
	| "recording_offline"
	| "spooled_encrypted"
	| "draining"
	| "merged_to_draft"
	| "crypto_shredded";

export type SpoolSpeakerRole = "doctor" | "patient" | "assistant";

export interface EncryptedSpoolChunkRecord {
	readonly spoolChunkId: string;
	readonly visitId: string;
	readonly patientId: string | null;
	readonly segmentSeq: number;
	readonly startMs: number;
	readonly endMs: number;
	readonly speakerRole: SpoolSpeakerRole;
	readonly mimeType: string;
	readonly sha256: string;
	readonly ivBase64: string;
	readonly ciphertextBase64: string;
	readonly keyEpoch: string;
	readonly capturedAtIso: string;
	readonly expiresAtIso: string;
	readonly state: SpoolChunkState;
}

export interface DecryptedSpoolChunkPayload {
	readonly spoolChunkId: string;
	readonly visitId: string;
	readonly patientId: string | null;
	readonly segmentSeq: number;
	readonly startMs: number;
	readonly endMs: number;
	readonly speakerRole: SpoolSpeakerRole;
	readonly mimeType: string;
	readonly sha256: string;
	readonly transcriptText: string;
	readonly audioBytes: Uint8Array;
	readonly capturedAtIso: string;
}

export interface EnqueueSpoolChunkInput {
	readonly visitId: string;
	readonly patientId?: string | null | undefined;
	readonly segmentSeq: number;
	readonly startMs: number;
	readonly endMs: number;
	readonly speakerRole?: SpoolSpeakerRole | undefined;
	readonly mimeType?: string | undefined;
	readonly transcriptText?: string | undefined;
	readonly audioBytes?: Uint8Array | undefined;
}

export interface SpoolStatusSummary {
	readonly pendingCount: number;
	readonly drainingCount: number;
	readonly isOffline: boolean;
}

export type SpoolDrainUploader = (
	chunk: DecryptedSpoolChunkPayload,
	headers: { readonly "Idempotency-Key": string },
) => Promise<{ readonly ok: boolean }>;

interface SpoolStorageBackend {
	getAll(): Promise<EncryptedSpoolChunkRecord[]>;
	put(record: EncryptedSpoolChunkRecord): Promise<void>;
	delete(spoolChunkId: string): Promise<void>;
	clear(): Promise<void>;
}

class InMemorySpoolBackend implements SpoolStorageBackend {
	private readonly records = new Map<string, EncryptedSpoolChunkRecord>();

	async getAll(): Promise<EncryptedSpoolChunkRecord[]> {
		return Array.from(this.records.values()).sort(
			(a, b) => a.segmentSeq - b.segmentSeq || a.capturedAtIso.localeCompare(b.capturedAtIso),
		);
	}

	async put(record: EncryptedSpoolChunkRecord): Promise<void> {
		this.records.set(record.spoolChunkId, record);
	}

	async delete(spoolChunkId: string): Promise<void> {
		this.records.delete(spoolChunkId);
	}

	async clear(): Promise<void> {
		this.records.clear();
	}
}

class IndexedDbSpoolBackend implements SpoolStorageBackend {
	private dbPromise: Promise<IDBDatabase> | null = null;

	private getDb(): Promise<IDBDatabase> {
		if (this.dbPromise) return this.dbPromise;
		this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
			if (typeof window === "undefined" || !("indexedDB" in window) || !window.indexedDB) {
				reject(new Error("Локальное хранилище записи недоступно в текущем окружении"));
				return;
			}
			const request = window.indexedDB.open(
				OFFLINE_DICTATION_SPOOL_DB_NAME,
				OFFLINE_DICTATION_SPOOL_DB_VERSION,
			);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains(OFFLINE_DICTATION_SPOOL_STORE)) {
					const store = db.createObjectStore(OFFLINE_DICTATION_SPOOL_STORE, {
						keyPath: "spoolChunkId",
					});
					store.createIndex("visitId", "visitId");
					store.createIndex("expiresAtIso", "expiresAtIso");
				}
			};
			request.onsuccess = () => {
				const db = request.result;
				db.onversionchange = () => {
					db.close();
					this.dbPromise = null;
				};
				db.onclose = () => {
					this.dbPromise = null;
				};
				resolve(db);
			};
			request.onerror = () => {
				this.dbPromise = null;
				reject(request.error ?? new Error("Не удалось открыть локальное хранилище записи"));
			};
		});
		return this.dbPromise;
	}

	async getAll(): Promise<EncryptedSpoolChunkRecord[]> {
		const db = await this.getDb();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([OFFLINE_DICTATION_SPOOL_STORE], "readonly");
			const req = tx.objectStore(OFFLINE_DICTATION_SPOOL_STORE).getAll();
			req.onsuccess = () => {
				const rawList: unknown = req.result;
				const list = Array.isArray(rawList)
					? (rawList.filter((item): item is EncryptedSpoolChunkRecord =>
							typeof item === "object" &&
							item !== null &&
							"spoolChunkId" in item &&
							typeof item.spoolChunkId === "string",
						))
					: [];
				list.sort(
					(a, b) => a.segmentSeq - b.segmentSeq || a.capturedAtIso.localeCompare(b.capturedAtIso),
				);
				resolve(list);
			};
			req.onerror = () => reject(req.error ?? new Error("Ошибка чтения локальной записи"));
		});
	}

	async put(record: EncryptedSpoolChunkRecord): Promise<void> {
		const db = await this.getDb();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([OFFLINE_DICTATION_SPOOL_STORE], "readwrite");
			const req = tx.objectStore(OFFLINE_DICTATION_SPOOL_STORE).put(record);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error ?? new Error("Ошибка сохранения фрагмента записи"));
		});
	}

	async delete(spoolChunkId: string): Promise<void> {
		const db = await this.getDb();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([OFFLINE_DICTATION_SPOOL_STORE], "readwrite");
			const req = tx.objectStore(OFFLINE_DICTATION_SPOOL_STORE).delete(spoolChunkId);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error ?? new Error("Ошибка удаления фрагмента записи"));
		});
	}

	async clear(): Promise<void> {
		const db = await this.getDb();
		return new Promise((resolve, reject) => {
			const tx = db.transaction([OFFLINE_DICTATION_SPOOL_STORE], "readwrite");
			const req = tx.objectStore(OFFLINE_DICTATION_SPOOL_STORE).clear();
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error ?? new Error("Ошибка очистки локального буфера"));
		});
	}
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i] ?? 0);
	}
	if (typeof btoa === "function") {
		return btoa(binary);
	}
	return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(encoded: string): Uint8Array {
	if (typeof atob === "function") {
		const binary = atob(encoded);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) {
			out[i] = binary.charCodeAt(i);
		}
		return out;
	}
	return new Uint8Array(Buffer.from(encoded, "base64"));
}

function zeroFillBytes(buf: Uint8Array): void {
	buf.fill(0);
}

interface SerializedEnvelope {
	readonly transcriptText: string;
	readonly audioBase64: string;
}

function isSerializedEnvelope(val: unknown): val is SerializedEnvelope {
	return (
		typeof val === "object" &&
		val !== null &&
		"transcriptText" in val &&
		typeof val.transcriptText === "string" &&
		"audioBase64" in val &&
		typeof val.audioBase64 === "string"
	);
}

async function computeSha256Hex(data: Uint8Array): Promise<string> {
	const cryptoObj = globalThis.crypto;
	if (!cryptoObj?.subtle) {
		throw new Error("WebCrypto недоступен для вычисления контрольной суммы");
	}
	const copy = new Uint8Array(data.byteLength);
	copy.set(data);
	const hashBuf = await cryptoObj.subtle.digest("SHA-256", copy);
	const hashArr = new Uint8Array(hashBuf);
	let hex = "";
	for (let i = 0; i < hashArr.length; i += 1) {
		hex += (hashArr[i] ?? 0).toString(16).padStart(2, "0");
	}
	return hex;
}

export class OfflineDictationSpoolManager {
	private readonly storage: SpoolStorageBackend;
	private readonly listeners = new Set<() => void>();
	private sessionKey: CryptoKey | null = null;
	private keyEpoch = generateUuidV7();
	private isDraining = false;

	constructor(storage?: SpoolStorageBackend) {
		if (storage) {
			this.storage = storage;
		} else {
			const hasIdb =
				typeof window !== "undefined" &&
				"indexedDB" in window &&
				window.indexedDB !== null;
			this.storage = hasIdb ? new IndexedDbSpoolBackend() : new InMemorySpoolBackend();
		}
	}

	private async ensureSessionKey(): Promise<CryptoKey> {
		if (this.sessionKey) return this.sessionKey;
		const cryptoObj = globalThis.crypto;
		if (!cryptoObj?.subtle) {
			throw new Error("Локальное шифрование недоступно в текущем окружении");
		}
		this.keyEpoch = generateUuidV7();
		this.sessionKey = await cryptoObj.subtle.generateKey(
			{ name: "AES-GCM", length: 256 },
			false,
			["encrypt", "decrypt"],
		);
		return this.sessionKey;
	}

	private notify(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (err) {
				clientLogger.warn("[offlineDictationSpool] Listener error:", err);
			}
		}
	}

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	public async purgeExpiredChunks(): Promise<number> {
		const nowMs = Date.now();
		const all = await this.storage.getAll();
		let purged = 0;
		for (const rec of all) {
			const expMs = Date.parse(rec.expiresAtIso);
			if (!Number.isFinite(expMs) || expMs <= nowMs) {
				await this.storage.delete(rec.spoolChunkId);
				purged += 1;
			}
		}
		if (purged > 0) this.notify();
		return purged;
	}

	public async enqueueChunk(input: EnqueueSpoolChunkInput): Promise<EncryptedSpoolChunkRecord> {
		await this.purgeExpiredChunks();
		const cryptoObj = globalThis.crypto;
		if (!cryptoObj?.subtle || typeof cryptoObj.getRandomValues !== "function") {
			throw new Error("Локальное шифрование записи недоступно");
		}

		const key = await this.ensureSessionKey();
		const iv = cryptoObj.getRandomValues(new Uint8Array(12));
		const rawAudio = input.audioBytes ? new Uint8Array(input.audioBytes) : new Uint8Array(0);
		const envelope: SerializedEnvelope = {
			transcriptText: input.transcriptText ?? "",
			audioBase64: bytesToBase64(rawAudio),
		};
		const plaintextBytes = new TextEncoder().encode(JSON.stringify(envelope));
		const sha256 = await computeSha256Hex(plaintextBytes);

		const plainCopy = new Uint8Array(plaintextBytes.byteLength);
		plainCopy.set(plaintextBytes);
		const ivCopy = new Uint8Array(iv.byteLength);
		ivCopy.set(iv);

		const cipherBuffer = await cryptoObj.subtle.encrypt(
			{ name: "AES-GCM", iv: ivCopy },
			key,
			plainCopy,
		);

		zeroFillBytes(rawAudio);
		zeroFillBytes(plaintextBytes);
		zeroFillBytes(plainCopy);

		const nowMs = Date.now();
		const record: EncryptedSpoolChunkRecord = {
			spoolChunkId: generateUuidV7(),
			visitId: input.visitId,
			patientId: input.patientId ?? null,
			segmentSeq: input.segmentSeq,
			startMs: input.startMs,
			endMs: Math.max(input.startMs, input.endMs),
			speakerRole: input.speakerRole ?? "doctor",
			mimeType: input.mimeType ?? "audio/ogg;codecs=opus",
			sha256,
			ivBase64: bytesToBase64(iv),
			ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
			keyEpoch: this.keyEpoch,
			capturedAtIso: new Date(nowMs).toISOString(),
			expiresAtIso: new Date(nowMs + SPOOL_TTL_MS).toISOString(),
			state: "spooled_encrypted",
		};

		await this.storage.put(record);
		this.notify();
		return record;
	}

	public async decryptChunk(
		record: EncryptedSpoolChunkRecord,
	): Promise<DecryptedSpoolChunkPayload | null> {
		if (!this.sessionKey || record.keyEpoch !== this.keyEpoch) {
			return null;
		}
		const cryptoObj = globalThis.crypto;
		if (!cryptoObj?.subtle) {
			return null;
		}
		const ivBytes = base64ToBytes(record.ivBase64);
		const cipherBytes = base64ToBytes(record.ciphertextBase64);
		const ivCopy = new Uint8Array(ivBytes.byteLength);
		ivCopy.set(ivBytes);
		const cipherCopy = new Uint8Array(cipherBytes.byteLength);
		cipherCopy.set(cipherBytes);

		const decryptedBuffer = await cryptoObj.subtle.decrypt(
			{ name: "AES-GCM", iv: ivCopy },
			this.sessionKey,
			cipherCopy,
		);
		const decryptedBytes = new Uint8Array(decryptedBuffer);
		const computedHash = await computeSha256Hex(decryptedBytes);
		if (computedHash !== record.sha256) {
			zeroFillBytes(decryptedBytes);
			throw new Error("Нарушена целостность локального фрагмента записи");
		}
		const decodedText = new TextDecoder().decode(decryptedBytes);
		zeroFillBytes(decryptedBytes);
		const parsed: unknown = JSON.parse(decodedText);
		if (!isSerializedEnvelope(parsed)) {
			throw new Error("Некорректный формат локального фрагмента записи");
		}
		return {
			spoolChunkId: record.spoolChunkId,
			visitId: record.visitId,
			patientId: record.patientId,
			segmentSeq: record.segmentSeq,
			startMs: record.startMs,
			endMs: record.endMs,
			speakerRole: record.speakerRole,
			mimeType: record.mimeType,
			sha256: record.sha256,
			transcriptText: parsed.transcriptText,
			audioBytes: base64ToBytes(parsed.audioBase64),
			capturedAtIso: record.capturedAtIso,
		};
	}

	public async listVisitChunks(visitId: string): Promise<EncryptedSpoolChunkRecord[]> {
		await this.purgeExpiredChunks();
		const all = await this.storage.getAll();
		return all.filter((r) => r.visitId === visitId && r.state !== "crypto_shredded");
	}

	public async getStatusSummary(visitId?: string | null): Promise<SpoolStatusSummary> {
		const all = await this.storage.getAll();
		const scoped = visitId ? all.filter((r) => r.visitId === visitId) : all;
		const pendingCount = scoped.filter(
			(r) => r.state === "recording_offline" || r.state === "spooled_encrypted",
		).length;
		const drainingCount = scoped.filter((r) => r.state === "draining").length;
		const isOffline =
			typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
				? !navigator.onLine
				: false;
		return { pendingCount, drainingCount, isOffline };
	}

	public async drainVisitSpool(
		visitId: string,
		uploader: SpoolDrainUploader,
	): Promise<{ readonly mergedCount: number; readonly failedCount: number }> {
		if (this.isDraining) {
			return { mergedCount: 0, failedCount: 0 };
		}
		this.isDraining = true;
		let mergedCount = 0;
		let failedCount = 0;

		try {
			const chunks = await this.listVisitChunks(visitId);
			for (const chunk of chunks) {
				if (chunk.state === "merged_to_draft") continue;

				await this.storage.put({ ...chunk, state: "draining" });
				this.notify();

				try {
					const payload = await this.decryptChunk(chunk);
					if (!payload) {
						failedCount += 1;
						await this.storage.put({ ...chunk, state: "spooled_encrypted" });
						continue;
					}
					const res = await uploader(payload, {
						"Idempotency-Key": chunk.spoolChunkId,
					});
					zeroFillBytes(payload.audioBytes);

					if (res.ok) {
						await this.storage.put({ ...chunk, state: "merged_to_draft" });
						mergedCount += 1;
					} else {
						await this.storage.put({ ...chunk, state: "spooled_encrypted" });
						failedCount += 1;
					}
				} catch (err) {
					clientLogger.warn("[offlineDictationSpool] Drain failed for chunk:", err);
					await this.storage.put({ ...chunk, state: "spooled_encrypted" });
					failedCount += 1;
				}
				this.notify();
			}
			return { mergedCount, failedCount };
		} finally {
			this.isDraining = false;
			this.notify();
		}
	}

	public async shredVisitSpool(visitId: string): Promise<number> {
		const all = await this.storage.getAll();
		let shreddedCount = 0;
		for (const chunk of all) {
			if (chunk.visitId === visitId) {
				await this.storage.delete(chunk.spoolChunkId);
				shreddedCount += 1;
			}
		}
		const remaining = await this.storage.getAll();
		if (remaining.length === 0) {
			this.sessionKey = null;
			this.keyEpoch = generateUuidV7();
		}
		this.notify();
		return shreddedCount;
	}

	public async shredAll(): Promise<void> {
		await this.storage.clear();
		this.sessionKey = null;
		this.keyEpoch = generateUuidV7();
		this.notify();
	}
}

export const globalOfflineDictationSpool = new OfflineDictationSpoolManager();

let lifecycleBound = false;

export function initOfflineDictationSpoolLifecycle(): () => void {
	if (lifecycleBound) {
		return () => {};
	}
	lifecycleBound = true;
	const unsubCompleted = onClinicEvent("visit:completed", (detail) => {
		if (
			typeof detail === "object" &&
			detail !== null &&
			"visitId" in detail &&
			typeof detail.visitId === "string"
		) {
			void globalOfflineDictationSpool.shredVisitSpool(detail.visitId);
		}
	});
	const unsubStatus = onClinicEvent("visit:status-changed", (detail) => {
		if (
			typeof detail === "object" &&
			detail !== null &&
			"visitId" in detail &&
			typeof detail.visitId === "string" &&
			"status" in detail &&
			detail.status === "signed"
		) {
			void globalOfflineDictationSpool.shredVisitSpool(detail.visitId);
		}
	});
	return () => {
		unsubCompleted();
		unsubStatus();
		lifecycleBound = false;
	};
}
