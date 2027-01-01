import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { afterEach, beforeEach, describe } from "node:test";
import {
	handleCallLocalMcpTool,
	handleCaptureWorkstationScreen,
	handleDesktopClipboard,
	handleDesktopInput,
	handleDesktopProcesses,
	handleDesktopSystemStatus,
	handleDesktopUiTree,
	handleDesktopWindows,
	handleLaunchWorkstationApp,
	handleReadClinicalFile,
	handleReadLocalMcpResource,
	handleReplaceFileContent,
	handleSchedule,
	isCommandSafe,
	isPathSafe,
	isPathSafeAsync,
	requestHwAgent,
	setLastScannedBarcode,
	workstationSchedules,
} from "./index.js";
import {
	handleAtolCall,
	handleShtrihCall,
} from "./mcpFiscalHandlers.js";
import type { DentalToolContext } from "../types.js";

const DESKTOP_CTX: DentalToolContext = {
	organizationId: "org-test-os",
	patientId: "11111111-2222-3333-4444-555555555555",
	runtimeMode: "desktop_native",
	allowLocalExecution: true,
};

const WEB_CTX: DentalToolContext = {
	organizationId: "org-test-os",
	runtimeMode: "web_browser",
};

describe("DesktopModules Red-Team Hardening & OS Tools", () => {
	let prevDesktopExe: string | undefined;
	let prevAgentUrl: string | undefined;
	let prevAgentToken: string | undefined;
	let prevOsControlToken: string | undefined;
	let prevKktModel: string | undefined;
	let prevForceOffline: string | undefined;

	beforeEach(() => {
		prevDesktopExe = process.env.IS_DESKTOP_EXE;
		prevAgentUrl = process.env.DENTE_HW_AGENT_URL;
		prevAgentToken = process.env.DENTE_HW_AGENT_TOKEN;
		prevOsControlToken = process.env.DENTE_OS_CONTROL_TOKEN;
		prevKktModel = process.env.KKT_MODEL;
		prevForceOffline = process.env.KKM_FORCE_OFFLINE;
		process.env.IS_DESKTOP_EXE = "true";
	});

	afterEach(() => {
		if (prevDesktopExe === undefined) delete process.env.IS_DESKTOP_EXE;
		else process.env.IS_DESKTOP_EXE = prevDesktopExe;
		if (prevAgentUrl === undefined) delete process.env.DENTE_HW_AGENT_URL;
		else process.env.DENTE_HW_AGENT_URL = prevAgentUrl;
		if (prevAgentToken === undefined) delete process.env.DENTE_HW_AGENT_TOKEN;
		else process.env.DENTE_HW_AGENT_TOKEN = prevAgentToken;
		if (prevOsControlToken === undefined) delete process.env.DENTE_OS_CONTROL_TOKEN;
		else process.env.DENTE_OS_CONTROL_TOKEN = prevOsControlToken;
		if (prevKktModel === undefined) delete process.env.KKT_MODEL;
		else process.env.KKT_MODEL = prevKktModel;
		if (prevForceOffline === undefined) delete process.env.KKM_FORCE_OFFLINE;
		else process.env.KKM_FORCE_OFFLINE = prevForceOffline;
		workstationSchedules.clear();
		setLastScannedBarcode(null);
	});

	test("path & command guards eliminate false positives and block real threats + symlink escape", async () => {
		// ALLOW legitimate clinical filenames & user paths
		assert.strictEqual(isPathSafe("C:\\Scans\\shadow_map.dcm"), true);
		assert.strictEqual(isPathSafe("C:\\Scans\\bone_shadow.png"), true);
		assert.strictEqual(isPathSafe("C:\\Scans\\radiograph_shadow.rvg"), true);
		assert.strictEqual(isPathSafe("C:\\Docs\\my.env_notes.txt"), true);
		assert.strictEqual(isPathSafe("C:\\Users\\WindowsUser\\a.png"), true);
		assert.strictEqual(isCommandSafe("Remove-Item -Force C:\\temp\\a.png"), true);

		// DENY real sensitive paths & dangerous commands
		assert.strictEqual(isPathSafe("C:\\Windows\\System32\\config\\SAM"), false);
		assert.strictEqual(isPathSafe("/etc/shadow"), false);
		assert.strictEqual(isPathSafe("C:\\app\\.env"), false);
		assert.strictEqual(isPathSafe("C:\\app\\.env.production"), false);
		assert.strictEqual(isPathSafe("C:\\app\\.env.example"), true);
		assert.strictEqual(isPathSafe("C:\\data\\pgdata\\base\\16384"), false);
		assert.strictEqual(isPathSafe("C:\\app\\vault.secrets.bin"), false);
		assert.strictEqual(isCommandSafe("vssadmin delete shadows /all"), false);
		assert.strictEqual(isCommandSafe("powershell -enc SQBFAFgA"), false);
		assert.strictEqual(isCommandSafe("Remove-Item -Recurse -Force C:\\"), false);
		assert.strictEqual(isCommandSafe("netsh advfirewall set allprofiles state off"), false);

		// Symlink escape check
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-sym-"));
		const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-ext-"));
		const extFile = path.join(targetDir, "secret.txt");
		fs.writeFileSync(extFile, "x", "utf8");
		const linkPath = path.join(tmpDir, "escape.txt");
		try {
			fs.symlinkSync(extFile, linkPath);
			assert.strictEqual(await isPathSafeAsync(linkPath, tmpDir), false);
		} catch (err: unknown) {
			const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
			if (code !== "EPERM") throw err;
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
			fs.rmSync(targetDir, { recursive: true, force: true });
		}
	});

	test("read_clinical_file streams startLine beyond 200KB and does not classify doctor.dcm as CBCT", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-read-"));
		try {
			const bigFile = path.join(tmpDir, "big.log");
			const lines: string[] = [];
			for (let i = 1; i <= 5000; i += 1) {
				lines.push(`LINE_${i}_${"A".repeat(60)}`);
			}
			fs.writeFileSync(bigFile, lines.join("\n"), "utf8");
			const readRes = await handleReadClinicalFile(
				{ filePath: bigFile, startLine: 4500, endLine: 4502, maxBytes: 4096 },
				DESKTOP_CTX,
			);
			assert.strictEqual(readRes.success, true);
			if (!("content" in readRes) || typeof readRes.content !== "string") {
				assert.fail("Expected content");
			}
			assert.ok(readRes.content.includes("LINE_4500_"));
			assert.ok(readRes.content.includes("LINE_4502_"));
			assert.strictEqual(readRes.totalLines, 5000);

			const docDcm = path.join(tmpDir, "doctor_extract.dcm");
			const dcmBuf = Buffer.alloc(200);
			dcmBuf.write("DICM", 128, 4, "ascii");
			fs.writeFileSync(docDcm, dcmBuf);
			const dcmRes = await handleReadClinicalFile({ filePath: docDcm, maxBytes: 1000 }, DESKTOP_CTX);
			assert.strictEqual(dcmRes.success, true);
			if (!("dicomMeta" in dcmRes)) assert.fail("Expected dicomMeta");
			assert.strictEqual(dcmRes.dicomMeta?.detectedModality, "RVG");
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	test("replace_file_content preserves CRLF and allows editing existing .ps1 outside system dirs", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-crlf-"));
		try {
			const psPath = path.join(tmpDir, "check.ps1");
			fs.writeFileSync(psPath, "Write-Host 'OLD'\r\nWrite-Host 'END'\r\n", "utf8");
			const patchRes = await handleReplaceFileContent(
				{ targetFile: psPath, targetContent: "OLD", replacementContent: "NEW", startLine: 1, endLine: 1 },
				DESKTOP_CTX,
			);
			assert.strictEqual(patchRes.success, true);
			const updated = fs.readFileSync(psPath, "utf8");
			assert.strictEqual(updated, "Write-Host 'NEW'\r\nWrite-Host 'END'\r\n");
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	test("launch_workstation_app rejects unsafe patient folder and does not crash on ENOENT", async () => {
		const badFolder = await handleLaunchWorkstationApp(
			{ appType: "explorer_custom", targetPatientFolder: "C:\\Windows\\System32\\config" },
			DESKTOP_CTX,
		);
		assert.strictEqual(badFolder.success, false);
		const missingExe = await handleLaunchWorkstationApp(
			{ appType: "custom_executable", customExecutablePath: "C:\\nonexistent\\missing_app.exe" },
			DESKTOP_CTX,
		);
		assert.strictEqual(missingExe.success, false);
	});

	test("schedule rejects invalid cron expression and arms real timer for valid cron", async () => {
		const bad = await handleSchedule({ prompt: "bad", cronExpression: "99 99 * * *" }, DESKTOP_CTX);
		assert.strictEqual(bad.success, false);

		const ok = await handleSchedule({ prompt: "good", cronExpression: "*/5 * * * *" }, DESKTOP_CTX);
		assert.strictEqual(ok.success, true);
		assert.ok("mode" in ok);
		assert.strictEqual(ok.mode, "cron");
	});

	test("hardwareMcpBridge readResource queries real KKT status (no hardcoded ATOL 25F) and supports canonical tenders", async () => {
		process.env.KKM_FORCE_OFFLINE = "1";
		const offlineRes = await handleReadLocalMcpResource(
			{ serverName: "kkt_atol", uri: "kkt://atol/status" },
			DESKTOP_CTX,
		);
		assert.strictEqual(offlineRes.success, false);
		assert.ok("content" in offlineRes && typeof offlineRes.content === "string");
		assert.strictEqual(offlineRes.content.includes("ATOL 25F"), false);

		delete process.env.KKM_FORCE_OFFLINE;
		process.env.KKT_MODEL = "emulator";
		const unconfiguredSnoRes = await handleCallLocalMcpTool(
			{
				serverName: "kkt_atol",
				toolName: "print_receipt",
				arguments: { totalKopecks: 150000, paymentType: "card", items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }] },
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(unconfiguredSnoRes.success, false);
		assert.ok(String(unconfiguredSnoRes.error ?? "").includes("TAXATION_SYSTEM_NOT_CONFIGURED"));

		const capturedAtolPayloads: Array<{ tag1055: number; tag1199: number | undefined; tag1021: string }> = [];
		const atolOsnDiRes = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150000,
				paymentType: "card",
				taxationSystem: "osn",
				vatRate: "vat_20",
				items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }],
			},
			DESKTOP_CTX,
			{
				printFiscalReceiptFn: async (payload) => {
					capturedAtolPayloads.push({
						tag1055: payload.tag1055_taxationSystem,
						tag1199: payload.items[0]?.tag1199_vatRate,
						tag1021: payload.tag1021_cashierName,
					});
					return {
						success: true,
						status: "printed",
						fnSerial: "9999078900001234",
						fiscalDocumentNumber: "1001",
						fiscalSign: "1234567890",
						ofdVerificationUrl: "https://check.ofd.test/1001",
						receiptIssuedAt: new Date().toISOString(),
					};
				},
			},
		);
		assert.strictEqual(atolOsnDiRes?.success, true);
		// FFD 1.2 Table 15/16: tag 1055 OSN = 1, tag 1199 VAT 20% = 1; empty cashier when omitted (never "Кассир")
		assert.deepStrictEqual(capturedAtolPayloads, [{ tag1055: 1, tag1199: 1, tag1021: "" }]);

		const capturedShtrihPayloads: Array<{ tag1055: number; tag1199: number | undefined; tag1021: string }> = [];
		const shtrikhOsnDiRes = await handleShtrihCall(
			"fiscal_sale",
			{ totalKopecks: 150000, taxationSystem: "osn", vatRate: "vat_20" },
			DESKTOP_CTX,
			{
				printFiscalReceiptFn: async (payload) => {
					capturedShtrihPayloads.push({
						tag1055: payload.tag1055_taxationSystem,
						tag1199: payload.items[0]?.tag1199_vatRate,
						tag1021: payload.tag1021_cashierName,
					});
					return {
						success: true,
						status: "printed",
						fnSerial: "9999078900005678",
						fiscalDocumentNumber: "2002",
						fiscalSign: "0987654321",
						ofdVerificationUrl: "https://check.ofd.test/2002",
						receiptIssuedAt: new Date().toISOString(),
					};
				},
			},
		);
		assert.strictEqual(shtrikhOsnDiRes?.success, true);
		assert.deepStrictEqual(capturedShtrihPayloads, [{ tag1055: 1, tag1199: 1, tag1021: "" }]);

		// UUID org resolves real cashier via SSOT resolver and fails closed if resolver throws (never "Кассир")
		const uuidCtx: DentalToolContext = {
			...DESKTOP_CTX,
			organizationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
		};
		const resolvedNames: string[] = [];
		const atolResolvedCashier = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150000,
				paymentType: "cash",
				taxationSystem: "usn_income",
				vatRate: "vat_none",
				items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }],
			},
			uuidCtx,
			{
				resolveCashierFullNameFn: async () => "Орлова Ольга Петровна",
				printFiscalReceiptFn: async (payload) => {
					resolvedNames.push(payload.tag1021_cashierName);
					return {
						success: true,
						status: "printed",
						fnSerial: "9999078900001234",
						fiscalDocumentNumber: "1002",
						fiscalSign: "1234567891",
						ofdVerificationUrl: "https://check.ofd.test/1002",
						receiptIssuedAt: new Date().toISOString(),
					};
				},
			},
		);
		assert.strictEqual(atolResolvedCashier?.success, true);
		assert.deepStrictEqual(resolvedNames, ["Орлова Ольга Петровна"]);

		const shtrikhCashierFail = await handleShtrihCall(
			"fiscal_sale",
			{ totalKopecks: 150000, taxationSystem: "usn_income", vatRate: "vat_none" },
			uuidCtx,
			{
				resolveCashierFullNameFn: async () => {
					throw new Error("DB unavailable");
				},
				printFiscalReceiptFn: async () => {
					throw new Error("Must not print when cashier resolution fails");
				},
			},
		);
		assert.strictEqual(shtrikhCashierFail?.success, false);
		assert.strictEqual(shtrikhCashierFail?.status, "CASHIER_RESOLUTION_FAILED");

		let resolverCalledWhenExplicit = false;
		const shtrikhExplicitNames: string[] = [];
		const shtrikhExplicitRes = await handleShtrihCall(
			"fiscal_sale",
			{
				totalKopecks: 150000,
				taxationSystem: "usn_income",
				vatRate: "vat_none",
				cashierName: "  Петров Сергей  ",
			},
			uuidCtx,
			{
				resolveCashierFullNameFn: async () => {
					resolverCalledWhenExplicit = true;
					return "НЕ ДОЛЖЕН ВЫЗЫВАТЬСЯ";
				},
				printFiscalReceiptFn: async (payload) => {
					shtrikhExplicitNames.push(payload.tag1021_cashierName);
					return {
						success: true,
						status: "printed",
						fnSerial: "9999078900005678",
						fiscalDocumentNumber: "2003",
						fiscalSign: "0987654322",
						ofdVerificationUrl: "https://check.ofd.test/2003",
						receiptIssuedAt: new Date().toISOString(),
					};
				},
			},
		);
		assert.strictEqual(shtrikhExplicitRes?.success, true);
		assert.strictEqual(resolverCalledWhenExplicit, false);
		assert.deepStrictEqual(shtrikhExplicitNames, ["Петров Сергей"]);

		const osnRes = await handleCallLocalMcpTool(
			{
				serverName: "kkt_atol",
				toolName: "print_receipt",
				arguments: {
					totalKopecks: 150000,
					paymentType: "card",
					taxationSystem: "osn",
					vatRate: "vat_20",
					items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }],
				},
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(osnRes.success, true);

		const shtrikhUnconfigured = await handleCallLocalMcpTool(
			{
				serverName: "shtrih_m",
				toolName: "fiscal_sale",
				arguments: { totalKopecks: 150000 },
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(shtrikhUnconfigured.success, false);
		assert.ok(String(shtrikhUnconfigured.error ?? "").includes("TAXATION_SYSTEM_NOT_CONFIGURED"));

		// Negative guards: missing vatRate must NEVER silently fall back to "vat_none"
		let unexpectedPrintCalls = 0;
		const forbidPrint = async () => {
			unexpectedPrintCalls += 1;
			throw new Error("printFiscalReceiptFn must not be called when vatRate is missing");
		};
		const atolUsnNoVat = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150000,
				paymentType: "card",
				taxationSystem: "usn_income",
				items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }],
			},
			DESKTOP_CTX,
			{ printFiscalReceiptFn: forbidPrint },
		);
		assert.strictEqual(atolUsnNoVat?.success, false);
		assert.strictEqual(atolUsnNoVat?.status, "VAT_RATE_NOT_CONFIGURED");

		const atolOsnNoVat = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150000,
				paymentType: "card",
				taxationSystem: "osn",
				items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }],
			},
			DESKTOP_CTX,
			{ printFiscalReceiptFn: forbidPrint },
		);
		assert.strictEqual(atolOsnNoVat?.success, false);
		assert.strictEqual(atolOsnNoVat?.status, "VAT_RATE_NOT_CONFIGURED");

		const shtrikhOsnNoVat = await handleShtrihCall(
			"fiscal_sale",
			{ totalKopecks: 150000, taxationSystem: "osn" },
			DESKTOP_CTX,
			{ printFiscalReceiptFn: forbidPrint },
		);
		assert.strictEqual(shtrikhOsnNoVat?.success, false);
		assert.strictEqual(shtrikhOsnNoVat?.status, "VAT_RATE_NOT_CONFIGURED");
		assert.strictEqual(unexpectedPrintCalls, 0);

		const shtrikhOsnRes = await handleCallLocalMcpTool(
			{
				serverName: "shtrih_m",
				toolName: "fiscal_sale",
				arguments: { totalKopecks: 150000, taxationSystem: "osn", vatRate: "vat_20" },
			},
			DESKTOP_CTX,
		);
		// Explicit OSN + vat_20 passes taxation validation (reaches hardware layer DEVICE_NOT_CONNECTED when no TCP KKT is attached, never TAXATION_SYSTEM_NOT_CONFIGURED).
		const shtrikhStatus = "status" in shtrikhOsnRes ? shtrikhOsnRes.status : undefined;
		assert.notEqual(
			shtrikhStatus,
			"TAXATION_SYSTEM_NOT_CONFIGURED",
			"Explicit OSN + vat_20 must pass SNO validation",
		);
		assert.strictEqual(
			String(shtrikhOsnRes.error ?? "").includes("TAXATION_SYSTEM_NOT_CONFIGURED"),
			false,
		);
		if (!shtrikhOsnRes.success) {
			assert.strictEqual(shtrikhStatus, "DEVICE_NOT_CONNECTED");
		}

		const familyRes = await handleCallLocalMcpTool(
			{
				serverName: "kkt_atol",
				toolName: "print_receipt",
				arguments: { totalKopecks: 150000, paymentType: "family_wallet", taxationSystem: "usn_income", vatRate: "vat_none", items: [{ name: "Услуга", priceKopecks: 150000, quantity: 1 }] },
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(familyRes.success, true);

		const creditRes = await handleCallLocalMcpTool(
			{
				serverName: "kkt_atol",
				toolName: "print_receipt",
				arguments: { totalKopecks: 200000, paymentType: "credit", taxationSystem: "usn_income", vatRate: "vat_none", items: [{ name: "Услуга", priceKopecks: 200000, quantity: 1 }] },
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(creditRes.success, true);

		const tag1217Res = await handleCallLocalMcpTool(
			{
				serverName: "kkt_atol",
				toolName: "print_receipt",
				arguments: { totalKopecks: 100000, paymentType: "insurance", items: [{ name: "Услуга", priceKopecks: 100000, quantity: 1 }] },
			},
			DESKTOP_CTX,
		);
		assert.strictEqual(tag1217Res.success, false);
	});

	test("hwAgentClient and 6 OS tools work against loopback mock agent and deny web_browser", async () => {
		const calls: Array<{ method: string; url: string; token: string | undefined }> = [];
		const server = http.createServer((req, res) => {
			const isOs = (req.url ?? "").startsWith("/api/os/");
			const provided = (isOs ? req.headers["x-dente-os-token"] : req.headers["x-dente-agent-token"]) as string | undefined;
			calls.push({ method: req.method ?? "", url: req.url ?? "", token: provided });
			const expected = isOs ? "unit-os-tok" : "unit-tok";
			if (provided !== expected) {
				res.writeHead(401, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "Unauthorized" }));
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			if (req.url === "/api/os/windows") res.end(JSON.stringify({ ok: true, windows: [{ hwnd: 1, title: "Test" }] }));
			else if (req.url === "/api/os/clipboard") res.end(JSON.stringify({ ok: true, text: "Привет" }));
			else if (req.url === "/api/os/input") res.end(JSON.stringify({ ok: true, typed: true }));
			else if (req.url === "/api/os/ui-tree") res.end(JSON.stringify({ ok: true, nodeCount: 1 }));
			else if (req.url === "/api/os/processes") res.end(JSON.stringify({ ok: true, processes: [{ pid: 444, name: "notepad" }] }));
			else if (req.url === "/api/os/system") res.end(JSON.stringify({ ok: true, hostname: "PC-1" }));
			else if (req.url === "/api/hw/twain/devices") res.end(JSON.stringify({ ok: true, devices: [{ id: "dev-1" }] }));
			else res.end(JSON.stringify({ ok: true }));
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		try {
			process.env.DENTE_HW_AGENT_URL = `http://127.0.0.1:${port}`;
			process.env.DENTE_HW_AGENT_TOKEN = "unit-tok";
			process.env.DENTE_OS_CONTROL_TOKEN = "unit-os-tok";

			// Rejects non-loopback host
			const nonLoop = await requestHwAgent("GET", "/api/os/windows", undefined, {
				configOverride: { baseUrl: "http://8.8.8.8:4190", token: "unit-tok", osControlToken: "unit-os-tok" },
			});
			assert.strictEqual(nonLoop.ok, false);
			if (!nonLoop.ok) assert.strictEqual(nonLoop.code, "DESKTOP_AGENT_INVALID_URL");

			// Web guard rejects all 6 tools
			assert.strictEqual((await handleDesktopWindows({ action: "list" }, WEB_CTX)).success, false);
			assert.strictEqual((await handleDesktopClipboard({ action: "read_text" }, WEB_CTX)).success, false);
			assert.strictEqual((await handleDesktopInput({ action: "press_key", key: "enter" }, WEB_CTX)).success, false);
			assert.strictEqual((await handleDesktopUiTree({ action: "tree" }, WEB_CTX)).success, false);
			assert.strictEqual((await handleDesktopProcesses({ action: "list" }, WEB_CTX)).success, false);
			assert.strictEqual((await handleDesktopSystemStatus({}, WEB_CTX)).success, false);

			// Desktop calls succeed
			assert.strictEqual((await handleDesktopWindows({ action: "list" }, DESKTOP_CTX)).success, true);
			assert.strictEqual((await handleDesktopClipboard({ action: "read_text" }, DESKTOP_CTX)).success, true);
			assert.strictEqual((await handleDesktopInput({ action: "type_text", text: "Привет" }, DESKTOP_CTX)).success, true);
			assert.strictEqual((await handleDesktopUiTree({ action: "tree" }, DESKTOP_CTX)).success, true);
			assert.strictEqual((await handleDesktopProcesses({ action: "list" }, DESKTOP_CTX)).success, true);
			assert.strictEqual((await handleDesktopProcesses({ action: "kill", pid: process.pid }, DESKTOP_CTX)).success, false);
			assert.strictEqual((await handleDesktopSystemStatus({}, DESKTOP_CTX)).success, true);

			const twainRes = await handleCallLocalMcpTool(
				{ serverName: "twain_sensor", toolName: "list_devices", arguments: {} },
				DESKTOP_CTX,
			);
			assert.strictEqual(twainRes.success, true);
			assert.ok(calls.length >= 7);
		} finally {
			await new Promise<void>((r) => server.close(() => r()));
		}
	});

	test("handleCaptureWorkstationScreen sends valid captures dir and tenant dropzone dir to hw-agent", async () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-cap-tool-"));
		const capturesDir = path.join(tmpRoot, "captures");
		const dropzoneDir = path.join(tmpRoot, "dropzone");
		const receivedBodies: Array<Record<string, unknown>> = [];

		const server = http.createServer((req, res) => {
			let raw = "";
			req.on("data", (chunk) => { raw += String(chunk); });
			req.on("end", () => {
				if (req.headers["x-dente-os-token"] !== "cap-os-tok") {
					res.writeHead(401, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
					return;
				}
				const parsed: unknown = JSON.parse(raw || "{}");
				if (typeof parsed === "object" && parsed !== null) {
					receivedBodies.push(parsed as Record<string, unknown>);
				}
				const outDir =
					typeof parsed === "object" && parsed !== null && "outputDir" in parsed && typeof parsed.outputDir === "string"
						? parsed.outputDir
						: capturesDir;
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						ok: true,
						savedPath: path.join(outDir, "screen_ok.png"),
						width: 1440,
						height: 900,
						sizeBytes: 128,
						sha256: "a".repeat(64),
					}),
				);
			});
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		const prevCap = process.env.DENTE_CAPTURES_DIR;
		const prevDrop = process.env.DENTAL_DROPZONE_PATH;
		process.env.DENTE_CAPTURES_DIR = capturesDir;
		process.env.DENTAL_DROPZONE_PATH = dropzoneDir;
		process.env.DENTE_HW_AGENT_URL = `http://127.0.0.1:${port}`;
		process.env.DENTE_HW_AGENT_TOKEN = "cap-tok";
		process.env.DENTE_OS_CONTROL_TOKEN = "cap-os-tok";

		try {
			const defaultRes = await handleCaptureWorkstationScreen(
				{ diagnosticReason: "Проверка захвата окна визиографа", targetScreenIndex: 0 },
				DESKTOP_CTX,
			);
			assert.strictEqual(defaultRes.success, true);
			assert.strictEqual(receivedBodies[0]?.outputDir, capturesDir);

			const dropRes = await handleCaptureWorkstationScreen(
				{
					diagnosticReason: "Сохранение снимка в папку пациента",
					targetScreenIndex: 0,
					saveToPatientDropzone: true,
				},
				DESKTOP_CTX,
			);
			assert.strictEqual(dropRes.success, true);
			assert.strictEqual(
				receivedBodies[1]?.outputDir,
				path.join(dropzoneDir, DESKTOP_CTX.organizationId, DESKTOP_CTX.patientId ?? ""),
			);
		} finally {
			await new Promise<void>((r) => server.close(() => r()));
			if (prevCap === undefined) delete process.env.DENTE_CAPTURES_DIR;
			else process.env.DENTE_CAPTURES_DIR = prevCap;
			if (prevDrop === undefined) delete process.env.DENTAL_DROPZONE_PATH;
			else process.env.DENTAL_DROPZONE_PATH = prevDrop;
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});
