"use strict";

/**
 * DENTE Dental CRM — Workstation Identity, Native Dialogs, Legacy CRM Discovery & Recovery Sheet Bridge (Wave S5-A)
 *
 * Manages persistent workstation identity (`userData/workstation.json`), native folder picker,
 * local legacy CRM discovery summary, and printable recovery key sheet generation.
 */

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { exportOneTimeRecoveryKey } = require("./desktopSecretVault.cjs");
const { isHttpsOrLoopbackPrivateUrl } = require("./lanBeaconDesktopBridge.cjs");
const { discoverLocalCrms } = require("./migrationLocalBridge.cjs");
const { writeJsonDurableSync } = require("./zeroBrickFleetGuard.cjs");

function isBlockedMetadataHostUrl(rawUrl) {
	try {
		const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
		if (host === "metadata.google.internal" || host === "metadata.goog") return true;
		const normalized = host.startsWith("::ffff:") ? host.slice(7) : host;
		return /^169\.254\./.test(normalized);
	} catch {
		return true;
	}
}

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("WorkstationIdentityBridge");

const WORKSTATION_FILE_NAME = "workstation.json";
const EMBEDDED_DB_NODE_ROLES = new Set([
	"solo_local",
	"server_host",
	"branch_cache",
]);
const THIN_CLIENT_NODE_ROLES = new Set([
	"client_workstation",
	"warm_standby",
	"cloud_saas",
	"kiosk",
	"lounge_display",
	"second_monitor",
]);
const ALLOWED_NODE_ROLES = new Set([
	...EMBEDDED_DB_NODE_ROLES,
	...THIN_CLIENT_NODE_ROLES,
]);
const ALLOWED_LOW_SPEC_MODES = new Set([
	"auto",
	"force_low_spec",
	"force_full",
]);

function isEmbeddedBackendAllowedForRole(nodeRole) {
	return typeof nodeRole === "string" && EMBEDDED_DB_NODE_ROLES.has(nodeRole);
}

function isThinClientRole(nodeRole) {
	return typeof nodeRole === "string" && THIN_CLIENT_NODE_ROLES.has(nodeRole);
}

function mapElectronPlatform(nodePlatform) {
	if (nodePlatform === "win32") return "electron_win";
	if (nodePlatform === "darwin") return "electron_mac";
	return "electron_linux";
}

function resolveWorkstationFilePath(userDataDir) {
	const baseDir = userDataDir && typeof userDataDir === "string" && userDataDir.trim()
		? path.resolve(userDataDir.trim())
		: path.join(os.tmpdir(), "dente-desktop-workstation");
	return path.join(baseDir, WORKSTATION_FILE_NAME);
}

