/**
 * DENTE Dental CRM — Desktop Secret Vault (Windows DPAPI via electron.safeStorage)
 *
 * Generates and seals per-clinic cryptographic secrets inside `userData/vault.secrets.bin`.
 * Production uses Windows DPAPI (`electron.safeStorage.encryptString/decryptString`).
 * Headless Node unit tests may inject an explicit AES-256-GCM DI backend or mock `safeStorage`.
 * Plaintext secrets are NEVER written to `runtime.json`, `.env`, or unencrypted vault files.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("DesktopSecretVault");

const VAULT_FILE_NAME = "vault.secrets.bin";
const VAULT_FILE_MAGIC = Buffer.from("DENTEVS1", "ascii");
const MODE_ELECTRON_DPAPI = 1;
const MODE_AES_GCM_DI = 2;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;

const SECRET_KEYS = [
	"pgPassword",
	"authTokenSecret",
	"clinicEncryptionKey",
	"vaultServiceToken",
	"settingsAdminSecret",
	"scheduleAdminSecret",
	"clinicalAdminSecret",
	"communicationReceiptSecret",
	"webhookSecret",
];

let cachedVaultSecrets = null;
let cachedVaultUserDataDir = null;

function generateCryptographicSecrets() {
	return {
		pgPassword: crypto.randomBytes(24).toString("base64url"),
		authTokenSecret: crypto.randomBytes(48).toString("base64url"),
		clinicEncryptionKey: crypto.randomBytes(32).toString("hex"),
		vaultServiceToken: crypto.randomBytes(32).toString("base64url"),
		settingsAdminSecret: crypto.randomBytes(32).toString("base64url"),
		scheduleAdminSecret: crypto.randomBytes(32).toString("base64url"),
		clinicalAdminSecret: crypto.randomBytes(32).toString("base64url"),
		communicationReceiptSecret: crypto.randomBytes(24).toString("base64url"),
		webhookSecret: crypto.randomBytes(32).toString("base64url"),
	};
}

function resolveElectronSafeStorage(explicitSafeStorage) {
	if (explicitSafeStorage !== undefined) return explicitSafeStorage;
	try {
		const electronMod = require("electron");
		return electronMod?.safeStorage || null;
	} catch (err) {
		logger.debug("electron.safeStorage unavailable in current runtime", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function createAesGcmStorageBackend(masterKeyInput) {
	const rawBuf = Buffer.isBuffer(masterKeyInput)
		? masterKeyInput
		: Buffer.from(String(masterKeyInput || ""), "utf8");
	if (rawBuf.length < 32) {
		throw new Error("AES-GCM DI backend key must be at least 32 bytes");
	}
	const key = rawBuf.length === 32 ? rawBuf : crypto.createHash("sha256").update(rawBuf).digest();

	return {
		mode: MODE_AES_GCM_DI,
		label: "aes_gcm_di",
		encryptText(plaintext) {
			const iv = crypto.randomBytes(AES_GCM_IV_BYTES);
			const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
			const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
			const tag = cipher.getAuthTag();
			return Buffer.concat([iv, tag, encrypted]);
		},
		decryptText(cipherBuffer) {
			const minBytes = AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES + 1;
			if (!Buffer.isBuffer(cipherBuffer) || cipherBuffer.length < minBytes) {
				throw new Error("Corrupted AES-GCM vault payload");
			}
			const iv = cipherBuffer.subarray(0, AES_GCM_IV_BYTES);
			const tag = cipherBuffer.subarray(AES_GCM_IV_BYTES, AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES);
			const ciphertext = cipherBuffer.subarray(AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES);
			const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
			decipher.setAuthTag(tag);
			return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
		},
	};
}

function resolveStorageBackend(options = {}) {
	if (options.cryptoBackend) {
		return options.cryptoBackend;
	}
	const safeStorage = resolveElectronSafeStorage(options.safeStorage);
	if (safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()) {
		return {
			mode: MODE_ELECTRON_DPAPI,
			label: "electron_dpapi",
			encryptText(plaintext) {
				const out = safeStorage.encryptString(plaintext);
				return Buffer.isBuffer(out) ? out : Buffer.from(out);
			},
			decryptText(cipherBuffer) {
				return safeStorage.decryptString(Buffer.isBuffer(cipherBuffer) ? cipherBuffer : Buffer.from(cipherBuffer));
			},
		};
	}
	return null;
}

function getVaultFilePath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for desktopSecretVault");
	}
	return path.join(path.resolve(userDataDir), VAULT_FILE_NAME);
}

function sealVaultRecord(record, backend) {
	const jsonText = JSON.stringify(record);
	const encryptedPayload = backend.encryptText(jsonText);
	const modeByte = Buffer.from([backend.mode]);
	return Buffer.concat([VAULT_FILE_MAGIC, modeByte, encryptedPayload]);
}

function unsealVaultRecord(fileBytes, backend) {
	if (!Buffer.isBuffer(fileBytes) || fileBytes.length <= VAULT_FILE_MAGIC.length + 1) {
		throw new Error("Vault file is truncated or malformed");
	}
	const magic = fileBytes.subarray(0, VAULT_FILE_MAGIC.length);
	if (!magic.equals(VAULT_FILE_MAGIC)) {
		throw new Error("Invalid vault file header magic");
	}
	const storedMode = fileBytes[VAULT_FILE_MAGIC.length];
	if (storedMode !== backend.mode) {
		throw new Error(`Vault encryption mode mismatch (file=${storedMode}, active=${backend.mode})`);
	}
	const payloadBytes = fileBytes.subarray(VAULT_FILE_MAGIC.length + 1);
	const decryptedText = backend.decryptText(payloadBytes);
	const parsed = JSON.parse(decryptedText);
	if (!parsed || typeof parsed !== "object" || !parsed.secrets || typeof parsed.secrets !== "object") {
		throw new Error("Decrypted vault payload is invalid");
	}
	return parsed;
}

function writeVaultAtomically(vaultPath, sealedBuffer) {
	const dir = path.dirname(vaultPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = `${vaultPath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "w", 0o600);
		fs.writeSync(fd, sealedBuffer, 0, sealedBuffer.length, 0);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, vaultPath);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				logger.warn("Failed to close vault temp descriptor during rollback", {
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			}
		}
		if (fs.existsSync(tmpPath)) {
			try {
				fs.unlinkSync(tmpPath);
			} catch (unlinkErr) {
				logger.warn("Failed to remove orphaned vault temp file", {
					tmpPath,
					error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
				});
			}
		}
		throw err;
	}
}

function validateVaultSecretsShape(secrets) {
	if (!secrets || typeof secrets !== "object") return false;
	for (const keyName of SECRET_KEYS) {
		const val = secrets[keyName];
		if (typeof val !== "string" || val.trim().length < 16) {
			return false;
		}
	}
	return Buffer.byteLength(secrets.clinicEncryptionKey, "utf8") >= 32;
}

function loadOrCreateDesktopSecrets(options = {}) {
	const userDataDir = options.userDataDir;
	if (!userDataDir) {
		throw new Error("userDataDir is required to open DesktopSecretVault");
	}
	const backend = resolveStorageBackend(options);
	if (!backend) {
		throw new Error(
			"Windows DPAPI (electron.safeStorage) недоступен: отказ хранения секретов в открытом виде.",
		);
	}

	const vaultPath = getVaultFilePath(userDataDir);
	if (fs.existsSync(vaultPath)) {
		const fileBytes = fs.readFileSync(vaultPath);
		const record = unsealVaultRecord(fileBytes, backend);
		if (!validateVaultSecretsShape(record.secrets)) {
			let mutated = false;
			const generatedFallback = generateCryptographicSecrets();
			for (const keyName of SECRET_KEYS) {
				const minBytes = keyName === "clinicEncryptionKey" ? 32 : 16;
				const val = record.secrets[keyName];
				if (
					typeof val !== "string" ||
					val.trim().length < 16 ||
					(keyName === "clinicEncryptionKey" && Buffer.byteLength(val, "utf8") < minBytes)
				) {
					record.secrets[keyName] = generatedFallback[keyName];
					mutated = true;
				}
			}
			if (mutated) {
				record.updatedAt = new Date().toISOString();
				writeVaultAtomically(vaultPath, sealVaultRecord(record, backend));
			}
		}
		cachedVaultSecrets = { ...record.secrets };
		cachedVaultUserDataDir = path.resolve(userDataDir);
		return {
			created: false,
			backend: backend.label,
			vaultId: record.vaultId,
			vaultPath,
			recoveryExportPending: !record.recoveryExportedAt,
			recoveryExportedAt: record.recoveryExportedAt || null,
			secrets: { ...record.secrets },
		};
	}

	const nowIso = new Date().toISOString();
	const secrets = generateCryptographicSecrets();
	const record = {
		version: 1,
		vaultId: crypto.randomUUID(),
		createdAt: nowIso,
		updatedAt: nowIso,
		recoveryExportedAt: null,
		secrets,
	};

	writeVaultAtomically(vaultPath, sealVaultRecord(record, backend));
	logger.info("Initialized encrypted DesktopSecretVault", {
		vaultId: record.vaultId,
		backend: backend.label,
	});

	cachedVaultSecrets = { ...secrets };
	cachedVaultUserDataDir = path.resolve(userDataDir);

	return {
		created: true,
		backend: backend.label,
		vaultId: record.vaultId,
		vaultPath,
		recoveryExportPending: true,
		recoveryExportedAt: null,
		secrets: { ...secrets },
	};
}

function getVaultStatus(options = {}) {
	const userDataDir = options.userDataDir;
	if (!userDataDir) {
		return {
			initialized: false,
			dpapiAvailable: Boolean(resolveStorageBackend(options)),
			recoveryExportPending: false,
			recoveryExportedAt: null,
		};
	}
	const vaultPath = getVaultFilePath(userDataDir);
	const backend = resolveStorageBackend(options);
	if (!fs.existsSync(vaultPath)) {
		return {
			initialized: false,
			dpapiAvailable: Boolean(backend),
			backend: backend ? backend.label : "unavailable",
			recoveryExportPending: false,
			recoveryExportedAt: null,
		};
	}
	if (!backend) {
		return {
			initialized: true,
			locked: true,
			dpapiAvailable: false,
			backend: "unavailable",
			recoveryExportPending: false,
			recoveryExportedAt: null,
		};
	}
	try {
		const record = unsealVaultRecord(fs.readFileSync(vaultPath), backend);
		return {
			initialized: true,
			locked: false,
			dpapiAvailable: true,
			backend: backend.label,
			vaultId: record.vaultId,
			createdAt: record.createdAt,
			recoveryExportPending: !record.recoveryExportedAt,
			recoveryExportedAt: record.recoveryExportedAt || null,
			secretsHealthy: validateVaultSecretsShape(record.secrets),
		};
	} catch (err) {
		const errorMsg = err instanceof Error ? err.message : String(err);
		logger.warn("Vault file is corrupted or unreadable during status probe", {
			vaultPath,
			error: errorMsg,
		});
		return {
			initialized: true,
			locked: true,
			corrupted: true,
			dpapiAvailable: true,
			backend: backend.label,
			recoveryExportPending: false,
			recoveryExportedAt: null,
			secretsHealthy: false,
			error: errorMsg,
		};
	}
}

function formatGroupedRecoveryCode(hexKey) {
	return String(hexKey)
		.toUpperCase()
		.replace(/(.{4})/g, "$1-")
		.replace(/-$/, "");
}

function exportOneTimeRecoveryKey(options = {}) {
	const backend = resolveStorageBackend(options);
	if (!backend) {
		return {
			ok: false,
			error: "Windows DPAPI (electron.safeStorage) недоступен для чтения ключа восстановления.",
		};
	}
	const vaultPath = getVaultFilePath(options.userDataDir);
	if (!fs.existsSync(vaultPath)) {
		loadOrCreateDesktopSecrets(options);
	}

	const record = unsealVaultRecord(fs.readFileSync(vaultPath), backend);
	if (record.recoveryExportedAt && !options.forceReexport) {
		return {
			ok: false,
			alreadyExported: true,
			recoveryExportedAt: record.recoveryExportedAt,
			error: "Ключ восстановления уже был выгружен для печати. Повторный показ заблокирован политикой безопасности.",
		};
	}

	const exportedAt = new Date().toISOString();
	record.recoveryExportedAt = exportedAt;
	record.updatedAt = exportedAt;
	writeVaultAtomically(vaultPath, sealVaultRecord(record, backend));

	const groupedKey = formatGroupedRecoveryCode(record.secrets.clinicEncryptionKey);
	const checksum = crypto
		.createHash("sha256")
		.update(record.secrets.clinicEncryptionKey, "utf8")
		.digest("hex")
		.slice(0, 8)
		.toUpperCase();

	const recoveryPayload = JSON.stringify({
		format: "DENTE-RECOVERY-V1",
		vaultId: record.vaultId,
		exportedAt,
		clinicEncryptionKey: record.secrets.clinicEncryptionKey,
		checksum,
	});

	const printableText = [
		"DENTE Dental CRM — КЛЮЧ ВОССТАНОВЛЕНИЯ РЕЗЕРВНЫХ КОПИЙ (ХРАНИТЬ В СЕЙФЕ)",
		`Идентификатор хранилища: ${record.vaultId}`,
		`Дата выдачи: ${exportedAt}`,
		`Контрольная сумма: ${checksum}`,
		`Ключ шифрования (группами): ${groupedKey}`,
		`Ключ (сырой HEX): ${record.secrets.clinicEncryptionKey}`,
		"ВАЖНО: Без этого ключа невозможно расшифровать архивы DENTETB2 на другом ПК.",
	].join("\n");

	return {
		ok: true,
		vaultId: record.vaultId,
		exportedAt,
		checksum,
		groupedKey,
		clinicEncryptionKey: record.secrets.clinicEncryptionKey,
		recoveryPayload,
		printableText,
	};
}

function restoreClinicEncryptionKeyFromRecovery(recoveryInput, options = {}) {
	const backend = resolveStorageBackend(options);
	if (!backend) {
		return {
			ok: false,
			error: "Windows DPAPI (electron.safeStorage) недоступен.",
		};
	}

	let rawKey = "";
	let expectedChecksum = null;
	if (typeof recoveryInput === "string") {
		const trimmed = recoveryInput.trim();
		if (trimmed.startsWith("{")) {
			try {
				const parsed = JSON.parse(trimmed);
				rawKey = String(parsed.clinicEncryptionKey || "").trim();
				expectedChecksum = parsed.checksum ? String(parsed.checksum).toUpperCase() : null;
			} catch (err) {
				return { ok: false, error: `Некорректный JSON ключа восстановления: ${err.message}` };
			}
		} else {
			rawKey = trimmed.replace(/-/g, "").toLowerCase();
		}
	} else if (recoveryInput && typeof recoveryInput === "object") {
		rawKey = String(recoveryInput.clinicEncryptionKey || "").trim();
		expectedChecksum = recoveryInput.checksum ? String(recoveryInput.checksum).toUpperCase() : null;
	}

	if (!rawKey || Buffer.byteLength(rawKey, "utf8") < 32) {
		return { ok: false, error: "Ключ восстановления слишком короткий (требуется >= 32 байт)." };
	}

	if (expectedChecksum) {
		const actualChecksum = crypto
			.createHash("sha256")
			.update(rawKey, "utf8")
			.digest("hex")
			.slice(0, 8)
			.toUpperCase();
		if (actualChecksum !== expectedChecksum) {
			return { ok: false, error: "Контрольная сумма ключа восстановления не совпадает." };
		}
	}

	const loaded = loadOrCreateDesktopSecrets(options);
	const vaultPath = loaded.vaultPath;
	const record = unsealVaultRecord(fs.readFileSync(vaultPath), backend);
	record.secrets.clinicEncryptionKey = rawKey;
	record.updatedAt = new Date().toISOString();
	writeVaultAtomically(vaultPath, sealVaultRecord(record, backend));
	cachedVaultSecrets = { ...record.secrets };
	cachedVaultUserDataDir = path.resolve(options.userDataDir);

	return {
		ok: true,
		vaultId: record.vaultId,
		restoredAt: record.updatedAt,
	};
}

function getCachedDesktopSecrets(userDataDir) {
	if (!cachedVaultSecrets) return null;
	if (userDataDir && cachedVaultUserDataDir && path.resolve(userDataDir) !== cachedVaultUserDataDir) {
		return null;
	}
	return { ...cachedVaultSecrets };
}

function clearDesktopSecretVaultCache() {
	cachedVaultSecrets = null;
	cachedVaultUserDataDir = null;
}

module.exports = {
	VAULT_FILE_NAME,
	VAULT_FILE_MAGIC,
	MODE_ELECTRON_DPAPI,
	MODE_AES_GCM_DI,
	SECRET_KEYS,
	generateCryptographicSecrets,
	createAesGcmStorageBackend,
	loadOrCreateDesktopSecrets,
	getVaultStatus,
	exportOneTimeRecoveryKey,
	restoreClinicEncryptionKeyFromRecovery,
	getCachedDesktopSecrets,
	clearDesktopSecretVaultCache,
};
