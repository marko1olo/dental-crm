#!/usr/bin/env node
/**
 * DENTE CRM — RF Production Preflight Gate (Zero-Default-Secrets, CORS, Dual-DB & NTP).
 *
 * Validates production environment variables BEFORE deploying to RU data centers:
 *   1. Presence, minimum length, and Shannon entropy of cryptographic keys & DB passwords.
 *   2. Rejection of default/placeholder/weak secrets (changeme, dev-secret, etc.).
 *   3. Strict HTTPS CORS origins (forbids localhost, 127.0.0.1, 0.0.0.0, wildcard *).
 *   4. Physical Dual-DB separation (dente_tenant_med vs dente_control_plane).
 *   5. RU S3 endpoint check (rejects foreign AWS S3 endpoints for 152-FZ backups).
 *   6. NTP time synchronization check (chronyc tracking / timedatectl) against MINE-24 drift.
 */

import { createPublicKey, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateBip39Mnemonic } from "./bip39-check.mjs";

export const FORBIDDEN_SECRET_PATTERNS = [
	/changeme/i,
	/change[-_]?me/i,
	/dev[-_]?secret/i,
	/dev[-_]?clinic[-_]?encryption/i,
	/replace[-_]?with/i,
	/placeholder/i,
	/example/i,
	/^password\d*$/i,
	/^secret\d*$/i,
	/^postgres$/i,
	/^admin\d*$/i,
	/^qwerty/i,
	/^123456/,
	/your[-_]?secret/i,
	/test[-_]?secret/i,
];

export const VALID_PREFLIGHT_PROFILES = new Set(["all", "rf_phi", "rf_cp", "sealed_vps"]);
export const VALID_DENTE_BACKUP_MODES = new Set(["off", "none", "disabled", "local", "s3", "both"]);
export const VALID_DENTE_LOW_SPEC_VALUES = new Set(["0", "1"]);

export const RF_PHI_SECRET_SPECS = [
	{ name: "AUTH_TOKEN_SECRET", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "CLINIC_ENCRYPTION_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "VAULT_KEK_HEX", minLength: 64, minEntropyBitsPerChar: 3.0, hexOnly: true },
	{ name: "DENTE_SETTINGS_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_SCHEDULE_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_CLINICAL_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_COMMUNICATION_RECEIPT_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_WEBHOOK_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "PG_TENANT_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "VALKEY_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "WALG_LIBSODIUM_KEY_HEX", minLength: 64, minEntropyBitsPerChar: 3.0, hexOnly: true },
	{ name: "AWS_ACCESS_KEY_ID", minLength: 12, minEntropyBitsPerChar: 2.5 },
	{ name: "AWS_SECRET_ACCESS_KEY", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "ED25519_MANIFEST_PUBLIC_KEY_B64", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PUBLIC_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
];

export const RF_CP_SECRET_SPECS = [
	{ name: "PG_CONTROL_PLANE_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_AUTH_TOKEN", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "CONTROL_PLANE_ADMIN_SECRET", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PRIVATE_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PUBLIC_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
];

export const SEALED_VPS_SECRET_SPECS = [
	{ name: "RELAY_MANIFEST_ED25519_PRIVATE_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PUBLIC_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
];

export const OPTIONAL_M2M_SECRET_SPECS = [
	{ name: "DENTE_LAN_MESH_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_SYNC_REPLICATION_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_MOBILE_COMPANION_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_PBX_BRIDGE_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_WARM_STANDBY_HMAC_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_WARM_STANDBY_PULL_TOKEN", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "DENTE_OFFSITE_BACKUP_TOKEN", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_phi"] },
	{ name: "CLOUD_RELAY_OFFSITE_VAULT_TOKEN", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all", "rf_cp"] },
	{ name: "CONTROL_PLANE_ORDER_TOKEN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0, profiles: ["all"] },
	{ name: "CONTROL_PLANE_IP_HASH_SALT", minLength: 16, minEntropyBitsPerChar: 2.5, profiles: ["all"] },
];

export const SECRET_SPECS = [
	{ name: "AUTH_TOKEN_SECRET", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "CLINIC_ENCRYPTION_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "VAULT_KEK_HEX", minLength: 64, minEntropyBitsPerChar: 3.0, hexOnly: true },
	{ name: "DENTE_SETTINGS_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_SCHEDULE_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_CLINICAL_ADMIN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_COMMUNICATION_RECEIPT_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "DENTE_WEBHOOK_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "PG_TENANT_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "PG_CONTROL_PLANE_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "VALKEY_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_AUTH_TOKEN", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "CONTROL_PLANE_ADMIN_SECRET", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "WALG_LIBSODIUM_KEY_HEX", minLength: 64, minEntropyBitsPerChar: 3.0, hexOnly: true },
	{ name: "AWS_ACCESS_KEY_ID", minLength: 12, minEntropyBitsPerChar: 2.5 },
	{ name: "AWS_SECRET_ACCESS_KEY", minLength: 24, minEntropyBitsPerChar: 3.0 },
	{ name: "ED25519_MANIFEST_PUBLIC_KEY_B64", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PRIVATE_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
	{ name: "RELAY_MANIFEST_ED25519_PUBLIC_KEY", minLength: 32, minEntropyBitsPerChar: 3.0 },
];

const FORBIDDEN_CORS_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);
const FOREIGN_S3_HOST_RE = /(?:^|\.)amazonaws\.com$/i;
export const VALID_DENTE_PROCESS_ROLES = new Set(["all", "api", "worker"]);

function isPlainRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateEd25519PublicKeyPem(pemValue, keyName, label, errors) {
	const pem = typeof pemValue === "string" ? pemValue.trim() : "";
	if (!pem) {
		errors.push({
			code: "INVALID_LICENSE_PUBLIC_KEY_PEM",
			key: keyName,
			message: `${label} is empty`,
		});
		return false;
	}
	for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
		if (pattern.test(pem)) {
			errors.push({
				code: "FORBIDDEN_DEFAULT_SECRET",
				key: keyName,
				message: `${label} matches a forbidden placeholder pattern (value redacted)`,
			});
			return false;
		}
	}
	if (/-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/i.test(pem)) {
		errors.push({
			code: "PRIVATE_KEY_IN_PUBLIC_KEY_ENV",
			key: keyName,
			message: `${label} contains a PRIVATE key block; provide only an Ed25519 SPKI PUBLIC key (value redacted)`,
		});
		return false;
	}
	try {
		const keyObj = createPublicKey(pem);
		if (keyObj.asymmetricKeyType !== "ed25519") {
			errors.push({
				code: "INVALID_LICENSE_PUBLIC_KEY_PEM",
				key: keyName,
				message: `${label} must be an Ed25519 public key (got "${keyObj.asymmetricKeyType ?? "unknown"}")`,
			});
			return false;
		}
	} catch {
		errors.push({
			code: "INVALID_LICENSE_PUBLIC_KEY_PEM",
			key: keyName,
			message: `${label} is not a valid Ed25519 SPKI PEM public key (value redacted)`,
		});
		return false;
	}
	return true;
}

function validateOfflineLicensePublicKeys(env, errors, warnings) {
	const rawJson = typeof env.DENTE_LICENSE_PUBLIC_KEYS_JSON === "string"
		? env.DENTE_LICENSE_PUBLIC_KEYS_JSON.trim()
		: "";
	const rawSinglePem = typeof env.DENTE_LICENSE_PUBLIC_KEY_PEM === "string"
		? env.DENTE_LICENSE_PUBLIC_KEY_PEM.trim()
		: "";
	const rawSingleKid = typeof env.DENTE_LICENSE_PUBLIC_KEY_ID === "string"
		? env.DENTE_LICENSE_PUBLIC_KEY_ID
		: "";

	if (!rawJson && !rawSinglePem) {
		warnings.push(
			"Neither DENTE_LICENSE_PUBLIC_KEYS_JSON nor DENTE_LICENSE_PUBLIC_KEY_PEM is set; offline Ed25519 license certificate verification will return UnknownSigningKey",
		);
		return;
	}

	if (rawJson) {
		let parsed;
		try {
			parsed = JSON.parse(rawJson);
		} catch {
			errors.push({
				code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
				key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
				message: "DENTE_LICENSE_PUBLIC_KEYS_JSON is not valid JSON (value redacted)",
			});
		}
		if (parsed !== undefined) {
			if (Array.isArray(parsed)) {
				if (parsed.length === 0) {
					errors.push({
						code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
						key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
						message: "DENTE_LICENSE_PUBLIC_KEYS_JSON array must contain at least one { keyId, publicKeyPem } entry",
					});
				} else {
					const seenKids = new Set();
					for (let i = 0; i < parsed.length; i += 1) {
						const item = parsed[i];
						if (!isPlainRecord(item)) {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: `DENTE_LICENSE_PUBLIC_KEYS_JSON[${i}] must be an object with keyId and publicKeyPem`,
							});
							continue;
						}
						const kid = typeof item.keyId === "string" ? item.keyId.trim() : "";
						if (!kid) {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: `DENTE_LICENSE_PUBLIC_KEYS_JSON[${i}].keyId must be a non-empty string`,
							});
							continue;
						}
						if (seenKids.has(kid)) {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: `DENTE_LICENSE_PUBLIC_KEYS_JSON contains duplicate keyId "${kid}"`,
							});
							continue;
						}
						seenKids.add(kid);
						if (typeof item.publicKeyPem !== "string") {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: `DENTE_LICENSE_PUBLIC_KEYS_JSON[${i}].publicKeyPem must be a string`,
							});
							continue;
						}
						validateEd25519PublicKeyPem(
							item.publicKeyPem,
							"DENTE_LICENSE_PUBLIC_KEYS_JSON",
							`DENTE_LICENSE_PUBLIC_KEYS_JSON["${kid}"]`,
							errors,
						);
					}
				}
			} else if (isPlainRecord(parsed)) {
				const entries = Object.entries(parsed);
				if (entries.length === 0) {
					errors.push({
						code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
						key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
						message: "DENTE_LICENSE_PUBLIC_KEYS_JSON object must contain at least one keyId -> PEM entry",
					});
				} else {
					for (const [rawKid, val] of entries) {
						const kid = rawKid.trim();
						if (!kid) {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: "DENTE_LICENSE_PUBLIC_KEYS_JSON contains an empty keyId",
							});
							continue;
						}
						if (typeof val !== "string") {
							errors.push({
								code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
								key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
								message: `DENTE_LICENSE_PUBLIC_KEYS_JSON["${kid}"] must be a PEM string`,
							});
							continue;
						}
						validateEd25519PublicKeyPem(
							val,
							"DENTE_LICENSE_PUBLIC_KEYS_JSON",
							`DENTE_LICENSE_PUBLIC_KEYS_JSON["${kid}"]`,
							errors,
						);
					}
				}
			} else {
				errors.push({
					code: "INVALID_LICENSE_PUBLIC_KEYS_JSON",
					key: "DENTE_LICENSE_PUBLIC_KEYS_JSON",
					message: "DENTE_LICENSE_PUBLIC_KEYS_JSON must be a JSON object or array of { keyId, publicKeyPem }",
				});
			}
		}
	}

	if (rawSinglePem) {
		validateEd25519PublicKeyPem(
			rawSinglePem,
			"DENTE_LICENSE_PUBLIC_KEY_PEM",
			"DENTE_LICENSE_PUBLIC_KEY_PEM",
			errors,
		);
		if (env.DENTE_LICENSE_PUBLIC_KEY_ID !== undefined && !rawSingleKid.trim()) {
			warnings.push(
				'DENTE_LICENSE_PUBLIC_KEY_ID is blank; runtime falls back to keyId "default"',
			);
		}
	}
}