function readExistingWorkstationJson(filePath) {
	if (!fs.existsSync(filePath)) return null;
	try {
		const raw = fs.readFileSync(filePath, "utf8");
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch (err) {
		logger.warn("Corrupted workstation.json detected; regenerating cleanly", {
			filePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

async function readOsMachineId(deps = {}) {
	if (typeof deps.machineIdOverride === "string" && deps.machineIdOverride.trim()) {
		return deps.machineIdOverride.trim();
	}
	const platform = deps.platform || process.platform;
	const execFn = deps.execFileFn || execFileAsync;

	if (platform === "win32") {
		try {
			const { stdout } = await execFn(
				"reg",
				["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
				{ timeout: 1500, windowsHide: true },
			);
			const match = String(stdout || "").match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
			if (match && match[1] && match[1].trim()) {
				return match[1].trim();
			}
		} catch (err) {
			logger.debug("Windows MachineGuid lookup unavailable", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	if (platform === "linux") {
		for (const candidate of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
			try {
				if (fs.existsSync(candidate)) {
					const val = fs.readFileSync(candidate, "utf8").trim();
					if (val) return val;
				}
			} catch (err) {
				logger.debug("Linux machine-id read failed", {
					candidate,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	}

	return null;
}

function buildDeviceFingerprint(machineSeed, hostname, osPlatform) {
	return crypto
		.createHash("sha256")
		.update(`${machineSeed}|${hostname}|${osPlatform}`, "utf8")
		.digest("hex")
		.slice(0, 32);
}

async function getWorkstationIdentity(deps = {}) {
	const filePath = resolveWorkstationFilePath(deps.userDataDir);
	const existing = readExistingWorkstationJson(filePath);
	const hostname = typeof deps.hostname === "string" && deps.hostname.trim()
		? deps.hostname.trim()
		: os.hostname() || "dente-workstation";
	const osPlatform = deps.platform || process.platform;
	const arch = deps.arch || process.arch;

	let machineSeed = existing && typeof existing.machineSeed === "string" && existing.machineSeed.trim()
		? existing.machineSeed.trim()
		: null;

	if (!machineSeed) {
		const osMachineId = await readOsMachineId(deps);
		machineSeed = osMachineId || crypto.randomUUID();
	}

	const deviceFingerprint =
		existing && typeof existing.deviceFingerprint === "string" && existing.deviceFingerprint.trim().length >= 8
			? existing.deviceFingerprint.trim()
			: buildDeviceFingerprint(machineSeed, hostname, osPlatform);

	const hasExplicitRole = Boolean(
		existing && typeof existing.nodeRole === "string" && ALLOWED_NODE_ROLES.has(existing.nodeRole),
	);
	const topologyConfigured =
		existing && typeof existing.topologyConfigured === "boolean"
			? existing.topologyConfigured
			: hasExplicitRole;

	const nowIso = new Date().toISOString();
	const normalized = {
		version: 2,
		machineSeed,
		deviceFingerprint,
		workstationId: existing && typeof existing.workstationId === "string" ? existing.workstationId : null,
		hostname,
		osPlatform,
		platform: mapElectronPlatform(osPlatform),
		arch,
		displayName:
			existing && typeof existing.displayName === "string" && existing.displayName.trim()
				? existing.displayName.trim()
				: hostname,
		nodeRole: hasExplicitRole ? existing.nodeRole : null,
		topologyConfigured,
		needsTopologySetup: !topologyConfigured,
		lowSpecOverride:
			existing &&
			typeof existing.lowSpecOverride === "string" &&
			ALLOWED_LOW_SPEC_MODES.has(existing.lowSpecOverride)
				? existing.lowSpecOverride
				: "auto",
		clinicId: existing && typeof existing.clinicId === "string" ? existing.clinicId : null,
		clinicHexId: existing && typeof existing.clinicHexId === "string" ? existing.clinicHexId : null,
		chairId: existing && typeof existing.chairId === "string" ? existing.chairId : null,
		clinicServerUrl: existing && typeof existing.clinicServerUrl === "string" ? existing.clinicServerUrl : null,
		fencingEpoch:
			existing && Number.isInteger(existing.fencingEpoch) && existing.fencingEpoch >= 1
				? existing.fencingEpoch
				: 1,
		peripherals:
			existing && existing.peripherals && typeof existing.peripherals === "object" && !Array.isArray(existing.peripherals)
				? existing.peripherals
				: {},
		localBridges:
			existing && existing.localBridges && typeof existing.localBridges === "object" && !Array.isArray(existing.localBridges)
				? existing.localBridges
				: {},
		createdAt: existing && typeof existing.createdAt === "string" ? existing.createdAt : nowIso,
		updatedAt: existing && typeof existing.updatedAt === "string" ? existing.updatedAt : nowIso,
	};

	if (!existing || existing.deviceFingerprint !== normalized.deviceFingerprint || existing.machineSeed !== normalized.machineSeed) {
		writeJsonDurableSync(filePath, normalized, { mode: 0o600 });
	}

	const { machineSeed: _omitSeed, ...publicIdentity } = normalized;
	return publicIdentity;
}

async function saveWorkstationLocalConfig(patch = {}, deps = {}) {
	if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
		return { ok: false, error: "Параметры конфигурации рабочего места должны быть объектом." };
	}

	const filePath = resolveWorkstationFilePath(deps.userDataDir);
	await getWorkstationIdentity(deps);
	const current = readExistingWorkstationJson(filePath);
	if (!current) {
		return { ok: false, error: "Не удалось прочитать файл паспорта рабочего места." };
	}

	const next = { ...current };

	if ("workstationId" in patch) {
		if (patch.workstationId === null || patch.workstationId === "") {
			next.workstationId = null;
		} else if (typeof patch.workstationId === "string" && patch.workstationId.trim().length <= 128) {
			next.workstationId = patch.workstationId.trim();
		} else {
			return { ok: false, error: "Некорректный формат workstationId." };
		}
	}

	if ("displayName" in patch) {
		if (typeof patch.displayName === "string" && patch.displayName.trim().length >= 1 && patch.displayName.trim().length <= 120) {
			next.displayName = patch.displayName.trim();
		} else {
			return { ok: false, error: "Название рабочего места должно содержать от 1 до 120 символов." };
		}
	}

	if ("nodeRole" in patch) {
		if (patch.nodeRole === null) {
			next.nodeRole = null;
			next.topologyConfigured = false;
			next.needsTopologySetup = true;
		} else if (typeof patch.nodeRole === "string" && ALLOWED_NODE_ROLES.has(patch.nodeRole)) {
			next.nodeRole = patch.nodeRole;
			next.topologyConfigured = true;
			next.needsTopologySetup = false;
		} else {
			return { ok: false, error: "Недопустимая роль рабочего места." };
		}
	}

	if ("topologyConfigured" in patch && typeof patch.topologyConfigured === "boolean") {
		next.topologyConfigured = patch.topologyConfigured;
		next.needsTopologySetup = !patch.topologyConfigured;
	}

	if ("clinicHexId" in patch) {
		next.clinicHexId = typeof patch.clinicHexId === "string" && patch.clinicHexId.trim() ? patch.clinicHexId.trim().toLowerCase() : null;
	}

	if ("fencingEpoch" in patch && Number.isInteger(patch.fencingEpoch) && patch.fencingEpoch >= 1) {
		next.fencingEpoch = patch.fencingEpoch;
	}

	if ("lowSpecOverride" in patch) {
		if (typeof patch.lowSpecOverride === "string" && ALLOWED_LOW_SPEC_MODES.has(patch.lowSpecOverride)) {
			next.lowSpecOverride = patch.lowSpecOverride;
		} else {
			return { ok: false, error: "Недопустимый режим производительности (auto | force_low_spec | force_full)." };
		}
	}

	if ("clinicId" in patch) {
		next.clinicId = typeof patch.clinicId === "string" && patch.clinicId.trim() ? patch.clinicId.trim() : null;
	}
	if ("chairId" in patch) {
		next.chairId = typeof patch.chairId === "string" && patch.chairId.trim() ? patch.chairId.trim() : null;
	}
	if ("clinicServerUrl" in patch) {
		if (patch.clinicServerUrl === null || patch.clinicServerUrl === "") {
			next.clinicServerUrl = null;
		} else if (typeof patch.clinicServerUrl === "string") {
			const trimmedUrl = patch.clinicServerUrl.trim();
			if (!trimmedUrl) {
				next.clinicServerUrl = null;
			} else if (
				trimmedUrl.length <= 512 &&
				isHttpsOrLoopbackPrivateUrl(trimmedUrl) &&
				!isBlockedMetadataHostUrl(trimmedUrl)
			) {
				next.clinicServerUrl = trimmedUrl;
			} else {
				return {
					ok: false,
					code: "INVALID_CLINIC_SERVER_URL",
					error: "clinicServerUrl допускает только https:// или loopback/приватный http:// без логина, пароля и metadata-адресов.",
				};
			}
		} else {
			return {
				ok: false,
				code: "INVALID_CLINIC_SERVER_URL",
				error: "clinicServerUrl должен быть строкой или null.",
			};
		}
	}
	if ("peripherals" in patch && patch.peripherals && typeof patch.peripherals === "object" && !Array.isArray(patch.peripherals)) {
		next.peripherals = patch.peripherals;
	}
	if ("localBridges" in patch && patch.localBridges && typeof patch.localBridges === "object" && !Array.isArray(patch.localBridges)) {
		next.localBridges = patch.localBridges;
	}

	next.updatedAt = new Date().toISOString();
	writeJsonDurableSync(filePath, next, { mode: 0o600 });

	const { machineSeed: _omitSeed, ...publicConfig } = next;
	return { ok: true, config: publicConfig };
}

async function pickDirectoryDialog(options = {}, deps = {}) {
	let dialogApi = deps.dialog;
	if (!dialogApi) {
		try {
			const electronMod = require("electron");
			dialogApi = electronMod?.dialog || null;
		} catch (err) {
			logger.debug("electron.dialog unavailable outside Electron runtime", {
				error: err instanceof Error ? err.message : String(err),
			});
			dialogApi = null;
		}
	}

	if (!dialogApi || typeof dialogApi.showOpenDialog !== "function") {
		return {
			canceled: true,
			path: null,
			error: "Системный диалог выбора папки доступен только в приложении DENTE Desktop.",
		};
	}

	const win = typeof deps.getMainWindow === "function" ? deps.getMainWindow() : undefined;
	const dialogOptions = {
		properties: ["openDirectory"],
		...(typeof options?.title === "string" && options.title.trim() ? { title: options.title.trim() } : {}),
		...(typeof options?.defaultPath === "string" && options.defaultPath.trim()
			? { defaultPath: options.defaultPath.trim() }
			: {}),
	};

	const result = win
		? await dialogApi.showOpenDialog(win, dialogOptions)
		: await dialogApi.showOpenDialog(dialogOptions);

	if (!result || result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
		return { canceled: true, path: null };
	}

	return {
		canceled: false,
		path: result.filePaths[0],
	};
}

async function computeFilesSizeMb(filePaths) {
	if (!Array.isArray(filePaths) || filePaths.length === 0) return 0;
	let totalBytes = 0;
	for (const filePath of filePaths.slice(0, 20)) {
		try {
			const st = await fs.promises.stat(filePath);
			if (st.isFile()) {
				totalBytes += st.size;
			}
		} catch (err) {
			logger.debug("Stat failed while estimating CRM database size", {
				filePath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
}

async function detectLocalLegacyCrms(options = {}, deps = {}) {
	const discoveryFn = deps.discoverLocalCrmsFn || discoverLocalCrms;
	const res = await discoveryFn(options || {}, deps);
	const items = Array.isArray(res?.items) ? res.items : [];

	const results = [];
	for (const item of items) {
		const detectedPath =
			item.installPath ||
			item.imagingFolderPath ||
			item.baseUrl ||
			(item.host && item.port ? `${item.host}:${item.port}` : item.serviceName || item.id);
		const estimatedSizeMb = await computeFilesSizeMb(item.databaseFiles);
		results.push({
			id: item.id,
			vendor: item.crmVendor || "unknown",
			crmVendor: item.crmVendor || "unknown",
			titleRu: item.titleRu || item.crmVendor || "Локальная система",
			connectorKind: item.connectorKind || "file_bundle",
			detectionMethod: item.detectionMethod || "filesystem",
			detectedPath: String(detectedPath || ""),
			estimatedSizeMb,
			databaseFiles: Array.isArray(item.databaseFiles) ? item.databaseFiles : [],
			imagingFileCount: typeof item.imagingFileCount === "number" ? item.imagingFileCount : 0,
			confidence: typeof item.confidence === "number" ? item.confidence : 0.7,
			...(typeof item.requiresAuth === "boolean" ? { requiresAuth: item.requiresAuth } : {}),
		});
	}

	return results;
}

function escapeHtml(text) {
	return String(text || "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function maskGroupedRecoveryPhrase(groupedKey) {
	const parts = String(groupedKey || "").split("-").filter(Boolean);
	if (parts.length <= 2) return "****";
	return `${parts[0]}-${parts.slice(1, -1).map(() => "****").join("-")}-${parts[parts.length - 1]}`;
}

function buildPrintableRecoverySheetHtml(exportResult) {
	return [
		"<!doctype html>",
		'<html lang="ru"><head><meta charset="utf-8" />',
		"<title>DENTE — Лист восстановления резервных копий</title>",
		"<style>",
		"body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; margin: 32px; }",
		".sheet { max-width: 720px; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px; }",
		".code { font-family: ui-monospace, Consolas, monospace; background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 8px; word-break: break-all; }",
		"@media print { body { margin: 12mm; } .sheet { border: 1px solid #000; } }",
		"</style></head><body><div class='sheet'>",
		"<h1>DENTE Dental CRM — Ключ восстановления резервных копий</h1>",
		`<p><strong>Хранилище:</strong> ${escapeHtml(exportResult.vaultId)}</p>`,
		`<p><strong>Дата выпуска:</strong> ${escapeHtml(exportResult.exportedAt)}</p>`,
		`<p><strong>Контрольная сумма:</strong> <code>${escapeHtml(exportResult.checksum)}</code></p>`,
		`<p><strong>Ключ восстановления:</strong></p><pre class='code'>${escapeHtml(exportResult.groupedKey)}</pre>`,
		`<p><strong>JSON для импорта:</strong></p><pre class='code'>${escapeHtml(exportResult.recoveryPayload)}</pre>`,
		"<p>Храните этот лист в сейфе клиники. Без ключа невозможно расшифровать архивы DENTETB2 на новом ПК.</p>",
		"</div></body></html>",
	].join("\n");
}

function exportRecoveryKeySheet(options = {}, deps = {}) {
	const exportFn = deps.exportOneTimeRecoveryKeyFn || exportOneTimeRecoveryKey;
	const res = exportFn({
		...(options || {}),
		userDataDir: deps.userDataDir ?? options?.userDataDir,
		cryptoBackend: deps.cryptoBackend ?? options?.cryptoBackend,
		safeStorage: deps.safeStorage ?? options?.safeStorage,
	});

	if (!res || !res.ok) {
		return {
			ok: false,
			alreadyExported: Boolean(res?.alreadyExported),
			recoveryExportedAt: res?.recoveryExportedAt || null,
			recoveryPhraseMasked: "",
			printableHtmlReady: false,
			error: res?.error || "Не удалось подготовить лист ключа восстановления.",
		};
	}

	const recoveryPhraseMasked = maskGroupedRecoveryPhrase(res.groupedKey);
	const printableHtml = buildPrintableRecoverySheetHtml(res);

	return {
		ok: true,
		vaultId: res.vaultId,
		exportedAt: res.exportedAt,
		checksum: res.checksum,
		recoveryPhraseMasked,
		groupedKey: res.groupedKey,
		recoveryPayload: res.recoveryPayload,
		printableText: res.printableText,
		printableHtml,
		printableHtmlReady: true,
	};
}

module.exports = {
	WORKSTATION_FILE_NAME,
	ALLOWED_NODE_ROLES,
	EMBEDDED_DB_NODE_ROLES,
	THIN_CLIENT_NODE_ROLES,
	ALLOWED_LOW_SPEC_MODES,
	isEmbeddedBackendAllowedForRole,
	isThinClientRole,
	resolveWorkstationFilePath,
	readExistingWorkstationJson,
	getWorkstationIdentity,
	saveWorkstationLocalConfig,
	pickDirectoryDialog,
	detectLocalLegacyCrms,
	exportRecoveryKeySheet,
	maskGroupedRecoveryPhrase,
};
