/**
 * DENTE Dental CRM — Read-Only Windows PC Communications & Infrastructure Discovery
 *
 * Strictly read-only, zero shell interpolation, zero network calls, zero silent catches.
 * Uses `execFile` with `windowsHide: true` and short timeouts on `win32`; returns
 * an explicit `status: "unsupported"` response on non-Windows platforms.
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("PcCommsDiscovery");

const EXEC_TIMEOUT_MS = 5000;
const EXEC_MAX_BUFFER = 512 * 1024;
const IBASES_MAX_BYTES = 2 * 1024 * 1024;

function normalizePathList(candidates) {
	const seen = new Set();
	const out = [];
	for (const raw of candidates) {
		if (typeof raw !== "string") continue;
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(trimmed);
	}
	return out;
}

function findFirstExistingPath(candidates, fsImpl) {
	for (const candidate of normalizePathList(candidates)) {
		try {
			if (fsImpl.existsSync(candidate)) {
				return candidate;
			}
		} catch (err) {
			logger.debug("Path existence check failed", {
				candidate,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return null;
}

function parseRegQueryValue(stdout, preferredValueName) {
	if (typeof stdout !== "string" || !stdout.trim()) return null;
	const lines = stdout.split(/\r?\n/);
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) continue;
		const match = line.match(/^(\S+|\(Default\)|\(По умолчанию\))\s+(REG_[A-Z_]+)\s+(.+)$/i);
		if (!match) continue;
		const valueName = match[1];
		const valueData = match[3].trim();
		if (!preferredValueName) {
			return valueData || null;
		}
		if (
			valueName.toLowerCase() === preferredValueName.toLowerCase() ||
			(preferredValueName === "(Default)" &&
				(valueName.toLowerCase() === "(default)" ||
					valueName.toLowerCase() === "(по умолчанию)"))
		) {
			return valueData || null;
		}
	}
	return null;
}

function isRegistryMissingError(err) {
	const stderr = err && typeof err.stderr === "string" ? err.stderr : "";
	const msg = err instanceof Error ? err.message : String(err);
	const combined = `${stderr} ${msg}`.toLowerCase();
	return (
		combined.includes("unable to find") ||
		combined.includes("не удается найти") ||
		combined.includes("не удалось найти") ||
		(err && err.code === 1 && !combined.includes("access is denied"))
	);
}

async function queryRegistryKey({ keyPath, valueName, execFileFn, warnings }) {
	const args = valueName ? ["query", keyPath, "/v", valueName] : ["query", keyPath, "/ve"];
	try {
		const result = await execFileFn("reg.exe", args, {
			windowsHide: true,
			timeout: EXEC_TIMEOUT_MS,
			maxBuffer: EXEC_MAX_BUFFER,
			encoding: "utf8",
		});
		const stdout = typeof result === "string" ? result : result && result.stdout ? result.stdout : "";
		return parseRegQueryValue(stdout, valueName || "(Default)");
	} catch (err) {
		if (!isRegistryMissingError(err)) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.debug("Registry query warning", { keyPath, error: msg });
			warnings.push(`Не удалось прочитать ключ реестра ${keyPath}: ${msg}`);
		}
		return null;
	}
}

async function probeAppxPackages({ execFileFn, warnings }) {
	const names = ["Microsoft.YourPhone", "5319275A.WhatsAppDesktop"];
	const script =
		"Get-AppxPackage | Where-Object { $_.Name -eq 'Microsoft.YourPhone' -or $_.Name -eq '5319275A.WhatsAppDesktop' } | ForEach-Object { $_.Name + '|' + $_.Version }";
	try {
		const result = await execFileFn(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", script],
			{
				windowsHide: true,
				timeout: EXEC_TIMEOUT_MS,
				maxBuffer: EXEC_MAX_BUFFER,
				encoding: "utf8",
			},
		);
		const stdout = typeof result === "string" ? result : result && result.stdout ? result.stdout : "";
		const found = new Map();
		for (const rawLine of stdout.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line) continue;
			const parts = line.split("|");
			const pkgName = parts[0] ? parts[0].trim() : "";
			if (!names.includes(pkgName)) continue;
			found.set(pkgName, parts[1] ? parts[1].trim() : "");
		}
		return found;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logger.debug("Appx package probe warning", { error: msg });
		warnings.push(`Не удалось проверить установленные приложения Microsoft Store: ${msg}`);
		return new Map();
	}
}

function countOneCDatabases(filePath, fsImpl, warnings) {
	try {
		const stat = fsImpl.statSync(filePath);
		if (stat.size > IBASES_MAX_BYTES) {
			warnings.push(`Файл списка баз 1С превышает ${IBASES_MAX_BYTES} байт: ${filePath}`);
			return 0;
		}
		const content = fsImpl.readFileSync(filePath, "utf8");
		let count = 0;
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (/^\[[^\]]+\]$/.test(line)) {
				count += 1;
			}
		}
		return count;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logger.debug("1C ibases.v8i read warning", { filePath, error: msg });
		warnings.push(`Не удалось прочитать список баз 1С: ${msg}`);
		return 0;
	}
}

function joinWinPath(base, ...segments) {
	if (!base || typeof base !== "string") return "";
	return path.win32.join(base, ...segments);
}

/**
 * Discovers installed clinic communication tools and desktop infrastructure on Windows.
 * Supports dependency injection for deterministic unit tests without mocking Node built-ins.
 */
