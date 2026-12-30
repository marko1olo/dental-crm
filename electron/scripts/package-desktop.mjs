/**
 * DENTE CRM — Desktop Package Builder & Validator
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateStagingInputs } from "./stage-desktop-resources.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const electronDir = path.resolve(__dirname, "..");

const ALLOWED_PUBLISH_CHANNELS = new Set(["canary", "early", "stable", "pinned"]);

export const REQUIRED_PACKAGED_UPDATER_FILES = [
	"updater/index.cjs",
	"updater/abSlotManager.cjs",
	"updater/manifestVerifier.cjs",
	"updater/upgradeWatchdog.cjs",
	"bin/dente-migrate.cjs",
];

function escapeRegExp(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches relative POSIX file paths against electron-builder `files[]` glob entries.
 */
export function matchesBuilderFilePattern(pattern, relativePosixPath) {
	const normalizedPattern = String(pattern || "").replace(/\\/g, "/").replace(/^\.\//, "");
	const normalizedTarget = String(relativePosixPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
	if (!normalizedPattern || normalizedPattern.startsWith("!")) {
		return false;
	}
	const globParts = normalizedPattern.split("**/").map((part) =>
		part
			.split("**")
			.map((sub) => sub.split("*").map(escapeRegExp).join("[^/]*"))
			.join(".*"),
	);
	const regex = new RegExp(`^${globParts.join("(?:.*/)?")}$`);
	return regex.test(normalizedTarget);
}

/**
 * Fail-fast validation for `electron-builder.json` packaging, updater runtime inclusion,
 * generic HTTPS publish feed, differential NSIS blockmaps, and Authenticode verification.
 */
export function validateDesktopBuilderConfig(
	builderConfig,
	{ electronDir: targetElectronDir = electronDir, verifyFilesExist = true } = {},
) {
	if (!builderConfig || typeof builderConfig !== "object") {
		throw new Error("Invalid electron-builder.json: expected JSON object");
	}
	if (!builderConfig.appId || !builderConfig.win) {
		throw new Error("Invalid electron-builder.json: missing appId or win target definition");
	}
	const filesPatterns = Array.isArray(builderConfig.files) ? builderConfig.files : [];
	if (filesPatterns.some((pattern) => String(pattern).includes("apps/web/dist"))) {
		throw new Error("electron-builder.json files[] must NOT duplicate ../apps/web/dist (served via extraResources)");
	}

	const missingPackagedPatterns = [];
	const missingOnDisk = [];
	for (const relPath of REQUIRED_PACKAGED_UPDATER_FILES) {
		const isIncluded = filesPatterns.some((pattern) => matchesBuilderFilePattern(pattern, relPath));
		if (!isIncluded) {
			missingPackagedPatterns.push(relPath);
		}
		if (verifyFilesExist && !fs.existsSync(path.join(targetElectronDir, relPath))) {
			missingOnDisk.push(relPath);
		}
	}
	if (missingPackagedPatterns.length > 0) {
		throw new Error(
			`electron-builder.json files[] is missing required updater/migration runtime files: ${missingPackagedPatterns.join(", ")}`,
		);
	}
	if (missingOnDisk.length > 0) {
		throw new Error(
			`Missing required updater/migration files on disk: ${missingOnDisk.join(", ")}`,
		);
	}

	const extraRes = Array.isArray(builderConfig.extraResources) ? builderConfig.extraResources : [];
	const hasWebDistResource = extraRes.some(
		(entry) => entry && (entry.from === "resources/web/dist" || entry.from === "../apps/web/dist") && entry.to === "web/dist",
	);
	const hasApiResource = extraRes.some(
		(entry) => entry && entry.from === "resources/api" && entry.to === "api",
	);
	const hasPg18Resource = extraRes.some(
		(entry) => entry && entry.from === "resources/pg18" && entry.to === "pg18",
	);
	if (!hasWebDistResource || !hasApiResource || !hasPg18Resource) {
		throw new Error("electron-builder.json extraResources must map resources/pg18 -> pg18, resources/api -> api, and resources/web/dist -> web/dist");
	}

	const publishList = Array.isArray(builderConfig.publish)
		? builderConfig.publish
		: builderConfig.publish
			? [builderConfig.publish]
			: [];
	if (publishList.length === 0) {
		throw new Error("electron-builder.json must declare a generic HTTPS publish feed for desktop updates");
	}
	for (const entry of publishList) {
		if (!entry || typeof entry !== "object" || entry.provider !== "generic") {
			throw new Error("electron-builder.json publish[] entries must use provider: \"generic\"");
		}
		let parsedUrl;
		try {
			parsedUrl = new URL(String(entry.url || ""));
		} catch {
			throw new Error(`Invalid publish.url in electron-builder.json: ${String(entry.url || "")}`);
		}
		if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
			throw new Error(`electron-builder.json publish.url must use HTTPS without credentials: ${String(entry.url)}`);
		}
		if (!ALLOWED_PUBLISH_CHANNELS.has(String(entry.channel || ""))) {
			throw new Error(
				`Invalid publish.channel in electron-builder.json: "${String(entry.channel || "")}" (expected one of ${Array.from(ALLOWED_PUBLISH_CHANNELS).join(", ")})`,
			);
		}
	}

	if (builderConfig.nsis?.differentialPackage !== true) {
		throw new Error("electron-builder.json nsis.differentialPackage must be true for delta blockmap updates");
	}
	if (builderConfig.win?.verifyUpdateCodeSignature !== true) {
		throw new Error("electron-builder.json win.verifyUpdateCodeSignature must be true (fail-closed Authenticode verification)");
	}

	const winIconRel = String(builderConfig.win.icon || "");
	if (!winIconRel || winIconRel.toLowerCase().endsWith(".svg")) {
		throw new Error(`Invalid win.icon in electron-builder.json (Windows requires .ico or .png): ${winIconRel}`);
	}
	if (verifyFilesExist && !fs.existsSync(path.resolve(targetElectronDir, winIconRel))) {
		throw new Error(`Missing Windows icon file: ${winIconRel}`);
	}

	const winTargetNames = (builderConfig.win.target || []).map((t) => (typeof t === "string" ? t : t.target));
	for (const target of ["nsis", "portable"]) {
		if (!winTargetNames.includes(target)) {
			throw new Error(`Missing required Windows build target: ${target}`);
		}
	}

	const associatedExts = (builderConfig.win.fileAssociations || []).map((f) => f.ext.replace(/^\./, ""));
	for (const ext of ["dcm", "dicom", "dente"]) {
		if (!associatedExts.includes(ext)) {
			throw new Error(`Missing file association for .${ext}`);
		}
	}

	return { winTargetNames, associatedExts, publishCount: publishList.length };
}

const mainPath = path.join(electronDir, "main.cjs");
const preloadPath = path.join(electronDir, "preload.cjs");
const builderConfigPath = path.join(electronDir, "electron-builder.json");
const packageJsonPath = path.join(electronDir, "package.json");
const stagerPath = path.join(electronDir, "scripts", "stage-desktop-resources.mjs");

const requiredModules = [
	"src/desktopLogger.cjs",
	"src/desktopSecretVault.cjs",
	"src/pg18ProcessManager.cjs",
	"src/loopbackHttpServer.cjs",
	"src/embeddedServerSupervisor.cjs",
	"src/kktProtocolFramingCjs.cjs",
	"src/kktHardwareDriver.cjs",
	"src/printerAndSerialBridge.cjs",
	"src/twainWiaScannerBridge.cjs",
	"src/dentalHardwareCatalog.cjs",
	"src/dentalHardwarePresets.cjs",
	"src/imagingExchangeProtocols.cjs",
	"src/imagingFilenameParser.cjs",
	"src/ctDownloadsScanner.cjs",
	"src/ctViewerBridge.cjs",
	"src/lanBeaconDesktopBridge.cjs",
	"src/autoBackupVaultRunner.cjs",
	"src/windowLifecycleAndUpdater.cjs",
	"src/diagnostics/journalRing.cjs",
	"src/diagnostics/graphicsDiagnostics.cjs",
	"src/ipcHandlers.cjs",
	...REQUIRED_PACKAGED_UPDATER_FILES,
];

export async function runDesktopPackageValidation() {
	console.log("[Desktop Packaging] Validating Windows Desktop standalone runtime assets...");

	for (const filePath of [mainPath, preloadPath, builderConfigPath, packageJsonPath, stagerPath]) {
		if (!fs.existsSync(filePath)) {
			throw new Error(`Missing required Electron file: ${filePath}`);
		}
	}
	for (const relMod of requiredModules) {
		const modPath = path.join(electronDir, relMod);
		if (!fs.existsSync(modPath)) {
			throw new Error(`Missing decomposed Electron module: ${modPath}`);
		}
	}

	const pkgJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
	if (!pkgJson.devDependencies?.electron || !pkgJson.devDependencies?.["electron-builder"]) {
		throw new Error("electron/package.json must declare electron and electron-builder in devDependencies");
	}

	const builderConfig = JSON.parse(fs.readFileSync(builderConfigPath, "utf8"));
	const { winTargetNames } = validateDesktopBuilderConfig(builderConfig, { electronDir, verifyFilesExist: true });

	const stagingCheck = validateStagingInputs({ electronDir });
	console.log(
		`[Desktop Packaging] Staging dry-run OK: PG18(${stagingCheck.pg18.source}), ` +
			`API(${stagingCheck.dependencyCount + 1} prod deps, ${stagingCheck.sqlCount} SQL)`,
	);

	const mainModule = await import(pathToFileURL(mainPath).href);
	const requiredExports = [
		"getWindowsSerialPorts",
		"getTwainDevices",
		"acquireTwainImage",
		"validateHotFolderPath",
		"getSystemPrinters",
		"printThermalLabel",
		"printEscPosReceipt",
		"printFiscalReceiptTcpSocket",
		"printAtol10FiscalReceipt",
		"printShtrihMFiscalReceipt",
		"setupDicomFolderWatch",
		"unwatchDicomFolder",
		"checkKktStatusTcpSocket",
		"parseDicomFilenameMetadata",
		"toggleFullScreen",
		"toggleKioskMode",
		"getWindowState",
		"getRuntimeGraphicsDiagnostics",
		"getLocalServerStatus",
		"switchLocalDatabaseMode",
		"startLoopbackHttpServer",
		"stopLoopbackHttpServer",
		"checkForDesktopUpdates",
		"installDesktopUpdate",
	];

	for (const fnName of requiredExports) {
		const exportCandidate = mainModule[fnName] ?? mainModule.default?.[fnName];
		if (typeof exportCandidate !== "function") {
			throw new Error(`Missing required desktop hardware export in main.cjs: ${fnName}`);
		}
	}

	const preloadContent = fs.readFileSync(preloadPath, "utf8");
	const expectedChannels = [
		"dente:list-serial-ports",
		"dente:list-twain-devices",
		"dente:acquire-twain-image",
		"dente:list-printers",
		"dente:print-thermal-label",
		"dente:print-escpos-receipt",
		"dente:print-fiscal-receipt-tcp",
		"dente:print-atol10-fiscal-receipt",
		"dente:print-shtrih-fiscal-receipt",
		"dente:check-kkt-status-tcp",
		"dente:watch-dicom-folder",
		"dente:unwatch-dicom-folder",
		"dente:dicom-file-detected",
		"dente:toggle-fullscreen",
		"dente:toggle-kiosk",
		"dente:get-window-state",
		"dente:get-runtime-graphics-diagnostics",
		"dente:get-local-server-status",
		"dente:switch-local-database-mode",
		"dente:check-for-updates",
		"dente:install-update",
		"dente:update-available",
	];

	for (const ch of expectedChannels) {
		if (!preloadContent.includes(ch)) {
			throw new Error(`Missing IPC channel in preload.cjs: ${ch}`);
		}
	}

	console.log(`[Desktop Packaging] Verified builder config: ${builderConfig.appId} (${builderConfig.productName})`);
	console.log(`[Desktop Packaging] Targets: ${winTargetNames.join(", ")}`);
	console.log(`[Desktop Packaging] Validated ${requiredModules.length} CJS modules, ${requiredExports.length} exports & ${expectedChannels.length} IPC channels.`);
	console.log("[Desktop Packaging] SUCCESS: Desktop standalone runtime configuration is valid.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await runDesktopPackageValidation();
}
