/**
 * apps/api/src/security/keyRing.ts
 *
 * Единый KeyRing DENTE CRM (S1-B Security & Session Hardening):
 * 1. Ротация ключей подписи токенов (AUTH_TOKEN_SECRET / AUTH_TOKEN_SECRETS / DENTE_AUTH_SIGNING_KEYS_JSON)
 *    с поддержкой активного `kid`, окна ротации `retired`-ключей и мгновенного отказа `revoked`-ключей.
 * 2. Мульти-ключевое шифрование AES-256-GCM с доменным разделением (HKDF/HMAC-SHA256)
 *    и форматом конверта `v1:<kid>:<base64url_iv>:<base64url_tag>:<base64url_ciphertext>`
 *    + обратной совместимостью со старым `enc:v1:<hex_iv>:<hex_tag>:<hex_ct>`.
 * 3. Жёсткий отказ (fail-closed) на слабые/известные ключи в production.
 */

import crypto, {
	createCipheriv,
	createDecipheriv,
	createHash,
	createHmac,
	randomBytes,
} from "node:crypto";
import {
	BANNED_SECRETS,
	authTokenSecret,
	registerAuthSecretResetHook,
} from "./authSecret.js";
import { namedDevelopmentModeActive } from "./bypass.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { verifyToken, signToken } from "../utils/cryptoHelper.js";

const logger = createApiLogger("keyRing");

const MIN_PRODUCTION_KEY_LENGTH = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
export const KEYRING_ENVELOPE_PREFIX = "v1:";
export const LEGACY_VAULT_PREFIX = "enc:v1:";
export const PUBLIC_SAMPLE_ENCRYPTION_KEY = "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET";

export type KeyRingKeyStatus = "active" | "retired" | "revoked";

export interface SigningKeyEntry {
	readonly kid: string;
	readonly secret: string;
	readonly status: KeyRingKeyStatus;
}

export interface EncryptionKeyEntry {
	readonly kid: string;
	readonly rawKey: Buffer;
	readonly status: KeyRingKeyStatus;
}

export class KeyRingConfigurationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "KeyRingConfigurationError";
	}
}

export class KeyRingCryptoError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "KeyRingCryptoError";
	}
}

let cachedSigningRing: readonly SigningKeyEntry[] | null = null;
let cachedEncryptionRing: readonly EncryptionKeyEntry[] | null = null;

function isProductionSecurityMode(): boolean {
	return !namedDevelopmentModeActive();
}

function parseRevokedKidSet(): Set<string> {
	const raw = process.env.DENTE_REVOKED_KEY_IDS?.trim();
	if (!raw) return new Set();
	return new Set(
		raw
			.split(",")
			.map((item) => item.trim())
			.filter((item) => item.length > 0),
	);
}

