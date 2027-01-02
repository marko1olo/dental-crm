/**
 * DENTE Dental CRM — SLIDA, VDDS-Media & CLI Imaging Exchange Protocols
 */

const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isProtectedDesktopDataPath } = require("./pathGuard.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("ImagingExchangeProtocols");
const CLIPBOARD_EXEC_TIMEOUT_MS = 2000;
const CLIPBOARD_MAX_BUFFER_BYTES = 64 * 1024;

function encodeCp1251Buffer(text) {
	const src = String(text ?? "");
	const out = Buffer.alloc(src.length);
	for (let i = 0; i < src.length; i += 1) {
		const code = src.charCodeAt(i);
		if (code <= 0x7f) {
			out[i] = code;
		} else if (code >= 0x0410 && code <= 0x044f) {
			out[i] = code - 0x0410 + 0xc0;
		} else if (code === 0x0401) {
			out[i] = 0xa8; // Ё
		} else if (code === 0x0451) {
			out[i] = 0xb8; // ё
		} else if (code === 0x2116) {
			out[i] = 0xb9; // №
		} else {
			out[i] = 0x3f; // '?'
		}
	}
	return out;
}

function decodeCp1251Buffer(buf) {
	if (!Buffer.isBuffer(buf)) return String(buf ?? "");
	if (typeof TextDecoder === "function") {
		try {
			return new TextDecoder("windows-1251").decode(buf);
		} catch (err) {
			logger.debug("TextDecoder windows-1251 unavailable, using fallback table", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	let out = "";
	for (let i = 0; i < buf.length; i += 1) {
		const b = buf[i];
		if (b <= 0x7f) {
			out += String.fromCharCode(b);
		} else if (b >= 0xc0 && b <= 0xff) {
			out += String.fromCharCode(0x0410 + (b - 0xc0));
		} else if (b === 0xa8) {
			out += "Ё";
		} else if (b === 0xb8) {
			out += "ё";
		} else if (b === 0xb9) {
			out += "№";
		} else {
			out += "?";
		}
	}
	return out;
}

function sanitizeIniValue(value) {
	return String(value ?? "").replace(/[\x00-\x1f\x7f]/g, "");
}

function sanitizeCliPatientValue(value) {
	return String(value ?? "")
		.replace(/[\x00-\x1f\x7f"]/g, "")
		.trim()
		.replace(/^[-/]+/, "");
}

const ALLOWED_IMAGING_EXE_BASENAMES = new Set([
	"vte2loader32.exe",
	"ezdent-i.exe",
	"ezdenti.exe",
	"easydent.exe",
	"ez3d-i.exe",
	"ez3di.exe",
	"sidexis.exe",
	"sidexis4.exe",
	"sidexisxg.exe",
	"romexis.exe",
	"romexislauncher.exe",
	"csimaging.exe",
	"cs3dimaging.exe",
	"vixwin.exe",
	"cliniview.exe",
	"op3d.exe",
	"ondemand3d.exe",
	"ondemand3dapp.exe",
	"isensor.exe",
	"nanopix.exe",
	"quickvision.exe",
	"xvsensor.exe",
	"handydentist.exe",
	"iview.exe",
	"deepview.exe",
	"nnt.exe",
	"irys.exe",
	"idixel.exe",
	"realscan.exe",
	"triana.exe",
	"papaya.exe",
	"meditlink.exe",
	"3shape.exe",
	"dentaldesktop.exe",
	"aoralscan.exe",
	"pandascan.exe",
	"alliedstar.exe",
	"runyes.exe",
	"eosutility.exe",
	"imagingedge.exe",
	"digora.exe",
	"dfwin.exe",
	"patdatimport.exe",
	"patdat.exe",
]);

const FORBIDDEN_SHELL_BASENAMES = new Set([
	"cmd.exe",
	"powershell.exe",
	"pwsh.exe",
	"wscript.exe",
	"cscript.exe",
	"mshta.exe",
	"rundll32.exe",
	"regsvr32.exe",
	"certutil.exe",
	"bitsadmin.exe",
	"node.exe",
	"node",
	"python.exe",
	"python3.exe",
	"python",
	"python3",
	"bash.exe",
	"bash",
	"sh.exe",
	"sh",
	"zsh",
	"wsl.exe",
	"msiexec.exe",
	"conhost.exe",
	"explorer.exe",
]);

function hasUncOrTraversalPath(rawPath) {
	if (typeof rawPath !== "string" || !rawPath.trim()) return true;
	const trimmed = rawPath.trim();
	if (/[\r\n\0]/.test(trimmed)) return true;
	if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return true;
	const segments = trimmed.split(/[\\/]+/);
	return segments.includes("..");
}

function assertNoSymlinkInExistingPath(targetPath, label = "imaging bridge path", { allowDirectory = false } = {}) {
	if (hasUncOrTraversalPath(targetPath)) {
		throw new Error(`Invalid or unsafe ${label}: ${targetPath}`);
	}
	const resolved = path.resolve(targetPath);
	const parsed = path.parse(resolved);
	let current = parsed.root;
	const relParts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
	let deepestExisting = parsed.root;
	for (const part of relParts) {
		current = path.join(current, part);
		let st;
		try {
			st = fs.lstatSync(current);
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code === "ENOENT") {
				break;
			}
			throw err;
		}
		if (st.isSymbolicLink()) {
			throw new Error(`SYMLINK_IN_IMAGING_PATH: Refusing symlink component in ${label}: ${current}`);
		}
		deepestExisting = current;
	}
	try {
		const targetStat = fs.lstatSync(resolved);
		const validKind = allowDirectory ? targetStat.isDirectory() : targetStat.isFile();
		if (targetStat.isSymbolicLink() || !validKind) {
			throw new Error(`Refusing to use symlink or non-${allowDirectory ? "directory" : "regular"} ${label}: ${resolved}`);
		}
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT") throw err;
	}
	return { resolved, deepestExisting };
}

const FORBIDDEN_OUTPUT_SYSTEM_PREFIXES = [
	"c:/windows",
	"c:/program files",
	"c:/program files (x86)",
	"/etc",
	"/usr/bin",
	"/usr/sbin",
	"/bin",
	"/sbin",
	"/system",
];

function isForbiddenSystemPrefix(targetPath) {
	const normalizedLower = path.resolve(targetPath).toLowerCase().replace(/\\/g, "/");
	return FORBIDDEN_OUTPUT_SYSTEM_PREFIXES.some((p) => normalizedLower === p || normalizedLower.startsWith(`${p}/`));
}

function getDefaultTrustedExecutableRoots(platform) {
	if (platform === "win32") {
		return Array.from(
			new Set(
				[
					process.env.ProgramFiles || "C:\\Program Files",
					process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
					process.env.ProgramW6432 || null,
				].filter((p) => typeof p === "string" && p.trim()),
			),
		);
	}
	return ["/Applications", "/usr/bin", "/usr/local/bin", "/opt"];
}

function isContainedInRoot(rootDir, targetPath, platform) {
	const resolvedRoot = path.resolve(rootDir);
	const resolvedTarget = path.resolve(targetPath);
	const normRoot = platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
	const normTarget = platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
	if (normRoot === normTarget) return false;
	const rel = path.relative(normRoot, normTarget);
	return Boolean(rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function validateImagingExecutablePath(rawExe, deps = {}) {
	const platform = deps.platform || process.platform;
	if (!rawExe || typeof rawExe !== "string" || !rawExe.trim()) {
		return { ok: false, code: "EXECUTABLE_PATH_REQUIRED", error: "Не указан путь к исполняемому файлу рентген-ПО." };
	}
	const trimmed = rawExe.trim();
	if (/[\r\n\0]/.test(trimmed)) {
		return { ok: false, code: "INVALID_EXECUTABLE_PATH", error: "Недопустимые символы в пути к исполняемому файлу." };
	}
	if (hasUncOrTraversalPath(trimmed) || !path.isAbsolute(trimmed)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: "Путь к рентген-ПО должен быть локальным абсолютным путём без сетевых шар (UNC) и '..'.",
		};
	}
	const resolvedExe = path.resolve(trimmed);
	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	if (isProtectedDesktopDataPath(resolvedExe, protectedDirs)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: "Запуск исполняемого файла из защищённых каталогов приложения запрещён.",
		};
	}
	const baseLower = path.basename(resolvedExe).toLowerCase();
	const extLower = path.extname(resolvedExe).toLowerCase();
	const FORBIDDEN_SCRIPT_EXTENSIONS = new Set([".bat", ".cmd", ".ps1", ".vbs", ".js", ".jse", ".wsf", ".wsh", ".com", ".scr", ".hta"]);
	if (FORBIDDEN_SHELL_BASENAMES.has(baseLower) || FORBIDDEN_SCRIPT_EXTENSIONS.has(extLower)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: `Запуск системного интерпретатора или скрипта запрещён: ${path.basename(resolvedExe)}.`,
		};
	}
	const explicitAllowlist = Array.isArray(deps.allowedExecutables)
		? new Set(deps.allowedExecutables.map((p) => (platform === "win32" ? path.resolve(String(p)).toLowerCase() : path.resolve(String(p)))))
		: null;
	const normalizedResolved = platform === "win32" ? resolvedExe.toLowerCase() : resolvedExe;
	const explicitlyAllowed = Boolean(explicitAllowlist && explicitAllowlist.has(normalizedResolved));
	if (!explicitlyAllowed) {
		if (platform === "win32" && extLower !== ".exe") {
			return {
				ok: false,
				code: "UNTRUSTED_EXECUTABLE_PATH",
				error: "На Windows разрешён запуск только исполняемых файлов .exe рентген-ПО.",
			};
		}
		if (!ALLOWED_IMAGING_EXE_BASENAMES.has(baseLower)) {
			return {
				ok: false,
				code: "UNTRUSTED_EXECUTABLE_PATH",
				error: `Программа '${path.basename(resolvedExe)}' не входит в список разрешённого рентген-ПО.`,
			};
		}
		const trustedRoots = Array.isArray(deps.allowedExecutableRoots)
			? deps.allowedExecutableRoots.filter((r) => typeof r === "string" && r.trim())
			: getDefaultTrustedExecutableRoots(platform);
		if (!trustedRoots.some((root) => isContainedInRoot(root, resolvedExe, platform))) {
			return {
				ok: false,
				code: "UNTRUSTED_EXECUTABLE_PATH",
				error: "Запуск рентген-ПО разрешён только из доверенных каталогов установки (Program Files).",
			};
		}
	}
	try {
		assertNoSymlinkInExistingPath(resolvedExe, "imaging executable");
	} catch (err) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: err instanceof Error ? err.message : String(err),
		};
	}
	return { ok: true, resolvedExe };
}

function validateBridgeOutputDir(rawDir, deps = {}) {
	if (!rawDir || typeof rawDir !== "string" || !rawDir.trim()) {
		return { ok: false, code: "OUTPUT_DIR_REQUIRED", error: "Не указан каталог вывода для обмена снимками." };
	}
	const trimmed = rawDir.trim();
	if (hasUncOrTraversalPath(trimmed)) {
		return {
			ok: false,
			code: "UNSAFE_OUTPUT_DIR",
			error: "Каталог вывода должен быть локальным путём без сетевых шар (UNC) и '..'.",
		};
	}
	const resolvedDir = path.resolve(trimmed);
	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	if (isProtectedDesktopDataPath(resolvedDir, protectedDirs)) {
		return {
			ok: false,
			code: "PROTECTED_OUTPUT_DIR",
			error: "Запись файлов обмена снимками в защищённые каталоги приложения запрещена.",
		};
	}
	if (isForbiddenSystemPrefix(resolvedDir)) {
		return {
			ok: false,
			code: "PROTECTED_OUTPUT_DIR",
			error: "Запись файлов обмена снимками в системный каталог ОС запрещена.",
		};
	}
	try {
		assertNoSymlinkInExistingPath(resolvedDir, "imaging bridge outputDir", { allowDirectory: true });
	} catch (err) {
		return {
			ok: false,
			code: "UNSAFE_OUTPUT_DIR",
			error: err instanceof Error ? err.message : String(err),
		};
	}
	return { ok: true, resolvedDir };
}

function isSafeExtraCliArg(arg) {
	if (typeof arg !== "string") return false;
	const trimmed = arg.trim();
	if (!trimmed || /[\0\r\n;&|`$<>]/.test(trimmed)) return false;
	if (/^(?:file|http|https|ftp|javascript|data|smb|unc):/i.test(trimmed)) return false;
	if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return false;
	// Reject response files (@file.rsp) and key=value config overrides.
	if (trimmed.startsWith("@")) return false;
	if (/^[A-Za-z_][A-Za-z0-9_.-]*=/.test(trimmed)) return false;
	const segments = trimmed.split(/[\\/]+/);
	if (segments.includes("..")) return false;
	// Reject CLI flags/switches (e.g., --config=..., -c, -e, /c, /ini:...) while allowing POSIX absolute paths (/tmp/.../file).
	if (trimmed.startsWith("-")) return false;
	if (/^\/[a-zA-Z]{1,16}(?:[:=].*)?$/.test(trimmed)) return false;
	return true;
}

function writeBridgeTextFile(filePath, content, encoding = "cp1251") {
	assertNoSymlinkInExistingPath(filePath, "imaging bridge file");
	if (String(encoding).toLowerCase() === "utf8") {
		writeBufferDurableSync(filePath, content, { mode: 0o600, encoding: "utf8" });
		return;
	}
	writeBufferDurableSync(filePath, encodeCp1251Buffer(content), { mode: 0o600 });
}

function escapeXmlAttr(value) {
	return String(value ?? "")
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function formatBirthDdMmYyyy(rawInput, sep = ".") {
	const digits = String(rawInput || "19800101").replace(/\D/g, "");
	if (digits.length === 8) {
		return `${digits.slice(6, 8)}${sep}${digits.slice(4, 6)}${sep}${digits.slice(0, 4)}`;
	}
	return `01${sep}01${sep}1980`;
}

function sanitizeVddsPatId(patientId) {
	const cleaned = String(patientId || "P001").replace(/[^a-zA-Z0-9_-]/g, "");
	return (cleaned || "P001").slice(0, 12);
}

function generateVatechLinkageXml(patient) {
	const birthday = formatBirthDdMmYyyy(patient?.birthDate, "/");
	const genderWord = patient?.gender === "F" ? "Female" : "Male";
	return [
		'<?xml version="1.0" encoding="utf-8"?>',
		"<LinkageParameter>",
		`  <Patient LastName="${escapeXmlAttr(patient?.lastName || "")}" FirstName="${escapeXmlAttr(patient?.firstName || "")}" ChartNumber="${escapeXmlAttr(patient?.patientId || "P-001")}">`,
		`    <Birthday>${birthday}</Birthday>`,
		`    <Gender>${genderWord}</Gender>`,
		"  </Patient>",
		"</LinkageParameter>",
		"",
	].join("\r\n");
}

function parseSifiledbIni(iniContent) {
	let siominFilePath;
	let offManConnected = false;
	let section = "";
	for (const rawLine of String(iniContent || "").split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) continue;
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			section = trimmed.slice(1, -1).trim().toLowerCase();
			continue;
		}
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx === -1) continue;
		const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
		const val = trimmed.slice(eqIdx + 1).trim();
		if ((section === "fromstation0" || !siominFilePath) && key === "file" && val) {
			siominFilePath = val;
		} else if (key === "offmanconnected") {
			offManConnected = val === "1" || val.toLowerCase() === "true";
		}
	}
	return { siominFilePath, offManConnected };
}

function generateSlidaSiominSdxContent(patient) {
	const birthDate = formatBirthDdMmYyyy(patient?.birthDate, ".");
	const genderCode = patient?.gender === "F" ? "F" : "M";
	const action = sanitizeIniValue(patient?.command || "OpenPatient");
	const lines = [
		"[U]",
		`PatNum=${sanitizeIniValue(patient?.patientId || "P-001")}`,
		`LastName=${sanitizeIniValue(patient?.lastName || "")}`,
		`FirstName=${sanitizeIniValue(patient?.firstName || "")}`,
		`BirthDate=${birthDate}`,
		`Sex=${genderCode}`,
		`Action=${action}`,
	];
	if (patient?.toothCode) lines.push(`Tooth=${sanitizeIniValue(patient.toothCode)}`);
	if (patient?.modality) lines.push(`Modality=${sanitizeIniValue(patient.modality)}`);
	return `${lines.join("\r\n")}\r\n`;
}

function generateVddsPatIniContent(patient) {
	const patId = sanitizeVddsPatId(patient?.patientId);
	const formattedBirth = formatBirthDdMmYyyy(patient?.birthDate, ".");
	const genderCode = patient?.gender === "F" ? "W" : patient?.gender === "M" ? "M" : "U";
	const lines = [
		"[PATIENT]",
		`PATID=${patId}`,
		`NAME=${sanitizeIniValue(patient?.lastName || "Пациент")}`,
		`VORNAME=${sanitizeIniValue(patient?.firstName || "")}`,
		`GEBDAT=${formattedBirth}`,
		`GESCHLECHT=${genderCode}`,
		"READY=0",
	];
	if (patient?.toothCode) lines.push(`ZAHN=${sanitizeIniValue(patient.toothCode)}`);
	return `${lines.join("\r\n")}\r\n`;
}

function parseVddsMmiIni(iniContent) {
	const rawSections = { ROOT: {} };
	let currentSection = "ROOT";
	let patdatImportExe;
	let mmoInfExportExe;
	let mmoExportExe;
	let mmoViewExe;

	for (const rawLine of String(iniContent || "").split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) continue;
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			currentSection = trimmed.slice(1, -1).trim();
			if (!rawSections[currentSection]) rawSections[currentSection] = {};
			continue;
		}
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx === -1) continue;
		const key = trimmed.slice(0, eqIdx).trim();
		const val = trimmed.slice(eqIdx + 1).trim();
		rawSections[currentSection][key] = val;
		const upper = key.toUpperCase();
		if (upper === "PATDATIMPORT" && val) patdatImportExe = val;
		else if (upper === "MMOINFEXPORT" && val) mmoInfExportExe = val;
		else if (upper === "MMOEXPORT" && val) mmoExportExe = val;
		else if (upper === "MMOVIEW" && val) mmoViewExe = val;
	}

	return { patdatImportExe, mmoInfExportExe, mmoExportExe, mmoViewExe, rawSections };
}

function readVddsMmiIni(mmiIniPath = "C:\\Windows\\VDDS_MMI.INI", deps = {}) {
	if (!mmiIniPath || typeof mmiIniPath !== "string" || !mmiIniPath.trim()) {
		return { found: false, path: mmiIniPath, patdatImportExe: undefined };
	}
	if (hasUncOrTraversalPath(mmiIniPath) || !path.isAbsolute(mmiIniPath)) {
		throw new Error(`UNSAFE_MMI_INI_PATH: Refusing unsafe VDDS_MMI.INI path: ${mmiIniPath}`);
	}
	const resolvedIni = path.resolve(mmiIniPath);
	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	if (isProtectedDesktopDataPath(resolvedIni, protectedDirs)) {
		throw new Error(`UNSAFE_MMI_INI_PATH: Refusing protected VDDS_MMI.INI path: ${resolvedIni}`);
	}
	assertNoSymlinkInExistingPath(resolvedIni, "VDDS_MMI.INI");
	const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
	const readFileSyncFn = typeof deps.readFileSyncFn === "function" ? deps.readFileSyncFn : fs.readFileSync;
	if (!existsSyncFn(resolvedIni)) {
		return { found: false, path: resolvedIni, patdatImportExe: undefined };
	}
	const content = readFileSyncFn(resolvedIni, "utf8");
	const parsed = parseVddsMmiIni(content);
	return { found: true, path: resolvedIni, ...parsed };
}

function generateCarestreamFileDataContent(patient) {
	const rawBirth = String(patient?.birthDate || "19800101").replace(/\D/g, "").slice(0, 8);
	return [
		"[Patient file]",
		`NUMERO=${sanitizeIniValue(patient?.patientId || "P-001")}`,
		`NOM=${sanitizeIniValue(patient?.lastName || "")}`,
		`PRENOM=${sanitizeIniValue(patient?.firstName || "")}`,
		`DATE=${rawBirth || "19800101"}`,
		"",
	].join("\r\n");
}

function generateGenorayImportIniContent(patient) {
	const rawBirth = String(patient?.birthDate || "19800101").replace(/\D/g, "").slice(0, 8);
	const genderCode = patient?.gender === "F" ? "F" : "M";
	return [
		"[TRIANA]",
		"EXECUTE=3",
		`PATIENTID=${sanitizeIniValue(patient?.patientId || "P-001")}`,
		`FIRSTNAME=${sanitizeIniValue(patient?.firstName || "")}`,
		`LASTNAME=${sanitizeIniValue(patient?.lastName || "")}`,
		`BIRTHDAY=${rawBirth || "19800101"}`,
		`GENDER=${genderCode}`,
		"",
	].join("\r\n");
}

function generateDigoraClipboardCommand(patient) {
	const last = sanitizeIniValue(patient?.lastName || "").replace(/"/g, "");
	const first = sanitizeIniValue(patient?.firstName || "").replace(/"/g, "");
	const patId = sanitizeIniValue(patient?.patientId || "P-001").replace(/"/g, "");
	return `$$DFWIN$$ OPEN -n"${last}, ${first}" -c"${patId}" -r -a`;
}

const VENDOR_CLI_TEMPLATES = {
	vatech: '"{exePath}" -x "{linkageXmlPath}" -c {patientId}',
	sirona: '"{exePath}" /P:{patientId} /N:"{lastName}^{firstName}" /DOB:{birthDate}',
	planmeca: '"{exePath}" "{patientId}" "{lastName}" "{firstName}" "{birthDate}"',
	carestream: '"{exePath}" -P"{carestreamPatientDir}"',
	kavo: '"{exePath}" /P:{patientId} /N:"{lastName},{firstName}"',
	woodpecker: '"{exePath}" /patient:{patientId} /name:"{lastName}"',
	eighteeth: '"{exePath}" -pid {patientId} -pname "{lastName} {firstName}"',
	owandy: '"{exePath}" -p {patientId} -n "{lastName}"',
	xpect_vision: '"{exePath}" /pid:{patientId} /tooth:{toothCode}',
	handy: '"{exePath}" /ID:{patientId} /Name:"{lastName} {firstName}"',
	trident: '"{exePath}" -patid {patientId} -patname "{lastName}"',
	newtom: '"{exePath}" /PATID "{patientId}" /NAME "{firstName}" /SURNAME "{lastName}" /BDATE "{birthDateComma}" /SEX "{gender}"',
	morita: '"{exePath}" /ID:{patientId} /N:"{lastName}"',
	pointnix: '"{exePath}" -p {patientId} -n "{lastName}"',
	genoray: '"{exePath}" -F"{importIniPath}"',
	digora: '$$DFWIN$$ OPEN -n"{lastName}, {firstName}" -c"{patientId}" -r -a',
	medit: "meditlink://open?patientId={patientId}",
	threeshape: "3shape://open?patientId={patientId}",
	shining3d: '"{exePath}" --patient-id {patientId} --name "{lastName} {firstName}"',
	panda: '"{exePath}" -pid {patientId}',
	alliedstar: '"{exePath}" /patient:{patientId}',
	runyes: '"{exePath}" -patient {patientId}',
	kyocera: '"{exePath}" /scan /dest:"{outputDir}"',
	hp: '"{exePath}" /scan /output:"{outputDir}"',
	canon_scanner: '"{exePath}" /scan /save:"{outputDir}"',
	xerox: '"{exePath}" -scan -out "{outputDir}"',
	brother: '"{exePath}" /SCAN /DIR:"{outputDir}"',
	pantum: '"{exePath}" /scan /out:"{outputDir}"',
	fujitsu_avision: '"{exePath}" /ScanToFolder:"{outputDir}"',
	canon_photo: '"{exePath}" /download /dest:"{outputDir}"',
	nikon_photo: '"{exePath}" /import /dest:"{outputDir}"',
	sony_photo: '"{exePath}" /import /folder:"{outputDir}"',
	generic: '"{exePath}" /P:{patientId}',
};

function launchSlidaExport({ vendor, targetDir, patient, format = "ini", sifiledbPath, encoding = "cp1251" } = {}, deps = {}) {
	const dirVerdict = validateBridgeOutputDir(targetDir || path.join(os.tmpdir(), "dente_slida_bridge"), deps);
	if (!dirVerdict.ok) {
		return { success: false, code: dirVerdict.code, error: dirVerdict.error, vendor: vendor || "sirona" };
	}
	const outDir = dirVerdict.resolvedDir;
	if (!fs.existsSync(outDir)) {
		fs.mkdirSync(outDir, { recursive: true });
	}

	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	const birthDate = rawBirth.slice(0, 8);
	const action = patient?.command || "OpenPatient";
	const genderCode = patient?.gender === "F" ? "F" : "M";

	let fileName = "sidexis.ini";
	let content = "";
	let xmlPath;
	let xmlContent;
	let sdxPath;
	let sdxContent;
	let sifiledbConnected = false;

	if (vendor === "vatech") {
		fileName = "Link.ini";
		const fullName = sanitizeIniValue([patient?.lastName, patient?.firstName, patient?.middleName].filter(Boolean).join(" "));
		content = `${[
			"[Patient]",
			`ChartNo=${sanitizeIniValue(patient?.patientId || "P-001")}`,
			`Name=${fullName || "Пациент"}`,
			`BirthDay=${birthDate}`,
			`Gender=${genderCode}`,
			"",
			"[Command]",
			"Execute=PatientView",
			patient?.toothCode ? `ToothNo=${sanitizeIniValue(patient.toothCode)}` : "",
		].filter(Boolean).join("\r\n")}\r\n`;

		xmlContent = generateVatechLinkageXml(patient);
		xmlPath = path.join(outDir, "linkage.xml");
		writeBridgeTextFile(xmlPath, xmlContent, "utf8");
	} else if (vendor === "planmeca" && format === "xml") {
		fileName = "RomexisLink.xml";
		content = `<?xml version="1.0" encoding="UTF-8"?>
<SlidaRequest version="1.0">
  <Patient id="${escapeXmlAttr(patient?.patientId || "P-001")}">
    <LastName>${escapeXmlAttr(patient?.lastName || "")}</LastName>
    <FirstName>${escapeXmlAttr(patient?.firstName || "")}</FirstName>
    <BirthDate>${escapeXmlAttr(birthDate)}</BirthDate>
    <Sex>${escapeXmlAttr(genderCode)}</Sex>
  </Patient>
  <Command action="${escapeXmlAttr(action)}" />
</SlidaRequest>
`;
	} else {
		fileName = "sidexis.ini";
		const lines = [
			"[Patient]",
			`Id=${sanitizeIniValue(patient?.patientId || "P-001")}`,
			`LastName=${sanitizeIniValue(patient?.lastName || "")}`,
			`FirstName=${sanitizeIniValue(patient?.firstName || "")}`,
			`MiddleName=${sanitizeIniValue(patient?.middleName || "")}`,
			`BirthDate=${birthDate}`,
			`Sex=${genderCode}`,
			"",
			"[Destination]",
			"Application=Sidexis",
			`Action=${sanitizeIniValue(action)}`,
		];
		if (patient?.toothCode) {
			lines.push("", "[Picture]", `Tooth=${sanitizeIniValue(patient.toothCode)}`);
			if (patient?.modality) {
				lines.push(`Modality=${sanitizeIniValue(patient.modality)}`);
			}
		}
		content = `${lines.join("\r\n")}\r\n`;

		// Canonical Sidexis 4 SLIDA: resolve siomin.sdx target from sifiledb.ini if available
		sdxContent = generateSlidaSiominSdxContent(patient);
		const candidateSifiledb = sifiledbPath || (process.platform === "win32" ? "C:\\Program Files\\Sirona\\Sidexis4\\sifiledb.ini" : "");
		const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
		const readFileSyncFn = typeof deps.readFileSyncFn === "function" ? deps.readFileSyncFn : fs.readFileSync;
		const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
		if (candidateSifiledb) {
			if (hasUncOrTraversalPath(candidateSifiledb) || !path.isAbsolute(candidateSifiledb)) {
				throw new Error(`UNSAFE_SIFILEDB_PATH: Refusing unsafe sifiledb.ini path: ${candidateSifiledb}`);
			}
			const resolvedSifiledb = path.resolve(candidateSifiledb);
			if (isProtectedDesktopDataPath(resolvedSifiledb, protectedDirs)) {
				throw new Error(`UNSAFE_SIFILEDB_PATH: Refusing protected sifiledb.ini path: ${resolvedSifiledb}`);
			}
			assertNoSymlinkInExistingPath(resolvedSifiledb, "sifiledb.ini");
		}
		if (candidateSifiledb && existsSyncFn(candidateSifiledb)) {
			const sifiledbCfg = parseSifiledbIni(readFileSyncFn(candidateSifiledb, "utf8"));
			sifiledbConnected = sifiledbCfg.offManConnected;
			if (sifiledbCfg.siominFilePath) {
				const rawSdx = sifiledbCfg.siominFilePath.trim();
				const sdxExt = path.extname(rawSdx).toLowerCase();
				if (hasUncOrTraversalPath(rawSdx) || !path.isAbsolute(rawSdx) || (sdxExt !== ".sdx" && sdxExt !== ".ini")) {
					throw new Error(`UNSAFE_SIOMIN_PATH: Refusing unsafe siomin file path from sifiledb.ini: ${rawSdx}`);
				}
				const { resolved: safeSdxPath, deepestExisting } = assertNoSymlinkInExistingPath(rawSdx, "siomin.sdx");
				if (isProtectedDesktopDataPath(safeSdxPath, protectedDirs) || isForbiddenSystemPrefix(safeSdxPath)) {
					throw new Error(`UNSAFE_SIOMIN_PATH: Refusing protected or system siomin path: ${safeSdxPath}`);
				}
				const realDeepest = fs.realpathSync(deepestExisting);
				const expectedParent = path.dirname(safeSdxPath);
				if (
					deepestExisting !== parsedRootOf(safeSdxPath) &&
					!isCanonicalPrefixMatch(realDeepest, deepestExisting, process.platform)
				) {
					throw new Error(`SYMLINK_IN_IMAGING_PATH: Canonical realpath mismatch for ${safeSdxPath}`);
				}
				sdxPath = safeSdxPath;
				fs.mkdirSync(expectedParent, { recursive: true });
				assertNoSymlinkInExistingPath(sdxPath, "siomin.sdx");
			}
		}
		if (!sdxPath) {
			sdxPath = path.join(outDir, "siomin.sdx");
		}
		writeBridgeTextFile(sdxPath, sdxContent, encoding);
	}

	const exportFilePath = path.join(outDir, fileName);
	writeBridgeTextFile(
		exportFilePath,
		content,
		format === "xml" ? "utf8" : encoding,
	);

	return {
		success: true,
		filePath: exportFilePath,
		content,
		vendor: vendor || "sirona",
		...(xmlPath ? { xmlPath, xmlContent } : {}),
		...(sdxPath ? { sdxPath, sdxContent, sifiledbConnected } : {}),
	};
}

function parseSlidaIniResponse(iniContent) {
	if (!iniContent || typeof iniContent !== "string") {
		return { success: false, status: "ERROR", imagePaths: [], error: "Empty INI content" };
	}
	const lines = iniContent.split(/\r?\n/);
	let patientId;
	let toothCode;
	let modality;
	let status = "OK";
	const imagePaths = [];

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
		const eqIndex = trimmed.indexOf("=");
		if (eqIndex === -1) continue;
		const key = trimmed.slice(0, eqIndex).trim().toLowerCase();
		const val = trimmed.slice(eqIndex + 1).trim();

		if (key === "status") status = val.toUpperCase();
		else if (key === "id" || key === "chartno" || key === "patientid") patientId = val;
		else if (key === "tooth" || key === "toothno") toothCode = val;
		else if (key === "modality") modality = val.toUpperCase();
		else if (key === "file" || key === "image" || key === "path" || key === "filepath") imagePaths.push(val);
	}

	return {
		success: status === "OK" || status === "SUCCESS",
		status,
		patientId,
		toothCode,
		modality,
		imagePaths,
	};
}

function parseSlidaXmlResponse(xmlContent) {
	if (!xmlContent || typeof xmlContent !== "string") {
		return { success: false, status: "ERROR", imagePaths: [], error: "Empty XML content" };
	}
	const statusMatch = xmlContent.match(/status=["']([^"']+)["']/i);
	const status = statusMatch ? statusMatch[1].toUpperCase() : "OK";

	const patMatch = xmlContent.match(/<Patient[^>]*id=["']([^"']+)["']/i) || xmlContent.match(/<Id>([^<]+)<\/Id>/i);
	const patientId = patMatch ? patMatch[1].trim() : undefined;

	const picToothMatch = xmlContent.match(/tooth=["']([^"']+)["']/i) || xmlContent.match(/<Tooth>([^<]+)<\/Tooth>/i);
	const toothCode = picToothMatch ? picToothMatch[1].trim() : undefined;

	const fileMatches = [];
	const fileAttrRegex = /(?:file|path|image)=["']([^"']+)["']/gi;
	let match = fileAttrRegex.exec(xmlContent);
	while (match !== null) {
		fileMatches.push(match[1]);
		match = fileAttrRegex.exec(xmlContent);
	}
	const fileTagRegex = /<(?:File|Path|Image)>([^<]+)<\/(?:File|Path|Image)>/gi;
	match = fileTagRegex.exec(xmlContent);
	while (match !== null) {
		fileMatches.push(match[1].trim());
		match = fileTagRegex.exec(xmlContent);
	}

	const modalityMatch = xmlContent.match(/modality=["']([^"']+)["']/i) || xmlContent.match(/<Modality>([^<]+)<\/Modality>/i);
	const modality = modalityMatch ? modalityMatch[1].trim().toUpperCase() : undefined;

	return {
		success: status === "OK" || status === "SUCCESS",
		status,
		patientId,
		toothCode,
		modality,
		imagePaths: Array.from(new Set(fileMatches)),
	};
}

function parseSlidaResponse(content) {
	if (!content || typeof content !== "string") {
		return { success: false, status: "ERROR", imagePaths: [], error: "Empty content" };
	}
	if (content.trim().startsWith("<")) {
		return parseSlidaXmlResponse(content);
	}
	return parseSlidaIniResponse(content);
}

function generateVddsMediaContent(patient, options = {}) {
	const version = sanitizeIniValue(patient?.version || "5.0");
	const returnFile = sanitizeIniValue(options.returnFilePath || patient?.returnFilePath || path.join(os.tmpdir(), "dente_vdds_return.ini"));
	const action = sanitizeIniValue(patient?.action || (patient?.command === "NewImage" ? "ACQUIRE" : "SHOW"));
	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	let formattedBirth = "01.01.1980";
	if (rawBirth.length === 8) {
		formattedBirth = `${rawBirth.slice(6, 8)}.${rawBirth.slice(4, 6)}.${rawBirth.slice(0, 4)}`;
	}
	const genderCode = patient?.gender === "F" ? "2" : patient?.gender === "M" ? "1" : "0";
	const modalityCode = sanitizeIniValue(patient?.modality || "IO");

	const lines = [
		"[VDDS]",
		`Version=${version}`,
		"ProgramName=DENTE Dental CRM",
		"",
		"[Patient]",
		`ID=${sanitizeIniValue(patient?.patientId || "P-001")}`,
		`NAME=${sanitizeIniValue(patient?.lastName || "Пациент")}`,
		`VORNAME=${sanitizeIniValue(patient?.firstName || "")}`,
		`GEBDAT=${formattedBirth}`,
		`GESCHL=${genderCode}`,
		"",
		"[XRay]",
		`AUFNAHMEART=${modalityCode}`,
		`AKTION=${action}`,
		`RUECKGABE=${returnFile}`,
	];

	if (patient?.toothCode) {
		lines.push(`ZAHN=${sanitizeIniValue(patient.toothCode)}`);
	}

	return `${lines.join("\r\n")}\r\n`;
}

function parseVddsMediaResponse(content) {
	if (!content || typeof content !== "string") {
		return { success: false, status: "ERROR", imagePaths: [], error: "Empty VDDS content" };
	}
	const lines = content.split(/\r?\n/);
	let patientId;
	let toothCode;
	let modality;
	let status = "SUCCESS";
	const imagePaths = [];

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
		const eqIndex = trimmed.indexOf("=");
		if (eqIndex === -1) continue;
		const key = trimmed.slice(0, eqIndex).trim().toUpperCase();
		const val = trimmed.slice(eqIndex + 1).trim();

		if (key === "STATUS") status = val.toUpperCase();
		else if (key === "ID" || key === "PATIENTID") patientId = val;
		else if (key === "ZAHN" || key === "TOOTH") toothCode = val;
		else if (key === "AUFNAHMEART" || key === "MODALITY") modality = val.toUpperCase();
		else if (key === "FILE" || key === "DATEI" || key === "BILD" || key === "IMAGE" || key === "PATH") imagePaths.push(val);
	}

	return {
		success: status === "SUCCESS" || status === "OK" || status === "0",
		status,
		patientId,
		toothCode,
		modality,
		imagePaths,
	};
}

function launchVddsExport({ targetDir, patient, systemName, xRayType, mmiIniPath, executePatdat = false, encoding = "cp1251" } = {}, deps = {}) {
	const dirVerdict = validateBridgeOutputDir(targetDir || path.join(os.tmpdir(), "dente_vdds_bridge"), deps);
	if (!dirVerdict.ok) {
		return { success: false, code: dirVerdict.code, error: dirVerdict.error, systemName: systemName || "DENTE", patdatLaunched: false };
	}
	const outDir = dirVerdict.resolvedDir;
	let mmiInfo;
	try {
		mmiInfo = readVddsMmiIni(mmiIniPath || (process.platform === "win32" ? "C:\\Windows\\VDDS_MMI.INI" : ""), deps);
	} catch (err) {
		return {
			success: false,
			code: "UNSAFE_MMI_INI_PATH",
			error: err instanceof Error ? err.message : String(err),
			systemName: systemName || "DENTE",
			patdatLaunched: false,
		};
	}
	if (!fs.existsSync(outDir)) {
		fs.mkdirSync(outDir, { recursive: true });
	}

	const returnFilePath = path.join(outDir, "dente_vdds_return.ini");
	const patientData = {
		...(patient || { patientId: "P-001", lastName: "Пациент", firstName: "Тест" }),
		modality: xRayType || patient?.modality || "IO",
	};
	const content = generateVddsMediaContent(patientData, { returnFilePath });
	const exportFilePath = path.join(outDir, "vdds_media.ini");
	writeBridgeTextFile(exportFilePath, content, encoding);

	const vddsPatContent = generateVddsPatIniContent(patientData);
	const vddsPatIniPath = path.join(outDir, "VDDSPAT.INI");
	writeBridgeTextFile(vddsPatIniPath, vddsPatContent, encoding);
	const baseResult = {
		success: true,
		filePath: exportFilePath,
		vddsPatIniPath,
		patId: sanitizeVddsPatId(patientData.patientId),
		returnFilePath,
		content,
		vddsPatContent,
		systemName: systemName || "DENTE",
		mmiFound: mmiInfo.found,
		patdatExe: mmiInfo.patdatImportExe,
		patdatLaunched: false,
	};

	if (!executePatdat) {
		return baseResult;
	}

	return (async () => {
		let patdatLaunched = false;
		let patdatPid;
		let patdatError;

		if (mmiInfo.found && mmiInfo.patdatImportExe) {
			const patdatVerdict = validateImagingExecutablePath(mmiInfo.patdatImportExe, deps);
			const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
			const spawnFn = typeof deps.spawnFn === "function" ? deps.spawnFn : spawn;
			if (!patdatVerdict.ok) {
				patdatError = patdatVerdict.error;
			} else if (existsSyncFn(patdatVerdict.resolvedExe)) {
				const launchRes = await new Promise((resolve) => {
					let settled = false;
					const settle = (val) => {
						if (settled) return;
						settled = true;
						resolve(val);
					};
					try {
						const child = spawnFn(patdatVerdict.resolvedExe, [vddsPatIniPath], {
							detached: true,
							stdio: "ignore",
							shell: false,
							windowsHide: false,
						});
						child.once("error", (err) => {
							settle({ launched: false, error: err instanceof Error ? err.message : String(err) });
						});
						const t = setTimeout(() => {
							if (typeof child.unref === "function") child.unref();
							settle({ launched: Boolean(child.pid && child.pid > 0), pid: child.pid });
						}, 25);
						if (typeof t.unref === "function") t.unref();
					} catch (err) {
						settle({ launched: false, error: err instanceof Error ? err.message : String(err) });
					}
				});
				patdatLaunched = Boolean(launchRes.launched);
				patdatPid = launchRes.pid;
				patdatError = launchRes.error;
			} else {
				patdatError = `PATDATIMPORT не найден: ${mmiInfo.patdatImportExe}`;
			}
		} else {
			patdatError = `VDDS_MMI.INI или PATDATIMPORT не обнаружены (${mmiInfo.path || "C:\\Windows\\VDDS_MMI.INI"})`;
		}

		return {
			...baseResult,
			success: patdatLaunched,
			patdatLaunched,
			...(patdatPid !== undefined ? { patdatPid } : {}),
			...(patdatError ? { error: patdatError } : {}),
		};
	})();
}

function getVendorCliTemplate(vendor) {
	return VENDOR_CLI_TEMPLATES[vendor] || VENDOR_CLI_TEMPLATES.generic;
}

async function copyDigoraCommandToClipboard(commandStr, deps = {}) {
	if (typeof deps.writeClipboardFn === "function") {
		try {
			await deps.writeClipboardFn(commandStr);
			return { copied: true };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.warn("Injected clipboard writer failed for Digora command", { error: msg });
			return { copied: false, code: "CLIPBOARD_FAILED", error: msg };
		}
	}
	try {
		const electronMod = require("electron");
		if (electronMod?.clipboard?.writeText) {
			electronMod.clipboard.writeText(commandStr);
			return { copied: true };
		}
	} catch (err) {
		logger.debug("Electron clipboard unavailable outside main process, using OS fallback", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	const platform = deps.platform || process.platform;
	if (platform === "win32") {
		const runExec = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
		try {
			await runExec(
				"powershell.exe",
				["-NoProfile", "-Command", "Set-Clipboard -Value $env:DENTE_DIGORA_CMD"],
				{
					timeout: Number.isFinite(deps.timeoutMs) ? Math.max(100, deps.timeoutMs) : CLIPBOARD_EXEC_TIMEOUT_MS,
					maxBuffer: CLIPBOARD_MAX_BUFFER_BYTES,
					windowsHide: true,
					env: { ...process.env, DENTE_DIGORA_CMD: commandStr },
					...(deps.signal ? { signal: deps.signal } : {}),
				},
			);
			return { copied: true };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.warn("PowerShell Set-Clipboard failed for Digora command", { error: msg });
			return { copied: false, code: "CLIPBOARD_FAILED", error: msg };
		}
	}
	return { copied: false };
}

function parsedRootOf(filePath) {
	return path.parse(path.resolve(filePath)).root;
}

function isCanonicalPrefixMatch(realPath, resolvedPath, platform) {
	const normA = platform === "win32" ? path.resolve(realPath).toLowerCase() : path.resolve(realPath);
	const normB = platform === "win32" ? path.resolve(resolvedPath).toLowerCase() : path.resolve(resolvedPath);
	if (normA === normB) return true;
	// Allow Windows 8.3 short-path normalization (e.g. ADMINI~1 -> Admin) only when no symlink was hit by lstatSync.
	return platform === "win32" && /~\d/.test(resolvedPath);
}

function hasUnsafeLocalPathValue(rawVal) {
	if (typeof rawVal !== "string" || !rawVal.trim()) return false;
	const trimmed = rawVal.trim();
	return /[\0\r\n]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//") || trimmed.split(/[\\/]+/).includes("..");
}

function validateCliPathOptions(options = {}) {
	for (const key of ["outputDir", "linkageXmlPath", "importIniPath", "carestreamPatientDir"]) {
		if (options[key] && hasUnsafeLocalPathValue(options[key])) {
			throw new Error(`UNSAFE_PATH_PARAM: ${key} contains unsafe path characters.`);
		}
	}
}

function formatCommandLineBridge(template, patient, options = {}) {
	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	const birthDate = rawBirth.slice(0, 8);
	const birthDateComma = formatBirthDdMmYyyy(patient?.birthDate, ",");
	const exePath = options.exePath || "imaging_app.exe";
	validateCliPathOptions(options);
	const outputDir = options.outputDir || "C:\\Scans";
	const linkageXmlPath = options.linkageXmlPath || path.join(outputDir, "linkage.xml");
	const importIniPath = options.importIniPath || path.join(outputDir, "import.ini");
	const safeCarestreamId = sanitizeVddsPatId(patient?.patientId || "P-001");
	const carestreamPatientDir = options.carestreamPatientDir || path.join(outputDir, safeCarestreamId);

	let result = template
		.replace(/\{exePath\}/g, exePath)
		.replace(/\{patientId\}/g, sanitizeCliPatientValue(patient?.patientId || ""))
		.replace(/\{lastName\}/g, sanitizeCliPatientValue(patient?.lastName || ""))
		.replace(/\{firstName\}/g, sanitizeCliPatientValue(patient?.firstName || ""))
		.replace(/\{middleName\}/g, sanitizeCliPatientValue(patient?.middleName || ""))
		.replace(/\{birthDateRaw\}/g, rawBirth)
		.replace(/\{birthDate\}/g, birthDate)
		.replace(/\{birthDateComma\}/g, birthDateComma)
		.replace(/\{gender\}/g, sanitizeCliPatientValue(patient?.gender || "U"))
		.replace(/\{toothCode\}/g, sanitizeCliPatientValue(patient?.toothCode || ""))
		.replace(/\{modality\}/g, sanitizeCliPatientValue(patient?.modality || "IO"))
		.replace(/\{outputDir\}/g, outputDir)
		.replace(/\{linkageXmlPath\}/g, linkageXmlPath)
		.replace(/\{importIniPath\}/g, importIniPath)
		.replace(/\{carestreamPatientDir\}/g, carestreamPatientDir);

	if (options.extraArgs && options.extraArgs.length > 0) {
		result += ` ${options.extraArgs.join(" ")}`;
	}

	return result;
}

function splitCliArguments(argString) {
	const args = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < argString.length; i += 1) {
		const ch = argString[i];
		if (ch === '"') {
			inQuotes = !inQuotes;
			continue;
		}
		if (!inQuotes && /\s/.test(ch)) {
			if (current.length > 0) {
				args.push(current);
				current = "";
			}
			continue;
		}
		current += ch;
	}
	if (current.length > 0) {
		args.push(current);
	}
	return args;
}

function buildCliArgsFromTemplate(template, patient, options = {}) {
	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	const birthDate = rawBirth.slice(0, 8);
	const birthDateComma = formatBirthDdMmYyyy(patient?.birthDate, ",");
	validateCliPathOptions(options);
	const outputDir = options.outputDir || "C:\\Scans";
	const linkageXmlPath = options.linkageXmlPath || path.join(outputDir, "linkage.xml");
	const importIniPath = options.importIniPath || path.join(outputDir, "import.ini");
	const safeCarestreamId = sanitizeVddsPatId(patient?.patientId || "P-001");
	const carestreamPatientDir = options.carestreamPatientDir || path.join(outputDir, safeCarestreamId);

	const replacements = {
		"{patientId}": sanitizeCliPatientValue(patient?.patientId || ""),
		"{lastName}": sanitizeCliPatientValue(patient?.lastName || ""),
		"{firstName}": sanitizeCliPatientValue(patient?.firstName || ""),
		"{middleName}": sanitizeCliPatientValue(patient?.middleName || ""),
		"{birthDateRaw}": rawBirth,
		"{birthDate}": birthDate,
		"{birthDateComma}": birthDateComma,
		"{gender}": sanitizeCliPatientValue(patient?.gender || "U"),
		"{toothCode}": sanitizeCliPatientValue(patient?.toothCode || ""),
		"{modality}": sanitizeCliPatientValue(patient?.modality || "IO"),
		"{outputDir}": String(outputDir),
		"{linkageXmlPath}": String(linkageXmlPath),
		"{importIniPath}": String(importIniPath),
		"{carestreamPatientDir}": String(carestreamPatientDir),
	};

	// Tokenize static template FIRST (before substituting user/path values) so quotes/spaces
	// inside patient names or directory paths can never split or inject argv elements.
	const rawTemplate = String(template || "")
		.replace(/^"\{exePath\}"\s*/i, "")
		.replace(/^\{exePath\}\s*/i, "");
	const templateTokens = splitCliArguments(rawTemplate);
	const placeholderRe = /\{(patientId|lastName|firstName|middleName|birthDateRaw|birthDate|birthDateComma|gender|toothCode|modality|outputDir|linkageXmlPath|importIniPath|carestreamPatientDir)\}/g;
	const parsedArgs = templateTokens.map((token) =>
		token.replace(placeholderRe, (match) => (match in replacements ? replacements[match] : match)),
	);
	if (Array.isArray(options.extraArgs) && options.extraArgs.length > 0) {
		for (const extra of options.extraArgs) {
			if (isSafeExtraCliArg(extra)) {
				parsedArgs.push(extra.trim());
			}
		}
	}
	return parsedArgs;
}

async function launchCliBridge({ vendor, exePath, patient, outputDir, extraArgs, encoding = "cp1251" } = {}, deps = {}) {
	const activeVendor = vendor || "generic";
	const patientPayload = patient || {};

	if (activeVendor === "digora" && (!exePath || !String(exePath).trim())) {
		const clipboardCommand = generateDigoraClipboardCommand(patientPayload);
		const clipRes = await copyDigoraCommandToClipboard(clipboardCommand, deps);
		return {
			success: clipRes.copied,
			mode: "clipboard",
			vendor: "digora",
			clipboardCommand,
			...(clipRes.copied
				? {}
				: {
						code: clipRes.code || "CLIPBOARD_UNAVAILABLE",
						error: clipRes.error || "Буфер обмена недоступен вне GUI/Windows",
					}),
		};
	}

	const exeVerdict = validateImagingExecutablePath(exePath, deps);
	if (!exeVerdict.ok) {
		const template = getVendorCliTemplate(activeVendor);
		const commandLine = formatCommandLineBridge(template, patientPayload, { exePath, outputDir, extraArgs });
		return {
			success: false,
			code: exeVerdict.code,
			error: exeVerdict.error,
			commandLine,
			vendor: activeVendor,
		};
	}

	const resolvedExe = exeVerdict.resolvedExe;
	const fileExists = typeof deps.existsSyncFn === "function"
		? deps.existsSyncFn(resolvedExe)
		: fs.existsSync(resolvedExe);
	if (!fileExists) {
		const template = getVendorCliTemplate(activeVendor);
		const commandLine = formatCommandLineBridge(template, patientPayload, { exePath: resolvedExe, outputDir, extraArgs });
		return {
			success: false,
			code: "EXECUTABLE_NOT_FOUND",
			error: `Исполняемый файл рентген-ПО не найден: ${resolvedExe}`,
			exePath: resolvedExe,
			commandLine,
			vendor: activeVendor,
		};
	}

	if (Array.isArray(extraArgs) && extraArgs.length > 0) {
		const unsafeArg = extraArgs.find((arg) => !isSafeExtraCliArg(arg));
		if (unsafeArg !== undefined) {
			return {
				success: false,
				code: "UNSAFE_EXTRA_ARG",
				error: "Дополнительные параметры запуска содержат запрещённые флаги конфигурации или небезопасные символы.",
				vendor: activeVendor,
			};
		}
	}

	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	let bridgeWorkDir;
	let ephemeralVatechTempDir = null;
	if (outputDir) {
		const dirVerdict = validateBridgeOutputDir(outputDir, deps);
		if (!dirVerdict.ok) {
			return {
				success: false,
				code: dirVerdict.code,
				error: dirVerdict.error,
				vendor: activeVendor,
			};
		}
		bridgeWorkDir = dirVerdict.resolvedDir;
	} else if (activeVendor === "vatech") {
		const defaultVatechDir = path.dirname(resolvedExe);
		if (isProtectedDesktopDataPath(defaultVatechDir, protectedDirs)) {
			return {
				success: false,
				code: "PROTECTED_OUTPUT_DIR",
				error: "Запись файла linkage.xml в защищённые каталоги приложения запрещена.",
				vendor: activeVendor,
			};
		}
		const vatechDirVerdict = validateBridgeOutputDir(defaultVatechDir, deps);
		if (vatechDirVerdict.ok) {
			bridgeWorkDir = vatechDirVerdict.resolvedDir;
		} else if (vatechDirVerdict.code === "PROTECTED_OUTPUT_DIR" && isForbiddenSystemPrefix(defaultVatechDir)) {
			const bridgeTempBase =
				typeof deps.userDataDir === "string" && deps.userDataDir.trim()
					? path.join(path.resolve(deps.userDataDir.trim()), "bridge-temp")
					: path.join(os.tmpdir(), "dente_vatech_bridge");
			const fallbackVerdict = validateBridgeOutputDir(bridgeTempBase, deps);
			if (!fallbackVerdict.ok) {
				return {
					success: false,
					code: fallbackVerdict.code,
					error: fallbackVerdict.error,
					vendor: activeVendor,
				};
			}
			fs.mkdirSync(fallbackVerdict.resolvedDir, { recursive: true, mode: 0o700 });
			ephemeralVatechTempDir = fs.mkdtempSync(path.join(fallbackVerdict.resolvedDir, "vatech-"));
			bridgeWorkDir = ephemeralVatechTempDir;
		} else {
			return {
				success: false,
				code: vatechDirVerdict.code,
				error: vatechDirVerdict.error,
				vendor: activeVendor,
			};
		}
	} else {
		const defaultDirVerdict = validateBridgeOutputDir(path.join(os.tmpdir(), `dente_${activeVendor}_bridge`), deps);
		if (!defaultDirVerdict.ok) {
			return {
				success: false,
				code: defaultDirVerdict.code,
				error: defaultDirVerdict.error,
				vendor: activeVendor,
			};
		}
		bridgeWorkDir = defaultDirVerdict.resolvedDir;
	}
	let linkageXmlPath;
	let importIniPath;
	let carestreamPatientDir;

	const cleanupEphemeralVatechDir = () => {
		if (!ephemeralVatechTempDir) return;
		const dirToRemove = ephemeralVatechTempDir;
		ephemeralVatechTempDir = null;
		try {
			fs.rmSync(dirToRemove, { recursive: true, force: true });
		} catch (rmErr) {
			logger.warn("Failed to remove ephemeral Vatech linkage temp dir", {
				dirToRemove,
				error: rmErr instanceof Error ? rmErr.message : String(rmErr),
			});
		}
	};

	if (activeVendor === "vatech") {
		fs.mkdirSync(bridgeWorkDir, { recursive: true, mode: 0o700 });
		linkageXmlPath = path.join(bridgeWorkDir, "linkage.xml");
		writeBridgeTextFile(linkageXmlPath, generateVatechLinkageXml(patientPayload), "utf8");
	} else if (activeVendor === "genoray") {
		fs.mkdirSync(bridgeWorkDir, { recursive: true });
		importIniPath = path.join(bridgeWorkDir, "import.ini");
		writeBridgeTextFile(importIniPath, generateGenorayImportIniContent(patientPayload), encoding);
	} else if (activeVendor === "carestream") {
		const safePatientDirName = sanitizeVddsPatId(patientPayload.patientId || "P-001");
		carestreamPatientDir = path.join(bridgeWorkDir, safePatientDirName);
		fs.mkdirSync(carestreamPatientDir, { recursive: true });
		writeBridgeTextFile(
			path.join(carestreamPatientDir, "FILEDATA.txt"),
			generateCarestreamFileDataContent(patientPayload),
			encoding,
		);
	}

	const template = getVendorCliTemplate(activeVendor);
	const formatOpts = { exePath: resolvedExe, outputDir: bridgeWorkDir, linkageXmlPath, importIniPath, carestreamPatientDir, extraArgs };
	const commandLine = formatCommandLineBridge(template, patientPayload, formatOpts);

	const args = buildCliArgsFromTemplate(template, patientPayload, formatOpts);
	const spawnFn = typeof deps.spawnFn === "function" ? deps.spawnFn : spawn;

	return await new Promise((resolve) => {
		let settled = false;
		const settle = (payload) => {
			if (settled) return;
			settled = true;
			resolve(payload);
		};

		try {
			const child = spawnFn(resolvedExe, args, {
				detached: true,
				stdio: "ignore",
				shell: false,
				windowsHide: false,
			});

			child.once("error", (err) => {
				cleanupEphemeralVatechDir();
				logger.warn("CLI bridge process spawn error", {
					exePath: resolvedExe,
					vendor: activeVendor,
					error: err instanceof Error ? err.message : String(err),
				});
				settle({
					success: false,
					code: err && typeof err === "object" && "code" in err ? String(err.code) : "SPAWN_FAILED",
					error: err instanceof Error ? err.message : String(err),
					exePath: resolvedExe,
					args,
					commandLine,
					vendor: activeVendor,
				});
			});

			if (ephemeralVatechTempDir && typeof child.once === "function") {
				child.once("close", cleanupEphemeralVatechDir);
				child.once("exit", cleanupEphemeralVatechDir);
			}

			const confirmTimer = setTimeout(() => {
				if (typeof child.unref === "function") {
					child.unref();
				}
				if (!child.pid || child.pid <= 0) {
					cleanupEphemeralVatechDir();
					settle({
						success: false,
						code: "SPAWN_NO_PID",
						error: "Процесс рентген-ПО не вернул PID при запуске.",
						exePath: resolvedExe,
						args,
						commandLine,
						vendor: activeVendor,
					});
					return;
				}
				// Schedule delayed cleanup fallback when child is detached/unref'd so PHI never lingers on disk.
				if (ephemeralVatechTempDir) {
					const cleanupDelayMs = Number.isFinite(deps.tempCleanupDelayMs) ? Math.max(0, deps.tempCleanupDelayMs) : 5_000;
					const cleanupTimer = setTimeout(cleanupEphemeralVatechDir, cleanupDelayMs);
					if (typeof cleanupTimer.unref === "function") cleanupTimer.unref();
				}
				settle({
					success: true,
					pid: child.pid,
					exePath: resolvedExe,
					args,
					commandLine,
					vendor: activeVendor,
					...(linkageXmlPath ? { linkageXmlPath } : {}),
					...(importIniPath ? { importIniPath } : {}),
					...(carestreamPatientDir ? { carestreamPatientDir } : {}),
					launchedAt: new Date().toISOString(),
				});
			}, 25);
			if (typeof confirmTimer.unref === "function") confirmTimer.unref();
		} catch (err) {
			cleanupEphemeralVatechDir();
			settle({
				success: false,
				code: "SPAWN_EXCEPTION",
				error: err instanceof Error ? err.message : String(err),
				exePath: resolvedExe,
				args,
				commandLine,
				vendor: activeVendor,
			});
		}
	});
}

module.exports = {
	encodeCp1251Buffer,
	decodeCp1251Buffer,
	VENDOR_CLI_TEMPLATES,
	ALLOWED_IMAGING_EXE_BASENAMES,
	sanitizeVddsPatId,
	sanitizeIniValue,
	sanitizeCliPatientValue,
	escapeXmlAttr,
	validateImagingExecutablePath,
	validateBridgeOutputDir,
	isSafeExtraCliArg,
	generateVddsPatIniContent,
	parseVddsMmiIni,
	readVddsMmiIni,
	generateVatechLinkageXml,
	parseSifiledbIni,
	generateSlidaSiominSdxContent,
	generateCarestreamFileDataContent,
	generateGenorayImportIniContent,
	generateDigoraClipboardCommand,
	copyDigoraCommandToClipboard,
	launchSlidaExport,
	parseSlidaIniResponse,
	parseSlidaXmlResponse,
	parseSlidaResponse,
	generateVddsMediaContent,
	parseVddsMediaResponse,
	launchVddsExport,
	getVendorCliTemplate,
	formatCommandLineBridge,
	buildCliArgsFromTemplate,
	launchCliBridge,
};