const CA_EXPIRY_WARNING_MS = 30 * 24 * 60 * 60 * 1000;
const PEM_CERT_BLOCK_RE = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

function validatePemCaBundleFile(caPath, keyName, errors, warnings, missingHint) {
	if (!fs.existsSync(caPath)) {
		warnings.push(missingHint);
		return;
	}

	let stat;
	try {
		stat = fs.statSync(caPath);
	} catch (err) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: keyName,
			message: `Failed to stat ${keyName} path "${caPath}": ${err instanceof Error ? err.message : String(err)}`,
		});
		return;
	}
	if (stat.isDirectory()) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: keyName,
			message: `${keyName}="${caPath}" is a directory, not a PEM file (remove empty directory and mount public CA bundle)`,
		});
		return;
	}

	let pemContent;
	try {
		pemContent = fs.readFileSync(caPath, "utf8");
	} catch (err) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: keyName,
			message: `Failed to read ${keyName} file "${caPath}": ${err instanceof Error ? err.message : String(err)}`,
		});
		return;
	}

	if (/-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/i.test(pemContent)) {
		errors.push({
			code: "PRIVATE_KEY_IN_CA_BUNDLE",
			key: keyName,
			message: `${keyName}="${caPath}" contains a PRIVATE key block; mount public CA certificates only`,
		});
		return;
	}

	const blocks = pemContent.match(PEM_CERT_BLOCK_RE) ?? [];
	if (blocks.length === 0) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: keyName,
			message: `${keyName}="${caPath}" contains no valid PEM certificate blocks`,
		});
		return;
	}

	const nowMs = Date.now();
	for (let idx = 0; idx < blocks.length; idx += 1) {
		let cert;
		try {
			cert = new X509Certificate(blocks[idx]);
		} catch (err) {
			errors.push({
				code: "INVALID_CA_BUNDLE",
				key: keyName,
				message: `${keyName} certificate #${idx + 1} failed to parse: ${err instanceof Error ? err.message : String(err)}`,
			});
			continue;
		}
		const validToMs = Date.parse(cert.validTo);
		if (!Number.isFinite(validToMs)) {
			errors.push({
				code: "INVALID_CA_BUNDLE",
				key: keyName,
				message: `${keyName} certificate #${idx + 1} has unparseable validTo "${cert.validTo}"`,
			});
			continue;
		}
		if (validToMs < nowMs) {
			errors.push({
				code: "CA_CERT_EXPIRED",
				key: keyName,
				message: `${keyName} certificate #${idx + 1} expired at ${cert.validTo}`,
			});
		} else if (validToMs - nowMs <= CA_EXPIRY_WARNING_MS) {
			warnings.push(
				`${keyName} certificate #${idx + 1} expires within 30 days (${cert.validTo})`,
			);
		}
	}
}

function validateTlsConfig(env, profile, errors, warnings) {
	const rejectUnauth = String(env.NODE_TLS_REJECT_UNAUTHORIZED ?? "").trim();
	if (rejectUnauth === "0") {
		errors.push({
			code: "INSECURE_TLS_VERIFICATION_DISABLED",
			key: "NODE_TLS_REJECT_UNAUTHORIZED",
			message: "NODE_TLS_REJECT_UNAUTHORIZED=0 disables TLS certificate verification and is forbidden in production",
		});
	}

	const extraCaPath = typeof env.NODE_EXTRA_CA_CERTS === "string" ? env.NODE_EXTRA_CA_CERTS.trim() : "";
	if (extraCaPath) {
		validatePemCaBundleFile(
			extraCaPath,
			"NODE_EXTRA_CA_CERTS",
			errors,
			warnings,
			`NODE_EXTRA_CA_CERTS="${extraCaPath}" does not exist on this host; ensure the public Russian Trusted CA bundle is mounted at runtime`,
		);
	}

	const ruCaPath = typeof env.RU_TRUSTED_CA_BUNDLE_PATH === "string" ? env.RU_TRUSTED_CA_BUNDLE_PATH.trim() : "";
	if (ruCaPath) {
		validatePemCaBundleFile(
			ruCaPath,
			"RU_TRUSTED_CA_BUNDLE_PATH",
			errors,
			warnings,
			`RU_TRUSTED_CA_BUNDLE_PATH="${ruCaPath}" does not exist on this host; docker compose bind-mount sets create_host_path=false and will refuse to start until provisioned`,
		);
	} else if (profile === "rf_phi" || profile === "all") {
		warnings.push(
			"RU_TRUSTED_CA_BUNDLE_PATH is unset; docker compose binds /etc/dente/certs/russian-trusted-ca-bundle.pem with create_host_path=false — provision that PEM file before docker compose up",
		);
	}
}