function assertSecretStrength(
	secret: string,
	label: string,
	minLen = MIN_PRODUCTION_KEY_LENGTH,
): void {
	if (BANNED_SECRETS.has(secret) || secret === PUBLIC_SAMPLE_ENCRYPTION_KEY) {
		throw new KeyRingConfigurationError(
			`${label} совпадает с публичным тестовым значением из репозитория.`,
		);
	}
	if (isProductionSecurityMode() && secret.length < minLen) {
		throw new KeyRingConfigurationError(
			`${label} слишком короткий для production (требуется >= ${minLen} символов).`,
		);
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeStatus(
	rawStatus: unknown,
	activeFlag: unknown,
	revokedFlag: unknown,
	kid: string,
	revokedSet: ReadonlySet<string>,
	defaultStatus: KeyRingKeyStatus,
): KeyRingKeyStatus {
	if (revokedFlag === true || revokedSet.has(kid) || rawStatus === "revoked") {
		return "revoked";
	}
	if (rawStatus === "retired") {
		return "retired";
	}
	if (activeFlag === true || rawStatus === "active") {
		return "active";
	}
	return defaultStatus;
}

function parseSigningKeysEnv(
	revokedSet: ReadonlySet<string>,
): SigningKeyEntry[] {
	const entries: SigningKeyEntry[] = [];
	const seenKids = new Set<string>();

	const pushEntry = (
		kid: string,
		secret: string,
		status: KeyRingKeyStatus,
	): void => {
		const cleanKid = kid.trim();
		const cleanSecret = secret.trim();
		if (!cleanKid || !cleanSecret) return;
		assertSecretStrength(cleanSecret, `SigningKey(${cleanKid})`);
		if (seenKids.has(cleanKid)) return;
		seenKids.add(cleanKid);
		entries.push({
			kid: cleanKid,
			secret: cleanSecret,
			status: revokedSet.has(cleanKid) ? "revoked" : status,
		});
	};

	const rawJson = process.env.DENTE_AUTH_SIGNING_KEYS_JSON?.trim();
	if (rawJson) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawJson);
		} catch (error) {
			throw new KeyRingConfigurationError(
				`Некорректный JSON в DENTE_AUTH_SIGNING_KEYS_JSON: ${error instanceof Error ? error.message : String(error)}`,
			);
		}

		if (Array.isArray(parsed)) {
			for (let index = 0; index < parsed.length; index++) {
				const item = parsed[index];
				if (!isPlainRecord(item)) continue;
				const kid =
					typeof item.kid === "string" && item.kid.trim()
						? item.kid.trim()
						: `k${index + 1}`;
				const secret =
					typeof item.secret === "string" ? item.secret : "";
				const status = normalizeStatus(
					item.status,
					item.active,
					item.revoked,
					kid,
					revokedSet,
					index === 0 ? "active" : "retired",
				);
				pushEntry(kid, secret, status);
			}
		} else if (isPlainRecord(parsed) && isPlainRecord(parsed.keys)) {
			const activeKid =
				typeof parsed.activeKid === "string" ? parsed.activeKid.trim() : "";
			for (const [kid, val] of Object.entries(parsed.keys)) {
				if (typeof val === "string") {
					pushEntry(
						kid,
						val,
						kid === activeKid ? "active" : "retired",
					);
				} else if (isPlainRecord(val) && typeof val.secret === "string") {
					const status = normalizeStatus(
						val.status,
						val.active ?? kid === activeKid,
						val.revoked,
						kid,
						revokedSet,
						kid === activeKid ? "active" : "retired",
					);
					pushEntry(kid, val.secret, status);
				}
			}
		} else {
			throw new KeyRingConfigurationError(
				"DENTE_AUTH_SIGNING_KEYS_JSON должен быть массивом или объектом { activeKid, keys }.",
			);
		}
	}

	const rawList = process.env.AUTH_TOKEN_SECRETS?.trim();
	if (rawList) {
		const tokens = rawList
			.split(",")
			.map((item) => item.trim())
			.filter((item) => item.length > 0);
		for (let index = 0; index < tokens.length; index++) {
			const token = tokens[index];
			if (!token) continue;
			const eqIdx = token.indexOf("=");
			let kid: string;
			let secret: string;
			if (eqIdx > 0) {
				kid = token.slice(0, eqIdx).trim();
				secret = token.slice(eqIdx + 1).trim();
			} else {
				kid = `s${index + 1}`;
				secret = token;
			}
			const hasActiveAlready = entries.some((e) => e.status === "active");
			const status: KeyRingKeyStatus =
				!hasActiveAlready && index === 0 ? "active" : "retired";
			pushEntry(kid, secret, status);
		}
	}

	// Primary / legacy AUTH_TOKEN_SECRET is always included (if configured or dev-generated)
	// so existing tokens stay verifiable across rotation unless its kid is explicitly revoked.
	const hasExplicitConfigured = entries.length > 0;
	const singleEnvConfigured = process.env.AUTH_TOKEN_SECRET?.trim();
	if (!hasExplicitConfigured || singleEnvConfigured) {
		const singleSecret = authTokenSecret();
		const hasActiveAlready = entries.some((e) => e.status === "active");
		const fallbackKid = hasExplicitConfigured ? "legacy" : "primary";
		if (!entries.some((e) => e.secret === singleSecret)) {
			pushEntry(
				fallbackKid,
				singleSecret,
				hasActiveAlready ? "retired" : "active",
			);
		}
	}

	return entries;
}

