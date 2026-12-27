/**
 * apps/web/src/tests/sberbankTerminal.test.ts
 *
 * Integration & Unit Test Suite for POS Terminal Bridge (`127.0.0.1:4190`),
 * real `electron/src/denteHwAgentServer.cjs` + `electron/src/posTerminalBridge.cjs`
 * contract, CP866 bank slips, and idempotent settlement / org isolation.
 *
 * Protocol fixture reference (WebTruth, no mirror mocks of invented `/api/sberpos/*`):
 * - Sberbank `sb_pilot.exe` CP866 `e`/`p` 11-line output (`0,Успешно`, op `1` sale,
 *   `3` refund, `7` settlement, `8` void): documented on `rkeeper.ru`, `artix.su`,
 *   `banki.ru` (see also `electron/src/posTerminalBridge.cjs`).
 * - INPAS DualConnector 2.x: `[ЗАКРЫТАЯ СПЕКА]` (fail-closed when unconfigured).
 * - T-Bank SmartPOS: no public local HTTP protocol (fail-closed `501`).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	kopecksToSberAmount,
	getPilotNtCommandCode,
	buildPilotNtCommandPacket,
	buildDualConnectorCommand,
	buildSmartPosPacket,
	detectCardSystem,
	formatSberBankSlip,
	formatSberSettlementSlip,
	isValidRrn,
	isValidAuthCode,
	generateSberPayQrPayload,
	type SberPosTerminalConfig,
	type SberPosTransactionRequest,
	type SberSettlementTotals,
} from "@dental/shared";
import {
	clearInMemoryStorageCache,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import {
	DEFAULT_HW_AGENT_PORT,
	DEFAULT_SBER_TERMINAL_CONFIG,
	SberbankTerminalService,
	TerminalConnectionError,
	type SberPosClientConfig,
} from "../services/hardware/sberbankTerminal.js";
import { PosTerminalBridge } from "../services/hardware/posTerminalBridge.js";
import { hardwarePrinter } from "../services/hardware/HardwarePrinter.js";

const require = createRequire(import.meta.url);

interface HwAgentServerHandle {
	readonly port: number;
	readonly baseUrl: string;
	readonly pairingToken: string;
	close(): Promise<void>;
}

interface PosExecResult {
	readonly approved: boolean;
	readonly hostCode: string;
	readonly humanMessage: string;
	readonly rrn?: string;
	readonly authCode?: string;
	readonly cardMask?: string;
	readonly slipText?: string;
}

interface PosProbeResult {
	readonly ok: boolean;
	readonly online: boolean;
	readonly status: string;
	readonly driver: string;
	readonly hostCode: string;
	readonly humanMessage: string;
}

interface ElectronPosBridgeModule {
	encodeCp866Buffer(text: string): Buffer;
	executeSbPilotCommand(
		command: Record<string, unknown>,
		config?: Record<string, unknown>,
		deps?: Record<string, unknown>,
	): Promise<PosExecResult>;
	executeInpasDcServiceCommand(
		command: Record<string, unknown>,
		config?: Record<string, unknown>,
	): Promise<PosExecResult>;
	executePosTerminalCommand(
		command: Record<string, unknown>,
		config?: Record<string, unknown>,
		deps?: Record<string, unknown>,
	): Promise<PosExecResult>;
	probePosTerminalAvailability(
		config?: Record<string, unknown>,
		deps?: Record<string, unknown>,
	): Promise<PosProbeResult>;
}

interface ElectronHwAgentModule {
	startDenteHwAgentServer(options: {
		port?: number;
		pairingToken?: string;
		posBridge?: {
			executePosTerminalCommand(
				command: Record<string, unknown>,
				config?: Record<string, unknown>,
			): Promise<PosExecResult>;
			probePosTerminalAvailability(
				config?: Record<string, unknown>,
			): Promise<PosProbeResult>;
		};
	}): Promise<HwAgentServerHandle>;
}

const hwAgentMod = require("../../../../electron/src/denteHwAgentServer.cjs") as ElectronHwAgentModule;
const posBridgeMod = require("../../../../electron/src/posTerminalBridge.cjs") as ElectronPosBridgeModule;

const TEST_CONFIG: SberPosTerminalConfig = {
	terminalId: "19827340",
	merchantId: "981273948192031",
	hostIp: "127.0.0.1",
	hostPort: DEFAULT_HW_AGENT_PORT,
	protocol: "pilot_nt",
	hardwareModel: "sber_smartpos",
	timeoutMs: 30000,
	retryCount: 2,
	clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
	clinicAddress: "г. Москва, Ломоносовский пр-т, 24",
	clinicInn: "7701234567",
};

interface TestAgentFixture {
	readonly agent: HwAgentServerHandle;
	readonly token: string;
	readonly tmpDir: string;
	readonly fakeExePath: string;
	readonly capturedArgs: string[][];
	setExecBehavior(behavior: "approve" | "decline" | "slow_approve"): void;
	cleanup(): Promise<void>;
}

async function createRealHwAgentFixture(options?: {
	createExeFile?: boolean;
}): Promise<TestAgentFixture> {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-sberpos-real-"));
	const fakeExePath = path.join(tmpDir, "sb_pilot.exe");
	if (options?.createExeFile !== false) {
		fs.writeFileSync(fakeExePath, "stub-exe");
	}
	const token = crypto.randomBytes(24).toString("hex");
	const capturedArgs: string[][] = [];
	let mode: "approve" | "decline" | "slow_approve" = "approve";

	// Only the physical OS executable spawn (`sb_pilot.exe`) is stubbed;
	// HTTP server, CORS, token check, routing, CP866 parser, and JSON contract are 100% real.
	const realDeps = {
		execFileAsyncFn: async (_exe: string, args: string[], opts: { cwd: string }) => {
			capturedArgs.push(args);
			if (mode === "slow_approve") {
				await new Promise((resolve) => setTimeout(resolve, 400));
			}
			if (mode === "decline") {
				fs.writeFileSync(
					path.join(opts.cwd, "e"),
					posBridgeMod.encodeCp866Buffer("01,Недостаточно средств"),
				);
				return;
			}
			const eLines = [
				"0,Успешно",
				"2200********4819",
				"10/29",
				"AB1234",
				"00042",
				"MIR",
				"1",
				"19827340",
				"20261226210000",
				"123456789012",
				"HASH99",
			].join("\r\n");
			const pLines = "ЧЕК СБЕРБАНК\nОДОБРЕНО\nИТОГ 1500.00 РУБ";
			fs.writeFileSync(
				path.join(opts.cwd, "e"),
				posBridgeMod.encodeCp866Buffer(eLines),
			);
			fs.writeFileSync(
				path.join(opts.cwd, "p"),
				posBridgeMod.encodeCp866Buffer(pLines),
			);
		},
	};

	const agent = await hwAgentMod.startDenteHwAgentServer({
		port: 0,
		pairingToken: token,
		posBridge: {
			executePosTerminalCommand: (command, config) =>
				posBridgeMod.executePosTerminalCommand(command, config, realDeps),
			probePosTerminalAvailability: (config) =>
				posBridgeMod.probePosTerminalAvailability(config),
		},
	});

	return {
		agent,
		token,
		tmpDir,
		fakeExePath,
		capturedArgs,
		setExecBehavior(nextMode) {
			mode = nextMode;
		},
		async cleanup() {
			await agent.close();
			fs.rmSync(tmpDir, { recursive: true, force: true });
		},
	};
}

function makeClientConfig(
	fixture: TestAgentFixture,
	overrides?: Partial<SberPosClientConfig>,
): SberPosClientConfig {
	return {
		...TEST_CONFIG,
		hostIp: "127.0.0.1",
		hostPort: fixture.agent.port,
		sbPilotPath: fixture.fakeExePath,
		workDir: fixture.tmpDir,
		...overrides,
	};
}

function createFetchRouter(
	origFetch: typeof fetch,
	agentPort: number,
	crmHandler: (
		url: string,
		init: RequestInit | undefined,
	) => Response | Promise<Response>,
): typeof fetch {
	const agentPrefix = `http://127.0.0.1:${agentPort}/`;
	return async (input, init) => {
		const url = String(input);
		if (url.startsWith(agentPrefix)) {
			return origFetch(input, init);
		}
		return crmHandler(url, init);
	};
}

describe("Sberbank POS Terminal & SberPay Math & Protocols", () => {
	it("should enforce exact default port 4190 and zero phantom terminal/merchant IDs", () => {
		assert.equal(DEFAULT_SBER_TERMINAL_CONFIG.hostPort, 4190);
		assert.equal(DEFAULT_SBER_TERMINAL_CONFIG.terminalId, "");
		assert.equal(DEFAULT_SBER_TERMINAL_CONFIG.merchantId, "");
	});

	it("should enforce exact positive integer amount in kopecks (zero double manual entry)", () => {
		assert.equal(kopecksToSberAmount(150000), 150000);
		assert.equal(kopecksToSberAmount(1), 1);
		assert.equal(kopecksToSberAmount(4999.4), 4999);
		assert.equal(kopecksToSberAmount(4999.6), 5000);

		assert.throws(() => kopecksToSberAmount(0), /положительным целым числом/);
		assert.throws(() => kopecksToSberAmount(-500), /положительным целым числом/);
		assert.throws(() => kopecksToSberAmount(Number.NaN), /положительным целым числом/);
	});

	it("should correctly map Pilot-NT operation command codes", () => {
		assert.equal(getPilotNtCommandCode("sale"), 1);
		assert.equal(getPilotNtCommandCode("refund"), 3);
		assert.equal(getPilotNtCommandCode("void"), 4);
		assert.equal(getPilotNtCommandCode("settlement"), 7);
		assert.equal(getPilotNtCommandCode("sberpay_qr"), 11);
		assert.equal(getPilotNtCommandCode("biometry_facepay"), 13);
		assert.equal(getPilotNtCommandCode("reconciliation_rrn"), 9);
	});

	it("should construct valid Pilot-NT ASCII packet", () => {
		const req: SberPosTransactionRequest = {
			operation: "sale",
			amountKop: 245000,
			orderId: "ORDER-7712",
			originalRrn: "123456789012",
			originalAuthCode: "AB1234",
		};
		const packet = buildPilotNtCommandPacket(TEST_CONFIG, req);
		assert.equal(
			packet,
			"1,245000,123456789012,AB1234,643,ORDER-7712,19827340,981273948192031",
		);
	});

	it("should construct valid DualConnector JSON structure", () => {
		const req: SberPosTransactionRequest = {
			operation: "sberpay_qr",
			amountKop: 120000,
			orderId: "QR-9901",
		};
		const command = buildDualConnectorCommand(TEST_CONFIG, req);
		assert.equal(command.action, "sberpay_qr");
		assert.equal(command.amount, 120000);
		assert.equal(command.terminalId, "19827340");
		assert.equal(command.merchantId, "981273948192031");
	});

	it("should construct valid SmartPOS REST payload", () => {
		const req: SberPosTransactionRequest = {
			operation: "biometry_facepay",
			amountKop: 890000,
			orderId: "FACE-101",
			patientName: "Иванов И.И.",
		};
		const packet = buildSmartPosPacket(TEST_CONFIG, req) as {
			protocolVersion: string;
			transaction: { type: string; amountKopecks: number; orderId: string };
		};
		assert.equal(packet.protocolVersion, "2.1");
		assert.equal(packet.transaction.type, "biometry_facepay");
		assert.equal(packet.transaction.amountKopecks, 890000);
		assert.equal(packet.transaction.orderId, "FACE-101");
	});

	it("should accurately detect card payment systems and issuers", () => {
		assert.equal(detectCardSystem("2200123456781234", ""), "МИР");
		assert.equal(detectCardSystem("2204999988887777", ""), "МИР");
		assert.equal(detectCardSystem("4111222233334444", ""), "Visa");
		assert.equal(detectCardSystem("5536912345678901", ""), "MasterCard");
		assert.equal(detectCardSystem("6212345678901234", ""), "UnionPay");
		assert.equal(detectCardSystem("SBER_PAY_TOKEN", "SBERPAY_EMV"), "SberPay");
	});

	it("should validate RRN (12 chars) and AuthCode (6 chars)", () => {
		assert.equal(isValidRrn("123456789012"), true);
		assert.equal(isValidRrn("A2345678901Z"), true);
		assert.equal(isValidRrn("12345"), false);
		assert.equal(isValidRrn("1234567890123"), false);

		assert.equal(isValidAuthCode("123456"), true);
		assert.equal(isValidAuthCode("AB1234"), true);
		assert.equal(isValidAuthCode("12345"), false);
	});

	it("should generate standard SberPay / SBP QR URI", () => {
		const qrUri = generateSberPayQrPayload("ORD-554", 350000, TEST_CONFIG.merchantId);
		assert.ok(qrUri.startsWith("https://qr.sberbank.ru/sbp/pay?"));
		assert.ok(qrUri.includes("sum=3500.00"));
		assert.ok(qrUri.includes("order=ORD-554"));
		assert.ok(qrUri.includes("mcc=8021"));
	});
});

describe("Sberbank Thermal Bank Slip ESC/POS Generation & Printing", () => {
	it("should format monospace customer and merchant bank slips", () => {
		const slip = formatSberBankSlip(TEST_CONFIG, {
			isCustomerCopy: true,
			operation: "sale",
			amountKop: 1540000,
			rrn: "981273948192",
			authCode: "481920",
			cardHash: "2200********4819",
			cardIssuer: "МИР",
			aid: "A0000006581010",
			tvr: "0000008000",
			dateTime: "01.09.2026 14:30:00",
			responseCode: "00",
			orderId: "POS-1234",
		});

		assert.ok(slip.includes("ООО «ДЕНТЕ СТОМАТОЛОГИЯ»"));
		assert.ok(slip.includes("15400.00 РУБ."));
		assert.ok(slip.includes("ТЕРМИНАЛ (TID): 19827340"));
		assert.ok(slip.includes("НОМЕР RRN:         981273948192"));
		assert.ok(slip.includes("КОД АВТОР. (AUTH): 481920"));
		assert.ok(slip.includes("ЧЕК КЛИЕНТА"));
		assert.ok(slip.includes("ОДОБРЕНО / SUCCESS"));
	});

	it("should format banking settlement (Z-Report) summary slip", () => {
		const totals: SberSettlementTotals = {
			batchNumber: 42,
			dateTime: "01.09.2026 21:00:00",
			saleCount: 10,
			saleTotalKop: 25000000,
			refundCount: 1,
			refundTotalKop: 500000,
			voidCount: 0,
			voidTotalKop: 0,
			sberpayQrCount: 4,
			sberpayQrTotalKop: 8000000,
			biometryCount: 2,
			biometryTotalKop: 4000000,
			netTotalKop: 24500000,
		};

		const zSlip = formatSberSettlementSlip(TEST_CONFIG, totals);
		assert.ok(zSlip.includes("СВЕРКА ИТОГОВ (Z-ОТЧЕТ)"));
		assert.ok(zSlip.includes("СМЕНА (BATCH):  №0042"));
		assert.ok(zSlip.includes("245000.00 Р"));
		assert.ok(zSlip.includes("ИТОГИ СОВПАЛИ С ПРОЦЕССИНГОМ ПАО СБЕРБАНК"));
	});

	it("should build valid CP866 ESC/POS binary command buffer", () => {
		const slipText = "ЧЕК КЛИЕНТА\nСУММА: 1000.00 РУБ.";
		const buffer = hardwarePrinter.buildEscPosBankSlip(slipText);

		assert.ok(buffer instanceof Uint8Array);
		assert.ok(buffer.length > 20);
		assert.equal(buffer[0], 0x1b);
		assert.equal(buffer[1], 0x40);
		assert.equal(buffer[2], 0x1b);
		assert.equal(buffer[3], 0x74);
		assert.equal(buffer[4], 0x11);
	});

	it("should generate printable HTML for browser thermal printers without inline scripts", () => {
		const slipText = "ТЕСТОВЫЙ БАНКОВСКИЙ СЛИП";
		const html = hardwarePrinter.generatePrintableBankSlipHtml(slipText);

		assert.ok(html.includes("<!DOCTYPE html>"));
		assert.ok(html.includes("Банковский слип"));
		assert.ok(html.includes("ТЕСТОВЫЙ БАНКОВСКИЙ СЛИП"));
		assert.equal(html.includes("<script"), false);
		assert.equal(html.includes("window.print()"), false);
	});
});

describe("Real Loopback denteHwAgentServer (127.0.0.1:4190) Contract & Security", () => {
	it("should enforce 401 without/wrong X-Dente-Agent-Token, 403 on evil Origin, and allow preflight for trusted origin", async () => {
		const fixture = await createRealHwAgentFixture();
		try {
			for (const route of ["/api/hw/pos", "/api/hw/pos/ping", "/api/hw/pos/cancel"]) {
				const noTok = await fetch(`${fixture.agent.baseUrl}${route}`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({}),
				});
				assert.equal(noTok.status, 401, `Expected 401 without token on ${route}`);

				const wrongTok = await fetch(`${fixture.agent.baseUrl}${route}`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-Dente-Agent-Token": "wrong-token-value",
					},
					body: JSON.stringify({}),
				});
				assert.equal(wrongTok.status, 401, `Expected 401 with wrong token on ${route}`);
			}

			const evilOrigin = await fetch(`${fixture.agent.baseUrl}/api/hw/pos`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "https://evil.example.com",
					"X-Dente-Agent-Token": fixture.token,
				},
				body: JSON.stringify({ command: { operation: "sale", amountKopecks: 1000 } }),
			});
			assert.equal(evilOrigin.status, 403);
			assert.equal(evilOrigin.headers.get("access-control-allow-origin"), null);
			assert.equal(evilOrigin.headers.get("access-control-allow-private-network"), null);

			const preflight = await fetch(`${fixture.agent.baseUrl}/api/hw/pos`, {
				method: "OPTIONS",
				headers: {
					Origin: "https://app.dentecrm.ru",
					"Access-Control-Request-Method": "POST",
					"Access-Control-Request-Headers": "content-type, x-dente-agent-token",
					"Access-Control-Request-Private-Network": "true",
				},
			});
			assert.equal(preflight.status, 204);
			assert.equal(
				preflight.headers.get("access-control-allow-origin"),
				"https://app.dentecrm.ru",
			);
			assert.match(
				preflight.headers.get("access-control-allow-headers") ?? "",
				/X-Dente-Agent-Token/i,
			);

			const cancelRes = await fetch(`${fixture.agent.baseUrl}/api/hw/pos/cancel`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Dente-Agent-Token": fixture.token,
				},
				body: JSON.stringify({ activeTransactionId: "POS-1" }),
			});
			assert.equal(cancelRes.status, 501);
			const cancelJson = (await cancelRes.json()) as {
				ok: boolean;
				cancelled: boolean;
				hostCode: string;
			};
			assert.equal(cancelJson.ok, false);
			assert.equal(cancelJson.cancelled, false);
			assert.equal(cancelJson.hostCode, "POS_CANCEL_NOT_SUPPORTED");
		} finally {
			await fixture.cleanup();
		}
	});

	it("should reject unsupported operations and unknown drivers instead of falling back to sale op 1", async () => {
		const unsupportedSbPilot = await posBridgeMod.executeSbPilotCommand({
			operation: "cancel",
			amountKopecks: 150000,
		});
		assert.equal(unsupportedSbPilot.approved, false);
		assert.equal(unsupportedSbPilot.hostCode, "UNSUPPORTED_OPERATION");

		const invalidAmount = await posBridgeMod.executeSbPilotCommand({
			operation: "sale",
			amountKopecks: 1500.5,
		});
		assert.equal(invalidAmount.approved, false);
		assert.equal(invalidAmount.hostCode, "INVALID_COMMAND");

		const unsupportedInpas = await posBridgeMod.executeInpasDcServiceCommand({
			operation: "sberpay_qr",
			amountKopecks: 150000,
		});
		assert.equal(unsupportedInpas.approved, false);
		assert.equal(unsupportedInpas.hostCode, "UNSUPPORTED_OPERATION");

		const unknownDriver = await posBridgeMod.executePosTerminalCommand(
			{ operation: "sale", amountKopecks: 10000 },
			{ driver: "nonexistent_driver" },
		);
		assert.equal(unknownDriver.approved, false);
		assert.equal(unknownDriver.hostCode, "POS_DRIVER_NOT_SUPPORTED");
	});

	it("should fail closed on missing driver binary (503 driver_unavailable) and unsupported T-Bank SmartPOS (501)", async () => {
		const fixture = await createRealHwAgentFixture({ createExeFile: false });
		try {
			const bridge = new PosTerminalBridge();
			const service = bridge.getTerminalService();
			service.setConfig(makeClientConfig(fixture), "org-probe-test");

			const noTokenPing = await bridge.pingTerminal(makeClientConfig(fixture), {
				organizationId: "org-probe-test",
			});
			assert.equal(noTokenPing.online, false);
			assert.equal(noTokenPing.status, "token_missing");

			const missingDriverPing = await bridge.pingTerminal(makeClientConfig(fixture), {
				organizationId: "org-probe-test",
				agentToken: fixture.token,
			});
			assert.equal(missingDriverPing.online, false);
			assert.equal(missingDriverPing.status, "driver_unavailable");
			assert.equal(missingDriverPing.hostCode, "EXEC_NOT_FOUND");

			const tbankPing = await bridge.pingTerminal(
				makeClientConfig(fixture, { protocol: "smartpos", driver: "tbank_smartpos" }),
				{
					organizationId: "org-probe-test",
					agentToken: fixture.token,
				},
			);
			assert.equal(tbankPing.online, false);
			assert.equal(tbankPing.status, "not_configured");
			assert.equal(tbankPing.hostCode, "POS_DRIVER_NOT_SUPPORTED");

			const inpasPing = await bridge.pingTerminal(
				makeClientConfig(fixture, {
					protocol: "dual_connector",
					driver: "inpas_dcservice",
				}),
				{
					organizationId: "org-probe-test",
					agentToken: fixture.token,
				},
			);
			assert.equal(inpasPing.online, false);
			assert.equal(inpasPing.status, "not_configured");
			assert.equal(inpasPing.hostCode, "POS_DRIVER_NOT_SUPPORTED");

			service.clearOrgRuntimeState("org-probe-test");
		} finally {
			await fixture.cleanup();
		}
	});

	it("should report ping ready when sb_pilot.exe exists and execute real sale -> settle with exact integer amountKopecks", async () => {
		const fixture = await createRealHwAgentFixture({ createExeFile: true });
		const origFetch = globalThis.fetch;
		const calls: Array<{
			url: string;
			body: Record<string, unknown>;
			idem: string | null;
		}> = [];
		const serverOrderId = "POS-SERVER-777";
		globalThis.fetch = createFetchRouter(origFetch, fixture.agent.port, async (url, init) => {
			const headers = new Headers(init?.headers);
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			calls.push({
				url,
				body: JSON.parse(rawBody) as Record<string, unknown>,
				idem: headers.get("idempotency-key"),
			});
			if (url.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(
					JSON.stringify({ success: true, orderId: serverOrderId, status: "WAITING_FOR_CARD" }),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/payments/sberbank/pos/transaction")) {
				return new Response(JSON.stringify({ success: true, responseCode: "00" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		try {
			const service = new SberbankTerminalService(makeClientConfig(fixture));
			service.setAgentToken(fixture.token);
			const bridge = new PosTerminalBridge();
			const ping = await bridge.pingTerminal(makeClientConfig(fixture), {
				agentToken: fixture.token,
			});
			assert.equal(ping.online, true);
			assert.equal(ping.status, "ready");
			assert.equal(ping.driver, "sb_pilot");

			const res = await service.executeSale({
				amountKopecks: 150000,
				patientId: "00000000-0000-4000-8000-000000000101",
				autoPrintSlip: false,
			});
			assert.equal(res.success, true);
			assert.equal(res.rrn, "123456789012");
			assert.equal(res.authCode, "AB1234");
			assert.equal(res.cardHash, "2200********4819");
			assert.equal(res.cardIssuer, "МИР");
			assert.equal(res.amountKop, 150000);
			assert.equal(res.aid, "", "Must not fabricate EMV AID when sb_pilot does not provide it");
			assert.equal(res.tvr, "", "Must not fabricate EMV TVR when sb_pilot does not provide it");
			assert.match(res.customerSlip, /ИТОГ 1500\.00 РУБ/);
			assert.deepEqual(fixture.capturedArgs[0], ["1", "150000"]);
			assert.equal(service.getStatus(), "success");

			const txCall = calls.find((c) =>
				c.url.includes("/api/payments/sberbank/pos/transaction"),
			);
			assert.ok(txCall);
			assert.equal(txCall.body.orderId, serverOrderId);
			assert.equal(txCall.body.originalRrn, "123456789012");
			assert.equal(txCall.body.originalAuthCode, "AB1234");
			assert.equal(txCall.body.amountKopecks, 150000);
			assert.ok(txCall.idem && txCall.idem.length === 36);
		} finally {
			globalThis.fetch = origFetch;
			await fixture.cleanup();
		}
	});

	it("should NOT settle when bank declines via real sb_pilot CP866 result file", async () => {
		const fixture = await createRealHwAgentFixture({ createExeFile: true });
		fixture.setExecBehavior("decline");
		const origFetch = globalThis.fetch;
		let settleCalled = false;
		globalThis.fetch = createFetchRouter(origFetch, fixture.agent.port, async (url) => {
			if (url.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(
					JSON.stringify({ success: true, orderId: "POS-DECLINE-1" }),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/payments/sberbank/pos/transaction")) {
				settleCalled = true;
				return new Response(JSON.stringify({ success: true }), { status: 200 });
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});
		try {
			const service = new SberbankTerminalService(makeClientConfig(fixture));
			service.setAgentToken(fixture.token);
			const res = await service.executeSale({
				amountKopecks: 150000,
				patientId: "00000000-0000-4000-8000-000000000105",
				autoPrintSlip: false,
			});
			assert.equal(res.success, false);
			assert.equal(res.responseCode, "01");
			assert.equal(res.rrn, "");
			assert.equal(settleCalled, false);
			assert.equal(service.getStatus(), "card_declined");
		} finally {
			globalThis.fetch = origFetch;
			await fixture.cleanup();
		}
	});

	it("should abort in-flight request on cancelCurrentOperation and NOT fake success on settlement 503", async () => {
		const fixture = await createRealHwAgentFixture({ createExeFile: true });
		const origFetch = globalThis.fetch;
		const seenSettlementKeys: string[] = [];
		let failSettlement = true;
		globalThis.fetch = createFetchRouter(origFetch, fixture.agent.port, async (url, init) => {
			if (url.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(
					JSON.stringify({ success: true, orderId: "POS-FAIL-888", status: "WAITING_FOR_CARD" }),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/payments/sberbank/pos/transaction")) {
				const headers = new Headers(init?.headers);
				seenSettlementKeys.push(headers.get("idempotency-key") ?? "");
				if (failSettlement) {
					return new Response(
						JSON.stringify({ error: "ServerDown", message: "База недоступна" }),
						{ status: 503, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(JSON.stringify({ success: true, responseCode: "00" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		try {
			const service = new SberbankTerminalService(makeClientConfig(fixture));
			service.setAgentToken(fixture.token);

			await assert.rejects(
				() =>
					service.executeSale({
						amountKopecks: 200000,
						patientId: "00000000-0000-4000-8000-000000000102",
						autoPrintSlip: false,
					}),
				(err: unknown) =>
					err instanceof TerminalConnectionError &&
					err.code === "TERMINAL_SETTLEMENT_FAILED" &&
					err.message.includes("123456789012"),
			);
			assert.equal(service.getStatus(), "communication_error");
			failSettlement = false;
			const retryRes = await service.retryPendingSettlement();
			assert.equal(retryRes.ok, true);
			assert.equal(seenSettlementKeys.length, 2);
			assert.equal(seenSettlementKeys[1], seenSettlementKeys[0]);

			fixture.setExecBehavior("slow_approve");
			const inFlight = service.executeSale({
				amountKopecks: 120000,
				patientId: "00000000-0000-4000-8000-000000000103",
				autoPrintSlip: false,
			});
			await new Promise((resolve) => setTimeout(resolve, 60));
			service.cancelCurrentOperation();
			await assert.rejects(
				() => inFlight,
				(err: unknown) =>
					err instanceof TerminalConnectionError && err.code === "TERMINAL_CANCELLED",
			);
			assert.equal(service.getStatus(), "user_cancelled");
		} finally {
			globalThis.fetch = origFetch;
			await fixture.cleanup();
		}
	});
});

describe("Sberbank Terminal Service State Machine, Native IPC & Org Isolation", () => {
	it("should subscribe to status updates and maintain current state", () => {
		const service = new SberbankTerminalService(TEST_CONFIG);
		const observedStatuses: string[] = [];
		const unsub = service.subscribeStatus((status) => {
			observedStatuses.push(status);
		});
		assert.equal(service.getStatus(), "ready");
		assert.ok(observedStatuses.includes("ready"));
		unsub();
	});

	it("should reject invalid refund parameters lacking 12-digit RRN", async () => {
		const service = new SberbankTerminalService(TEST_CONFIG);
		await assert.rejects(
			() =>
				service.executeRefund({
					amountKopecks: 10000,
					patientId: "pat-1",
					originalRrn: "INVALID_RRN",
					originalAuthCode: "123456",
				}),
			/Некорректный номер RRN/,
		);
	});

	it("should fail closed without agentToken and throw TERMINAL_UNREACHABLE on unreachable port", async () => {
		const noTokenService = new SberbankTerminalService({
			...TEST_CONFIG,
			hostIp: "127.0.0.1",
			hostPort: 59999,
			timeoutMs: 300,
		});
		await assert.rejects(
			() =>
				noTokenService.executeSale({
					amountKopecks: 50000,
					patientId: "pat-no-token",
				}),
			(err: unknown) =>
				err instanceof TerminalConnectionError &&
				err.code === "TERMINAL_AGENT_TOKEN_MISSING",
		);

		noTokenService.setAgentToken("tok-unreachable-test");
		await assert.rejects(
			() =>
				noTokenService.executeSale({
					amountKopecks: 50000,
					patientId: "pat-unreachable",
				}),
			(err: unknown) =>
				err instanceof TerminalConnectionError && err.code === "TERMINAL_UNREACHABLE",
		);
	});

	it("should reject sberpay_qr on CLI terminal and sberpay_direct_api without calling sb_pilot", async () => {
		const service = new SberbankTerminalService(TEST_CONFIG);
		service.setAgentToken("tok-op-guard");
		await assert.rejects(
			() =>
				service.executeSberPayQr({
					amountKopecks: 50000,
					patientId: "pat-qr",
					autoPrintSlip: false,
				}),
			(err: unknown) =>
				err instanceof TerminalConnectionError && err.code === "UNSUPPORTED_OPERATION",
		);

		const cloudService = new SberbankTerminalService({
			...TEST_CONFIG,
			protocol: "sberpay_direct_api",
		});
		cloudService.setAgentToken("tok-op-guard");
		await assert.rejects(
			() =>
				cloudService.executeSale({
					amountKopecks: 50000,
					patientId: "pat-cloud",
					autoPrintSlip: false,
				}),
			(err: unknown) =>
				err instanceof TerminalConnectionError &&
				err.code === "POS_DRIVER_NOT_SUPPORTED",
		);
	});

	it("should use window.denteDesktopNative.executePosTerminal when running inside Electron without agentToken", async () => {
		const origFetch = globalThis.fetch;
		const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		let ipcCalled = false;
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				denteDesktopNative: {
					isDesktop: true,
					executePosTerminal: async () => {
						ipcCalled = true;
						return {
							approved: true,
							hostCode: "0",
							rrn: "555666777888",
							authCode: "ELN123",
							cardMask: "2200********9999",
							humanMessage: "Одобрено",
						};
					},
				},
			},
		});
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(JSON.stringify({ success: true, orderId: "POS-IPC-1" }), {
					status: 201,
					headers: { "content-type": "application/json" },
				});
			}
			if (url.includes("/api/payments/sberbank/pos/transaction")) {
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		};
		try {
			const service = new SberbankTerminalService(TEST_CONFIG);
			const res = await service.executeSale({
				amountKopecks: 75000,
				patientId: "00000000-0000-4000-8000-000000000110",
				autoPrintSlip: false,
			});
			assert.equal(ipcCalled, true);
			assert.equal(res.success, true);
			assert.equal(res.rrn, "555666777888");
		} finally {
			globalThis.fetch = origFetch;
			if (prevWindow) {
				Object.defineProperty(globalThis, "window", prevWindow);
			} else {
				delete (globalThis as { window?: unknown }).window;
			}
		}
	});

	it("should return success: false and communication_error on reconcileByRrn when server fails", async () => {
		const service = new SberbankTerminalService(TEST_CONFIG);
		const res = await service.reconcileByRrn("123456789012", "ORDER-TEST");
		assert.equal(res.success, false);
		assert.equal(res.status, "communication_error");
		assert.equal(res.rrn, "123456789012");
		assert.ok(res.responseMessageRu.length > 0);
	});

	it("should query POS status and void POS order with honest error propagation", async () => {
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = String(input);
			if (url.includes("/api/payments/sberbank/pos/status/POS-ST-1")) {
				return new Response(
					JSON.stringify({
						success: true,
						orderId: "POS-ST-1",
						status: "SETTLED",
						amountKopecks: 350000,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/payments/sberbank/pos/void") && init?.method === "POST") {
				return new Response(
					JSON.stringify({
						success: true,
						orderId: "POS-ST-1",
						status: "REVERSED",
						message: "Операция отменена.",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ message: "Не найдено" }), {
				status: 404,
				headers: { "content-type": "application/json" },
			});
		};
		try {
			const service = new SberbankTerminalService(TEST_CONFIG);
			const st = await service.fetchPosOrderStatus("POS-ST-1");
			assert.equal(st.status, "SETTLED");
			assert.equal(st.amountKopecks, 350000);

			const voided = await service.voidPosOrder({
				orderId: "POS-ST-1",
				reason: "Ошибка суммы",
			});
			assert.equal(voided.status, "REVERSED");

			await assert.rejects(() => service.fetchPosOrderStatus("MISSING"), /Не найдено/);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("should isolate pending settlement, agentToken, and org config strictly by organizationId", async () => {
		const fixture = await createRealHwAgentFixture({ createExeFile: true });
		const origFetch = globalThis.fetch;
		const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const store = new Map<string, string>();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => {
					store.set(k, v);
				},
				removeItem: (k: string) => {
					store.delete(k);
				},
			},
		});
		let shouldFail = true;
		globalThis.fetch = createFetchRouter(origFetch, fixture.agent.port, async (url) => {
			if (url.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(
					JSON.stringify({ success: true, orderId: "POS-ORG-A-1", status: "WAITING_FOR_CARD" }),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/payments/sberbank/pos/transaction")) {
				if (shouldFail) {
					return new Response(JSON.stringify({ message: "Сеть недоступна" }), {
						status: 503,
						headers: { "content-type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		try {
			const service = new SberbankTerminalService({
				...DEFAULT_SBER_TERMINAL_CONFIG,
				hostPort: fixture.agent.port,
			});
			clearInMemoryStorageCache();
			safeLocalStorageSetItem("dente_organization_id", "org-clinic-a");
			service.setConfig(makeClientConfig(fixture, { terminalId: "TID-CLINIC-A" }));
			service.setAgentToken(fixture.token);

			await assert.rejects(() =>
				service.executeSale({
					amountKopecks: 99000,
					patientId: "00000000-0000-4000-8000-000000000109",
					autoPrintSlip: false,
				}),
			);
			assert.equal(
				service.getPendingSettlement("org-clinic-a")?.organizationId,
				"org-clinic-a",
			);
			assert.equal(service.getPendingSettlement("org-clinic-b"), null);
			assert.equal(service.getAgentToken("org-clinic-a"), fixture.token);
			assert.equal(service.getAgentToken("org-clinic-b"), null);
			assert.equal(service.getConfig("org-clinic-a").terminalId, "TID-CLINIC-A");
			assert.equal(service.getConfig("org-clinic-b").terminalId, "");

			clearInMemoryStorageCache();
			safeLocalStorageSetItem("dente_organization_id", "org-clinic-b");
			assert.equal(service.getPendingSettlement(), null);
			assert.equal(service.getAgentToken(), null);
			assert.equal(service.getConfig().terminalId, "");
			const blockedRetry = await service.retryPendingSettlement();
			assert.equal(blockedRetry.ok, false);

			clearInMemoryStorageCache();
			safeLocalStorageSetItem("dente_organization_id", "org-clinic-a");
			assert.equal(service.getPendingSettlement()?.orderId, "POS-ORG-A-1");
			shouldFail = false;
			const okRetry = await service.retryPendingSettlement();
			assert.equal(okRetry.ok, true);
			assert.equal(service.getPendingSettlement("org-clinic-a"), null);
		} finally {
			clearInMemoryStorageCache();
			globalThis.fetch = origFetch;
			if (prevStorage) {
				Object.defineProperty(globalThis, "localStorage", prevStorage);
			} else {
				delete (globalThis as { localStorage?: unknown }).localStorage;
			}
			await fixture.cleanup();
		}
	});
});