function validateProcessRoleAndRuntimeFlags(env, profile, errors, warnings) {
	const rawRole = typeof env.DENTE_PROCESS_ROLE === "string" ? env.DENTE_PROCESS_ROLE.trim() : "";
	if (rawRole) {
		const normalized = rawRole.toLowerCase();
		if (!VALID_DENTE_PROCESS_ROLES.has(normalized)) {
			errors.push({
				code: "INVALID_DENTE_PROCESS_ROLE",
				key: "DENTE_PROCESS_ROLE",
				message: `DENTE_PROCESS_ROLE must be one of "all", "api", "worker" (got "${rawRole}")`,
			});
		}
	}

	const rawBackupMode = typeof env.DENTE_BACKUP_MODE === "string" ? env.DENTE_BACKUP_MODE.trim() : "";
	const normalizedBackupMode = rawBackupMode.toLowerCase();
	if (rawBackupMode && !VALID_DENTE_BACKUP_MODES.has(normalizedBackupMode)) {
		errors.push({
			code: "INVALID_DENTE_BACKUP_MODE",
			key: "DENTE_BACKUP_MODE",
			message: `DENTE_BACKUP_MODE must be one of "off", "none", "disabled", "local", "s3", "both" (got "${rawBackupMode}")`,
		});
	}

	const rawLowSpec = typeof env.DENTE_LOW_SPEC === "string" ? env.DENTE_LOW_SPEC.trim() : "";
	if (rawLowSpec && !VALID_DENTE_LOW_SPEC_VALUES.has(rawLowSpec)) {
		errors.push({
			code: "INVALID_DENTE_LOW_SPEC",
			key: "DENTE_LOW_SPEC",
			message: `DENTE_LOW_SPEC must be exact "0" or "1" (got "${rawLowSpec}")`,
		});
	}

	const rawLegacyBackup = typeof env.DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION === "string"
		? env.DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION.trim()
		: "";
	if (rawLegacyBackup && !VALID_DENTE_LOW_SPEC_VALUES.has(rawLegacyBackup)) {
		errors.push({
			code: "INVALID_LEGACY_BACKUP_FLAG",
			key: "DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION",
			message: `DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION must be exact "0" or "1" (got "${rawLegacyBackup}")`,
		});
	}

	const rawMnemonic = typeof env.DENTE_CLOUD_BACKUP_MNEMONIC === "string"
		? env.DENTE_CLOUD_BACKUP_MNEMONIC.trim()
		: "";
	if (rawMnemonic) {
		let matchedPlaceholder = false;
		for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
			if (pattern.test(rawMnemonic)) {
				errors.push({
					code: "FORBIDDEN_DEFAULT_SECRET",
					key: "DENTE_CLOUD_BACKUP_MNEMONIC",
					message: "DENTE_CLOUD_BACKUP_MNEMONIC matches a forbidden placeholder pattern (value redacted)",
				});
				matchedPlaceholder = true;
				break;
			}
		}
		if (!matchedPlaceholder && !validateBip39Mnemonic(rawMnemonic)) {
			errors.push({
				code: "INVALID_CLOUD_BACKUP_MNEMONIC",
				key: "DENTE_CLOUD_BACKUP_MNEMONIC",
				message: "DENTE_CLOUD_BACKUP_MNEMONIC failed 12-word BIP-39 wordlist/checksum validation (value redacted)",
			});
		}
	} else if (profile === "rf_phi" || profile === "all") {
		const s3BackupExplicitlyEnabled = normalizedBackupMode === "s3" || normalizedBackupMode === "both";
		if (s3BackupExplicitlyEnabled && rawLegacyBackup !== "1") {
			errors.push({
				code: "MISSING_CLOUD_BACKUP_MNEMONIC",
				key: "DENTE_CLOUD_BACKUP_MNEMONIC",
				message: `DENTE_CLOUD_BACKUP_MNEMONIC is required when DENTE_BACKUP_MODE="${normalizedBackupMode}" (unless DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION=1)`,
			});
		} else if (!rawBackupMode && rawLegacyBackup !== "1") {
			warnings.push(
				"DENTE_BACKUP_MODE is unset (runtime defaults to \"both\") and DENTE_CLOUD_BACKUP_MNEMONIC is empty; set DENTE_BACKUP_MODE=off or configure a 12-word BIP-39 mnemonic",
			);
		}
	}

	const rawEmbedAncestors = typeof env.DENTE_EMBED_FRAME_ANCESTORS === "string"
		? env.DENTE_EMBED_FRAME_ANCESTORS.trim()
		: "";
	if (rawEmbedAncestors && (profile === "rf_phi" || profile === "all")) {
		const tokens = rawEmbedAncestors.split(/\s+/).filter(Boolean);
		for (const token of tokens) {
			const lower = token.toLowerCase();
			if (lower === "*" || lower === "https:" || lower === "http:") {
				errors.push({
					code: "INSECURE_EMBED_FRAME_ANCESTORS",
					key: "DENTE_EMBED_FRAME_ANCESTORS",
					message: `DENTE_EMBED_FRAME_ANCESTORS forbids broad wildcard "${token}"; specify 'self' or explicit https:// origins`,
				});
				continue;
			}
			if (lower === "'self'" || lower === "'none'") continue;
			try {
				const parsed = new URL(token);
				if (parsed.protocol !== "https:") {
					errors.push({
						code: "INSECURE_EMBED_FRAME_ANCESTORS",
						key: "DENTE_EMBED_FRAME_ANCESTORS",
						message: `DENTE_EMBED_FRAME_ANCESTORS origin "${token}" must use https://`,
					});
				}
			} catch {
				errors.push({
					code: "INSECURE_EMBED_FRAME_ANCESTORS",
					key: "DENTE_EMBED_FRAME_ANCESTORS",
					message: `DENTE_EMBED_FRAME_ANCESTORS contains invalid origin "${token}"`,
				});
			}
		}
	}

	const trustProxy = typeof env.TRUST_PROXY === "string" ? env.TRUST_PROXY.trim() : "";
	if (trustProxy && trustProxy !== "0" && trustProxy !== "1") {
		warnings.push(
			`TRUST_PROXY="${trustProxy}" is ignored by Fastify serverModules (expects exact "1" to enable)`,
		);
	}

	const denteTrustProxy = typeof env.DENTE_TRUST_PROXY === "string" ? env.DENTE_TRUST_PROXY.trim() : "";
	if (denteTrustProxy && denteTrustProxy !== "true" && denteTrustProxy !== "false") {
		warnings.push(
			`DENTE_TRUST_PROXY="${denteTrustProxy}" is ignored by whitelabelRoutes (expects exact "true" to enable)`,
		);
	}

	const disableMdns = typeof env.DENTE_DISABLE_MDNS === "string" ? env.DENTE_DISABLE_MDNS.trim() : "";
	if (disableMdns && disableMdns !== "0" && disableMdns !== "1") {
		warnings.push(
			`DENTE_DISABLE_MDNS="${disableMdns}" is ignored by lanDiscoveryService (expects exact "1" to disable)`,
		);
	}

	const disableLanDiscovery = typeof env.DENTE_DISABLE_LAN_DISCOVERY === "string"
		? env.DENTE_DISABLE_LAN_DISCOVERY.trim().toLowerCase()
		: "";
	if (
		disableLanDiscovery &&
		!["0", "1", "true", "false"].includes(disableLanDiscovery)
	) {
		warnings.push(
			`DENTE_DISABLE_LAN_DISCOVERY="${env.DENTE_DISABLE_LAN_DISCOVERY.trim()}" is unexpected (expects "1", "true", "0", or "false")`,
		);
	}

	const disableLanMesh = typeof env.DISABLE_LAN_MESH === "string" ? env.DISABLE_LAN_MESH.trim() : "";
	if (disableLanMesh && disableLanMesh !== "true" && disableLanMesh !== "false") {
		warnings.push(
			`DISABLE_LAN_MESH="${disableLanMesh}" is ignored by startDenteApiServer (expects exact "true" to disable)`,
		);
	}
}

