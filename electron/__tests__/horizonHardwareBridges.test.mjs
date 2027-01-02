import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import imagingExchangeProtocols from "../src/imagingExchangeProtocols.cjs";
import printerAndSerialBridge from "../src/printerAndSerialBridge.cjs";
import kktProtocolFramingCjs from "../src/kktProtocolFramingCjs.cjs";
import twainWiaScannerBridge from "../src/twainWiaScannerBridge.cjs";
import ctDownloadsScanner from "../src/ctDownloadsScanner.cjs";

const encodeCp1251Buffer = imagingExchangeProtocols.encodeCp1251Buffer;
const decodeCp1251Buffer = imagingExchangeProtocols.decodeCp1251Buffer;
const generateVddsPatIniContent = imagingExchangeProtocols.generateVddsPatIniContent;
const parseVddsMmiIni = imagingExchangeProtocols.parseVddsMmiIni;
const generateVatechLinkageXml = imagingExchangeProtocols.generateVatechLinkageXml;
const parseSifiledbIni = imagingExchangeProtocols.parseSifiledbIni;
const generateCarestreamFileDataContent = imagingExchangeProtocols.generateCarestreamFileDataContent;
const generateGenorayImportIniContent = imagingExchangeProtocols.generateGenorayImportIniContent;
const generateDigoraClipboardCommand = imagingExchangeProtocols.generateDigoraClipboardCommand;
const launchSlidaExport = imagingExchangeProtocols.launchSlidaExport;
const launchVddsExport = imagingExchangeProtocols.launchVddsExport;
const launchCliBridge = imagingExchangeProtocols.launchCliBridge;
const sanitizeVddsPatId = imagingExchangeProtocols.sanitizeVddsPatId;

const parseUsbVidPid = printerAndSerialBridge.parseUsbVidPid;
const getWindowsSerialPorts = printerAndSerialBridge.getWindowsSerialPorts;
const printRawSpoolerBytes = printerAndSerialBridge.printRawSpoolerBytes;
const printEscPosReceipt = printerAndSerialBridge.printEscPosReceipt;

const kopecksToRublesNumberCjs = kktProtocolFramingCjs.kopecksToRublesNumberCjs;
const rublesToKopecksCjs = kktProtocolFramingCjs.rublesToKopecksCjs;
const buildAtol10ReceiptEnvelope = kktProtocolFramingCjs.buildAtol10ReceiptEnvelope;

const acquireTwainImage = twainWiaScannerBridge.acquireTwainImage;
const scanDownloadsForCt = ctDownloadsScanner.scanDownloadsForCt;

function parseIniSections(rawText) {
	const sections = {};
	let currentSection = "_root";
	sections[currentSection] = {};
	for (const line of String(rawText).split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("#")) continue;
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			currentSection = trimmed.slice(1, -1);
			if (!sections[currentSection]) sections[currentSection] = {};
			continue;
		}
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx > 0) {
			const key = trimmed.slice(0, eqIdx).trim();
			const val = trimmed.slice(eqIdx + 1).trim();
			sections[currentSection][key] = val;
		}
	}
	return sections;
}

function readIniFileStructured(target, encoding = "cp1251") {
	const buf = fs.readFileSync(target);
	const text = String(encoding).toLowerCase() === "utf8"
		? buf.toString("utf8")
		: decodeCp1251Buffer(buf);
	return parseIniSections(text);
}

