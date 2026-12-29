/**
 * DENTE Dental CRM — SLIDA, VDDS-Media & CLI Imaging Exchange Protocols
 */

const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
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

function writeBridgeTextFile(filePath, content, encoding = "cp1251") {
	try {
		const stat = fs.lstatSync(filePath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			throw new Error(`Refusing to overwrite symlink or non-regular imaging bridge file: ${filePath}`);
		}
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT") throw err;
	}
	if (String(encoding).toLowerCase() === "utf8") {
		writeBufferDurableSync(filePath, content, { mode: 0o600, encoding: "utf8" });
		return;
	}
	writeBufferDurableSync(filePath, encodeCp1251Buffer(content), { mode: 0o600 });
}

function escapeXmlAttr(value) {
	return String(value ?? "")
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
	const action = patient?.command || "OpenPatient";
	const lines = [
		"[U]",
		`PatNum=${patient?.patientId || "P-001"}`,
		`LastName=${patient?.lastName || ""}`,
		`FirstName=${patient?.firstName || ""}`,
		`BirthDate=${birthDate}`,
		`Sex=${genderCode}`,
		`Action=${action}`,
	];
	if (patient?.toothCode) lines.push(`Tooth=${patient.toothCode}`);
	if (patient?.modality) lines.push(`Modality=${patient.modality}`);
	return `${lines.join("\r\n")}\r\n`;
}

function generateVddsPatIniContent(patient) {
	const patId = sanitizeVddsPatId(patient?.patientId);
	const formattedBirth = formatBirthDdMmYyyy(patient?.birthDate, ".");
	const genderCode = patient?.gender === "F" ? "W" : patient?.gender === "M" ? "M" : "U";
	const lines = [
		"[PATIENT]",
		`PATID=${patId}`,
		`NAME=${patient?.lastName || "Пациент"}`,
		`VORNAME=${patient?.firstName || ""}`,
		`GEBDAT=${formattedBirth}`,
		`GESCHLECHT=${genderCode}`,
		"READY=0",
	];
	if (patient?.toothCode) lines.push(`ZAHN=${patient.toothCode}`);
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
	const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
	const readFileSyncFn = typeof deps.readFileSyncFn === "function" ? deps.readFileSyncFn : fs.readFileSync;
	if (!mmiIniPath || !existsSyncFn(mmiIniPath)) {
		return { found: false, path: mmiIniPath, patdatImportExe: undefined };
	}
	const content = readFileSyncFn(mmiIniPath, "utf8");
	const parsed = parseVddsMmiIni(content);
	return { found: true, path: mmiIniPath, ...parsed };
}

function generateCarestreamFileDataContent(patient) {
	const rawBirth = String(patient?.birthDate || "19800101").replace(/\D/g, "").slice(0, 8);
	return [
		"[Patient file]",
		`NUMERO=${patient?.patientId || "P-001"}`,
		`NOM=${patient?.lastName || ""}`,
		`PRENOM=${patient?.firstName || ""}`,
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
		`PATIENTID=${patient?.patientId || "P-001"}`,
		`FIRSTNAME=${patient?.firstName || ""}`,
		`LASTNAME=${patient?.lastName || ""}`,
		`BIRTHDAY=${rawBirth || "19800101"}`,
		`GENDER=${genderCode}`,
		"",
	].join("\r\n");
}