export function getAuthSigningKeyRing(): readonly SigningKeyEntry[] {
	if (cachedSigningRing) return cachedSigningRing;
	const revokedSet = parseRevokedKidSet();
	const ring = parseSigningKeysEnv(revokedSet);
	const activeKeys = ring.filter((entry) => entry.status === "active");
	if (activeKeys.length === 0) {
		throw new KeyRingConfigurationError(
			"В KeyRing подписи токенов нет ни одного активного ключа (проверьте DENTE_AUTH_SIGNING_KEYS_JSON / AUTH_TOKEN_SECRETS / DENTE_REVOKED_KEY_IDS).",
		);
	}
	cachedSigningRing = ring;
	return cachedSigningRing;
}

export function getActiveSigningKey(): { kid: string; secret: string } {
	const ring = getAuthSigningKeyRing();
	const active = ring.find((entry) => entry.status === "active");
	if (!active) {
		throw new KeyRingConfigurationError(
			"Активный ключ подписи в KeyRing не найден.",
		);
	}
	return { kid: active.kid, secret: active.secret };
}

export function signTokenWithKeyRing(
	payload: Record<string, unknown>,
	ttlSeconds = 60 * 60 * 12,
): { token: string; keyId: string } {
	const active = getActiveSigningKey();
	const token = signToken(
		{
			...payload,
			kid: active.kid,
		},
		active.secret,
		ttlSeconds,
	);
	return { token, keyId: active.kid };
}

function peekUnverifiedKid(token: string): string | null {
	try {
		const dotIdx = token.indexOf(".");
		if (dotIdx <= 0) return null;
		const rawData = token.slice(0, dotIdx);
		const parsed: unknown = JSON.parse(
			Buffer.from(rawData, "base64url").toString("utf8"),
		);
		if (!isPlainRecord(parsed)) return null;
		return typeof parsed.kid === "string" && parsed.kid.trim()
			? parsed.kid.trim()
			: null;
	} catch (error) {
		logger.debug({ error }, "Failed to decode unverified token kid header");
		return null;
	}
}

export function verifyTokenWithKeyRing(
	token: string,
	explicitSecret?: string,
): Record<string, unknown> | null {
	if (explicitSecret !== undefined) {
		return verifyToken(token, explicitSecret);
	}
	const ring = getAuthSigningKeyRing();
	const tokenKid = peekUnverifiedKid(token);

	if (tokenKid) {
		const matched = ring.find((entry) => entry.kid === tokenKid);
		if (!matched || matched.status === "revoked") {
			return null;
		}
		return verifyToken(token, matched.secret);
	}

	// Legacy token without `kid`: verify against active and non-revoked retired keys.
	for (const entry of ring) {
		if (entry.status === "revoked") continue;
		const payload = verifyToken(token, entry.secret);
		if (payload) return payload;
	}
	return null;
}

export function normalizeAes256KeyMaterial(
	rawMaterial: string,
	label: string,
): Buffer {
	const trimmed = rawMaterial.trim();
	assertSecretStrength(trimmed, label, MIN_PRODUCTION_KEY_LENGTH);

	if (/^[0-9a-f]{64}$/i.test(trimmed)) {
		return Buffer.from(trimmed, "hex");
	}

	const utf8Bytes = Buffer.from(trimmed, "utf8");
	if (utf8Bytes.length === 32) {
		return utf8Bytes;
	}
	if (isProductionSecurityMode() && utf8Bytes.length < 32) {
		throw new KeyRingConfigurationError(
			`${label} короче 32 байт для AES-256-GCM.`,
		);
	}
	return createHash("sha256").update(utf8Bytes).digest();
}