test("VDDS-Media enforces PATID <= 12, READY=0, parses VDDS_MMI.INI and spawns PATDATIMPORT", async () => {
	assert.equal(sanitizeVddsPatId("PAT-VERY-LONG-IDENTIFIER-99999"), "PAT-VERY-LON");
	assert.ok(sanitizeVddsPatId("PAT-VERY-LONG-IDENTIFIER-99999").length <= 12);

	const patSections = parseIniSections(
		generateVddsPatIniContent({
			patientId: "VERY_LONG_PATIENT_ID_123",
			lastName: "Соколова",
			firstName: "Анна",
			birthDate: "1991-07-04",
			gender: "F",
		}),
	);
	assert.equal(patSections.PATIENT?.PATID, "VERY_LONG_PA");
	assert.equal(patSections.PATIENT?.GEBDAT, "04.07.1991");
	assert.equal(patSections.PATIENT?.READY, "0");

	const mmiParsed = parseVddsMmiIni("[MMI]\r\nPATDATIMPORT=C:\\Imaging\\PatDat.exe\r\nMMOVIEW=C:\\Imaging\\View.exe\r\n");
	assert.equal(mmiParsed.patdatImportExe, "C:\\Imaging\\PatDat.exe");
	assert.equal(mmiParsed.mmoViewExe, "C:\\Imaging\\View.exe");

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-vdds-"));
	try {
		const mmiLocation = path.join(tmpDir, "VDDS_MMI.INI");
		const fakePatDat = path.join(tmpDir, "PatDatImport.exe");
		fs.writeFileSync(fakePatDat, "MZ", "utf8");
		fs.writeFileSync(mmiLocation, `[MMI]\r\nPATDATIMPORT=${fakePatDat}\r\n`, "utf8");

		const spawned = [];
		const res = await launchVddsExport(
			{
				targetDir: tmpDir,
				mmiIniPath: mmiLocation,
				executePatdat: true,
				patient: { patientId: "PAT-1234567890", lastName: "Иванов", firstName: "Пётр", birthDate: "19850214", gender: "M" },
			},
			{
				allowedExecutableRoots: [tmpDir],
				spawnFn: (exe, args, opts) => {
					spawned.push({ exe, args, opts });
					return { pid: 9101, once() {}, unref() {} };
				},
			},
		);
		assert.equal(res.success, true);
		assert.equal(res.patdatLaunched, true);
		assert.equal(res.patdatPid, 9101);
		assert.equal(res.patId, "PAT-12345678");
		assert.equal(spawned.length, 1);
		assert.equal(spawned[0].exe, fakePatDat);
		assert.equal(spawned[0].args[0], path.join(tmpDir, "VDDSPAT.INI"));

		const missingRes = await launchVddsExport({
			targetDir: tmpDir,
			mmiIniPath: path.join(tmpDir, "missing_mmi.ini"),
			executePatdat: true,
		});
		assert.equal(missingRes.success, false);
		assert.equal(missingRes.patdatLaunched, false);
		assert.ok(missingRes.error);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Vatech linkage.xml, SLIDA sifiledb.ini/siomin.sdx (dd.MM.yyyy), Carestream, Genoray & Digora", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-slida-"));
	try {
		const xml = generateVatechLinkageXml({
			patientId: "CH-42",
			lastName: "Кузнецов",
			firstName: "Иван",
			birthDate: "1984-12-09",
			gender: "M",
		});
		assert.equal(/<LinkageParameter>[\s\S]*<\/LinkageParameter>/.test(xml), true);
		assert.equal(/<Birthday>09\/12\/1984<\/Birthday>/.test(xml), true);
		assert.equal(/ChartNumber="CH-42"/.test(xml), true);

		const targetSdx = path.join(tmpDir, "sidexis_inbox", "siomin.sdx");
		const sifiledbLocation = path.join(tmpDir, "sifiledb.ini");
		const iniText = `[FromStation0]\r\nFile=${targetSdx}\r\n[OfficeManagement]\r\nOffManConnected=1\r\n`;
		fs.writeFileSync(sifiledbLocation, iniText, "utf8");
		const sdxParsed = parseSifiledbIni(iniText);
		assert.equal(sdxParsed.siominFilePath, targetSdx);
		assert.equal(sdxParsed.offManConnected, true);

		const slidaRes = launchSlidaExport({
			vendor: "sirona",
			targetDir: tmpDir,
			sifiledbPath: sifiledbLocation,
			patient: { patientId: "SID-1", lastName: "Орлова", firstName: "Елена", birthDate: "1993-04-22", gender: "F" },
		});
		assert.equal(slidaRes.success, true);
		assert.equal(slidaRes.sdxPath, targetSdx);
		assert.equal(slidaRes.sifiledbConnected, true);

		const sdxRaw = fs.readFileSync(targetSdx);
		assert.equal(sdxRaw.includes(encodeCp1251Buffer("Елена")), true);
		const sdxSections = readIniFileStructured(targetSdx, "cp1251");
		assert.equal(sdxSections.U?.BirthDate, "22.04.1993");
		assert.equal(sdxSections.U?.FirstName, "Елена");
		assert.equal(sdxSections.U?.LastName, "Орлова");

		const csSections = parseIniSections(
			generateCarestreamFileDataContent({
				patientId: "CS-10",
				lastName: "Волков",
				firstName: "Олег",
				birthDate: "1980-01-05",
			}),
		);
		assert.equal(csSections["Patient file"]?.NUMERO, "CS-10");
		assert.equal(csSections["Patient file"]?.DATE, "19800105");

		const trianaSections = parseIniSections(
			generateGenorayImportIniContent({
				patientId: "GEN-7",
				lastName: "Белов",
				firstName: "Сергей",
				birthDate: "1979-08-19",
				gender: "M",
			}),
		);
		assert.equal(trianaSections.TRIANA?.EXECUTE, "3");
		assert.equal(trianaSections.TRIANA?.PATIENTID, "GEN-7");
		assert.equal(trianaSections.TRIANA?.BIRTHDAY, "19790819");

		let copiedClip = "";
		const digoraCmd = generateDigoraClipboardCommand({ patientId: "DIG-9", lastName: "Зайцев", firstName: "Артём" });
		assert.equal(digoraCmd, '$$DFWIN$$ OPEN -n"Зайцев, Артём" -c"DIG-9" -r -a');
		const digoraRes = await launchCliBridge(
			{ vendor: "digora", patient: { patientId: "DIG-9", lastName: "Зайцев", firstName: "Артём" } },
			{ writeClipboardFn: (txt) => { copiedClip = txt; } },
		);
		assert.equal(digoraRes.success, true);
		assert.equal(digoraRes.mode, "clipboard");
		assert.equal(copiedClip, digoraCmd);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Serial VID/PID extraction, integer kopecks CJS framing & RAW WritePrinter ESC/POS dispatch", async () => {
	assert.equal(kopecksToRublesNumberCjs(150000), 1500);
	assert.equal(kopecksToRublesNumberCjs(5), 0.05);
	assert.equal(rublesToKopecksCjs("19.99"), 1999);
	assert.equal(rublesToKopecksCjs(1500.5), 150050);

	// ATOL DTO 10 Web Server API v2 (`POST /api/v2/requests`) requires `request` to be an array.
	// Spec: https://integration.atol.ru/ (Web Requests REST API v2)
	const atolEnvelope = buildAtol10ReceiptEnvelope({
		uuid: "atol-54fz-check-1",
		operationType: "income",
		taxationSystem: "psn",
		totalKopecks: 20055,
		items: [
			{ name: "Снимок ОПТГ", priceKopecks: 10055, quantity: 1, amountKopecks: 10055, vatRate: "vat_5" },
			{ name: "Расходник 22%", priceKopecks: 10000, quantity: 1, amountKopecks: 10000, tag1199_vatRate: 11 },
		],
		payments: { sbpKopecks: 20055 },
	});
	assert.equal(Array.isArray(atolEnvelope.request), true);
	assert.equal(atolEnvelope.request[0].taxationType, "patent");
	assert.equal(atolEnvelope.request[0].total, 200.55);
	assert.equal(atolEnvelope.request[0].items[0].tax.type, "vat5");
	assert.equal(atolEnvelope.request[0].items[1].tax.type, "vat22");
	assert.equal(atolEnvelope.request[0].payments[0].sum, 200.55);

	// Pre-wrapped single object request is normalized into an array
	const wrappedSingle = buildAtol10ReceiptEnvelope({
		uuid: "atol-single-obj",
		request: { type: "getDeviceStatus" },
	});
	assert.deepEqual(wrappedSingle.request, [{ type: "getDeviceStatus" }]);

	// Unknown VAT rate must throw instead of silently defaulting to "none"
	assert.throws(
		() =>
			buildAtol10ReceiptEnvelope({
				uuid: "atol-bad-vat",
				totalKopecks: 10000,
				items: [{ name: "Bad", priceKopecks: 10000, quantity: 1, vatRate: "vat_99" }],
			}),
		RangeError,
	);

	assert.deepEqual(parseUsbVidPid("USB\\VID_2912&PID_0005\\001067"), {
		vendorId: "0x2912",
		productId: "0x0005",
		chipVendor: "АТОЛ (ATOL)",
	});
	assert.deepEqual(parseUsbVidPid("USB\\VID_1A86&PID_7523\\5&1234"), {
		vendorId: "0x1A86",
		productId: "0x7523",
		chipVendor: "WCH CH340",
	});

	const ports = await getWindowsSerialPorts({
		platform: "win32",
		execFileAsyncFn: async (exe) => {
			if (exe === "powershell.exe") {
				return {
					stdout: JSON.stringify([
						{
							Name: "ATOL USB VCOM (COM7)",
							Manufacturer: "ATOL",
							DeviceID: "USB\\VID_2912&PID_0005\\001",
						},
					]),
				};
			}
			return { stdout: "\\Device\\USBSER000    REG_SZ    COM7\r\n" };
		},
	});
	assert.equal(ports.length, 1);
	assert.equal(ports[0].path, "COM7");
	assert.equal(ports[0].vendorId, "0x2912");
	assert.equal(ports[0].productId, "0x0005");

	let invokedRaw = false;
	const rawRes = await printEscPosReceipt(
		{ printerName: "Xprinter XP-58", rawEscPosBase64: Buffer.from([0x1b, 0x40, 0x1d, 0x56, 0x00]).toString("base64") },
		{
			platform: "win32",
			execFileAsyncFn: async (exe, args, opts) => {
				invokedRaw = true;
				assert.equal(exe, "powershell.exe");
				assert.equal(args.some((a) => /WritePrinter/.test(a) && /RAW/.test(a)), true);
				assert.equal(opts.env.DENTE_PRINTER_NAME, "Xprinter XP-58");
				return { stdout: "5" };
			},
		},
	);
	assert.equal(invokedRaw, true);
	assert.equal(rawRes.success, true);
	assert.equal(rawRes.target, "winspool-raw://Xprinter XP-58");

	const nonWinRes = await printRawSpoolerBytes(
		{ printerName: "Test", rawBuffer: Buffer.from([0x1b, 0x40]) },
		{ platform: "linux" },
	);
	assert.equal(nonWinRes.success, false);
});