/**
 * Calculates Shannon entropy in bits per character.
 */
export function calculateShannonEntropy(value) {
	if (typeof value !== "string" || value.length === 0) {
		return 0;
	}
	const freq = new Map();
	for (const ch of value) {
		freq.set(ch, (freq.get(ch) ?? 0) + 1);
	}
	let entropy = 0;
	const len = value.length;
	for (const count of freq.values()) {
		const p = count / len;
		entropy -= p * Math.log2(p);
	}
	return entropy;
}

/**
 * Parses a .env file into a key-value map (ignores comments and blank lines).
 */
export function parseEnvFile(content) {
	const result = {};
	const lines = String(content).split(/\r?\n/);
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) {
			continue;
		}
		const eqIdx = line.indexOf("=");
		if (eqIdx <= 0) {
			continue;
		}
		const key = line.slice(0, eqIdx).trim();
		let val = line.slice(eqIdx + 1).trim();
		if (
			(val.startsWith('"') && val.endsWith('"')) ||
			(val.startsWith("'") && val.endsWith("'"))
		) {
			val = val.slice(1, -1);
		}
		result[key] = val;
	}
	return result;
}

function validateCorsOriginValue(varName, rawValue, errors) {
	if (!rawValue || !rawValue.trim()) {
		errors.push({ code: "MISSING_CORS_ORIGIN", key: varName, message: `${varName} must be set in production` });
		return;
	}
	const origins = rawValue
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
	if (origins.length === 0) {
		errors.push({ code: "MISSING_CORS_ORIGIN", key: varName, message: `${varName} has no valid origins` });
		return;
	}
	for (const origin of origins) {
		if (origin === "*") {
			errors.push({ code: "WILDCARD_CORS_FORBIDDEN", key: varName, message: `${varName} forbids wildcard "*"` });
			continue;
		}
		let parsed;
		try {
			parsed = new URL(origin);
		} catch {
			errors.push({ code: "INVALID_CORS_URL", key: varName, message: `${varName} contains invalid URL "${origin}"` });
			continue;
		}
		if (parsed.protocol !== "https:") {
			errors.push({
				code: "INSECURE_CORS_SCHEME",
				key: varName,
				message: `${varName} origin "${origin}" must use https:// in production`,
			});
		}
		const host = parsed.hostname.toLowerCase();
		if (FORBIDDEN_CORS_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".localhost")) {
			errors.push({
				code: "LOCALHOST_CORS_FORBIDDEN",
				key: varName,
				message: `${varName} forbids localhost/loopback origin "${origin}" in production`,
			});
		}
	}
}

function validateDualDbIsolation(env, errors) {
	const tenantUrlRaw = env.DATABASE_URL?.trim();
	const cpUrlRaw = env.CONTROL_PLANE_DATABASE_URL?.trim();
	const tenantDbName = env.PG_TENANT_DB?.trim();
	const cpDbName = env.PG_CONTROL_PLANE_DB?.trim();
	if (tenantDbName && cpDbName && tenantDbName.toLowerCase() === cpDbName.toLowerCase()) {
		errors.push({
			code: "DUAL_DB_ISOLATION_VIOLATION",
			key: "PG_CONTROL_PLANE_DB",
			message: "PG_CONTROL_PLANE_DB must be distinct from PG_TENANT_DB (152-FZ Zero-PHI separation)",
		});
	}
	if (!tenantUrlRaw) {
		errors.push({
			code: "MISSING_DATABASE_URL",
			key: "DATABASE_URL",
			message: "DATABASE_URL is mandatory in production (tenant PHI PostgreSQL 18)",
		});
	}
	if (!cpUrlRaw && String(env.CLOUD_RELAY_DISABLE_CONTROL_PLANE_API ?? "").trim().toLowerCase() !== "true") {
		errors.push({
			code: "MISSING_CONTROL_PLANE_DATABASE_URL",
			key: "CONTROL_PLANE_DATABASE_URL",
			message: "CONTROL_PLANE_DATABASE_URL is mandatory in production (fail-closed Zero-PHI control plane, zero RAM/tenant-DB fallback)",
		});
	}
	if (!tenantUrlRaw || !cpUrlRaw) {
		return;
	}
	let tenantUrl;
	let cpUrl;
	try {
		tenantUrl = new URL(tenantUrlRaw);
		cpUrl = new URL(cpUrlRaw);
	} catch {
		errors.push({
			code: "INVALID_DATABASE_URL",
			key: "DATABASE_URL",
			message: "DATABASE_URL and CONTROL_PLANE_DATABASE_URL must be valid PostgreSQL URIs",
		});
		return;
	}

	const runtimeDbUser = decodeURIComponent(tenantUrl.username || "").trim().toLowerCase();
	const adminDbUser = String(env.PG_TENANT_USER ?? "").trim().toLowerCase();
	if (runtimeDbUser === "postgres" || (adminDbUser && runtimeDbUser === adminDbUser)) {
		errors.push({
			code: "RUNTIME_DB_SUPERUSER_FORBIDDEN",
			key: "DATABASE_URL",
			message: `DATABASE_URL must connect as a dedicated NOSUPERUSER NOBYPASSRLS runtime role (got admin/superuser role "${runtimeDbUser}")`,
		});
	}

	const tenantHostDb = `${tenantUrl.hostname.toLowerCase()}:${tenantUrl.port || "5432"}${tenantUrl.pathname}`;
	const cpHostDb = `${cpUrl.hostname.toLowerCase()}:${cpUrl.port || "5432"}${cpUrl.pathname}`;
	if (tenantHostDb === cpHostDb) {
		errors.push({
			code: "DUAL_DB_ISOLATION_VIOLATION",
			key: "CONTROL_PLANE_DATABASE_URL",
			message: "dente_control_plane must be physically isolated from dente_tenant_med (identical host/db detected)",
		});
	}
	if (tenantUrl.hostname.toLowerCase() === cpUrl.hostname.toLowerCase()) {
		errors.push({
			code: "DUAL_DB_SHARED_HOST_VIOLATION",
			key: "CONTROL_PLANE_DATABASE_URL",
			message: "Control-plane PostgreSQL host must be separated from tenant PHI PostgreSQL host (152-FZ / MINE-02)",
		});
	}
}

function validateSecretSpec(spec, rawVal, errors) {
	const value = typeof rawVal === "string" ? rawVal.trim() : "";
	if (!value) {
		errors.push({
			code: "MISSING_SECRET",
			key: spec.name,
			message: `${spec.name} is missing or empty`,
		});
		return;
	}
	for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
		if (pattern.test(value)) {
			errors.push({
				code: "FORBIDDEN_DEFAULT_SECRET",
				key: spec.name,
				message: `${spec.name} matches a forbidden default/placeholder pattern`,
			});
			return;
		}
	}
	if (value.length < spec.minLength) {
		errors.push({
			code: "SECRET_TOO_SHORT",
			key: spec.name,
			message: `${spec.name} length (${value.length}) is below minimum ${spec.minLength}`,
		});
		return;
	}
	if (spec.hexOnly && !/^[0-9a-fA-F]+$/.test(value)) {
		errors.push({
			code: "SECRET_NOT_HEX",
			key: spec.name,
			message: `${spec.name} must be a hex-encoded key`,
		});
		return;
	}
	const entropy = calculateShannonEntropy(value);
	if (entropy < spec.minEntropyBitsPerChar) {
		errors.push({
			code: "LOW_SECRET_ENTROPY",
			key: spec.name,
			message: `${spec.name} Shannon entropy (${entropy.toFixed(2)} bits/char) is below ${spec.minEntropyBitsPerChar}`,
		});
	}
}