function parseEncryptionKeysEnv(
	revokedSet: ReadonlySet<string>,
): EncryptionKeyEntry[] {
	const entries: EncryptionKeyEntry[] = [];
	const seenKids = new Set<string>();

	const pushEntry = (
		kid: string,
		rawMaterial: string,
		status: KeyRingKeyStatus,
	): void => {
		const cleanKid = kid.trim();
		const cleanMat = rawMaterial.trim();
		if (!cleanKid || !cleanMat) return;
		const rawKey = normalizeAes256KeyMaterial(
			cleanMat,
			`EncryptionKey(${cleanKid})`,
		);
		if (seenKids.has(cleanKid)) return;
		seenKids.add(cleanKid);
		entries.push({
			kid: cleanKid,
			rawKey,
			status: revokedSet.has(cleanKid) ? "revoked" : status,
		});
	};

	const rawJson = process.env.DENTE_ENCRYPTION_KEYS_JSON?.trim();
	if (rawJson) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawJson);
		} catch (error) {
			throw new KeyRingConfigurationError(
				`Некорректный JSON в DENTE_ENCRYPTION_KEYS_JSON: ${error instanceof Error ? error.message : String(error)}`,
			);
		}

		if (Array.isArray(parsed)) {
			for (let index = 0; index < parsed.length; index++) {
				const item = parsed[index];
				if (!isPlainRecord(item)) continue;
				const kid =
					typeof item.kid === "string" && item.kid.trim()
						? item.kid.trim()
						: `ek${index + 1}`;
				const keyStr =
					typeof item.key === "string"
						? item.key
						: typeof item.secret === "string"
							? item.secret
							: "";
				const status = normalizeStatus(
					item.status,
					item.active,
					item.revoked,
					kid,
					revokedSet,
					index === 0 ? "active" : "retired",
				);
				pushEntry(kid, keyStr, status);
			}
		} else if (isPlainRecord(parsed) && isPlainRecord(parsed.keys)) {
			const activeKid =
				typeof parsed.activeKid === "string" ? parsed.activeKid.trim() : "";
			for (const [kid, val] of Object.entries(parsed.keys)) {
				if (typeof val === "string") {
					pushEntry(kid, val, kid === activeKid ? "active" : "retired");
				} else if (isPlainRecord(val)) {
					const keyStr =
						typeof val.key === "string"
							? val.key
							: typeof val.secret === "string"
								? val.secret
								: "";
					const status = normalizeStatus(
						val.status,
						val.active ?? kid === activeKid,
						val.revoked,
						kid,
						revokedSet,
						kid === activeKid ? "active" : "retired",
					);
					pushEntry(kid, keyStr, status);
				}
			}
		} else {
			throw new KeyRingConfigurationError(
				"DENTE_ENCRYPTION_KEYS_JSON должен быть массивом или объектом { activeKid, keys }.",
			);
		}
	}

	const rawList = process.env.CLINIC_ENCRYPTION_KEYS?.trim();
	if (rawList) {
		const items = rawList
			.split(",")
			.map((item) => item.trim())
			.filter((item) => item.length > 0);
		for (let index = 0; index < items.length; index++) {
			const item = items[index];
			if (!item) continue;
			const eqIdx = item.indexOf("=");
			const kid = eqIdx > 0 ? item.slice(0, eqIdx).trim() : `ck${index + 1}`;
			const keyStr = eqIdx > 0 ? item.slice(eqIdx + 1).trim() : item;
			const hasActive = entries.some((e) => e.status === "active");
			pushEntry(kid, keyStr, !hasActive && index === 0 ? "active" : "retired");
		}
	}

	const clinicEnv = process.env.CLINIC_ENCRYPTION_KEY?.trim();
	if (clinicEnv) {
		const hasActive = entries.some((e) => e.status === "active");
		pushEntry("clinic-v1", clinicEnv, hasActive ? "retired" : "active");
	}

	if (entries.length === 0) {
		if (isProductionSecurityMode()) {
			throw new KeyRingConfigurationError(
				"Не настроен ключ шифрования клиники (CLINIC_ENCRYPTION_KEY / DENTE_ENCRYPTION_KEYS_JSON) в production.",
			);
		}
		const devSeed = authTokenSecret();
		const devKey = createHmac("sha256", devSeed)
			.update("dente-keyring:dev-encryption-master-v1")
			.digest();
		entries.push({
			kid: "dev-k1",
			rawKey: devKey,
			status: revokedSet.has("dev-k1") ? "revoked" : "active",
		});
	}

	return entries;
}