async function discoverPcComms(deps = {}) {
	const platform = deps.platform || process.platform;
	if (platform !== "win32") {
		return {
			ok: true,
			platform,
			status: "unsupported",
			messageRu: "Автоматическая проверка программ связи поддерживается только на Windows.",
			telProtocolHandler: null,
			phoneLink: { found: false, version: null, source: null },
			whatsappDesktop: { found: false, path: null, version: null, source: null },
			telegramDesktop: { found: false, path: null, source: null },
			softphones: [],
			oneCIbases: { found: false, path: null, databaseCount: 0 },
			kktDrivers: [],
			cryptoPro: { found: false, path: null },
			remoteSupport: [],
			warnings: [],
		};
	}

	const env = deps.env || process.env;
	const fsImpl = deps.fsImpl || fs;
	const execFileFn = deps.execFileFn || execFileAsync;
	const warnings = [];

	const localAppData = env.LOCALAPPDATA || "";
	const appData = env.APPDATA || "";
	const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
	const programFilesX86 =
		env["ProgramFiles(x86)"] || env.PROGRAMFILES_X86 || "C:\\Program Files (x86)";

	const [
		telUserChoiceProgId,
		telHkcuCommand,
		telHkcrCommand,
		msPhoneCommand,
		waProtocolCommand,
		tgProtocolCommand,
		appxPackages,
	] = await Promise.all([
		queryRegistryKey({
			keyPath:
				"HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\tel\\UserChoice",
			valueName: "ProgId",
			execFileFn,
			warnings,
		}),
		queryRegistryKey({
			keyPath: "HKCU\\Software\\Classes\\tel\\shell\\open\\command",
			valueName: null,
			execFileFn,
			warnings,
		}),
		queryRegistryKey({
			keyPath: "HKCR\\tel\\shell\\open\\command",
			valueName: null,
			execFileFn,
			warnings,
		}),
		queryRegistryKey({
			keyPath: "HKCU\\Software\\Classes\\ms-phone\\shell\\open\\command",
			valueName: null,
			execFileFn,
			warnings,
		}),
		queryRegistryKey({
			keyPath: "HKCU\\Software\\Classes\\whatsapp\\shell\\open\\command",
			valueName: null,
			execFileFn,
			warnings,
		}),
		queryRegistryKey({
			keyPath: "HKCU\\Software\\Classes\\tg\\shell\\open\\command",
			valueName: null,
			execFileFn,
			warnings,
		}),
		probeAppxPackages({ execFileFn, warnings }),
	]);

	const telCommand = telHkcuCommand || telHkcrCommand || null;
	const telProtocolHandler =
		telUserChoiceProgId || telCommand
			? {
					progId: telUserChoiceProgId || null,
					command: telCommand,
				}
			: null;

	const phoneLinkAppxVersion = appxPackages.has("Microsoft.YourPhone")
		? appxPackages.get("Microsoft.YourPhone") || null
		: null;
	const phoneLinkFound = appxPackages.has("Microsoft.YourPhone") || Boolean(msPhoneCommand);
	const phoneLink = {
		found: phoneLinkFound,
		version: phoneLinkAppxVersion,
		source: appxPackages.has("Microsoft.YourPhone")
			? "appx"
			: msPhoneCommand
				? "registry"
				: null,
	};

	const waExePath = findFirstExistingPath(
		[joinWinPath(localAppData, "WhatsApp", "WhatsApp.exe")],
		fsImpl,
	);
	const waAppxFound = appxPackages.has("5319275A.WhatsAppDesktop");
	const whatsappDesktop = {
		found: Boolean(waExePath || waAppxFound || waProtocolCommand),
		path: waExePath,
		version: waAppxFound ? appxPackages.get("5319275A.WhatsAppDesktop") || null : null,
		source: waExePath ? "desktop_exe" : waAppxFound ? "appx" : waProtocolCommand ? "registry" : null,
	};

	const tgExePath = findFirstExistingPath(
		[
			joinWinPath(appData, "Telegram Desktop", "Telegram.exe"),
			joinWinPath(localAppData, "Programs", "Telegram Desktop", "Telegram.exe"),
		],
		fsImpl,
	);
	const telegramDesktop = {
		found: Boolean(tgExePath || tgProtocolCommand),
		path: tgExePath,
		source: tgExePath ? "desktop_exe" : tgProtocolCommand ? "registry" : null,
	};

	const softphoneDefs = [
		{
			id: "microsip",
			label: "MicroSIP",
			paths: [
				joinWinPath(localAppData, "MicroSIP", "MicroSIP.exe"),
				joinWinPath(programFilesX86, "MicroSIP", "MicroSIP.exe"),
				joinWinPath(programFiles, "MicroSIP", "MicroSIP.exe"),
			],
		},
		{
			id: "zoiper",
			label: "Zoiper",
			paths: [
				joinWinPath(programFilesX86, "Zoiper5", "Zoiper5.exe"),
				joinWinPath(programFiles, "Zoiper5", "Zoiper5.exe"),
				joinWinPath(programFilesX86, "Zoiper", "Zoiper.exe"),
			],
		},
		{
			id: "3cx",
			label: "3CX",
			paths: [
				joinWinPath(programFiles, "3CXPhone", "3CXWin8Phone.exe"),
				joinWinPath(programFilesX86, "3CXPhone", "3CXWin8Phone.exe"),
				joinWinPath(localAppData, "Programs", "3CXDesktopApp", "3CXDesktopApp.exe"),
			],
		},
	];
	const softphones = [];
	for (const def of softphoneDefs) {
		const hit = findFirstExistingPath(def.paths, fsImpl);
		if (hit) {
			softphones.push({ id: def.id, label: def.label, path: hit });
		}
	}

	const ibasesPath = findFirstExistingPath(
		[joinWinPath(appData, "1C", "1CEStart", "ibases.v8i")],
		fsImpl,
	);
	const oneCIbases = ibasesPath
		? {
				found: true,
				path: ibasesPath,
				databaseCount: countOneCDatabases(ibasesPath, fsImpl, warnings),
			}
		: { found: false, path: null, databaseCount: 0 };

	const kktDefs = [
		{
			id: "atol",
			label: "ATOL",
			paths: [
				joinWinPath(programFilesX86, "ATOL", "Drivers10"),
				joinWinPath(programFiles, "ATOL", "Drivers10"),
				joinWinPath(programFilesX86, "ATOL", "Drivers8"),
			],
		},
		{
			id: "shtrih_m",
			label: "Shtrih-M",
			paths: [
				joinWinPath(programFilesX86, "SHTRIH-M"),
				joinWinPath(programFiles, "SHTRIH-M"),
			],
		},
	];
	const kktDrivers = [];
	for (const def of kktDefs) {
		const hit = findFirstExistingPath(def.paths, fsImpl);
		if (hit) {
			kktDrivers.push({ id: def.id, label: def.label, path: hit });
		}
	}

	const cryptoProPath = findFirstExistingPath(
		[
			joinWinPath(programFiles, "Crypto Pro", "CSP", "csptest.exe"),
			joinWinPath(programFilesX86, "Crypto Pro", "CSP", "csptest.exe"),
		],
		fsImpl,
	);
	const cryptoPro = {
		found: Boolean(cryptoProPath),
		path: cryptoProPath,
	};

	const remoteDefs = [
		{
			id: "anydesk",
			label: "AnyDesk",
			paths: [
				joinWinPath(programFilesX86, "AnyDesk", "AnyDesk.exe"),
				joinWinPath(programFiles, "AnyDesk", "AnyDesk.exe"),
			],
		},
		{
			id: "teamviewer",
			label: "TeamViewer",
			paths: [
				joinWinPath(programFiles, "TeamViewer", "TeamViewer.exe"),
				joinWinPath(programFilesX86, "TeamViewer", "TeamViewer.exe"),
			],
		},
	];
	const remoteSupport = [];
	for (const def of remoteDefs) {
		const hit = findFirstExistingPath(def.paths, fsImpl);
		if (hit) {
			remoteSupport.push({ id: def.id, label: def.label, path: hit });
		}
	}

	return {
		ok: true,
		platform: "win32",
		status: "ready",
		messageRu: "Проверка программ связи и инфраструктуры на ПК завершена.",
		telProtocolHandler,
		phoneLink,
		whatsappDesktop,
		telegramDesktop,
		softphones,
		oneCIbases,
		kktDrivers,
		cryptoPro,
		remoteSupport,
		warnings,
	};
}

module.exports = {
	discoverPcComms,
	parseRegQueryValue,
};
