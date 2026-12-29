/**
 * DENTE Dental CRM — Cross-OS Installer & Electron Builder Parity Suite (08V)
 *
 * Real behavioral & parser tests (zero mocks on SUT, zero source-grep fakes):
 * 1. Parses and validates `electron/electron-builder.json` (`win`, `mac`, `linux`, `protocols`, `extraResources`).
 * 2. Executes real `installer/macos/service-bootstrap.mjs` & `installer/linux/service-bootstrap.mjs`
 *    in isolated temp directories (`--init-env --json`), verifying generated `dente.env`,
 *    ECDSA P-256 X.509 Local Root CA + Auto-SAN Leaf certs, RAM profiles (`potato` / `standard` / `pro`),
 *    secret redaction in stdout/stderr, and negative CLI/env rejections (legacy port `4000`, bad role, non-loopback PG).
 * 3. Validates all `installer/macos/**`, `installer/linux/**`, `installer/shared/**` files for:
 *    - UTF-8 without BOM and strict LF (`\n`, zero `\r` CRLF mines for macOS/Linux bash),
 *    - Real `bash -n` syntax parsing on every `.sh` and `.command` script,
 *    - Zero legacy port `4000` references, strict `set -euo pipefail`, loopback-only PG18,
 *      `NOSUPERUSER NOBYPASSRLS` enforcement, LAN-only `4443`/`4101`/`5353` firewall rules,
 *    - Valid XML plist structure for `com.dente.crm.plist`,
 *    - Valid systemd INI unit sections (`[Unit]`, `[Service]`, `[Install]`) for `dente-crm.service`.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	derInt,
	ensureClinicLanTlsFiles,
	generateLocalClinicCa,
	generatePositiveSerialBuffer,
	issueLanLeafCertificate,
} from "../shared/lan-tls-bootstrap.mjs";
import {
	derInt as windowsDerInt,
	ensureClinicLanTlsFiles as windowsEnsureClinicLanTlsFiles,
	generateLocalClinicCa as windowsGenerateLocalClinicCa,
	generatePositiveSerialBuffer as windowsGeneratePositiveSerialBuffer,
	issueLanLeafCertificate as windowsIssueLanLeafCertificate,
} from "../windows/lan-tls-bootstrap.mjs";
import {
	parseDotEnv,
	redactSecretsInText,
	resolveCrossOsBootstrapConfig,
	resolveRamProfile,
	validateNodeRole,
	validatePort,
} from "../shared/service-bootstrap-core.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const installerRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(installerRoot, "..");
const macosDir = path.join(installerRoot, "macos");
const linuxDir = path.join(installerRoot, "linux");
const sharedDir = path.join(installerRoot, "shared");

function findBashBinary(): string | null {
	const candidates = [
		"bash",
		"C:\\Program Files\\Git\\bin\\bash.exe",
		"C:\\Program Files\\Git\\usr\\bin\\bash.exe",
		"/bin/bash",
		"/usr/bin/bash",
	];
	for (const candidate of candidates) {
		const res = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 5_000 });
		if (res.status === 0 && !res.error) {
			return candidate;
		}
	}
	return null;
}

function listFilesInDir(dirPath: string): string[] {
	return fs
		.readdirSync(dirPath, { withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(dirPath, entry.name))
		.sort();
}

function parseSystemdUnit(content: string): Map<string, Map<string, string[]>> {
	const sections = new Map<string, Map<string, string[]>>();
	let currentSection = "__ROOT__";
	sections.set(currentSection, new Map());

	for (const rawLine of content.split("\n")) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
		const secMatch = trimmed.match(/^\[([A-Za-z0-9_.-]+)\]$/);
		if (secMatch?.[1]) {
			currentSection = secMatch[1];
			if (!sections.has(currentSection)) {
				sections.set(currentSection, new Map());
			}
			continue;
		}
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx > 0) {
			const key = trimmed.slice(0, eqIdx).trim();
			const val = trimmed.slice(eqIdx + 1).trim();
			const secMap = sections.get(currentSection);
			if (secMap) {
				const existing = secMap.get(key) ?? [];
				existing.push(val);
				secMap.set(key, existing);
			}
		}
	}
	return sections;
}

function parsePlistXmlKeyValues(xmlText: string): {
	wellFormed: boolean;
	envVars: Record<string, string>;
	topLevelStrings: Record<string, string>;
} {
	const envVars: Record<string, string> = {};
	const topLevelStrings: Record<string, string> = {};

	const openTags = xmlText.match(/<(dict|array|plist)\b[^>]*>/g)?.length ?? 0;
	const closeTags = xmlText.match(/<\/(dict|array|plist)>/g)?.length ?? 0;
	const wellFormed =
		xmlText.startsWith('<?xml version="1.0"') &&
		xmlText.includes("<plist version=\"1.0\">") &&
		xmlText.trim().endsWith("</plist>") &&
		openTags === closeTags;

	const topPairRe = /<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>/g;
	for (const match of xmlText.matchAll(topPairRe)) {
		if (match[1] !== undefined && match[2] !== undefined) {
			topLevelStrings[match[1]] = match[2];
		}
	}

	const envBlockMatch = xmlText.match(
		/<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/,
	);
	if (envBlockMatch?.[1]) {
		for (const match of envBlockMatch[1].matchAll(topPairRe)) {
			if (match[1] !== undefined && match[2] !== undefined) {
				envVars[match[1]] = match[2];
			}
		}
	}
	return { wellFormed, envVars, topLevelStrings };
}

function readSystemdUnitFile(filePath: string): Map<string, Map<string, string[]>> {
	return parseSystemdUnit(fs.readFileSync(filePath, "utf8"));
}

function readPlistXmlFile(filePath: string): {
	wellFormed: boolean;
	envVars: Record<string, string>;
	topLevelStrings: Record<string, string>;
} {
	return parsePlistXmlKeyValues(fs.readFileSync(filePath, "utf8"));
}

function inspectFileEncodingAndPorts(filePath: string): {
	hasUtf8Bom: boolean;
	hasCrLf: boolean;
	hasReplacementChar: boolean;
	forbiddenPort4000Token: string | null;
} {
	const buf = fs.readFileSync(filePath);
	const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
	const hasCrLf = buf.indexOf(0x0d) !== -1;
	const text = buf.toString("utf8");
	const hasReplacementChar = text.indexOf("\uFFFD") !== -1;
	const legacyMatch = /(?::|PORT=|port\s+|=|\s)4000(?:\b|\/)/.exec(text);
	return {
		hasUtf8Bom,
		hasCrLf,
		hasReplacementChar,
		forbiddenPort4000Token: legacyMatch?.[0] ?? null,
	};
}

function inspectShellHardening(filePath: string): {
	hasStrictMode: boolean;
	enforcesRlsRole: boolean;
	usesPgPassFile: boolean;
	quotesPgDataDirSocket: boolean;
	passesPasswordInCliArg: boolean;
} {
	const lines = fs.readFileSync(filePath, "utf8").split("\n");
	const hasStrictMode = lines.some((line) => line.trim() === "set -euo pipefail");
	const enforcesRlsRole = lines.some((line) => line.indexOf("NOSUPERUSER NOBYPASSRLS") !== -1);
	const usesPgPassFile = lines.some((line) => line.indexOf("PGPASSFILE") !== -1);
	const quotesPgDataDirSocket = lines.some((line) => line.indexOf("-k '${PG_DATA_DIR}'") !== -1);
	const passesPasswordInCliArg = lines.some((line) => /psql[^\n]*PASSWORD\s+'/.test(line));
	return {
		hasStrictMode,
		enforcesRlsRole,
		usesPgPassFile,
		quotesPgDataDirSocket,
		passesPasswordInCliArg,
	};
}

function readEnvSnapshot(envPath: string): {
	hasCrLf: boolean;
	parsed: Record<string, string>;
} {
	const raw = fs.readFileSync(envPath, "utf8");
	return {
		hasCrLf: raw.indexOf("\r") !== -1,
		parsed: parseDotEnv(raw),
	};
}

function readCertDetails(certPath: string): {
	ca: boolean;
	sanEntries: Set<string>;
} {
	const cert = new crypto.X509Certificate(fs.readFileSync(certPath, "utf8"));
	const sanEntries = new Set(
		(cert.subjectAltName ?? "")
			.split(",")
			.map((part) => part.trim())
			.filter(Boolean),
	);
	return { ca: cert.ca, sanEntries };
}

function readJsonObjectFile(filePath: string): unknown {
	return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

describe("08V Cross-OS Installer, Bootstrap & Electron Builder Parity", () => {
	it("validates electron/electron-builder.json for win, mac, linux, protocols, fileAssociations, and extraResources", () => {
		const builderPath = path.join(repoRoot, "electron", "electron-builder.json");
		const parsed: unknown = readJsonObjectFile(builderPath);
		assert.ok(isRecord(parsed), "electron-builder.json must be a JSON object");
		// Verify canonical 08V LAN HTTPS port matches the builder's target platform assumptions
		assert.strictEqual(validatePort("4443", "DENTE_LAN_HTTPS_PORT"), 4443);

		assert.strictEqual(parsed.appId, "ru.dente.desktop");
		assert.strictEqual(parsed.productName, "DENTE Dental CRM");

		// extraResources preserved intact
		assert.ok(Array.isArray(parsed.extraResources), "extraResources must be an array");
		const resourceTargets = parsed.extraResources
			.filter(isRecord)
			.map((r) => String(r.to ?? ""));
		for (const expected of ["pg18", "api", "web/dist", "shared/dist"]) {
			assert.ok(resourceTargets.includes(expected), `Missing extraResources target '${expected}'`);
		}

		// protocols preserved intact
		assert.ok(Array.isArray(parsed.protocols), "protocols must be an array");
		const firstProto = parsed.protocols[0];
		assert.ok(isRecord(firstProto) && Array.isArray(firstProto.schemes));
		for (const scheme of ["dente", "dental-dicom", "dente-ct"]) {
			assert.ok(firstProto.schemes.includes(scheme), `Missing protocol scheme '${scheme}'`);
		}

		// win + nsis preserved intact
		assert.ok(isRecord(parsed.win) && Array.isArray(parsed.win.target), "win section intact");
		const winTargets = parsed.win.target.filter(isRecord).map((t) => String(t.target));
		assert.deepStrictEqual(winTargets, ["nsis", "portable"]);
		assert.ok(isRecord(parsed.nsis) && parsed.nsis.language === "1049", "nsis section intact");

		// mac section
		assert.ok(isRecord(parsed.mac), "mac section must exist");
		assert.strictEqual(parsed.mac.category, "public.app-category.medical");
		assert.strictEqual(parsed.mac.hardenedRuntime, true);
		assert.ok(Array.isArray(parsed.mac.target), "mac.target must be an array");
		const macTargets = parsed.mac.target.filter(isRecord);
		const macTargetNames = macTargets.map((t) => String(t.target));
		assert.ok(macTargetNames.includes("dmg"), "mac must build dmg");
		assert.ok(macTargetNames.includes("zip"), "mac must build zip");
		for (const target of macTargets) {
			assert.ok(Array.isArray(target.arch), "mac target arch must be array");
			assert.ok(target.arch.includes("arm64") && target.arch.includes("x64"));
		}
		assert.ok(Array.isArray(parsed.mac.fileAssociations), "mac.fileAssociations must exist");
		const macExts = parsed.mac.fileAssociations.filter(isRecord).map((a) => String(a.ext));
		for (const ext of ["dcm", "dicom", "dente"]) {
			assert.ok(macExts.includes(ext), `mac.fileAssociations missing .${ext}`);
		}
		assert.ok(isRecord(parsed.mac.extendInfo), "mac.extendInfo must declare Bonjour & Local Network");
		assert.ok(Array.isArray(parsed.mac.extendInfo.NSBonjourServices));
		assert.ok(parsed.mac.extendInfo.NSBonjourServices.includes("_dente._tcp"));

		// linux section
		assert.ok(isRecord(parsed.linux), "linux section must exist");
		assert.strictEqual(parsed.linux.category, "Office;MedicalSoftware");
		assert.ok(Array.isArray(parsed.linux.target), "linux.target must be an array");
		const linuxTargets = parsed.linux.target.filter(isRecord);
		const linuxTargetNames = linuxTargets.map((t) => String(t.target));
		assert.ok(linuxTargetNames.includes("AppImage"), "linux must build AppImage");
		assert.ok(linuxTargetNames.includes("deb"), "linux must build deb");
		for (const target of linuxTargets) {
			assert.ok(Array.isArray(target.arch));
			assert.ok(target.arch.includes("x64") && target.arch.includes("arm64"));
		}
		assert.ok(Array.isArray(parsed.linux.mimeTypes), "linux.mimeTypes must exist");
		assert.ok(parsed.linux.mimeTypes.includes("application/dicom"));
		assert.ok(isRecord(parsed.linux.desktop) && isRecord(parsed.linux.desktop.entry));
		assert.strictEqual(parsed.linux.desktop.entry.Name, "DENTE Dental CRM");
	});

	it("executes macOS and Linux service-bootstrap.mjs in temp dirs, verifying 08V ports, TLS, RAM profiles, and zero secret leaks", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-08v-bootstrap-"));
		try {
			// 1. macOS server_host on 4 GB potato hardware
			const macConfigDir = path.join(tmpRoot, "mac-potato");
			const macRes = spawnSync(
				process.execPath,
				[
					path.join(macosDir, "service-bootstrap.mjs"),
					"--init-env",
					"--json",
					"--config-dir",
					macConfigDir,
					"--data-dir",
					path.join(macConfigDir, "data"),
					"--log-dir",
					path.join(macConfigDir, "logs"),
					"--mode",
					"server_host",
					"--total-ram-mb",
					"4096",
				],
				{ encoding: "utf8", timeout: 15_000 },
			);
			assert.strictEqual(macRes.status, 0, `macOS bootstrap failed: ${macRes.stderr || macRes.stdout}`);
			const macSummary: unknown = JSON.parse(macRes.stdout.trim());
			assert.ok(isRecord(macSummary));
			assert.strictEqual(macSummary.platform, "darwin");
			assert.strictEqual(macSummary.ramTier, "potato");
			assert.strictEqual(macSummary.port, 4100);
			assert.strictEqual(macSummary.lanHttpsPort, 4443);
			assert.strictEqual(macSummary.udpDiscoveryPort, 4101);
			assert.strictEqual(macSummary.tlsReady, true);

			const macEnvSnap = readEnvSnapshot(path.join(macConfigDir, "dente.env"));
			assert.strictEqual(macEnvSnap.hasCrLf, false, "Generated macOS dente.env must use LF");
			const macEnv = macEnvSnap.parsed;
			assert.strictEqual(macEnv.PORT, "4100");
			assert.strictEqual(macEnv.API_PORT, "4100");
			assert.strictEqual(macEnv.API_HOST, "127.0.0.1");
			assert.strictEqual(macEnv.DENTE_LAN_HTTPS_ENABLED, "1");
			assert.strictEqual(macEnv.DENTE_LAN_HTTPS_PORT, "4443");
			assert.strictEqual(macEnv.DENTE_UDP_DISCOVERY_PORT, "4101");
			assert.strictEqual(macEnv.DENTE_MDNS_PORT, "5353");
			assert.strictEqual(macEnv.DENTE_PG_HOST, "127.0.0.1");
			assert.strictEqual(macEnv.DENTE_MEMORY_TIER, "potato");
			assert.strictEqual(macEnv.DENTE_LOW_SPEC_MODE, "1");
			assert.strictEqual(macEnv.NODE_OPTIONS, "--max-old-space-size=1024");
			assert.strictEqual(macEnv.PG_POOL_MAX, "5");
			assert.strictEqual(macEnv.DENTE_PAIRING_PIN_LENGTH, "6");

			// Verify secrets generated in .env NEVER leak to stdout/stderr (including CSPRNG POSTGRES_PASSWORD)
			assert.ok(macEnv.AUTH_TOKEN_SECRET && macEnv.AUTH_TOKEN_SECRET.startsWith("sec_"));
			assert.ok(macEnv.CLINIC_ENCRYPTION_KEY && macEnv.CLINIC_ENCRYPTION_KEY.length >= 32);
			assert.ok(macEnv.POSTGRES_PASSWORD && /^[0-9a-f]{48}$/.test(macEnv.POSTGRES_PASSWORD));
			assert.notStrictEqual(macEnv.POSTGRES_PASSWORD, "dental");
			assert.strictEqual(
				macEnv.DATABASE_URL,
				`postgres://dental:${macEnv.POSTGRES_PASSWORD}@127.0.0.1:${macEnv.PGPORT}/dental_crm`,
			);
			const combinedMacOut = `${macRes.stdout}\n${macRes.stderr}`;
			assert.strictEqual(combinedMacOut.indexOf(macEnv.AUTH_TOKEN_SECRET), -1);
			assert.strictEqual(combinedMacOut.indexOf(macEnv.CLINIC_ENCRYPTION_KEY), -1);
			assert.strictEqual(combinedMacOut.indexOf(macEnv.POSTGRES_PASSWORD), -1);
			assert.strictEqual(combinedMacOut.indexOf("postgres://dental:dental@"), -1);

			// Re-running --init-env --overwrite-env preserves existing CSPRNG POSTGRES_PASSWORD
			const macRerun = spawnSync(
				process.execPath,
				[
					path.join(macosDir, "service-bootstrap.mjs"),
					"--init-env",
					"--overwrite-env",
					"--json",
					"--config-dir",
					macConfigDir,
					"--data-dir",
					path.join(macConfigDir, "data"),
					"--log-dir",
					path.join(macConfigDir, "logs"),
					"--mode",
					"server_host",
					"--total-ram-mb",
					"4096",
				],
				{ encoding: "utf8", timeout: 15_000 },
			);
			assert.strictEqual(macRerun.status, 0, macRerun.stderr || macRerun.stdout);
			const macEnvAfter = readEnvSnapshot(path.join(macConfigDir, "dente.env")).parsed;
			assert.strictEqual(macEnvAfter.POSTGRES_PASSWORD, macEnv.POSTGRES_PASSWORD);

			// Verify real ECDSA P-256 Local Root CA + Leaf certificate created by bootstrap
			const caCert = readCertDetails(path.join(macConfigDir, "lan-tls", "ca-cert.pem"));
			const leafCert = readCertDetails(path.join(macConfigDir, "lan-tls", "leaf-cert.pem"));
			assert.strictEqual(caCert.ca, true);
			assert.strictEqual(leafCert.ca, false);
			assert.strictEqual(leafCert.sanEntries.has("DNS:dente.local"), true);
			assert.strictEqual(leafCert.sanEntries.has("IP Address:127.0.0.1"), true);

			// 2. Linux server_host on 8 GB standard hardware
			const linuxStdDir = path.join(tmpRoot, "linux-standard");
			const linuxRes = spawnSync(
				process.execPath,
				[
					path.join(linuxDir, "service-bootstrap.mjs"),
					"--init-env",
					"--json",
					"--config-dir",
					linuxStdDir,
					"--data-dir",
					path.join(linuxStdDir, "data"),
					"--log-dir",
					path.join(linuxStdDir, "logs"),
					"--mode",
					"server_host",
					"--total-ram-mb",
					"8192",
				],
				{ encoding: "utf8", timeout: 15_000 },
			);
			assert.strictEqual(linuxRes.status, 0, `Linux bootstrap failed: ${linuxRes.stderr || linuxRes.stdout}`);
			const linuxEnv = readEnvSnapshot(path.join(linuxStdDir, "dente.env")).parsed;
			assert.strictEqual(linuxEnv.DENTE_MEMORY_TIER, "standard");
			assert.strictEqual(linuxEnv.DENTE_LOW_SPEC_MODE, "0");
			assert.strictEqual(linuxEnv.PG_POOL_MAX, "8");
			assert.strictEqual(linuxEnv.PORT, "4100");
			assert.strictEqual(linuxEnv.DENTE_LAN_HTTPS_PORT, "4443");
			assert.strictEqual(linuxEnv.DENTE_UDP_DISCOVERY_PORT, "4101");

			// 3. Linux client_workstation: zero local PG18 config
			const clientDir = path.join(tmpRoot, "linux-client");
			const clientRes = spawnSync(
				process.execPath,
				[
					path.join(linuxDir, "service-bootstrap.mjs"),
					"--init-env",
					"--json",
					"--config-dir",
					clientDir,
					"--data-dir",
					path.join(clientDir, "data"),
					"--log-dir",
					path.join(clientDir, "logs"),
					"--mode",
					"client_workstation",
					"--ram-tier",
					"pro",
				],
				{ encoding: "utf8", timeout: 15_000 },
			);
			assert.strictEqual(clientRes.status, 0, clientRes.stderr);
			const clientEnv = readEnvSnapshot(path.join(clientDir, "dente.env")).parsed;
			assert.strictEqual(clientEnv.DENTE_NODE_ROLE, "client_workstation");
			assert.strictEqual(clientEnv.DENTE_LAN_HTTPS_ENABLED, "0");
			assert.strictEqual(clientEnv.DATABASE_URL, undefined);
			assert.strictEqual(clientEnv.NODE_OPTIONS, "--max-old-space-size=1536");
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("rejects forbidden legacy port 4000, invalid roles, bad RAM tiers, and non-loopback PG hosts", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-08v-neg-"));
		try {
			const negativeCases: Array<{ args: string[]; expectedError: RegExp }> = [
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--api-port", "4000"],
					expectedError: /Forbidden legacy port 4000/,
				},
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--https-port", "4000"],
					expectedError: /Forbidden legacy port 4000/,
				},
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--api-port", "70000"],
					expectedError: /Out-of-range PORT/,
				},
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--mode", "bad_role"],
					expectedError: /Invalid DENTE_NODE_ROLE/,
				},
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--ram-tier", "mega"],
					expectedError: /Invalid RAM profile/,
				},
				{
					args: ["--init-env", "--config-dir", tmpRoot, "--total-ram-mb", "64"],
					expectedError: /Invalid --total-ram-mb/,
				},
			];

			for (const testCase of negativeCases) {
				const res = spawnSync(
					process.execPath,
					[path.join(linuxDir, "service-bootstrap.mjs"), ...testCase.args],
					{ encoding: "utf8", timeout: 10_000 },
				);
				assert.notStrictEqual(res.status, 0, `Expected failure for args: ${testCase.args.join(" ")}`);
				assert.match(res.stderr, testCase.expectedError);
			}

			// Direct unit assertions on shared core guards
			assert.throws(() => validatePort("4000", "PORT"), /Forbidden legacy port 4000/);
			assert.throws(() => validateNodeRole("master_node"), /Invalid DENTE_NODE_ROLE/);
			assert.throws(() => resolveRamProfile({ explicitTier: "turbo" }), /Invalid RAM profile/);
			assert.throws(
				() =>
					resolveCrossOsBootstrapConfig({
						platform: "linux",
						env: { DENTE_PG_HOST: "0.0.0.0" },
						baseDir: repoRoot,
					}),
				/Unsafe DENTE_PG_HOST/,
			);

			// Secret redaction check
			const redacted = redactSecretsInText(
				"DATABASE_URL=postgres://dental:TopSecretPwd99@127.0.0.1:5432/dental_crm AUTH_TOKEN_SECRET=sec_abc123",
			);
			assert.strictEqual(redacted.includes("TopSecretPwd99"), false);
			assert.strictEqual(redacted.includes("sec_abc123"), false);
			assert.ok(redacted.includes("***REDACTED***"));

			// TLS guard rejects invalid ports on BOTH shared/ and windows/ (strict integer 1..65535)
			for (const badPort of [0, -1, 65536, 99999, "0", "99999", "abc", "4443abc", "4443.5", ""]) {
				assert.throws(
					() => ensureClinicLanTlsFiles({ configDir: tmpRoot, httpsPort: badPort }),
					/Invalid httpsPort/,
					`shared/ must reject invalid httpsPort ${String(badPort)}`,
				);
				assert.throws(
					() => windowsEnsureClinicLanTlsFiles({ configDir: tmpRoot, httpsPort: badPort }),
					/Invalid httpsPort/,
					`windows/ must reject invalid httpsPort ${String(badPort)}`,
				);
			}
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("verifies UTF-8 without BOM, strict LF line endings, and zero legacy port 4000 across macos/, linux/, shared/", () => {
		const macFiles = listFilesInDir(macosDir);
		const linuxFiles = listFilesInDir(linuxDir);
		const sharedFiles = listFilesInDir(sharedDir);

		const expectedLinuxFiles = [
			"README.md",
			"db-preflight.sh",
			"dente-crm.service",
			"install-linux.sh",
			"manage-linux.sh",
			"service-bootstrap.mjs",
			"setup-dente-network-linux.sh",
			"uninstall-linux.sh",
		];
		const linuxNames = new Set(linuxFiles.map((f) => path.basename(f)));
		for (const req of expectedLinuxFiles) {
			assert.ok(linuxNames.has(req), `Missing required Linux installer file: ${req}`);
		}

		for (const filePath of [...macFiles, ...linuxFiles, ...sharedFiles]) {
			const rel = path.relative(repoRoot, filePath);
			const report = inspectFileEncodingAndPorts(filePath);

			assert.strictEqual(report.hasUtf8Bom, false, `${rel} must not have UTF-8 BOM`);
			assert.strictEqual(report.hasCrLf, false, `${rel} contains CRLF (\\r) which breaks bash on macOS/Linux`);
			assert.strictEqual(report.hasReplacementChar, false, `${rel} contains invalid UTF-8 replacement chars`);

			// Strictly zero references to dead legacy port 4000 in macos/ and linux/
			if (filePath.startsWith(macosDir) || filePath.startsWith(linuxDir)) {
				assert.strictEqual(
					report.forbiddenPort4000Token,
					null,
					`${rel} still references forbidden legacy port 4000 (${report.forbiddenPort4000Token ?? ""})`,
				);
			}
		}

		// Verify installer/README.md also has zero references to legacy port 4000
		const rootReadmeReport = inspectFileEncodingAndPorts(path.join(installerRoot, "README.md"));
		assert.strictEqual(rootReadmeReport.forbiddenPort4000Token, null);
		// Verify canonical 08V ports are accepted by the real shared validator
		assert.strictEqual(validatePort("4100", "PORT"), 4100);
		assert.strictEqual(validatePort("4443", "DENTE_LAN_HTTPS_PORT"), 4443);
		assert.strictEqual(validatePort("4101", "DENTE_UDP_DISCOVERY_PORT"), 4101);
	});

	it("runs real GNU bash -n syntax validation and dry-run network checks on all macOS & Linux shell scripts", () => {
		const bashBin = findBashBinary();
		assert.ok(bashBin, "GNU bash binary must be available for shell syntax verification (bash -n)");

		const shellFiles = [
			...listFilesInDir(macosDir).filter((f) => f.endsWith(".sh") || f.endsWith(".command")),
			...listFilesInDir(linuxDir).filter((f) => f.endsWith(".sh")),
		];
		assert.ok(shellFiles.length >= 11, `Expected at least 11 shell scripts, found ${shellFiles.length}`);

		for (const shFile of shellFiles) {
			const rel = path.relative(repoRoot, shFile);
			const syntaxRes = spawnSync(bashBin, ["-n", shFile], {
				encoding: "utf8",
				timeout: 10_000,
			});
			assert.strictEqual(
				syntaxRes.status,
				0,
				`bash -n failed for ${rel}: ${syntaxRes.stderr || syntaxRes.stdout}`,
			);

			const hardening = inspectShellHardening(shFile);
			assert.strictEqual(hardening.hasStrictMode, true, `${rel} must enforce 'set -euo pipefail'`);
		}

		// Execute real --help checks on installers/preflights to verify CLI parser branches execute cleanly
		const helpTargets = [
			path.join(macosDir, "install-macos.sh"),
			path.join(macosDir, "db-preflight.sh"),
			path.join(macosDir, "setup-dente-network-macos.sh"),
			path.join(macosDir, "uninstall-macos.sh"),
			path.join(linuxDir, "install-linux.sh"),
			path.join(linuxDir, "db-preflight.sh"),
			path.join(linuxDir, "setup-dente-network-linux.sh"),
			path.join(linuxDir, "uninstall-linux.sh"),
		];
		for (const scriptPath of helpTargets) {
			const res = spawnSync(bashBin, [scriptPath, "--help"], {
				encoding: "utf8",
				timeout: 10_000,
			});
			assert.strictEqual(res.status, 0, `${path.basename(scriptPath)} --help failed: ${res.stderr}`);
		}

		// Execute real --dry-run of setup-dente-network-linux.sh under stubbed ufw and firewalld
		const fwStubRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-08v-fw-"));
		try {
			const ufwBinDir = path.join(fwStubRoot, "ufw-bin");
			const fwdBinDir = path.join(fwStubRoot, "fwd-bin");
			fs.mkdirSync(ufwBinDir, { recursive: true });
			fs.mkdirSync(fwdBinDir, { recursive: true });
			fs.writeFileSync(path.join(ufwBinDir, "ufw"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
			fs.writeFileSync(path.join(fwdBinDir, "firewall-cmd"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

			const toPosixPath = (p: string): string =>
				p.replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`).replace(/\\/g, "/");

			const ufwDry = spawnSync(
				bashBin,
				[path.join(linuxDir, "setup-dente-network-linux.sh"), "--dry-run"],
				{
					encoding: "utf8",
					timeout: 10_000,
					env: { ...process.env, PATH: `${toPosixPath(ufwBinDir)}:/usr/bin:/bin` },
				},
			);
			assert.strictEqual(ufwDry.status, 0, `Linux ufw --dry-run failed: ${ufwDry.stderr}`);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw allow from 192\.168\.0\.0\/16 to any port 4443 proto tcp/);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw allow from 10\.0\.0\.0\/8 to any port 4101 proto udp/);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw allow from 172\.16\.0\.0\/12 to any port 5353 proto udp/);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw deny in to any port 5432 proto tcp/);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw deny in to any port 5438 proto tcp/);
			assert.match(ufwDry.stdout, /\[DRY-RUN\] ufw deny in to any port 4100 proto tcp/);
			assert.strictEqual(/ufw allow.*5432/.test(ufwDry.stdout), false, "ufw must never open PG 5432");

			const fwdDry = spawnSync(
				bashBin,
				[path.join(linuxDir, "setup-dente-network-linux.sh"), "--dry-run"],
				{
					encoding: "utf8",
					timeout: 10_000,
					env: { ...process.env, PATH: `${toPosixPath(fwdBinDir)}:/usr/bin:/bin` },
				},
			);
			assert.strictEqual(fwdDry.status, 0, `Linux firewalld --dry-run failed: ${fwdDry.stderr}`);
			assert.match(fwdDry.stdout, /source address='192\.168\.0\.0\/16' port protocol='tcp' port='4443' accept/);
			assert.match(fwdDry.stdout, /source address='10\.0\.0\.0\/8' port protocol='udp' port='4101' accept/);
			assert.match(fwdDry.stdout, /port protocol='tcp' port='5432' reject/);
			assert.match(fwdDry.stdout, /port protocol='tcp' port='5438' reject/);
			assert.strictEqual(/port='5432' accept/.test(fwdDry.stdout), false, "firewalld must never accept PG 5432");
		} finally {
			fs.rmSync(fwStubRoot, { recursive: true, force: true });
		}

		for (const preflightPath of [path.join(macosDir, "db-preflight.sh"), path.join(linuxDir, "db-preflight.sh")]) {
			const hardening = inspectShellHardening(preflightPath);
			assert.strictEqual(hardening.enforcesRlsRole, true, `${path.basename(preflightPath)} must enforce NOSUPERUSER NOBYPASSRLS`);
			assert.strictEqual(hardening.usesPgPassFile, true, `${path.basename(preflightPath)} must use PGPASSFILE (0600)`);
			assert.strictEqual(hardening.quotesPgDataDirSocket, true, `${path.basename(preflightPath)} must quote PG_DATA_DIR inside pg_ctl -o`);
			assert.strictEqual(hardening.passesPasswordInCliArg, false, "Passwords must not be passed in psql CLI args");
		}
	});

	it("validates XML schema of installer/macos/com.dente.crm.plist and systemd unit sections of installer/linux/dente-crm.service", () => {
		// 1. macOS plist XML validation & live resolution via real service-bootstrap-core SUT
		const parsedPlist = readPlistXmlFile(path.join(macosDir, "com.dente.crm.plist"));
		assert.strictEqual(parsedPlist.wellFormed, true, "com.dente.crm.plist must be well-formed XML");
		assert.strictEqual(parsedPlist.topLevelStrings.Label, "com.dente.crm");
		const resolvedPlistCfg = resolveCrossOsBootstrapConfig({
			platform: "darwin",
			env: parsedPlist.envVars,
			baseDir: repoRoot,
		});
		assert.strictEqual(resolvedPlistCfg.port, 4100);
		assert.strictEqual(resolvedPlistCfg.lanHttpsPort, 4443);
		assert.strictEqual(resolvedPlistCfg.udpDiscoveryPort, 4101);
		assert.strictEqual(resolvedPlistCfg.pgHost, "127.0.0.1");
		assert.strictEqual(parsedPlist.envVars.PORT, "4100");
		assert.strictEqual(parsedPlist.envVars.API_PORT, "4100");
		assert.strictEqual(parsedPlist.envVars.API_HOST, "127.0.0.1");
		assert.strictEqual(parsedPlist.envVars.DENTE_LAN_HTTPS_ENABLED, "1");
		assert.strictEqual(parsedPlist.envVars.DENTE_LAN_HTTPS_PORT, "4443");
		assert.strictEqual(parsedPlist.envVars.DENTE_UDP_DISCOVERY_PORT, "4101");
		assert.strictEqual(parsedPlist.envVars.DENTE_PG_HOST, "127.0.0.1");

		// 2. Linux systemd unit INI validation
		const unit = readSystemdUnitFile(path.join(linuxDir, "dente-crm.service"));
		const unitSec = unit.get("Unit");
		const serviceSec = unit.get("Service");
		const installSec = unit.get("Install");

		assert.ok(unitSec, "dente-crm.service must contain [Unit]");
		assert.ok(serviceSec, "dente-crm.service must contain [Service]");
		assert.ok(installSec, "dente-crm.service must contain [Install]");

		assert.strictEqual(serviceSec.get("Type")?.[0], "simple");
		assert.strictEqual(serviceSec.get("User")?.[0], "dente");
		assert.strictEqual(serviceSec.get("Restart")?.[0], "on-failure");
		assert.strictEqual(serviceSec.get("RestartSec")?.[0], "5");
		assert.strictEqual(serviceSec.get("NoNewPrivileges")?.[0], "true");
		assert.strictEqual(serviceSec.get("ProtectSystem")?.[0], "strict");
		assert.strictEqual(serviceSec.get("EnvironmentFile")?.[0], "/etc/dente/dente.env");
		assert.strictEqual(serviceSec.get("LimitNOFILE")?.[0], "65536");
		const rwPaths = new Set((serviceSec.get("ReadWritePaths")?.[0] ?? "").split(/\s+/).filter(Boolean));
		assert.strictEqual(rwPaths.has("/var/lib/dente"), true);
		assert.strictEqual(rwPaths.has("/var/log/dente"), true);
		assert.ok(serviceSec.get("MemoryHigh")?.[0], "MemoryHigh must be configured");
		assert.ok(serviceSec.get("MemoryMax")?.[0], "MemoryMax must be configured");
		assert.strictEqual(installSec.get("WantedBy")?.[0], "multi-user.target");
	});

	it("encodes minimal X.690 derInt, positive RFC 5280 serials, and passes 1000x CA+Leaf X509 verify stress test", () => {
		assert.deepStrictEqual(derInt(0), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(0x7f), Buffer.from([0x02, 0x01, 0x7f]));
		assert.deepStrictEqual(derInt(0x80), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(0x123), Buffer.from([0x02, 0x02, 0x01, 0x23]));
		assert.deepStrictEqual(derInt(Buffer.from([])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x42])), Buffer.from([0x02, 0x01, 0x42]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x01])), Buffer.from([0x02, 0x01, 0x01]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x00])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0xff, 0x01])), Buffer.from([0x02, 0x03, 0x00, 0xff, 0x01]));

		const callerBuf = Buffer.from([0x00, 0x42]);
		assert.deepStrictEqual(derInt(callerBuf), Buffer.from([0x02, 0x01, 0x42]));
		assert.deepStrictEqual(callerBuf, Buffer.from([0x00, 0x42]));

		const origRandomBytes = crypto.randomBytes;
		try {
			crypto.randomBytes = () => Buffer.alloc(12, 0);
			const zeroFallback = generatePositiveSerialBuffer(12);
			assert.strictEqual(zeroFallback.every((b) => b === 0), false);
			assert.strictEqual(zeroFallback[zeroFallback.length - 1], 1);
		} finally {
			crypto.randomBytes = origRandomBytes;
		}

		for (let i = 0; i < 1000; i += 1) {
			const ca = generateLocalClinicCa();
			const leaf = issueLanLeafCertificate({
				...ca,
				clinicHex: "stress01",
				lanIps: ["127.0.0.1"],
			});
			const caCert = new crypto.X509Certificate(ca.caCertPem);
			const leafCert = new crypto.X509Certificate(leaf.certPem);
			assert.strictEqual(caCert.ca, true);
			assert.strictEqual(leafCert.ca, false);
			assert.ok(BigInt(`0x${caCert.serialNumber}`) > 0n);
			assert.ok(BigInt(`0x${leafCert.serialNumber}`) > 0n);
			assert.strictEqual(leafCert.verify(caCert.publicKey), true);
		}
	});

	it("keeps standalone windows/lan-tls-bootstrap.mjs byte-for-byte parity with shared/ on derInt, positive serials, and X.509", () => {
		const edgeInputs: Array<number | Buffer> = [
			0,
			1,
			127,
			128,
			255,
			256,
			0x123,
			Buffer.from([0x00, 0x00, 0x80]),
			Buffer.from([0x00, 0x00, 0x01]),
			Buffer.from([0x00, 0x00, 0x00]),
			Buffer.from([0x00, 0x42]),
			Buffer.from([0x80]),
			Buffer.from([0xff, 0x01]),
			Buffer.from([]),
		];

		for (const input of edgeInputs) {
			const inputSnapshot = Buffer.isBuffer(input) ? Buffer.from(input) : null;
			const sharedOut = derInt(input);
			const windowsOut = windowsDerInt(input);
			assert.deepStrictEqual(
				windowsOut,
				sharedOut,
				`derInt parity mismatch for input ${Buffer.isBuffer(input) ? input.toString("hex") : input}`,
			);
			if (inputSnapshot) {
				assert.deepStrictEqual(input, inputSnapshot, "derInt must not mutate caller Buffer");
			}
		}

		const origRandomBytes = crypto.randomBytes;
		try {
			crypto.randomBytes = () => Buffer.alloc(12, 0);
			const sharedZero = generatePositiveSerialBuffer(12);
			const windowsZero = windowsGeneratePositiveSerialBuffer(12);
			assert.deepStrictEqual(windowsZero, sharedZero);
			assert.strictEqual((sharedZero[0] ?? 0xff) & 0x80, 0);
			assert.strictEqual(sharedZero[sharedZero.length - 1], 1);
			assert.ok(BigInt(`0x${sharedZero.toString("hex")}`) > 0n);

			crypto.randomBytes = () => Buffer.alloc(12, 0xff);
			const sharedMax = generatePositiveSerialBuffer(12);
			const windowsMax = windowsGeneratePositiveSerialBuffer(12);
			assert.deepStrictEqual(windowsMax, sharedMax);
			assert.strictEqual(sharedMax[0], 0x7f);
			assert.strictEqual(windowsMax[0], 0x7f);
		} finally {
			crypto.randomBytes = origRandomBytes;
		}

		for (let i = 0; i < 100; i += 1) {
			const sSer = generatePositiveSerialBuffer(12);
			const wSer = windowsGeneratePositiveSerialBuffer(12);
			assert.strictEqual(sSer.length, 12);
			assert.strictEqual(wSer.length, 12);
			assert.strictEqual((sSer[0] ?? 0xff) & 0x80, 0);
			assert.strictEqual((wSer[0] ?? 0xff) & 0x80, 0);
			assert.ok(BigInt(`0x${sSer.toString("hex")}`) > 0n);
			assert.ok(BigInt(`0x${wSer.toString("hex")}`) > 0n);
		}

		const sharedCa = generateLocalClinicCa();
		const windowsCa = windowsGenerateLocalClinicCa();
		const sharedLeaf = issueLanLeafCertificate({ ...sharedCa, clinicHex: "parity01", lanIps: ["127.0.0.1"] });
		const windowsLeaf = windowsIssueLanLeafCertificate({ ...windowsCa, clinicHex: "parity01", lanIps: ["127.0.0.1"] });
		const crossLeaf = windowsIssueLanLeafCertificate({ ...sharedCa, clinicHex: "parity02", lanIps: ["127.0.0.1"] });

		for (const [caPem, leafPem] of [
			[sharedCa.caCertPem, sharedLeaf.certPem],
			[windowsCa.caCertPem, windowsLeaf.certPem],
			[sharedCa.caCertPem, crossLeaf.certPem],
		] as const) {
			const caCert = new crypto.X509Certificate(caPem);
			const leafCert = new crypto.X509Certificate(leafPem);
			assert.strictEqual(caCert.ca, true);
			assert.strictEqual(leafCert.ca, false);
			assert.ok(BigInt(`0x${caCert.serialNumber}`) > 0n);
			assert.ok(BigInt(`0x${leafCert.serialNumber}`) > 0n);
			assert.strictEqual(leafCert.verify(caCert.publicKey), true);
		}
	});

	it("keeps windows/lan-tls-bootstrap.mjs parity with shared/ on random tmpPath suffix and stderr warning", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-win-tls-parity-"));
		const origOpenSync = fs.openSync;
		const origRandomBytes = crypto.randomBytes;
		const origStderrWrite = process.stderr.write.bind(process.stderr);
		const origConsoleWarn = console.warn;
		const openedTmpPaths: string[] = [];
		const stderrChunks: string[] = [];
		let consoleWarnCalls = 0;

		try {
			crypto.randomBytes = ((size: number) => Buffer.alloc(size, 0xab)) as typeof crypto.randomBytes;
			fs.openSync = ((p: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
				openedTmpPaths.push(String(p));
				return origOpenSync(p, flags, mode);
			}) as typeof fs.openSync;

			const tlsDir = path.join(tmpRoot, "lan-tls");
			fs.mkdirSync(tlsDir, { recursive: true });
			fs.writeFileSync(path.join(tlsDir, "tls-state.json"), "{corrupt-json", "utf8");

			console.warn = () => {
				consoleWarnCalls += 1;
			};
			process.stderr.write = ((chunk: string | Uint8Array) => {
				stderrChunks.push(String(chunk));
				return true;
			}) as typeof process.stderr.write;

			const result = windowsEnsureClinicLanTlsFiles({
				configDir: tmpRoot,
				clinicHex: "winparity",
				httpsPort: "4443",
				lanIps: ["127.0.0.1"],
			});
			assert.strictEqual(result.httpsPort, 4443);
			assert.strictEqual(consoleWarnCalls, 0, "windows/ must use process.stderr.write instead of console.warn");
			assert.ok(
				stderrChunks.some((s) => s.includes("Failed to parse existing")),
				"windows/ must write corrupted tls-state.json warning to stderr",
			);
			assert.ok(
				openedTmpPaths.some((p) => /-abababab$/.test(p)),
				`Expected random hex suffix on atomic tmpPath, got: ${openedTmpPaths.join(", ")}`,
			);
		} finally {
			fs.openSync = origOpenSync;
			crypto.randomBytes = origRandomBytes;
			process.stderr.write = origStderrWrite;
			console.warn = origConsoleWarn;
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});