function validateAiGatewayConfig(env, profile, errors, warnings) {
	const rawGatewayUrl = env.DENTE_AI_GATEWAY_URL?.trim();
	if (rawGatewayUrl) {
		try {
			const parsed = new URL(rawGatewayUrl);
			if (parsed.protocol !== "https:") {
				errors.push({
					code: "INSECURE_AI_GATEWAY_URL",
					key: "DENTE_AI_GATEWAY_URL",
					message: "DENTE_AI_GATEWAY_URL must use https:// in production",
				});
			}
			const host = parsed.hostname.toLowerCase();
			if (FORBIDDEN_CORS_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".localhost")) {
				errors.push({
					code: "LOCALHOST_AI_GATEWAY_FORBIDDEN",
					key: "DENTE_AI_GATEWAY_URL",
					message: "DENTE_AI_GATEWAY_URL forbids localhost/loopback host in production",
				});
			}
		} catch {
			errors.push({
				code: "INVALID_AI_GATEWAY_URL",
				key: "DENTE_AI_GATEWAY_URL",
				message: "DENTE_AI_GATEWAY_URL must be a valid HTTPS URL",
			});
		}
	} else {
		warnings.push("DENTE_AI_GATEWAY_URL is not set; ensure Sealed VPS AI Gateway endpoint is configured");
	}

	const rawDirectFallback = String(env.DENTE_AI_ALLOW_DIRECT_FALLBACK ?? "").trim().toLowerCase();
	if (rawDirectFallback === "1" || rawDirectFallback === "true") {
		warnings.push("DENTE_AI_ALLOW_DIRECT_FALLBACK is enabled; keep disabled (0) unless explicit clinic fallback is required");
	}

	const rawEgressProxy = env.AI_GATEWAY_EGRESS_PROXY_URL?.trim();
	if (rawEgressProxy) {
		try {
			const parsedProxy = new URL(rawEgressProxy);
			if (!["socks5:", "socks5h:", "http:", "https:"].includes(parsedProxy.protocol)) {
				errors.push({
					code: "INVALID_EGRESS_PROXY_SCHEME",
					key: "AI_GATEWAY_EGRESS_PROXY_URL",
					message: "AI_GATEWAY_EGRESS_PROXY_URL must use socks5://, socks5h://, http://, or https://",
				});
			}
		} catch {
			errors.push({
				code: "INVALID_EGRESS_PROXY_URL",
				key: "AI_GATEWAY_EGRESS_PROXY_URL",
				message: "AI_GATEWAY_EGRESS_PROXY_URL is not a valid proxy URL (value redacted)",
			});
		}
	}

	const foreignProviderKeyNames = new Set([
		"GEMINI_API_KEY",
		"OPENAI_API_KEY",
		"ANTHROPIC_API_KEY",
		"GROQ_API_KEY",
		"DEEPSEEK_API_KEY",
		"OPENROUTER_API_KEY",
	]);
	const providerKeyNames = [
		"GEMINI_API_KEY",
		"OPENAI_API_KEY",
		"ANTHROPIC_API_KEY",
		"GROQ_API_KEY",
		"DEEPSEEK_API_KEY",
		"OPENROUTER_API_KEY",
		"YANDEX_API_KEY",
		"GIGACHAT_API_KEY",
		"SALUTESPEECH_API_KEY",
	];
	const contour = String(env.DENTE_CONTOUR ?? "").trim().toLowerCase();
	const isRfContour =
		contour === "rf_phi" ||
		contour === "rf_cp" ||
		profile === "rf_phi" ||
		profile === "rf_cp";
	const allowForeignInRf =
		profile === "sealed_vps" ||
		String(env.DENTE_RF_CONTOUR_ALLOW_FOREIGN_AI_KEYS ?? "").trim() === "1";

	for (const keyName of providerKeyNames) {
		const rawVal = typeof env[keyName] === "string" ? env[keyName].trim() : "";
		if (!rawVal) continue;
		let matchedPlaceholder = false;
		for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
			if (pattern.test(rawVal)) {
				errors.push({
					code: "FORBIDDEN_DEFAULT_SECRET",
					key: keyName,
					message: `${keyName} matches a forbidden placeholder pattern (value redacted)`,
				});
				matchedPlaceholder = true;
				break;
			}
		}
		if (!matchedPlaceholder && foreignProviderKeyNames.has(keyName) && !allowForeignInRf) {
			if (isRfContour) {
				errors.push({
					code: "FOREIGN_AI_KEY_IN_RF_CONTOUR",
					key: keyName,
					message: `${keyName} must not be deployed on RF contour "${contour || profile}"; keep foreign AI keys strictly on deploy/sealed-vps`,
				});
			} else {
				warnings.push(
					`${keyName} is set in RF preflight env; keep foreign AI keys strictly on deploy/sealed-vps (CLOUD_RELAY_DISABLE_CONTROL_PLANE_API=true)`,
				);
			}
		}
	}

	// G-3: forbid wildcard bind hosts when RELAY_BIND_HOST is explicitly configured
	const relayBindHost = typeof env.RELAY_BIND_HOST === "string" ? env.RELAY_BIND_HOST.trim() : "";
	if (relayBindHost === "0.0.0.0" || relayBindHost === "::" || relayBindHost === "[::]") {
		errors.push({
			code: "INSECURE_RELAY_BIND_HOST",
			key: "RELAY_BIND_HOST",
			message: `RELAY_BIND_HOST="${relayBindHost}" exposes port 4050 publicly; bind to 127.0.0.1 or a private WireGuard/VPC IP`,
		});
	}
}