export function getEncryptionKeyRing(): readonly EncryptionKeyEntry[] {
	if (cachedEncryptionRing) return cachedEncryptionRing;
	const revokedSet = parseRevokedKidSet();
	const ring = parseEncryptionKeysEnv(revokedSet);
	if (!ring.some((entry) => entry.status === "active")) {
		throw new KeyRingConfigurationError(
			"В KeyRing шифрования нет активного ключа.",
		);
	}
	cachedEncryptionRing = ring;
	return cachedEncryptionRing;
}

export function getActiveEncryptionKey(): EncryptionKeyEntry {
	const ring = getEncryptionKeyRing();
	const active = ring.find((entry) => entry.status === "active");
	if (!active) {
		throw new KeyRingConfigurationError("Активный ключ шифрования не найден.");
	}
	return active;
}

export function derivePurposeSubkey(
	masterKey: Buffer,
	purpose: string,
): Buffer {
	if (purpose === "raw") {
		return masterKey;
	}
	return createHmac("sha256", masterKey)
		.update(`dente-keyring:purpose:${purpose}`)
		.digest();
}

export function maskSecretHint(plaintext: string): string {
	const trimmed = plaintext.trim();
	if (trimmed.length <= 8) {
		return "••••";
	}
	return `••••${trimmed.slice(-4)}`;
}

export function isKeyRingEncryptedPayload(
	value: string | null | undefined,
): boolean {
	if (!value || typeof value !== "string") return false;
	const trimmed = value.trim();
	return (
		trimmed.startsWith(KEYRING_ENVELOPE_PREFIX) ||
		trimmed.startsWith(LEGACY_VAULT_PREFIX)
	);
}

export function encryptSecretWithKeyRing(
	plaintext: string,
	aad: string,
	options: { purpose?: string } = {},
): { payload: string; kid: string; maskedHint: string } {
	const trimmedPlain = plaintext.trim();
	if (!trimmedPlain) {
		throw new KeyRingCryptoError("Невозможно зашифровать пустой секрет.");
	}
	const trimmedAad = aad.trim();
	if (!trimmedAad) {
		throw new KeyRingCryptoError("Для AES-256-GCM обязателен контекст AAD.");
	}

	const active = getActiveEncryptionKey();
	const purpose = options.purpose ?? "secrets-vault";
	const subkey = derivePurposeSubkey(active.rawKey, purpose);
	const iv = randomBytes(GCM_IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", subkey, iv);
	cipher.setAAD(Buffer.from(trimmedAad, "utf8"));
	const ciphertext = Buffer.concat([
		cipher.update(trimmedPlain, "utf8"),
		cipher.final(),
	]);
	const tag = cipher.getAuthTag();

	const payload = [
		"v1",
		active.kid,
		iv.toString("base64url"),
		tag.toString("base64url"),
		ciphertext.toString("base64url"),
	].join(":");

	return {
		payload,
		kid: active.kid,
		maskedHint: maskSecretHint(trimmedPlain),
	};
}

function decryptLegacyVaultHexEnvelope(
	trimmed: string,
	aad: string,
	candidateKeys: readonly Buffer[],
): string {
	const body = trimmed.slice(LEGACY_VAULT_PREFIX.length);
	const parts = body.split(":");
	if (parts.length !== 3) {
		throw new KeyRingCryptoError(
			"Некорректный формат enc:v1 (ожидалось 3 hex-компонента).",
		);
	}
	const [ivHex, tagHex, ctHex] = parts;
	if (!ivHex || !tagHex || !ctHex) {
		throw new KeyRingCryptoError("Повреждены компоненты enc:v1.");
	}
	const iv = Buffer.from(ivHex, "hex");
	const tag = Buffer.from(tagHex, "hex");
	const ct = Buffer.from(ctHex, "hex");
	if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES) {
		throw new KeyRingCryptoError("Некорректная длина IV или AuthTag в enc:v1.");
	}

	let attemptFailures = 0;
	for (const key of candidateKeys) {
		try {
			const decipher = createDecipheriv("aes-256-gcm", key, iv);
			decipher.setAAD(Buffer.from(aad, "utf8"));
			decipher.setAuthTag(tag);
			return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
				"utf8",
			);
		} catch (err) {
			attemptFailures += 1;
			logger.debug(
				{ err: safeLogError(err), attemptFailures },
				"[keyRing] Legacy enc:v1 key attempt failed",
			);
		}
	}
	throw new KeyRingCryptoError(
		`Не удалось расшифровать enc:v1: ни один ключ KeyRing (${attemptFailures} попыток) не подошёл или нарушен AAD/AuthTag.`,
	);
}