function generateDigoraClipboardCommand(patient) {
	const last = String(patient?.lastName || "").replace(/"/g, "");
	const first = String(patient?.firstName || "").replace(/"/g, "");
	const patId = String(patient?.patientId || "P-001").replace(/"/g, "");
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
	const outDir = targetDir || path.join(os.tmpdir(), "dente_slida_bridge");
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
		const fullName = [patient?.lastName, patient?.firstName, patient?.middleName].filter(Boolean).join(" ");
		content = `${[
			"[Patient]",
			`ChartNo=${patient?.patientId || "P-001"}`,
			`Name=${fullName || "Пациент"}`,
			`BirthDay=${birthDate}`,
			`Gender=${genderCode}`,
			"",
			"[Command]",
			"Execute=PatientView",
			patient?.toothCode ? `ToothNo=${patient.toothCode}` : "",
		].filter(Boolean).join("\r\n")}\r\n`;

		xmlContent = generateVatechLinkageXml(patient);
		xmlPath = path.join(outDir, "linkage.xml");
		writeBridgeTextFile(xmlPath, xmlContent, "utf8");
	} else if (vendor === "planmeca" && format === "xml") {
		fileName = "RomexisLink.xml";
		content = `<?xml version="1.0" encoding="UTF-8"?>
<SlidaRequest version="1.0">
  <Patient id="${patient?.patientId || "P-001"}">
    <LastName>${patient?.lastName || ""}</LastName>
    <FirstName>${patient?.firstName || ""}</FirstName>
    <BirthDate>${birthDate}</BirthDate>
    <Sex>${genderCode}</Sex>
  </Patient>
  <Command action="${action}" />
</SlidaRequest>
`;
	} else {
		fileName = "sidexis.ini";
		const lines = [
			"[Patient]",
			`Id=${patient?.patientId || "P-001"}`,
			`LastName=${patient?.lastName || ""}`,
			`FirstName=${patient?.firstName || ""}`,
			`MiddleName=${patient?.middleName || ""}`,
			`BirthDate=${birthDate}`,
			`Sex=${genderCode}`,
			"",
			"[Destination]",
			"Application=Sidexis",
			`Action=${action}`,
		];
		if (patient?.toothCode) {
			lines.push("", "[Picture]", `Tooth=${patient.toothCode}`);
			if (patient?.modality) {
				lines.push(`Modality=${patient.modality}`);
			}
		}
		content = `${lines.join("\r\n")}\r\n`;

		// Canonical Sidexis 4 SLIDA: resolve siomin.sdx target from sifiledb.ini if available
		sdxContent = generateSlidaSiominSdxContent(patient);
		const candidateSifiledb = sifiledbPath || (process.platform === "win32" ? "C:\\Program Files\\Sirona\\Sidexis4\\sifiledb.ini" : "");
		const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
		const readFileSyncFn = typeof deps.readFileSyncFn === "function" ? deps.readFileSyncFn : fs.readFileSync;
		if (candidateSifiledb && existsSyncFn(candidateSifiledb)) {
			const sifiledbCfg = parseSifiledbIni(readFileSyncFn(candidateSifiledb, "utf8"));
			sifiledbConnected = sifiledbCfg.offManConnected;
			if (sifiledbCfg.siominFilePath) {
				sdxPath = sifiledbCfg.siominFilePath;
				fs.mkdirSync(path.dirname(sdxPath), { recursive: true });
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
	const version = patient?.version || "5.0";
	const returnFile = options.returnFilePath || patient?.returnFilePath || path.join(os.tmpdir(), "dente_vdds_return.ini");
	const action = patient?.action || (patient?.command === "NewImage" ? "ACQUIRE" : "SHOW");
	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	let formattedBirth = "01.01.1980";
	if (rawBirth.length === 8) {
		formattedBirth = `${rawBirth.slice(6, 8)}.${rawBirth.slice(4, 6)}.${rawBirth.slice(0, 4)}`;
	}
	const genderCode = patient?.gender === "F" ? "2" : patient?.gender === "M" ? "1" : "0";
	const modalityCode = patient?.modality || "IO";

	const lines = [
		"[VDDS]",
		`Version=${version}`,
		"ProgramName=DENTE Dental CRM",
		"",
		"[Patient]",
		`ID=${patient?.patientId || "P-001"}`,
		`NAME=${patient?.lastName || "Пациент"}`,
		`VORNAME=${patient?.firstName || ""}`,
		`GEBDAT=${formattedBirth}`,
		`GESCHL=${genderCode}`,
		"",
		"[XRay]",
		`AUFNAHMEART=${modalityCode}`,
		`AKTION=${action}`,
		`RUECKGABE=${returnFile}`,
	];

	if (patient?.toothCode) {
		lines.push(`ZAHN=${patient.toothCode}`);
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
	const outDir = targetDir || path.join(os.tmpdir(), "dente_vdds_bridge");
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

	const mmiInfo = readVddsMmiIni(mmiIniPath || (process.platform === "win32" ? "C:\\Windows\\VDDS_MMI.INI" : ""), deps);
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
			const existsSyncFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
			const spawnFn = typeof deps.spawnFn === "function" ? deps.spawnFn : spawn;
			if (existsSyncFn(mmiInfo.patdatImportExe)) {
				const launchRes = await new Promise((resolve) => {
					let settled = false;
					const settle = (val) => {
						if (settled) return;
						settled = true;
						resolve(val);
					};
					try {
						const child = spawnFn(mmiInfo.patdatImportExe, [vddsPatIniPath], {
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

function formatCommandLineBridge(template, patient, options = {}) {
	const rawBirth = (patient?.birthDate || "19800101").replace(/[-.]/g, "");
	const birthDate = rawBirth.slice(0, 8);
	const birthDateComma = formatBirthDdMmYyyy(patient?.birthDate, ",");
	const exePath = options.exePath || "imaging_app.exe";
	const outputDir = options.outputDir || "C:\\Scans";
	const linkageXmlPath = options.linkageXmlPath || path.join(outputDir, "linkage.xml");
	const importIniPath = options.importIniPath || path.join(outputDir, "import.ini");
	const carestreamPatientDir = options.carestreamPatientDir || path.join(outputDir, patient?.patientId || "P-001");

	let result = template
		.replace(/\{exePath\}/g, exePath)
		.replace(/\{patientId\}/g, patient?.patientId || "")
		.replace(/\{lastName\}/g, patient?.lastName || "")
		.replace(/\{firstName\}/g, patient?.firstName || "")
		.replace(/\{middleName\}/g, patient?.middleName || "")
		.replace(/\{birthDateRaw\}/g, rawBirth)
		.replace(/\{birthDate\}/g, birthDate)
		.replace(/\{birthDateComma\}/g, birthDateComma)
		.replace(/\{gender\}/g, patient?.gender || "U")
		.replace(/\{toothCode\}/g, patient?.toothCode || "")
		.replace(/\{modality\}/g, patient?.modality || "IO")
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
	const outputDir = options.outputDir || "C:\\Scans";
	const linkageXmlPath = options.linkageXmlPath || path.join(outputDir, "linkage.xml");
	const importIniPath = options.importIniPath || path.join(outputDir, "import.ini");
	const carestreamPatientDir = options.carestreamPatientDir || path.join(outputDir, patient?.patientId || "P-001");

	const substituted = template
		.replace(/^"\{exePath\}"\s*/i, "")
		.replace(/^\{exePath\}\s*/i, "")
		.replace(/\{patientId\}/g, String(patient?.patientId || ""))
		.replace(/\{lastName\}/g, String(patient?.lastName || ""))
		.replace(/\{firstName\}/g, String(patient?.firstName || ""))
		.replace(/\{middleName\}/g, String(patient?.middleName || ""))
		.replace(/\{birthDateRaw\}/g, rawBirth)
		.replace(/\{birthDate\}/g, birthDate)
		.replace(/\{birthDateComma\}/g, birthDateComma)
		.replace(/\{gender\}/g, String(patient?.gender || "U"))
		.replace(/\{toothCode\}/g, String(patient?.toothCode || ""))
		.replace(/\{modality\}/g, String(patient?.modality || "IO"))
		.replace(/\{outputDir\}/g, String(outputDir))
		.replace(/\{linkageXmlPath\}/g, String(linkageXmlPath))
		.replace(/\{importIniPath\}/g, String(importIniPath))
		.replace(/\{carestreamPatientDir\}/g, String(carestreamPatientDir));

	const parsedArgs = splitCliArguments(substituted);
	if (Array.isArray(options.extraArgs) && options.extraArgs.length > 0) {
		for (const extra of options.extraArgs) {
			if (typeof extra === "string" && extra.length > 0 && !/[\r\n\0]/.test(extra)) {
				parsedArgs.push(extra);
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

	const defaultVatechDir =
		activeVendor === "vatech" && typeof exePath === "string" && exePath.trim()
			? path.dirname(path.resolve(exePath.trim()))
			: null;
	const bridgeWorkDir =
		outputDir ||
		defaultVatechDir ||
		path.join(os.tmpdir(), `dente_${activeVendor}_bridge`);
	let linkageXmlPath;
	let importIniPath;
	let carestreamPatientDir;

	if (activeVendor === "vatech") {
		fs.mkdirSync(bridgeWorkDir, { recursive: true });
		linkageXmlPath = path.join(bridgeWorkDir, "linkage.xml");
		writeBridgeTextFile(linkageXmlPath, generateVatechLinkageXml(patientPayload), "utf8");
	} else if (activeVendor === "genoray") {
		fs.mkdirSync(bridgeWorkDir, { recursive: true });
		importIniPath = path.join(bridgeWorkDir, "import.ini");
		writeBridgeTextFile(importIniPath, generateGenorayImportIniContent(patientPayload), encoding);
	} else if (activeVendor === "carestream") {
		carestreamPatientDir = path.join(bridgeWorkDir, String(patientPayload.patientId || "P-001"));
		fs.mkdirSync(carestreamPatientDir, { recursive: true });
		writeBridgeTextFile(
			path.join(carestreamPatientDir, "FILEDATA.txt"),
			generateCarestreamFileDataContent(patientPayload),
			encoding,
		);
	}

	const template = getVendorCliTemplate(activeVendor);
	const formatOpts = { exePath, outputDir: bridgeWorkDir, linkageXmlPath, importIniPath, carestreamPatientDir, extraArgs };
	const commandLine = formatCommandLineBridge(template, patientPayload, formatOpts);

	if (!exePath || typeof exePath !== "string" || !exePath.trim()) {
		return {
			success: false,
			code: "EXECUTABLE_PATH_REQUIRED",
			error: "Не указан путь к исполняемому файлу рентген-ПО.",
			commandLine,
			vendor: activeVendor,
		};
	}

	const rawExe = exePath.trim();
	if (/[\r\n\0]/.test(rawExe)) {
		return {
			success: false,
			code: "INVALID_EXECUTABLE_PATH",
			error: "Недопустимые символы в пути к исполняемому файлу.",
			commandLine,
			vendor: activeVendor,
		};
	}

	const resolvedExe = path.resolve(rawExe);
	const fileExists = typeof deps.existsSyncFn === "function"
		? deps.existsSyncFn(resolvedExe)
		: fs.existsSync(resolvedExe);
	if (!fileExists) {
		return {
			success: false,
			code: "EXECUTABLE_NOT_FOUND",
			error: `Исполняемый файл рентген-ПО не найден: ${resolvedExe}`,
			exePath: resolvedExe,
			commandLine,
			vendor: activeVendor,
		};
	}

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

			const confirmTimer = setTimeout(() => {
				if (typeof child.unref === "function") {
					child.unref();
				}
				if (!child.pid || child.pid <= 0) {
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
	sanitizeVddsPatId,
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
	launchCliBridge,
};