function validatePgBouncerAndPubSub(env, errors, warnings) {
	const pgBouncerTx =
		String(env.PGBOUNCER_TRANSACTION_MODE ?? "").trim() === "1" ||
		String(env.DENTE_PGBOUNCER_MODE ?? "").trim().toLowerCase() === "transaction";
	const directUrlRaw = env.DATABASE_DIRECT_URL?.trim();
	const valkeyUrlRaw = env.VALKEY_URL?.trim() || env.REDIS_URL?.trim();
	const pooledUrlRaw = env.DATABASE_URL?.trim();
	const cpUrlRaw = env.CONTROL_PLANE_DATABASE_URL?.trim();

	if (pgBouncerTx && !directUrlRaw && !valkeyUrlRaw) {
		errors.push({
			code: "MISSING_PGBOUNCER_DIRECT_OR_VALKEY",
			key: "DATABASE_DIRECT_URL",
			message:
				"PGBOUNCER_TRANSACTION_MODE=1 requires DATABASE_DIRECT_URL (for PG LISTEN/NOTIFY, advisory locks, migrations) or VALKEY_URL (for WS Pub/Sub)",
		});
	} else if (pgBouncerTx && !directUrlRaw && valkeyUrlRaw) {
		warnings.push(
			"PGBOUNCER_TRANSACTION_MODE=1 is set with VALKEY_URL but without DATABASE_DIRECT_URL; configure DATABASE_DIRECT_URL (:5432) for db:migrate and session advisory locks",
		);
	}

	if (!directUrlRaw) {
		return;
	}

	let directUrl;
	try {
		directUrl = new URL(directUrlRaw);
	} catch {
		errors.push({
			code: "INVALID_DATABASE_DIRECT_URL",
			key: "DATABASE_DIRECT_URL",
			message: "DATABASE_DIRECT_URL must be a valid PostgreSQL URI",
		});
		return;
	}

	const directUser = decodeURIComponent(directUrl.username || "").trim().toLowerCase();
	const adminDbUser = String(env.PG_TENANT_USER ?? "").trim().toLowerCase();
	if (directUser === "postgres" || (adminDbUser && directUser === adminDbUser)) {
		errors.push({
			code: "RUNTIME_DB_SUPERUSER_FORBIDDEN",
			key: "DATABASE_DIRECT_URL",
			message: `DATABASE_DIRECT_URL must connect as a dedicated NOSUPERUSER NOBYPASSRLS runtime role (got admin/superuser role "${directUser}")`,
		});
	}

	if (cpUrlRaw) {
		try {
			const cpUrl = new URL(cpUrlRaw);
			if (directUrl.hostname.toLowerCase() === cpUrl.hostname.toLowerCase()) {
				errors.push({
					code: "DUAL_DB_SHARED_HOST_VIOLATION",
					key: "DATABASE_DIRECT_URL",
					message: "DATABASE_DIRECT_URL must not share a PostgreSQL host with CONTROL_PLANE_DATABASE_URL (152-FZ / MINE-02)",
				});
			}
		} catch (err) {
			warnings.push(
				`CONTROL_PLANE_DATABASE_URL could not be parsed while checking host isolation (${err instanceof Error ? err.message : String(err)})`,
			);
		}
	}

	if (pgBouncerTx && pooledUrlRaw) {
		try {
			const pooledUrl = new URL(pooledUrlRaw);
			const directHostPort = `${directUrl.hostname.toLowerCase()}:${directUrl.port || "5432"}`;
			const pooledHostPort = `${pooledUrl.hostname.toLowerCase()}:${pooledUrl.port || "5432"}`;
			if (directHostPort === pooledHostPort) {
				errors.push({
					code: "PGBOUNCER_DIRECT_URL_SAME_AS_POOLED",
					key: "DATABASE_DIRECT_URL",
					message: `DATABASE_DIRECT_URL (${directHostPort}) must point directly to PostgreSQL (:5432), not the PgBouncer transaction pool (${pooledHostPort})`,
				});
			}
		} catch (err) {
			warnings.push(
				`DATABASE_URL could not be parsed while checking PgBouncer port separation (${err instanceof Error ? err.message : String(err)})`,
			);
		}
	}
}

/**
 * Validates production environment variables for the requested deployment profile (pure, side-effect-free).
 * Profiles:
 *   - "all" (default, backward-compatible full Node 1 + Node 2 check)
 *   - "rf_phi" (Node 1 medical PHI contour — forbids RELAY_MANIFEST_ED25519_PRIVATE_KEY)
 *   - "rf_cp" (Node 2 Zero-PHI control plane & relay)
 *   - "sealed_vps" (Sealed AI Gateway VPS — allows foreign AI provider keys, no PHI DB)
 */