test("TWAIN/WIA uses Windows WIA before HotFolder fallback and CT scanner has no hardcoded surnames", async () => {
	const wiaRes = await acquireTwainImage(
		"scanner-wia-1",
		{},
		{
			platform: "win32",
			wiaAcquireFn: async () => ({
				success: true,
				source: "wia",
				filePath: "C:\\Temp\\wia_capture.jpg",
				dataBase64: "data:image/jpeg;base64,/9j/4AAQ",
				deviceId: "scanner-wia-1",
			}),
		},
	);
	assert.equal(wiaRes.success, true);
	assert.equal(wiaRes.source, "wia");

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-ct-clean-"));
	try {
		// A file only containing "Барабаш_И_В.zip" without CT/CBCT/DICOM markers must NOT falsely match
		fs.writeFileSync(path.join(tmpDir, "Барабаш_И_В_Документ.zip"), Buffer.alloc(512));
		const res = await scanDownloadsForCt({ hotFolderPath: tmpDir, includeDownloads: false, maxDays: 7, maxDepth: 2 });
		assert.equal(res.length, 0);

		const fakeDownloads = fs.mkdtempSync(path.join(os.tmpdir(), "dente-ct-dl-"));
		try {
			fs.writeFileSync(path.join(fakeDownloads, "Иванов_CBCT_2026.zip"), Buffer.alloc(512));
			fs.writeFileSync(path.join(fakeDownloads, "Обычный_файл.zip"), Buffer.alloc(512));
			const dlRes = await scanDownloadsForCt({
				hotFolderPath: tmpDir,
				downloadsDir: fakeDownloads,
				maxDays: 7,
				maxDepth: 2,
			});
			assert.equal(dlRes.length, 1);
			assert.equal(dlRes[0].detectedModality, "CBCT");
			assert.equal(dlRes[0].patientHint, "Иванов");
		} finally {
			fs.rmSync(fakeDownloads, { recursive: true, force: true });
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
