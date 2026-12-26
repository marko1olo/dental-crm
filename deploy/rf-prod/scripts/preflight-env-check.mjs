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

function validateTlsConfig(env, errors, warnings) {
	const rejectUnauth = String(env.NODE_TLS_REJECT_UNAUTHORIZED ?? "").trim();
	if (rejectUnauth === "0") {
		errors.push({
			code: "INSECURE_TLS_VERIFICATION_DISABLED",
			key: "NODE_TLS_REJECT_UNAUTHORIZED",
			message: "NODE_TLS_REJECT_UNAUTHORIZED=0 disables TLS certificate verification and is forbidden in production",
		});
	}

	const extraCaPath = typeof env.NODE_EXTRA_CA_CERTS === "string" ? env.NODE_EXTRA_CA_CERTS.trim() : "";
	if (!extraCaPath) return;

	if (!fs.existsSync(extraCaPath)) {
		warnings.push(
			`NODE_EXTRA_CA_CERTS="${extraCaPath}" does not exist on this host; ensure the public Russian Trusted CA bundle is mounted at runtime`,
		);
		return;
	}

	let pemContent;
	try {
		pemContent = fs.readFileSync(extraCaPath, "utf8");
	} catch (err) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: "NODE_EXTRA_CA_CERTS",
			message: `Failed to read NODE_EXTRA_CA_CERTS file "${extraCaPath}": ${err instanceof Error ? err.message : String(err)}`,
		});
		return;
	}

	if (/-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/i.test(pemContent)) {
		errors.push({
			code: "PRIVATE_KEY_IN_CA_BUNDLE",
			key: "NODE_EXTRA_CA_CERTS",
			message: `NODE_EXTRA_CA_CERTS="${extraCaPath}" contains a PRIVATE key block; mount public CA certificates only`,
		});
		return;
	}

	const blocks = pemContent.match(PEM_CERT_BLOCK_RE) ?? [];
	if (blocks.length === 0) {
		errors.push({
			code: "INVALID_CA_BUNDLE",
			key: "NODE_EXTRA_CA_CERTS",
			message: `NODE_EXTRA_CA_CERTS="${extraCaPath}" contains no valid PEM certificate blocks`,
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
				key: "NODE_EXTRA_CA_CERTS",
				message: `NODE_EXTRA_CA_CERTS certificate #${idx + 1} failed to parse: ${err instanceof Error ? err.message : String(err)}`,
			});
			continue;
		}
		const validToMs = Date.parse(cert.validTo);
		if (!Number.isFinite(validToMs)) {
			errors.push({
				code: "INVALID_CA_BUNDLE",
				key: "NODE_EXTRA_CA_CERTS",
				message: `NODE_EXTRA_CA_CERTS certificate #${idx + 1} has unparseable validTo "${cert.validTo}"`,
			});
			continue;
		}
		if (validToMs < nowMs) {
			errors.push({
				code: "CA_CERT_EXPIRED",
				key: "NODE_EXTRA_CA_CERTS",
				message: `NODE_EXTRA_CA_CERTS certificate #${idx + 1} expired at ${cert.validTo}`,
			});
		} else if (validToMs - nowMs <= CA_EXPIRY_WARNING_MS) {
			warnings.push(
				`NODE_EXTRA_CA_CERTS certificate #${idx + 1} expires within 30 days (${cert.validTo})`,
			);
		}
	}
}

function validateProcessRoleAndRuntimeFlags(env, errors, warnings) {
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

function validateAiGatewayConfig(env, errors, warnings) {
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
	const isRfContour = contour === "rf_phi" || contour === "rf_cp";
	const allowForeignInRf = String(env.DENTE_RF_CONTOUR_ALLOW_FOREIGN_AI_KEYS ?? "").trim() === "1";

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
					message: `${keyName} must not be deployed on RF contour "${contour}"; keep foreign AI keys strictly on deploy/sealed-vps`,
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
 * Validates all production environment variables (pure, side-effect-free).
 */
export function validateProductionEnv(env) {
	const errors = [];
	const warnings = [];
	const nodeEnv = String(env.NODE_ENV ?? "").trim().toLowerCase();
	if (nodeEnv !== "production") {
		errors.push({
			code: "INVALID_NODE_ENV",
			key: "NODE_ENV",
			message: `NODE_ENV must be "production" (got "${env.NODE_ENV ?? ""}")`,
		});
	}

	for (const spec of SECRET_SPECS) {
		validateSecretSpec(spec, env[spec.name], errors);
	}

	// Ensure tenant and control-plane DB passwords are not reused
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

	// Optional dedicated runtime DB role password check (NOSUPERUSER NOBYPASSRLS)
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

	validateCorsOriginValue("WEB_ORIGIN", env.WEB_ORIGIN, errors);
	validateCorsOriginValue("CORS_ALLOWED_ORIGINS", env.CORS_ALLOWED_ORIGINS, errors);
	validateDualDbIsolation(env, errors);
	validatePgBouncerAndPubSub(env, errors, warnings);
	validateAiGatewayConfig(env, errors, warnings);
	validateOfflineLicensePublicKeys(env, errors, warnings);
	validateProcessRoleAndRuntimeFlags(env, errors, warnings);
	validateTlsConfig(env, errors, warnings);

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

	return {
		ok: errors.length === 0,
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
export function runPreflightCheck({ env, skipNtp = false, execNtpFn, maxSkewSeconds = 1.0 }) {
	const envResult = validateProductionEnv(env);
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
	let skipNtp = false;
	let checkDbRole = false;
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === "--env-file" && argv[i + 1]) {
			envFilePath = path.resolve(argv[i + 1]);
			i += 1;
		} else if (argv[i] === "--skip-ntp") {
			skipNtp = true;
		} else if (argv[i] === "--check-db-role") {
			checkDbRole = true;
		}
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

	const report = runPreflightCheck({ env: envMap, skipNtp });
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

	process.stdout.write(`PASS: RF production preflight checks succeeded (${report.ntp.message}).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	void runCli(process.argv.slice(2));
}