export function validateProductionEnv(env, options = {}) {
	const rawProfile = typeof options.profile === "string" && options.profile.trim()
		? options.profile.trim().toLowerCase()
		: "all";
	const errors = [];
	const warnings = [];
	if (!VALID_PREFLIGHT_PROFILES.has(rawProfile)) {
		errors.push({
			code: "INVALID_PREFLIGHT_PROFILE",
			key: "profile",
			message: `Preflight profile must be one of "all", "rf_phi", "rf_cp", "sealed_vps" (got "${rawProfile}")`,
		});
		return { ok: false, profile: rawProfile, errors, warnings };
	}
	const profile = rawProfile;

	const nodeEnv = String(env.NODE_ENV ?? "").trim().toLowerCase();
	if (nodeEnv !== "production") {
		errors.push({
			code: "INVALID_NODE_ENV",
			key: "NODE_ENV",
			message: `NODE_ENV must be "production" (got "${env.NODE_ENV ?? ""}")`,
		});
	}

	const requiredSpecs =
		profile === "rf_phi"
			? RF_PHI_SECRET_SPECS
			: profile === "rf_cp"
				? RF_CP_SECRET_SPECS
				: profile === "sealed_vps"
					? SEALED_VPS_SECRET_SPECS
					: SECRET_SPECS;

	for (const spec of requiredSpecs) {
		validateSecretSpec(spec, env[spec.name], errors);
	}

	if (profile === "sealed_vps") {
		const sealedAdminKeyName = env.DENTE_CONTROL_PLANE_ADMIN_SECRET?.trim()
			? "DENTE_CONTROL_PLANE_ADMIN_SECRET"
			: "CONTROL_PLANE_ADMIN_SECRET";
		validateSecretSpec(
			{ name: sealedAdminKeyName, minLength: 32, minEntropyBitsPerChar: 3.0 },
			env[sealedAdminKeyName],
			errors,
		);
	}

	// Node 1 (PHI contour) must NEVER hold the relay manifest Ed25519 private signing key.
	if (
		profile === "rf_phi" &&
		typeof env.RELAY_MANIFEST_ED25519_PRIVATE_KEY === "string" &&
		env.RELAY_MANIFEST_ED25519_PRIVATE_KEY.trim().length > 0
	) {
		errors.push({
			code: "PRIVATE_RELAY_KEY_ON_PHI_NODE",
			key: "RELAY_MANIFEST_ED25519_PRIVATE_KEY",
			message: "RELAY_MANIFEST_ED25519_PRIVATE_KEY must NOT be present on Node 1 (rf_phi); keep it strictly on Node 2 / Sealed VPS (value redacted)",
		});
	}

	// Validate any configured optional M2M / DR / Control Plane secrets (placeholder, length, entropy).
	for (const spec of OPTIONAL_M2M_SECRET_SPECS) {
		if (!spec.profiles.includes(profile)) continue;
		const val = env[spec.name];
		if (typeof val === "string" && val.trim().length > 0) {
			validateSecretSpec(spec, val, errors);
		}
	}

	const checkPhiNode = profile === "all" || profile === "rf_phi";
	const checkCpNode = profile === "all" || profile === "rf_cp";

	if (checkPhiNode && checkCpNode) {
		if (
			env.PG_TENANT_PASSWORD &&
			env.PG_CONTROL_PLANE_PASSWORD &&
			env.PG_TENANT_PASSWORD.trim() === env.PG_CONTROL_PLANE_PASSWORD.trim()
		) {
			errors.push({
				code: "REUSED_DB_PASSWORD",
				key: "PG_CONTROL_PLANE_PASSWORD",
				message: "PG_CONTROL_PLANE_PASSWORD must not reuse PG_TENANT_PASSWORD",
			});
		}
	}

	if (checkPhiNode) {
		if (env.PG_TENANT_APP_PASSWORD !== undefined && String(env.PG_TENANT_APP_PASSWORD).trim().length > 0) {
			validateSecretSpec(
				{ name: "PG_TENANT_APP_PASSWORD", minLength: 20, minEntropyBitsPerChar: 3.0 },
				env.PG_TENANT_APP_PASSWORD,
				errors,
			);
			if (
				env.PG_TENANT_PASSWORD &&
				env.PG_TENANT_APP_PASSWORD.trim() === env.PG_TENANT_PASSWORD.trim()
			) {
				errors.push({
					code: "REUSED_DB_PASSWORD",
					key: "PG_TENANT_APP_PASSWORD",
					message: "PG_TENANT_APP_PASSWORD must not reuse admin PG_TENANT_PASSWORD",
				});
			}
		}

		if (
			env.PG_TENANT_USER &&
			env.PG_TENANT_APP_USER &&
			env.PG_TENANT_USER.trim().toLowerCase() === env.PG_TENANT_APP_USER.trim().toLowerCase()
		) {
			errors.push({
				code: "RUNTIME_DB_SUPERUSER_FORBIDDEN",
				key: "PG_TENANT_APP_USER",
				message: "PG_TENANT_APP_USER must be distinct from admin/superuser PG_TENANT_USER",
			});
		}
	}

	if (checkCpNode) {
		const rawSaasLicenseKey = typeof env.DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM === "string"
			? env.DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM.trim()
			: "";
		if (rawSaasLicenseKey) {
			for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
				if (pattern.test(rawSaasLicenseKey)) {
					errors.push({
						code: "FORBIDDEN_DEFAULT_SECRET",
						key: "DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM",
						message: "DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM matches a forbidden placeholder pattern (value redacted)",
					});
					break;
				}
			}
			if (!rawSaasLicenseKey.includes("BEGIN PRIVATE KEY") && rawSaasLicenseKey.length < 32) {
				errors.push({
					code: "INVALID_SAAS_LICENSE_PRIVATE_KEY",
					key: "DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM",
					message: "DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM must be a valid Ed25519 PKCS#8 PEM key",
				});
			}
		} else {
			warnings.push(
				"DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM is not set; control-plane /checkout/:id/confirm will return 503",
			);
		}
	}

	if (checkPhiNode) {
		validateCorsOriginValue("WEB_ORIGIN", env.WEB_ORIGIN, errors);
		validateCorsOriginValue("CORS_ALLOWED_ORIGINS", env.CORS_ALLOWED_ORIGINS, errors);
		if (profile === "rf_phi") {
			const tenantUrlRaw = env.DATABASE_URL?.trim();
			if (!tenantUrlRaw) {
				errors.push({
					code: "MISSING_DATABASE_URL",
					key: "DATABASE_URL",
					message: "DATABASE_URL is mandatory in production (tenant PHI PostgreSQL 18)",
				});
			} else {
				try {
					const tenantUrl = new URL(tenantUrlRaw);
					const runtimeDbUser = decodeURIComponent(tenantUrl.username || "").trim().toLowerCase();
					const adminDbUser = String(env.PG_TENANT_USER ?? "").trim().toLowerCase();
					if (runtimeDbUser === "postgres" || (adminDbUser && runtimeDbUser === adminDbUser)) {
						errors.push({
							code: "RUNTIME_DB_SUPERUSER_FORBIDDEN",
							key: "DATABASE_URL",
							message: `DATABASE_URL must connect as a dedicated NOSUPERUSER NOBYPASSRLS runtime role (got admin/superuser role "${runtimeDbUser}")`,
						});
					}
				} catch {
					errors.push({
						code: "INVALID_DATABASE_URL",
						key: "DATABASE_URL",
						message: "DATABASE_URL must be a valid PostgreSQL URI",
					});
				}
			}
		}
		validatePgBouncerAndPubSub(env, errors, warnings);
		validateOfflineLicensePublicKeys(env, errors, warnings);
	}

	if (checkCpNode && profile === "rf_cp") {
		const cpApiDisabled = String(env.CLOUD_RELAY_DISABLE_CONTROL_PLANE_API ?? "").trim().toLowerCase() === "true";
		const cpUrlRaw = env.CONTROL_PLANE_DATABASE_URL?.trim();
		if (!cpUrlRaw && !cpApiDisabled) {
			errors.push({
				code: "MISSING_CONTROL_PLANE_DATABASE_URL",
				key: "CONTROL_PLANE_DATABASE_URL",
				message: "CONTROL_PLANE_DATABASE_URL is mandatory in production (fail-closed Zero-PHI control plane)",
			});
		} else if (cpUrlRaw) {
			try {
				new URL(cpUrlRaw);
			} catch {
				errors.push({
					code: "INVALID_DATABASE_URL",
					key: "CONTROL_PLANE_DATABASE_URL",
					message: "CONTROL_PLANE_DATABASE_URL must be a valid PostgreSQL URI",
				});
			}
		}

		if (!cpApiDisabled) {
			validateSecretSpec(
				{ name: "CONTROL_PLANE_ORDER_TOKEN_SECRET", minLength: 24, minEntropyBitsPerChar: 3.0 },
				env.CONTROL_PLANE_ORDER_TOKEN_SECRET,
				errors,
			);
			const orderSecret = typeof env.CONTROL_PLANE_ORDER_TOKEN_SECRET === "string"
				? env.CONTROL_PLANE_ORDER_TOKEN_SECRET.trim()
				: "";
			const adminSecret = typeof env.CONTROL_PLANE_ADMIN_SECRET === "string"
				? env.CONTROL_PLANE_ADMIN_SECRET.trim()
				: "";
			const altAdminSecret = typeof env.DENTE_CONTROL_PLANE_ADMIN_SECRET === "string"
				? env.DENTE_CONTROL_PLANE_ADMIN_SECRET.trim()
				: "";
			if (orderSecret && (orderSecret === adminSecret || orderSecret === altAdminSecret)) {
				errors.push({
					code: "REUSED_ADMIN_SECRET",
					key: "CONTROL_PLANE_ORDER_TOKEN_SECRET",
					message: "CONTROL_PLANE_ORDER_TOKEN_SECRET must not reuse CONTROL_PLANE_ADMIN_SECRET",
				});
			}
			validateSecretSpec(
				{ name: "CONTROL_PLANE_IP_HASH_SALT", minLength: 16, minEntropyBitsPerChar: 2.5 },
				env.CONTROL_PLANE_IP_HASH_SALT,
				errors,
			);
			const rawPaymentBase = (
				env.APP_PAYMENT_BASE_URL ?? env.CONTROL_PLANE_PAYMENT_BASE_URL ?? ""
			).trim();
			if (!rawPaymentBase) {
				errors.push({
					code: "MISSING_PAYMENT_BASE_URL",
					key: "APP_PAYMENT_BASE_URL",
					message: "APP_PAYMENT_BASE_URL is required for rf_cp when Control Plane API is enabled",
				});
			} else {
				try {
					const parsedPayUrl = new URL(rawPaymentBase);
					if (parsedPayUrl.protocol !== "https:") {
						errors.push({
							code: "INSECURE_PAYMENT_BASE_URL",
							key: "APP_PAYMENT_BASE_URL",
							message: "APP_PAYMENT_BASE_URL must use https:// in production",
						});
					}
					const payHost = parsedPayUrl.hostname.toLowerCase();
					if (FORBIDDEN_CORS_HOSTS.has(payHost) || payHost.endsWith(".local") || payHost.endsWith(".localhost")) {
						errors.push({
							code: "LOCALHOST_PAYMENT_BASE_URL",
							key: "APP_PAYMENT_BASE_URL",
							message: `APP_PAYMENT_BASE_URL forbids localhost/loopback host "${payHost}" in production`,
						});
					}
				} catch {
					errors.push({
						code: "INVALID_PAYMENT_BASE_URL",
						key: "APP_PAYMENT_BASE_URL",
						message: "APP_PAYMENT_BASE_URL must be a valid HTTPS URL",
					});
				}
			}
		}
	}

	if (profile === "all") {
		validateDualDbIsolation(env, errors);
	}

	validateAiGatewayConfig(env, profile, errors, warnings);
	validateProcessRoleAndRuntimeFlags(env, profile, errors, warnings);
	validateTlsConfig(env, profile, errors, warnings);

	if (checkPhiNode) {
		const awsEndpoint = env.AWS_ENDPOINT?.trim();
		if (awsEndpoint) {
			try {
				const parsedS3 = new URL(awsEndpoint);
				if (parsedS3.protocol !== "https:") {
					errors.push({
						code: "INSECURE_S3_ENDPOINT",
						key: "AWS_ENDPOINT",
						message: `AWS_ENDPOINT "${awsEndpoint}" must use https://`,
					});
				}
				if (FOREIGN_S3_HOST_RE.test(parsedS3.hostname)) {
					errors.push({
						code: "FOREIGN_S3_ENDPOINT_FORBIDDEN",
						key: "AWS_ENDPOINT",
						message: `Foreign AWS S3 endpoint "${parsedS3.hostname}" violates 152-FZ RU data residency`,
					});
				}
			} catch {
				errors.push({
					code: "INVALID_S3_ENDPOINT",
					key: "AWS_ENDPOINT",
					message: `AWS_ENDPOINT "${awsEndpoint}" is not a valid URL`,
				});
			}
		} else {
			warnings.push("AWS_ENDPOINT is not explicitly set; ensure RU S3 endpoint is configured for WAL-G");
		}
	}

	return {
		ok: errors.length === 0,
		profile,
		errors,
		warnings,
	};
}

