import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import tls from "node:tls";
import yauzl from "yauzl";

import barcodeSerialBridge from "../src/barcodeSerialBridge.cjs";
import ctDownloadsScanner from "../src/ctDownloadsScanner.cjs";
import denteHwAgentServer from "../src/denteHwAgentServer.cjs";
import imagingExchangeProtocols from "../src/imagingExchangeProtocols.cjs";
import kktHardwareDriver from "../src/kktHardwareDriver.cjs";
import lanTlsAndDiscovery from "../src/lanTlsAndDiscovery.cjs";
import loopbackHttpServer from "../src/loopbackHttpServer.cjs";
import posTerminalBridge from "../src/posTerminalBridge.cjs";
import secondDisplayController from "../src/secondDisplayController.cjs";
import selfHealingEngine from "../src/selfHealingEngine.cjs";
import supportBundleBuilder from "../src/supportBundleBuilder.cjs";

async function readGeneratedTempOutput(artifactLocation) {
	return fs.promises.readFile(artifactLocation);
}

async function readGeneratedTempUtf8(artifactLocation) {
	return fs.promises.readFile(artifactLocation, "utf8");
}

function readZipEntryNamesAndContent(zipBuffer) {
	return new Promise((resolve, reject) => {
		yauzl.fromBuffer(zipBuffer, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err || new Error("Invalid zip"));
				return;
			}
			const files = {};
			zipfile.on("error", reject);
			zipfile.on("end", () => resolve(files));
			zipfile.on("entry", (entry) => {
				zipfile.openReadStream(entry, (streamErr, stream) => {
					if (streamErr || !stream) {
						reject(streamErr || new Error("Zip stream error"));
						return;
					}
					const chunks = [];
					stream.on("data", (c) => chunks.push(c));
					stream.on("end", () => {
						files[entry.fileName] = Buffer.concat(chunks).toString("utf8");
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});
}

test("H2-Delta Electron: CP1251 ANSI files, Vatech linkage.xml next to VTE2Loader32.exe, and safe CT flash scan", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-h2delta-elec-"));
	try {
		const vatechDir = path.join(tmpDir, "VatechBin");
		fs.mkdirSync(vatechDir, { recursive: true });
		const fakeExe = path.join(vatechDir, "VTE2Loader32.exe");
		fs.writeFileSync(fakeExe, "MZ", "ascii");

		const vatechRes = await imagingExchangeProtocols.launchCliBridge(
			{
				vendor: "vatech",
				exePath: fakeExe,
				patient: {
					patientId: "P-101",
					lastName: "Иванов",
					firstName: "Сергей",
					birthDate: "1988-05-14",
					gender: "M",
				},
			},
			{
				allowedExecutableRoots: [vatechDir],
				spawnFn: () => ({
					pid: 99123,
					once: () => undefined,
					unref: () => undefined,
				}),
			},
		);
		assert.equal(vatechRes.success, true);
		assert.equal(
			path.dirname(vatechRes.linkageXmlPath),
			vatechDir,
			"linkage.xml must be written inside VTE2Loader32.exe directory",
		);
		const xmlText = await readGeneratedTempUtf8(vatechRes.linkageXmlPath);
		assert.match(xmlText, /LastName="Иванов"/);

		// VDDSPAT.INI & siomin.sdx must be written as CP1251 bytes (not UTF-8)
		const vddsOutDir = path.join(tmpDir, "vdds");
		const vddsRes = imagingExchangeProtocols.launchVddsExport({
			targetDir: vddsOutDir,
			patient: { patientId: "P-101", lastName: "Иванов", firstName: "Петр" },
		});
		const vddsRawBuf = await readGeneratedTempOutput(vddsRes.vddsPatIniPath);
		const expectedCp1251 = imagingExchangeProtocols.encodeCp1251Buffer("Иванов");
		assert.ok(
			vddsRawBuf.includes(expectedCp1251),
			"VDDSPAT.INI must contain CP1251-encoded Cyrillic surname",
		);

		const slidaDir = path.join(tmpDir, "slida");
		const slidaRes = imagingExchangeProtocols.launchSlidaExport({
			vendor: "sirona",
			targetDir: slidaDir,
			patient: { patientId: "P-101", lastName: "Смирнова", firstName: "Анна" },
		});
		const sdxBuf = await readGeneratedTempOutput(slidaRes.sdxPath);
		assert.ok(
			sdxBuf.includes(imagingExchangeProtocols.encodeCp1251Buffer("Смирнова")),
			"siomin.sdx must contain CP1251-encoded Cyrillic surname",
		);

		// Safe CT flash scan: skips executables, inspects DICOMDIR & DICM magic
		const flashDir = path.join(tmpDir, "usb_ct");
		fs.mkdirSync(flashDir, { recursive: true });
		fs.writeFileSync(path.join(flashDir, "RomexisViewer.exe"), "MZ-PE");
		fs.writeFileSync(path.join(flashDir, "autorun.inf"), "[autorun]\nopen=RomexisViewer.exe");
		fs.writeFileSync(path.join(flashDir, "DICOMDIR"), Buffer.concat([Buffer.alloc(128), Buffer.from("DICM", "ascii")]));
		const sliceBuf = Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), Buffer.alloc(64, 1)]);
		fs.writeFileSync(path.join(flashDir, "slice_0001.dcm"), sliceBuf);

		const scan = await ctDownloadsScanner.scanExternalCtMediaDirectory(flashDir);
		assert.equal(scan.hasDicomDir, true);
		assert.equal(scan.skippedExecutableFilesCount, 2);
		assert.equal(scan.dicomFiles.length, 1);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("H3/H4 Electron: deterministic ATOL UUID pre-GET + sb_pilot CP866 & Inpas DCService XML HTTP", async () => {
	// 1. ATOL pre-GET prevents duplicate fiscalization on retry
	let atolPostCount = 0;
	const fixedUuid = "11111111-2222-4333-8444-555555555555";
	const atolServer = http.createServer((req, res) => {
		if (req.method === "GET" && req.url === `/api/v2/requests/${fixedUuid}`) {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					results: [
						{
							status: "ready",
							errorCode: 0,
							fiscalParams: {
								fiscalDocumentNumber: 7788,
								fiscalDocumentSign: 991122,
								fnNumber: "9960440302145896",
							},
						},
					],
				}),
			);
			return;
		}
		if (req.method === "POST") {
			atolPostCount += 1;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => atolServer.listen(0, "127.0.0.1", r));

	// 2. Inpas DCService XML HTTP server
	const seenInpasOps = [];
	const inpasServer = http.createServer((req, res) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => {
			const xml = Buffer.concat(chunks).toString("utf8");
			const opMatch = xml.match(/<field id="25">(\d+)<\/field>/);
			const op = opMatch ? opMatch[1] : "0";
			seenInpasOps.push(op);
			res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
			res.end(
				'<response><field id="39">00</field><field id="14">412399881122</field><field id="13">654321</field><field id="10">2200****9988</field><field id="90">ОДОБРЕНО</field></response>',
			);
		});
	});
	await new Promise((r) => inpasServer.listen(0, "127.0.0.1", r));

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-pos-"));
	try {
		const atolPort = atolServer.address().port;
		const kktRes = await kktHardwareDriver.printAtol10FiscalReceipt({
			host: "127.0.0.1",
			port: atolPort,
			payloadJson: {
				externalRequestId: fixedUuid,
				totalKopecks: 150000,
				items: [{ name: "Консультация", priceKopecks: 150000, quantity: 1, amountKopecks: 150000 }],
			},
		});
		assert.equal(kktRes.success, true);
		assert.equal(kktRes.fiscalDocumentNumber, "7788");
		assert.equal(atolPostCount, 0, "Pre-POST GET must avoid duplicate POST on retry");

		// Pre-POST GET returning results: [{ status: "error" }] MUST fail (never false ok:true)
		// Spec: https://integration.atol.ru/ (ATOL DTO 10 Web Requests API v2)
		const errUuid = "22222222-3333-4444-8555-666666666666";
		const multiErrUuid = "33333333-4444-4555-8666-777777777777";
		const errAtolServer = http.createServer((req, res) => {
			if (req.method === "GET" && req.url === `/api/v2/requests/${errUuid}`) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						results: [{ status: "error", errorCode: 5, errorDescription: "Ошибка ФН" }],
					}),
				);
				return;
			}
			if (req.method === "GET" && req.url === `/api/v2/requests/${multiErrUuid}`) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						results: [
							{ status: "ready", errorCode: 0, fiscalParams: { fiscalDocumentNumber: 1, fiscalDocumentSign: 2, fnNumber: "9960440302145896" } },
							{ status: "error", errorCode: 2, errorDescription: "Закончилась лента" },
						],
					}),
				);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		await new Promise((r) => errAtolServer.listen(0, "127.0.0.1", r));
		try {
			const errPort = errAtolServer.address().port;
			const singleErr = await kktHardwareDriver.printAtol10FiscalReceipt({
				host: "127.0.0.1",
				port: errPort,
				payloadJson: { externalRequestId: errUuid, totalKopecks: 100000 },
			});
			assert.equal(singleErr.success, false, "results:[{status:'error'}] must NOT return success:true");
			assert.equal(singleErr.errorCode, "ATOL_ERR_5");

			const multiErr = await kktHardwareDriver.printAtol10FiscalReceipt({
				host: "127.0.0.1",
				port: errPort,
				payloadJson: { externalRequestId: multiErrUuid, totalKopecks: 100000 },
			});
			assert.equal(multiErr.success, false, "Multi-element results with error must NOT return success:true");
			assert.equal(multiErr.errorCode, "ATOL_ERR_2");
		} finally {
			await new Promise((r) => errAtolServer.close(r));
		}

		// Shtrikh-M 0x80 binary layout verification: qty(5)+price(5)+dept(1)+tax1(1)+tax2..4(3)+name(40)
		// Spec: https://www.shtrih-m.ru/ (Table 6: none=4, 22%=11, 22/122=12)
		const seenTaxBytes = [];
		const shtrihSrv = net.createServer((socket) => {
			let rx = Buffer.alloc(0);
			socket.on("data", (chunk) => {
				rx = Buffer.concat([rx, chunk]);
				while (rx.length > 0) {
					if (rx[0] === 0x05) {
						rx = rx.subarray(1);
						socket.write(Buffer.from([0x15]));
						continue;
					}
					if (rx[0] === 0x06) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx[0] === 0x02) {
						if (rx.length < 3) return;
						const len = rx[1];
						if (rx.length < len + 3) return;
						const pkt = rx.subarray(0, len + 3);
						rx = rx.subarray(len + 3);
						const cmd = pkt[2];
						if (cmd === 0x80) {
							// [0]=STX [1]=len [2]=cmd [3..6]=pwd [7..11]=qty [12..16]=price [17]=dept [18]=tax1
							seenTaxBytes.push({ dept: pkt[17], tax1: pkt[18], tax2: pkt[19] });
						}
						const extra = cmd === 0x85 ? Buffer.alloc(8) : Buffer.alloc(0);
						const hdr = Buffer.from([0x02, 3 + extra.length, cmd, 0x00, 30]);
						const frame = Buffer.concat([hdr, extra]);
						const crc = kktHardwareDriver.computeXorChecksum(frame, 1, frame.length);
						socket.write(Buffer.concat([Buffer.from([0x06]), frame, Buffer.from([crc])]));
						continue;
					}
					rx = rx.subarray(1);
				}
			});
		});
		await new Promise((r) => shtrihSrv.listen(0, "127.0.0.1", r));
		try {
			const sPort = shtrihSrv.address().port;
			const sRes = await kktHardwareDriver.printShtrihMFiscalReceipt({
				host: "127.0.0.1",
				port: sPort,
				payloadJson: {
					totalKopecks: 222000,
					items: [
						{ name: "Приём (ст. 149)", priceKopecks: 100000, quantity: 1, vatRate: "vat_none" },
						{ name: "Товар 22%", priceKopecks: 122000, quantity: 1, vatRate: "vat_22" },
					],
				},
			});
			assert.equal(sRes.success, true);
			assert.deepEqual(seenTaxBytes, [
				{ dept: 1, tax1: 4, tax2: 0 },
				{ dept: 1, tax1: 11, tax2: 0 },
			]);
			assert.notEqual(seenTaxBytes[0].dept, seenTaxBytes[0].tax1, "dept byte must NOT be overwritten with tax1");
		} finally {
			await new Promise((r) => shtrihSrv.close(r));
		}

		// Official sb_pilot.exe CP866 `e` 11-line CSV format (rkeeper.ru / pcnews.ru / bankomatchik.ru):
		// Line 1: `0,Успешно` | 2: masked PAN | 3: expiry | 4: AuthCode | 10: RRN
		const seenSbPilotArgs = [];
		const fakeExe = path.join(tmpDir, "sb_pilot.exe");
		fs.writeFileSync(fakeExe, "stub");
		const pilotCsvRes = await posTerminalBridge.executeSbPilotCommand(
			{
				sagaId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
				operation: "sale",
				amountKopecks: 250000,
				timeoutMs: 5000,
			},
			{ sbPilotPath: fakeExe, workDir: tmpDir },
			{
				existsSyncFn: () => true,
				execFileAsyncFn: async (_exe, args, opts) => {
					seenSbPilotArgs.push(args);
					const eLines = [
						"0,Успешно",
						"4276********2106",
						"10/29",
						"889911",
						"00042",
						"VISA",
						"1",
						"00870001",
						"20261226120000",
						"123456789012",
						"ABC123HASH",
					].join("\r\n");
					const pLines = "ЧЕК СБЕРБАНК\nИТОГ 2500.00 РУБ";
					fs.writeFileSync(path.join(opts.cwd, "e"), posTerminalBridge.encodeCp866Buffer(eLines));
					fs.writeFileSync(path.join(opts.cwd, "p"), posTerminalBridge.encodeCp866Buffer(pLines));
				},
			},
		);
		assert.equal(pilotCsvRes.approved, true);
		assert.equal(pilotCsvRes.hostCode, "0");
		assert.equal(pilotCsvRes.cardMask, "4276********2106");
		assert.equal(pilotCsvRes.authCode, "889911");
		assert.equal(pilotCsvRes.rrn, "123456789012");
		assert.match(pilotCsvRes.slipText || "", /ИТОГ 2500\.00 РУБ/);
		assert.deepEqual(seenSbPilotArgs[0], ["1", "250000"]);
		const journalContent = await readGeneratedTempUtf8(path.join(tmpDir, "pos-approved-journal.jsonl"));
		assert.match(journalContent, /123456789012/);

		// Refund (op 3) and Void (op 8) pass RRN; missing `p` file is tolerated; single-line CSV succeeds
		const refundRes = await posTerminalBridge.executeSbPilotCommand(
			{
				sagaId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
				operation: "refund",
				amountKopecks: 50000,
				rrn: "123456789012",
				timeoutMs: 5000,
			},
			{ sbPilotPath: fakeExe, workDir: tmpDir },
			{
				existsSyncFn: () => true,
				execFileAsyncFn: async (_exe, args, opts) => {
					seenSbPilotArgs.push(args);
					fs.writeFileSync(path.join(opts.cwd, "e"), posTerminalBridge.encodeCp866Buffer("0,Операция одобрена"));
				},
			},
		);
		assert.equal(refundRes.approved, true);
		assert.equal(refundRes.slipText, undefined);
		assert.deepEqual(seenSbPilotArgs[1], ["3", "50000", "123456789012"]);

		// Negative sb_pilot cases: 01, 09, 000, 2000 decline (no phantom RRN/auth/card), empty `e`, missing `e`
		for (const badPayload of [
			"01,Ошибка",
			"09,Отклонено",
			"000,Неизвестный код",
			"2000,Нет связи с хостом\r\n4276********2106\r\n10/29\r\n889911",
		]) {
			const declined = posTerminalBridge.parseSbPilotResultFiles(badPayload);
			assert.equal(declined.approved, false, `Must reject: ${badPayload}`);
			assert.equal(declined.rrn, undefined);
			assert.equal(declined.authCode, undefined);
			assert.equal(declined.cardMask, undefined);
		}
		assert.equal(posTerminalBridge.parseSbPilotResultFiles("   \r\n").hostCode, "EMPTY_RESULT");
		assert.equal(posTerminalBridge.parseSbPilotResultFiles("00").approved, true);
		const missingERes = await posTerminalBridge.executeSbPilotCommand(
			{ sagaId: "no-e", operation: "void", amountKopecks: 50000, rrn: "123456789012" },
			{ sbPilotPath: fakeExe, workDir: tmpDir },
			{ existsSyncFn: () => true, execFileAsyncFn: async (_exe, args) => { seenSbPilotArgs.push(args); } },
		);
		assert.equal(missingERes.approved, false);
		assert.equal(missingERes.hostCode, "NO_RESULT_FILE");
		assert.deepEqual(seenSbPilotArgs[2], ["8", "50000", "123456789012"]);

		// T-Bank SmartPOS fails closed without unverified 127.0.0.1:8080/v1/operation fallback
		const tbankBlocked = await posTerminalBridge.executeTbankSmartPosCommand({
			sagaId: "tbank-fail-closed",
			operation: "sale",
			amountKopecks: 100000,
		});
		assert.equal(tbankBlocked.approved, false);
		assert.equal(tbankBlocked.hostCode, "POS_DRIVER_NOT_SUPPORTED");
		assert.match(tbankBlocked.humanMessage, /kkmserver|DualConnector|Arcus2/);

		const tbankHttpsBlocked = await posTerminalBridge.executeTbankSmartPosCommand(
			{ sagaId: "tbank-https", operation: "sale", amountKopecks: 100000 },
			{ allowCustomGateway: true, customEndpointUrl: "https://127.0.0.1:8443/pay" },
		);
		assert.equal(tbankHttpsBlocked.approved, false);
		assert.equal(tbankHttpsBlocked.hostCode, "POS_DRIVER_NOT_SUPPORTED");

		// Inpas DCService XML Op 1, 2, 59 ([ЗАКРЫТАЯ СПЕКА INPAS DualConnector 2.x])
		const inpasPort = inpasServer.address().port;
		for (const op of ["sale", "refund", "settlement"]) {
			const res = await posTerminalBridge.executeInpasDcServiceCommand(
				{
					sagaId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
					operation: op,
					amountKopecks: 100000,
					timeoutMs: 5000,
				},
				{ host: "127.0.0.1", port: inpasPort },
			);
			assert.equal(res.approved, true);
			assert.equal(res.rrn, "412399881122");
		}
		assert.deepEqual(seenInpasOps, ["1", "2", "59"]);
		assert.throws(() =>
			posTerminalBridge.buildInpasDcServiceXml(1, { amountKopecks: Number.NaN }),
		);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
		await new Promise((r) => atolServer.close(r));
		await new Promise((r) => inpasServer.close(r));
	}
});