export function decryptSecretWithKeyRing(
	encryptedPayload: string,
	aad: string,
	options: {
		purpose?: string;
		legacyMasterKeys?: readonly Buffer[];
	} = {},
): string {
	const trimmed = encryptedPayload.trim();
	if (!trimmed) {
		throw new KeyRingCryptoError("Пустая зашифрованная строка.");
	}
	const trimmedAad = aad.trim();
	if (!trimmedAad) {
		throw new KeyRingCryptoError("Для дешифрования обязателен контекст AAD.");
	}

	if (trimmed.startsWith(LEGACY_VAULT_PREFIX)) {
		const ring = getEncryptionKeyRing();
		const purpose = options.purpose ?? "secrets-vault";
		const candidates: Buffer[] = [
			...(options.legacyMasterKeys ?? []),
			...ring
				.filter((e) => e.status !== "revoked")
				.flatMap((e) => [e.rawKey, derivePurposeSubkey(e.rawKey, purpose)]),
		];
		return decryptLegacyVaultHexEnvelope(trimmed, trimmedAad, candidates);
	}

	if (!trimmed.startsWith(KEYRING_ENVELOPE_PREFIX)) {
		throw new KeyRingCryptoError(
			"Неизвестный формат шифротекста (ожидалось v1:<kid>:... или enc:v1:...).",
		);
	}

	const parts = trimmed.split(":");
	if (parts.length !== 5) {
		throw new KeyRingCryptoError(
			"Некорректный формат конверта KeyRing v1 (ожидалось 5 секций).",
		);
	}
	const [, kid, ivB64, tagB64, ctB64] = parts;
	if (!kid || !ivB64 || !tagB64 || !ctB64) {
		throw new KeyRingCryptoError("Пустые поля в конверте KeyRing v1.");
	}

	const ring = getEncryptionKeyRing();
	const entry = ring.find((item) => item.kid === kid);
	if (!entry) {
		throw new KeyRingCryptoError(`Ключ шифрования kid="${kid}" не найден в KeyRing.`);
	}
	if (entry.status === "revoked") {
		throw new KeyRingCryptoError(`Ключ шифрования kid="${kid}" отозван.`);
	}

	const iv = Buffer.from(ivB64, "base64url");
	const tag = Buffer.from(tagB64, "base64url");
	const ct = Buffer.from(ctB64, "base64url");
	if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES) {
		throw new KeyRingCryptoError("Некорректная длина IV или AuthTag в конверте v1.");
	}

	const purpose = options.purpose ?? "secrets-vault";
	const subkey = derivePurposeSubkey(entry.rawKey, purpose);
	try {
		const decipher = createDecipheriv("aes-256-gcm", subkey, iv);
		decipher.setAAD(Buffer.from(trimmedAad, "utf8"));
		decipher.setAuthTag(tag);
		return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
			"utf8",
		);
	} catch (error) {
		throw new KeyRingCryptoError(
			`Ошибка аутентифицированного дешифрования (kid=${kid}): ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export function extractEnvelopeKid(encryptedPayload: string): string | null {
	const trimmed = encryptedPayload.trim();
	if (trimmed.startsWith(LEGACY_VAULT_PREFIX)) return "legacy-enc-v1";
	if (!trimmed.startsWith(KEYRING_ENVELOPE_PREFIX)) return null;
	const parts = trimmed.split(":");
	return parts.length === 5 && parts[1] ? parts[1] : null;
}

export function needsKeyRotation(encryptedPayload: string): boolean {
	const active = getActiveEncryptionKey();
	const kid = extractEnvelopeKid(encryptedPayload);
	return kid !== active.kid;
}

export function rotateEncryptedSecret(
	encryptedPayload: string,
	aad: string,
	options: {
		purpose?: string;
		legacyMasterKeys?: readonly Buffer[];
	} = {},
): { payload: string; kid: string; maskedHint: string; rotated: boolean } {
	const plaintext = decryptSecretWithKeyRing(encryptedPayload, aad, options);
	const currentKid = extractEnvelopeKid(encryptedPayload);
	const active = getActiveEncryptionKey();
	if (currentKid === active.kid) {
		return {
			payload: encryptedPayload,
			kid: active.kid,
			maskedHint: maskSecretHint(plaintext),
			rotated: false,
		};
	}
	const reencrypted = encryptSecretWithKeyRing(plaintext, aad, options);
	return {
		...reencrypted,
		rotated: true,
	};
}

/**
 * Доменная деривация ключа (например, speech-audio по 323-ФЗ) без захардкоженных фолбэков.
 */
export function deriveTenantDomainKey(
	purpose: string,
	tenantOrScopeId: string,
	options: {
		explicitSecret?: string | undefined;
		envNames?: readonly string[];
	} = {},
): Buffer {
	const explicit = options.explicitSecret?.trim();
	if (explicit) {
		assertSecretStrength(explicit, `DomainKey(${purpose})`, 16);
		return crypto
			.createHmac("sha256", explicit)
			.update(`${purpose}:${tenantOrScopeId}`)
			.digest();
	}

	for (const envName of options.envNames ?? []) {
		const val = process.env[envName]?.trim();
		if (val) {
			assertSecretStrength(val, envName, 16);
			return crypto
				.createHmac("sha256", val)
				.update(`${purpose}:${tenantOrScopeId}`)
				.digest();
		}
	}

	const active = getActiveEncryptionKey();
	return crypto
		.createHmac("sha256", derivePurposeSubkey(active.rawKey, purpose))
		.update(`${purpose}:${tenantOrScopeId}`)
		.digest();
}

/**
 * Список не-отозванных ключей KeyRing для расшифровки DR-бэкапов в окне ротации.
 */
export function resolveBackupDecryptionKeys(): readonly Buffer[] {
	const keys: Buffer[] = [];
	const seenHex = new Set<string>();
	const addKey = (buf: Buffer): void => {
		const hex = buf.toString("hex");
		if (seenHex.has(hex)) return;
		seenHex.add(hex);
		keys.push(buf);
	};

	const ring = getEncryptionKeyRing();
	for (const entry of ring) {
		if (entry.status !== "revoked") {
			addKey(entry.rawKey);
		}
	}
	return keys;
}

export function resetKeyRingCacheForTests(): void {
	cachedSigningRing = null;
	cachedEncryptionRing = null;
}

registerAuthSecretResetHook(resetKeyRingCacheForTests);