/**
 * Parses `chronyc tracking` output and verifies NTP sync & clock skew <= maxSkewSeconds.
 */
export function checkNtpSync({ execFn = defaultExecChronyc, maxSkewSeconds = 1.0 } = {}) {
	let stdout;
	try {
		stdout = String(execFn("chronyc", ["tracking"]));
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			ok: false,
			code: "NTP_CHECK_UNAVAILABLE",
			skewSeconds: null,
			message: `NTP check failed (chronyc tracking unavailable): ${msg}`,
		};
	}

	const leapMatch = /Leap status\s*:\s*(.+)/i.exec(stdout);
	const leapStatus = leapMatch ? leapMatch[1].trim() : "";
	if (/not synchronised/i.test(leapStatus)) {
		return {
			ok: false,
			code: "NTP_NOT_SYNCHRONIZED",
			skewSeconds: null,
			message: `NTP daemon reports "${leapStatus}" — refusing deploy (MINE-24)`,
		};
	}

	const offsetMatch = /System time\s*:\s*([0-9.]+)\s*seconds\s*(fast|slow)/i.exec(stdout);
	if (!offsetMatch) {
		return {
			ok: false,
			code: "NTP_PARSE_ERROR",
			skewSeconds: null,
			message: "Unable to parse System time offset from chronyc tracking output",
		};
	}

	const skewSeconds = Number.parseFloat(offsetMatch[1]);
	if (!Number.isFinite(skewSeconds) || skewSeconds > maxSkewSeconds) {
		return {
			ok: false,
			code: "NTP_CLOCK_SKEW_EXCEEDED",
			skewSeconds,
			message: `System clock skew ${skewSeconds}s exceeds max allowed ${maxSkewSeconds}s`,
		};
	}

	return {
		ok: true,
		code: "NTP_SYNCED",
		skewSeconds,
		direction: offsetMatch[2].toLowerCase(),
		message: `NTP synchronized (skew ${skewSeconds}s ${offsetMatch[2].toLowerCase()})`,
	};
}

function defaultExecChronyc(cmd, args) {
	return execFileSync(cmd, args, { encoding: "utf8", timeout: 5000 });
}

/**
 * Pure privilege validator for PostgreSQL runtime roles (8az / FORCE RLS safety).
 * Fails closed when rolsuper=true or rolbypassrls=true because either bypasses FORCE RLS.
 */
export function validateRuntimeDbRoleFlags(roleRow) {
	if (!roleRow || typeof roleRow !== "object") {
		return {
			ok: false,
			code: "DB_ROLE_CHECK_INVALID",
			message: "Runtime DB role query returned no role record",
		};
	}
	const rolname = typeof roleRow.rolname === "string" ? roleRow.rolname : "unknown";
	const rolsuper = Boolean(roleRow.rolsuper);
	const rolbypassrls = Boolean(roleRow.rolbypassrls);
	if (rolsuper || rolbypassrls) {
		return {
			ok: false,
			code: "DB_ROLE_SUPERUSER_OR_BYPASSRLS",
			rolname,
			rolsuper,
			rolbypassrls,
			message: `Runtime DB role "${rolname}" has forbidden privileges (rolsuper=${rolsuper}, rolbypassrls=${rolbypassrls}) — FORCE RLS would be bypassed!`,
		};
	}
	return {
		ok: true,
		code: "DB_ROLE_LEAST_PRIVILEGE",
		rolname,
		rolsuper: false,
		rolbypassrls: false,
		message: `Runtime DB role "${rolname}" is least-privilege (NOSUPERUSER NOBYPASSRLS).`,
	};
}

/**
 * Full preflight runner combining env validation and optional NTP synchronization gate.
 */
export function runPreflightCheck({ env, profile = "all", skipNtp = false, execNtpFn, maxSkewSeconds = 1.0 }) {
	const envResult = validateProductionEnv(env, { profile });
	const ntpResult = skipNtp
		? { ok: true, code: "NTP_SKIPPED", skewSeconds: null, message: "NTP check explicitly skipped" }
		: checkNtpSync({ execFn: execNtpFn, maxSkewSeconds });

	const errors = [...envResult.errors];
	if (!ntpResult.ok) {
		errors.push({ code: ntpResult.code, key: "NTP", message: ntpResult.message });
	}

	return {
		ok: errors.length === 0,
		errors,
		warnings: envResult.warnings,
		ntp: ntpResult,
	};
}

async function checkLiveDbRoleFlags(databaseUrl) {
	if (!databaseUrl) {
		return { ok: false, code: "MISSING_DATABASE_URL", message: "DATABASE_URL is required for --check-db-role" };
	}
	const { default: pg } = await import("pg");
	const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
	try {
		await client.connect();
		const res = await client.query(
			"SELECT current_user AS rolname, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user",
		);
		return validateRuntimeDbRoleFlags(res.rows[0]);
	} finally {
		try {
			await client.end();
		} catch (endErr) {
			const msg = endErr instanceof Error ? endErr.message : String(endErr);
			process.stderr.write(`[preflight-env-check] Warning closing PG client: ${msg}\n`);
		}
	}
}

async function runCli(argv) {
	let envFilePath = null;
	let profile = "all";
	let skipNtp = false;
	let checkDbRole = false;
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === "--env-file" && argv[i + 1]) {
			envFilePath = path.resolve(argv[i + 1]);
			i += 1;
		} else if (argv[i] === "--profile" && argv[i + 1]) {
			profile = argv[i + 1].trim().toLowerCase();
			i += 1;
		} else if (argv[i] === "--skip-ntp") {
			skipNtp = true;
		} else if (argv[i] === "--check-db-role") {
			checkDbRole = true;
		}
	}

	if (!VALID_PREFLIGHT_PROFILES.has(profile)) {
		process.stderr.write(`FAIL: Invalid --profile "${profile}". Expected one of: all, rf_phi, rf_cp, sealed_vps\n`);
		process.exit(2);
	}

	let envMap = { ...process.env };
	if (envFilePath) {
		if (!fs.existsSync(envFilePath)) {
			process.stderr.write(`FAIL: env file not found: ${envFilePath}\n`);
			process.exit(1);
		}
		const parsed = parseEnvFile(fs.readFileSync(envFilePath, "utf8"));
		envMap = { ...parsed };
	}

	const report = runPreflightCheck({ env: envMap, profile, skipNtp });
	const errors = [...report.errors];
	if (checkDbRole && errors.every((e) => e.key !== "DATABASE_URL")) {
		try {
			const roleCheck = await checkLiveDbRoleFlags(envMap.DATABASE_URL);
			if (!roleCheck.ok) {
				errors.push({ code: roleCheck.code, key: "DATABASE_URL", message: roleCheck.message });
			}
		} catch (err) {
			errors.push({
				code: "DB_ROLE_CHECK_FAILED",
				key: "DATABASE_URL",
				message: `Failed to verify runtime DB role flags: ${err instanceof Error ? err.message : String(err)}`,
			});
		}
	}
	if (errors.length > 0) {
		process.stderr.write(`FAIL: RF production preflight failed with ${errors.length} error(s):\n`);
		for (const err of errors) {
			process.stderr.write(`  - [${err.code}] ${err.key}: ${err.message}\n`);
		}
		process.exit(1);
	}

	process.stdout.write(`PASS: RF production preflight checks succeeded (profile=${profile}, ${report.ntp.message}).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	void runCli(process.argv.slice(2));
}