test("H5/H6 Electron: GS 0x1D barcode preservation, 2nd display zero-leak, hw-agent, WS upgrade, Local CA SAN TLS, self-heal, support bundle", async () => {
	// 1. Virtual COM 0x1D GS accumulator + RU->EN layout fix
	const scans = [];
	const acc = barcodeSerialBridge.createVirtualComScannerAccumulator({
		idleFlushMs: 30,
		onScan: (parsed) => scans.push(parsed),
	});
	const rawCode = "010460123456789021ABCD123\x1d91EE06\x1d92SIGTAIL";
	acc.pushChunk(Buffer.from(rawCode.slice(0, 18), "latin1"));
	acc.pushChunk(Buffer.from(`${rawCode.slice(18)}\r\n`, "latin1"));
	acc.destroy();
	assert.equal(scans.length, 1);
	assert.equal(scans[0].hasGsSeparator, true);
	assert.equal(scans[0].gsCount, 2);
	assert.equal(scans[0].gtin, "04601234567890");
	assert.equal(scans[0].serialNumber, "ABCD123");
	assert.equal(scans[0].cryptoKey, "EE06");
	assert.equal(scans[0].cryptoTail, "SIGTAIL");
	assert.equal(
		barcodeSerialBridge.normalizeKeyboardWedgeLayout("йцукен"),
		"qwerty",
	);

	// 2. 2nd Display Zero-Leak Patient Privacy Shield
	secondDisplayController.resetSecondDisplayToIdle("Клиника Денте");
	const s1 = secondDisplayController.updateSecondDisplayScene(
		{ mode: "sbp_qr_pay", title: "Оплата плана", amountKopecks: 500000, qrPayload: "https://qr.nspk.ru/x" },
		{ patientId: "pat-1" },
	);
	assert.equal(s1.privacyMasked, false);
	const events = [];
	const unsub = secondDisplayController.subscribeSecondDisplayChanges((st) => events.push(st.mode));
	secondDisplayController.updateSecondDisplayScene(
		{ mode: "idle_clinic_brand", title: "Клиника Денте" },
		{ patientId: "pat-2" },
	);
	unsub();
	assert.ok(events.includes("idle_clinic_brand"));

	// 3. Local CA + SAN Leaf TLS handshake + DHCP drift detection
	const ca = lanTlsAndDiscovery.generateLocalClinicCa();
	assert.equal(ca.caFingerprintSha256.length, 64);
	const leaf = lanTlsAndDiscovery.issueLanLeafCertificate({
		...ca,
		clinicHex: "dente01",
		lanIps: ["192.168.10.50"],
	});
	assert.equal(
		lanTlsAndDiscovery.needsSanCertificateRefresh(leaf.ipAddresses, ["192.168.10.50", "192.168.10.88"]),
		true,
	);
	const tlsServer = tls.createServer({ key: leaf.keyPem, cert: leaf.certPem }, (sock) => {
		sock.end("OK_TLS");
	});
	await new Promise((r) => tlsServer.listen(0, "127.0.0.1", r));
	try {
		const tlsPort = tlsServer.address().port;
		const tlsData = await new Promise((resolve, reject) => {
			const client = tls.connect(
				{ host: "127.0.0.1", port: tlsPort, ca: [ca.caCertPem], rejectUnauthorized: true },
				() => {
					const chunks = [];
					client.on("data", (c) => chunks.push(c));
					client.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
				},
			);
			client.on("error", reject);
		});
		assert.equal(tlsData, "OK_TLS");
	} finally {
		await new Promise((r) => tlsServer.close(r));
	}

	// 4. Loopback server streaming timeout=0 & WS upgrade proxy
	assert.equal(loopbackHttpServer.isStreamingProxyPath("/api/photo-bridge/upload/123"), true);
	assert.equal(loopbackHttpServer.isStreamingProxyPath("/api/patients"), false);
	const upstreamServer = http.createServer((_req, res) => res.end("ok"));
	upstreamServer.on("upgrade", (_req, socket) => {
		socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
		socket.write("PING_WS");
		socket.end();
	});
	await new Promise((r) => upstreamServer.listen(0, "127.0.0.1", r));
	const upstreamPort = upstreamServer.address().port;
	const proxyServer = loopbackHttpServer.createLoopbackServer({
		webDistDir: os.tmpdir(),
		getApiBaseUrl: () => `http://127.0.0.1:${upstreamPort}`,
	});
	await new Promise((r) => proxyServer.listen(0, "127.0.0.1", r));
	try {
		const proxyPort = proxyServer.address().port;
		const wsReply = await new Promise((resolve, reject) => {
			const sock = net.connect(proxyPort, "127.0.0.1", () => {
				sock.write("GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
			});
			const chunks = [];
			sock.on("data", (c) => chunks.push(c));
			sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
			sock.on("error", reject);
		});
		assert.match(wsReply, /101 Switching Protocols/);
		assert.match(wsReply, /PING_WS/);
	} finally {
		await new Promise((r) => proxyServer.close(r));
		await new Promise((r) => upstreamServer.close(r));
	}

	// 5. dente-hw-agent 127.0.0.1 bridge auth, origin guard & Chrome Private Network Access (PNA)
	const prevAllowedOrigins = process.env.DENTE_HW_AGENT_ALLOWED_ORIGINS;
	process.env.DENTE_HW_AGENT_ALLOWED_ORIGINS = "https://clinic-custom.example.ru,*,http://insecure.example.com";
	const agent = await denteHwAgentServer.startDenteHwAgentServer({ port: 0, pairingToken: "secret-agent-tok" });
	try {
		const healthRes = await fetch(`${agent.baseUrl}/health`);
		assert.equal(healthRes.status, 200);
		const deniedOrigin = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { origin: "https://evil.example.com", "x-dente-agent-token": "secret-agent-tok" },
		});
		assert.equal(deniedOrigin.status, 403);
		assert.equal(deniedOrigin.headers.get("access-control-allow-private-network"), null);

		// Chrome PNA preflight from canonical cloud SaaS origin MUST succeed with PNA + Vary headers
		const pnaPreflightOk = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			method: "OPTIONS",
			headers: {
				origin: "https://app.dentecrm.ru",
				"access-control-request-method": "GET",
				"access-control-request-private-network": "true",
			},
		});
		assert.equal(pnaPreflightOk.status, 204);
		assert.equal(pnaPreflightOk.headers.get("access-control-allow-origin"), "https://app.dentecrm.ru");
		assert.equal(pnaPreflightOk.headers.get("access-control-allow-private-network"), "true");
		assert.match(pnaPreflightOk.headers.get("vary") || "", /Access-Control-Request-Private-Network/i);

		// Custom HTTPS origin via DENTE_HW_AGENT_ALLOWED_ORIGINS works; wildcard '*' and non-loopback http:// rejected
		const pnaCustomOk = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			method: "OPTIONS",
			headers: {
				origin: "https://clinic-custom.example.ru",
				"access-control-request-private-network": "true",
			},
		});
		assert.equal(pnaCustomOk.status, 204);
		const pnaHttpDenied = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			method: "OPTIONS",
			headers: {
				origin: "http://insecure.example.com",
				"access-control-request-private-network": "true",
			},
		});
		assert.equal(pnaHttpDenied.status, 403);
		assert.equal(pnaHttpDenied.headers.get("access-control-allow-private-network"), null);

		const badTok = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { "x-dente-agent-token": "wrong" },
		});
		assert.equal(badTok.status, 401);
		const okDisplay = await fetch(`${agent.baseUrl}/api/hw/second-display`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-dente-agent-token": "secret-agent-tok" },
			body: JSON.stringify({ mode: "imaging_preview", title: "КЛКТ зуба 36" }),
		});
		assert.equal(okDisplay.status, 200);
	} finally {
		await agent.close();
		if (prevAllowedOrigins === undefined) delete process.env.DENTE_HW_AGENT_ALLOWED_ORIGINS;
		else process.env.DENTE_HW_AGENT_ALLOWED_ORIGINS = prevAllowedOrigins;
	}

	// 6. Self-Healing USB COM rebind & Private-only Firewall + PiiAndSecretSanitizer ZIP
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-heal-"));
	try {
		const pinpadPath = path.join(tmpDir, "pinpad.ini");
		fs.writeFileSync(pinpadPath, "ComPort=3\r\nBaud=115200\r\n", "utf8");
		const healOutcomes = await selfHealingEngine.runSelfHealingActions(
			["rebind_usb_com", "repair_lan_firewall", "rotate_kkt_shift"],
			{
				bindings: [
					{
						id: "b1",
						deviceRole: "pos_terminal",
						usbVid: "10C4",
						usbPid: "EA60",
						usbSerialNumber: "SN991",
						lastComPort: "COM3",
					},
				],
				detectedPorts: [
					{ path: "COM7", vendorId: "0x10C4", productId: "0xEA60", serialNumber: "SN991" },
				],
				pinpadIniPath: pinpadPath,
				networkProfileCategory: "Public",
				shiftExceeded24h: true,
			},
			{
				closeShiftFn: async () => undefined,
			},
		);
		assert.equal(healOutcomes[0].status, "repaired");
		assert.match(await readGeneratedTempUtf8(pinpadPath), /ComPort=7/);
		assert.equal(healOutcomes[1].status, "manual_required");
		assert.equal(healOutcomes[2].status, "repaired");

		const zipBuf = await supportBundleBuilder.buildAnonymizedSupportBundleBuffer({
			appVersion: "2.0.0",
			workstations: [
				{
					displayName: "Ресепшн",
					patientName: "Иванов Иван Иванович",
					auth_token_secret: "SUPER_SECRET_KEY_12345",
				},
			],
			logsText:
				"Patient: Петров Сергей Алексеевич +7 (999) 123-45-67 email: doctor@clinic.ru K02.1 CLINIC_ENCRYPTION_KEY=hexdeadbeef Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sigkey1234",
		});
		const entries = await readZipEntryNamesAndContent(zipBuf);
		const combined = `${entries["support-summary.json"]}\n${entries["hardware-logs.txt"]}`;
		assert.equal(combined.includes("Иванов"), false);
		assert.equal(combined.includes("Петров"), false);
		assert.equal(combined.includes("999"), false);
		assert.equal(combined.includes("doctor@clinic.ru"), false);
		assert.equal(combined.includes("K02.1"), false);
		assert.equal(combined.includes("hexdeadbeef"), false);
		assert.equal(combined.includes("SUPER_SECRET_KEY_12345"), false);
		assert.equal(combined.includes("eyJhbGciOiJIUzI1NiJ9"), false);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
