import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { deriveClinicHexId } from "@dental/shared";
import { definePublicRoute } from "../../core/routeFactories.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("lanCaRoutes");

const lanCaCrtQuerySchema = z
	.object({
		format: z.enum(["der", "pem"]).optional(),
	})
	.strict();

export interface LanCaCertificateMaterial {
	readonly der: Buffer;
	readonly pem: string;
	readonly fingerprintSha256: string;
	readonly subject: string;
	readonly issuer: string;
	readonly validFrom: string | null;
	readonly validTo: string | null;
	readonly daysRemaining: number | null;
	readonly isExpired: boolean;
	readonly clinicHex: string;
	readonly clinicName: string;
	readonly sourcePath: string | null;
}

export interface LanLeafCertificateHealth {
	readonly leafConfigured: boolean;
	readonly leafValidTo: string | null;
	readonly leafDaysRemaining: number | null;
	readonly leafIsExpired: boolean;
	readonly leafCoversPrimaryIp: boolean | null;
}

function pemFromDerCertificate(derBuf: Buffer): string {
	const b64 = derBuf.toString("base64");
	const lines = b64.match(/.{1,64}/g) ?? [];
	return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;
}

function parseCertificateBuffer(rawBuf: Buffer): { der: Buffer; pem: string } | null {
	if (rawBuf.length === 0) return null;
	const asText = rawBuf.toString("utf8").trim();
	let derBuf: Buffer;
	if (asText.includes("-----BEGIN CERTIFICATE-----")) {
		const b64 = asText
			.replace(/-----BEGIN CERTIFICATE-----/g, "")
			.replace(/-----END CERTIFICATE-----/g, "")
			.replace(/\s+/g, "");
		if (!b64) return null;
		derBuf = Buffer.from(b64, "base64");
	} else {
		derBuf = rawBuf;
	}

	try {
		// Validates ASN.1 X.509 structure via Node's OpenSSL parser.
		const x509 = new crypto.X509Certificate(derBuf);
		if (!x509.raw || x509.raw.length === 0) return null;
		return {
			der: Buffer.from(x509.raw),
			pem: pemFromDerCertificate(x509.raw),
		};
	} catch (err: unknown) {
		logger.warn({ err: safeLogError(err) }, "[LAN CA] Invalid X.509 certificate payload");
		return null;
	}
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function formatDeterministicUuid(seedHex: string, salt: string): string {
	const hash = crypto
		.createHash("sha256")
		.update(`${seedHex}:${salt}`)
		.digest();
	// Set RFC 4122 version 4 and variant bits for valid Apple PayloadUUID
	const b6 = ((hash[6] ?? 0) & 0x0f) | 0x40;
	const b8 = ((hash[8] ?? 0) & 0x3f) | 0x80;
	const bytes = Buffer.from(hash.subarray(0, 16));
	bytes[6] = b6;
	bytes[8] = b8;
	const hex = bytes.toString("hex").toUpperCase();
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function readOptionalTlsStateClinicHex(tlsDir: string): Promise<string | null> {
	const statePath = path.join(tlsDir, "tls-state.json");
	try {
		const raw = await fs.promises.readFile(statePath, "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const val = Reflect.get(parsed, "clinicHex");
			if (typeof val === "string" && /^[a-z0-9-]{3,32}$/i.test(val.trim())) {
				return val.trim().toLowerCase();
			}
		}
	} catch (err: unknown) {
		const errCode =
			typeof err === "object" && err !== null ? Reflect.get(err, "code") : undefined;
		if (errCode !== "ENOENT") {
			logger.debug({ err: safeLogError(err), statePath }, "[LAN CA] Optional tls-state.json unreadable");
		}
	}
	return null;
}

function resolveCandidateCaPaths(): string[] {
	const candidates: string[] = [];
	const explicitCaPath = process.env.DENTE_LAN_CA_CERT_PATH?.trim();
	if (explicitCaPath) {
		candidates.push(explicitCaPath);
	}
	const leafCertPath = process.env.DENTE_LAN_TLS_CERT_PATH?.trim();
	if (leafCertPath) {
		candidates.push(path.join(path.dirname(leafCertPath), "ca-cert.pem"));
	}
	const dataDir = process.env.DENTE_DATA_DIR?.trim();
	if (dataDir) {
		candidates.push(path.join(dataDir, "lan-tls", "ca-cert.pem"));
	}
	return Array.from(new Set(candidates));
}

/**
 * Resolves and validates the clinic Local Root CA certificate from configured paths or inline PEM env.
 * Returns null if LAN CA is not configured on this server.
 */
export async function resolveLanCaCertificateMaterial(): Promise<LanCaCertificateMaterial | null> {
	const inlinePem = process.env.DENTE_LAN_CA_CERT_PEM?.trim();
	let rawBuf: Buffer | null = null;
	let sourcePath: string | null = null;

	if (inlinePem) {
		rawBuf = Buffer.from(inlinePem, "utf8");
	} else {
		for (const candidatePath of resolveCandidateCaPaths()) {
			try {
				rawBuf = await fs.promises.readFile(candidatePath);
				sourcePath = candidatePath;
				break;
			} catch (err: unknown) {
				const errCode =
					typeof err === "object" && err !== null ? Reflect.get(err, "code") : undefined;
				if (errCode !== "ENOENT") {
					logger.warn(
						{ err: safeLogError(err), candidatePath },
						"[LAN CA] Failed to read Root CA certificate file",
					);
				}
			}
		}
	}

	if (!rawBuf) return null;
	const parsed = parseCertificateBuffer(rawBuf);
	if (!parsed) return null;

	const x509 = new crypto.X509Certificate(parsed.der);
	const fingerprintSha256 = crypto
		.createHash("sha256")
		.update(parsed.der)
		.digest("hex");
	const validFromMs = Date.parse(x509.validFrom);
	const validToMs = Date.parse(x509.validTo);
	const nowMs = Date.now();
	const daysRemaining = Number.isFinite(validToMs)
		? Math.floor((validToMs - nowMs) / (24 * 60 * 60 * 1000))
		: null;
	const isExpired = Number.isFinite(validToMs) ? nowMs > validToMs : false;

	const stateClinicHex = sourcePath
		? await readOptionalTlsStateClinicHex(path.dirname(sourcePath))
		: null;
	const envClinicId = process.env.DENTE_CLINIC_ID?.trim();
	const clinicHex =
		stateClinicHex ??
		(envClinicId ? deriveClinicHexId(envClinicId) : "clinic");
	const clinicName = process.env.DENTE_CLINIC_NAME?.trim() || "DENTE Clinic";

	return {
		der: parsed.der,
		pem: parsed.pem,
		fingerprintSha256,
		subject: x509.subject,
		issuer: x509.issuer,
		validFrom: Number.isFinite(validFromMs) ? new Date(validFromMs).toISOString() : null,
		validTo: Number.isFinite(validToMs) ? new Date(validToMs).toISOString() : null,
		daysRemaining,
		isExpired,
		clinicHex,
		clinicName,
		sourcePath,
	};
}

function resolveCandidateLeafPaths(caSourcePath: string | null): string[] {
	const candidates: string[] = [];
	const explicitLeaf = process.env.DENTE_LAN_TLS_CERT_PATH?.trim();
	if (explicitLeaf) candidates.push(explicitLeaf);
	if (caSourcePath) {
		candidates.push(path.join(path.dirname(caSourcePath), "leaf-cert.pem"));
	}
	const dataDir = process.env.DENTE_DATA_DIR?.trim();
	if (dataDir) {
		candidates.push(path.join(dataDir, "lan-tls", "leaf-cert.pem"));
	}
	return Array.from(new Set(candidates));
}

/**
 * Inspects the server's LAN leaf TLS certificate (if configured) to verify expiration and
 * SubjectAltName coverage of the current primary LAN IPv4 (08V §5.1 check #2).
 */
export async function resolveLanLeafCertificateHealth(
	primaryIp: string,
	caSourcePath: string | null = null,
): Promise<LanLeafCertificateHealth> {
	for (const candidatePath of resolveCandidateLeafPaths(caSourcePath)) {
		try {
			const rawBuf = await fs.promises.readFile(candidatePath);
			const parsed = parseCertificateBuffer(rawBuf);
			if (!parsed) continue;
			const x509 = new crypto.X509Certificate(parsed.der);
			const validToMs = Date.parse(x509.validTo);
			const nowMs = Date.now();
			const leafDaysRemaining = Number.isFinite(validToMs)
				? Math.floor((validToMs - nowMs) / (24 * 60 * 60 * 1000))
				: null;
			const leafIsExpired = Number.isFinite(validToMs) ? nowMs > validToMs : false;
			const cleanIp = primaryIp.trim();
			const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(cleanIp);
			const leafCoversPrimaryIp = isIpv4 ? Boolean(x509.checkIP(cleanIp)) : null;
			return {
				leafConfigured: true,
				leafValidTo: Number.isFinite(validToMs) ? new Date(validToMs).toISOString() : null,
				leafDaysRemaining,
				leafIsExpired,
				leafCoversPrimaryIp,
			};
		} catch (err: unknown) {
			const errCode =
				typeof err === "object" && err !== null ? Reflect.get(err, "code") : undefined;
			if (errCode !== "ENOENT") {
				logger.warn(
					{ err: safeLogError(err), candidatePath },
					"[LAN CA] Failed to inspect leaf TLS certificate health",
				);
			}
		}
	}
	return {
		leafConfigured: false,
		leafValidTo: null,
		leafDaysRemaining: null,
		leafIsExpired: false,
		leafCoversPrimaryIp: null,
	};
}

/**
 * Builds an Apple iOS/iPadOS `.mobileconfig` XML profile embedding the clinic's Local Root CA.
 */
export function buildLanIosMobileConfigProfile(options: {
	readonly der: Buffer;
	readonly fingerprintSha256: string;
	readonly clinicName?: string | undefined;
	readonly clinicHex?: string | undefined;
}): string {
	const derBase64 = options.der.toString("base64");
	const cleanHex =
		String(options.clinicHex ?? "clinic")
			.toLowerCase()
			.replace(/[^a-z0-9-]/g, "") || "clinic";
	const safeName = escapeXml(options.clinicName?.trim() || "DENTE Clinic");
	const rootUuid = formatDeterministicUuid(options.fingerprintSha256, `${cleanHex}:root`);
	const certUuid = formatDeterministicUuid(options.fingerprintSha256, `${cleanHex}:cert`);

	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		"<dict>",
		"  <key>PayloadContent</key>",
		"  <array>",
		"    <dict>",
		"      <key>PayloadCertificateFileName</key>",
		`      <string>dente-${cleanHex}-root-ca.cer</string>`,
		"      <key>PayloadContent</key>",
		`      <data>${derBase64}</data>`,
		"      <key>PayloadDescription</key>",
		`      <string>Корневой сертификат локальной сети клиники ${safeName}</string>`,
		"      <key>PayloadDisplayName</key>",
		`      <string>${safeName} — Локальный сертификат</string>`,
		"      <key>PayloadIdentifier</key>",
		`      <string>ru.dentecrm.lan.${cleanHex}.ca</string>`,
		"      <key>PayloadType</key>",
		"      <string>com.apple.security.root</string>",
		"      <key>PayloadUUID</key>",
		`      <string>${certUuid}</string>`,
		"      <key>PayloadVersion</key>",
		"      <integer>1</integer>",
		"    </dict>",
		"  </array>",
		"  <key>PayloadDescription</key>",
		`  <string>Доверие защищённому локальному соединению клиники ${safeName} (HTTPS :4443)</string>`,
		"  <key>PayloadDisplayName</key>",
		`  <string>DENTE Сеть клиники (${safeName})</string>`,
		"  <key>PayloadIdentifier</key>",
		`  <string>ru.dentecrm.lan.${cleanHex}.profile</string>`,
		"  <key>PayloadRemovalDisallowed</key>",
		"  <false/>",
		"  <key>PayloadType</key>",
		"  <string>Configuration</string>",
		"  <key>PayloadUUID</key>",
		`  <string>${rootUuid}</string>`,
		"  <key>PayloadVersion</key>",
		"  <integer>1</integer>",
		"</dict>",
		"</plist>",
		"",
	].join("\n");
}

/**
 * Registers public Root CA distribution endpoints (`/api/network/lan-ca.crt` and `/api/network/lan-ca.mobileconfig`)
 * matching `useLanConnection.ts` download links.
 */
export function registerLanCaRoutes(app: FastifyInstance): void {
	definePublicRoute(app, {
		method: "GET",
		path: "/api/network/lan-ca.crt",
		querySchema: lanCaCrtQuerySchema,
		handler: async ({ query, request, reply }) => {
			const material = await resolveLanCaCertificateMaterial();
			if (!material) {
				return reply.code(404).send({
					ok: false,
					error: "LanCaNotConfigured",
					message: "Корневой сертификат локальной сети не настроен на сервере клиники.",
				});
			}

			const format = query.format === "pem" ? "pem" : "der";
			const etag = `"${material.fingerprintSha256}-${format}"`;
			const ifNoneMatch = request.headers["if-none-match"];
			if (ifNoneMatch === etag) {
				return reply.code(304).send();
			}

			reply
				.header("Cache-Control", "public, max-age=300")
				.header("ETag", etag)
				.header("X-Certificate-Fingerprint-SHA256", material.fingerprintSha256);

			if (format === "pem") {
				return reply
					.code(200)
					.header("Content-Type", "application/x-pem-file; charset=utf-8")
					.header("Content-Disposition", 'attachment; filename="dente-lan-ca.pem"')
					.send(material.pem);
			}

			return reply
				.code(200)
				.header("Content-Type", "application/x-x509-ca-cert")
				.header("Content-Disposition", 'attachment; filename="dente-lan-ca.crt"')
				.send(material.der);
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/network/lan-ca.mobileconfig",
		handler: async ({ request, reply }) => {
			const material = await resolveLanCaCertificateMaterial();
			if (!material) {
				return reply.code(404).send({
					ok: false,
					error: "LanCaNotConfigured",
					message: "Корневой сертификат локальной сети не настроен на сервере клиники.",
				});
			}

			const etag = `"${material.fingerprintSha256}-mobileconfig"`;
			const ifNoneMatch = request.headers["if-none-match"];
			if (ifNoneMatch === etag) {
				return reply.code(304).send();
			}

			const xmlProfile = buildLanIosMobileConfigProfile({
				der: material.der,
				fingerprintSha256: material.fingerprintSha256,
				clinicName: material.clinicName,
				clinicHex: material.clinicHex,
			});

			return reply
				.code(200)
				.header("Content-Type", "application/x-apple-aspen-config; charset=utf-8")
				.header("Content-Disposition", 'attachment; filename="dente-lan-ca.mobileconfig"')
				.header("Cache-Control", "private, max-age=300")
				.header("ETag", etag)
				.header("X-Certificate-Fingerprint-SHA256", material.fingerprintSha256)
				.send(xmlProfile);
		},
	});
}
