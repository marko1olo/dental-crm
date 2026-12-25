import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { FiscalRefundPayloadInput } from "@dental/shared";
import type { DesktopNativeApi } from "../../../native/desktopBridge.js";
import type { FiscalReceiptPrintPayload } from "../hardwareTypes.js";
import { KktLanPrinterService } from "../kktLanPrinter.js";

const INITIAL_DEFAULT_CASHIER = KktLanPrinterService.getConfig().cashierFullName;

describe("KktLanPrinterService — Direct LAN TCP KKT Printing (54-ФЗ)", () => {
	const originalWindow = globalThis.window;

	beforeEach(() => {
		KktLanPrinterService.setConfig({
			host: "192.168.1.150",
			port: 16732,
			protocol: "atol",
			timeoutMs: 3000,
			cashierFullName: "Иванова А. С.",
		});
	});

	afterEach(() => {
		if (originalWindow) {
			globalThis.window = originalWindow;
		} else {
			// @ts-expect-error cleanup
			delete globalThis.window;
		}
	});

	it("should maintain valid default clinic network configuration", () => {
		assert.equal(INITIAL_DEFAULT_CASHIER, "", "Default cashierFullName must not contain phantom persona");
		const cfg = KktLanPrinterService.getConfig();
		assert.equal(cfg.host, "192.168.1.150");
		assert.equal(cfg.port, 16732);
		assert.equal(cfg.protocol, "atol");
		assert.equal(cfg.cashierFullName, "Иванова А. С.");

		KktLanPrinterService.setConfig({ host: "192.168.0.88", port: 5555, protocol: "shtrih" });
		const updated = KktLanPrinterService.getConfig();
		assert.equal(updated.host, "192.168.0.88");
		assert.equal(updated.port, 5555);
		assert.equal(updated.protocol, "shtrih");
	});

	it("should compute deterministic 54-FZ QR code string compliant with Federal Tax Service (ФНС)", () => {
		const issuedAt = new Date("2026-08-23T14:30:00Z");
		const qrString = KktLanPrinterService.generate54FzQrString({
			issuedAt,
			totalRub: 4500.5,
			fnSerial: "9960440302145896",
			fiscalDocNum: "12345",
			fiscalSign: "3892019481",
			operationType: "income",
		});

		assert.ok(qrString.startsWith("t="));
		assert.ok(qrString.includes("&s=4500.50"));
		assert.ok(qrString.includes("&fn=9960440302145896"));
		assert.ok(qrString.includes("&i=12345"));
		assert.ok(qrString.includes("&fp=3892019481"));
		assert.ok(qrString.includes("&n=1"));
	});

	it("should compute deterministic fiscal sign (ФПД) hash", () => {
		const date = new Date("2026-08-23");
		const sign1 = KktLanPrinterService.computeFiscalSign("9960440302145896", "55443", date, 15000);
		const sign2 = KktLanPrinterService.computeFiscalSign("9960440302145896", "55443", date, 15000);
		const signDifferent = KktLanPrinterService.computeFiscalSign("9960440302145896", "55444", date, 15000);

		assert.equal(typeof sign1, "string");
		assert.equal(sign1.length, 10);
		assert.equal(sign1, sign2);
		assert.notEqual(sign1, signDifferent);
	});

	it("should print receipt via Electron desktop TCP bridge when available", async () => {
		const mockNativeApi: DesktopNativeApi = {
			isDesktop: true,
			platform: "win32",
			version: "0.1.0",
			listSerialPorts: async () => [],
			listTwainDevices: async () => [],
			acquireTwainImage: async () => ({ success: true }),
			printFiscalReceiptTcp: async (params) => {
				assert.equal(params.host, "192.168.1.150");
				assert.equal(params.port, 16732);
				return {
					success: true,
					fiscalSign: "1928374650",
					fiscalDocNum: "88991",
					shiftNum: 42,
					fnSerial: "9960440302145896",
					kktSerialNumber: "0010670000001234",
					printedAt: "2026-08-23T10:00:00.000Z",
				};
			},
			watchLocalDicomFolder: async () => ({ success: true }),
			unwatchLocalDicomFolder: async () => ({ success: true }),
		};

		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mockNativeApi };

		const payload: FiscalReceiptPrintPayload = {
			operationType: "income",
			customerContact: "+79991234567",
			cashierFullName: "Сидорова Е. В.",
			items: [
				{
					name: "Прием (осмотр, консультация) врача-стоматолога-терапевта",
					priceRub: 1500,
					quantity: 1,
					amountRub: 1500,
					medicalServiceCode804n: "A11.07.001",
				},
			],
			totalRub: 1500,
			electronicRub: 1500,
		};

		const result = await KktLanPrinterService.printReceipt(payload);

		assert.equal(result.success, true);
		assert.equal(result.status, "printed");
		assert.equal(result.fiscalSign, "1928374650");
		assert.equal(result.fiscalDocNum, "88991");
		assert.equal(result.shiftNum, 42);
		assert.ok(result.qrString);
		assert.ok(result.ofdVerificationUrl?.includes("https://ofd.ru/check"));
	});

	it("should return hardware_offline when direct TCP socket connection fails", async () => {
		const mockNativeApi: DesktopNativeApi = {
			isDesktop: true,
			platform: "win32",
			version: "0.1.0",
			listSerialPorts: async () => [],
			listTwainDevices: async () => [],
			acquireTwainImage: async () => ({ success: true }),
			printFiscalReceiptTcp: async () => ({
				success: false,
				error: "Таймаут подключения к ККТ 192.168.1.150:16732",
			}),
			watchLocalDicomFolder: async () => ({ success: true }),
			unwatchLocalDicomFolder: async () => ({ success: true }),
		};

		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mockNativeApi };

		const payload: FiscalReceiptPrintPayload = {
			operationType: "income",
			customerContact: "+79991234567",
			cashierFullName: "Иванова А. С.",
			items: [
				{
					name: "Лечение кариеса",
					priceRub: 4200,
					quantity: 1,
					amountRub: 4200,
				},
			],
			totalRub: 4200,
			cashRub: 4200,
		};

		const result = await KktLanPrinterService.printReceipt(payload);

		assert.equal(result.success, false);
		assert.equal(result.status, "hardware_offline");
		assert.ok(result.error?.includes("Таймаут"));
		assert.equal(result.fiscalSign, undefined);
		assert.equal(result.fiscalDocNum, undefined);
	});

	it("should perform health check on local KKT device via TCP", async () => {
		const mockNativeApi: DesktopNativeApi = {
			isDesktop: true,
			platform: "win32",
			version: "0.1.0",
			listSerialPorts: async () => [],
			listTwainDevices: async () => [],
			acquireTwainImage: async () => ({ success: true }),
			printFiscalReceiptTcp: async () => ({ success: true }),
			checkKktStatusTcp: async () => ({
				online: true,
				paperOk: true,
				coverClosed: true,
				fnPresent: true,
				fnFiscalized: true,
				latencyMs: 14,
				modelName: "АТОЛ 27Ф (LAN)",
				fnSerial: "9960440302145896",
				kktSerialNumber: "0010670000012345",
			}),
			watchLocalDicomFolder: async () => ({ success: true }),
			unwatchLocalDicomFolder: async () => ({ success: true }),
		};

		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mockNativeApi };

		const health = await KktLanPrinterService.checkDeviceHealth();

		assert.equal(health.online, true);
		assert.equal(health.paperOk, true);
		assert.equal(health.coverClosed, true);
		assert.equal(health.fnPresent, true);
		assert.equal(health.fnFiscalized, true);
		assert.equal(health.latencyMs, 14);
		assert.equal(health.modelName, "АТОЛ 27Ф (LAN)");
	});

	it("should trip circuit breaker to OPEN after repeated network failures and fast-fail subsequent requests", async () => {
		KktLanPrinterService.resetCircuitBreaker();

		const mockNativeApi: DesktopNativeApi = {
			isDesktop: true,
			platform: "win32",
			version: "0.1.0",
			listSerialPorts: async () => [],
			listTwainDevices: async () => [],
			acquireTwainImage: async () => ({ success: true }),
			printFiscalReceiptTcp: async () => ({
				success: false,
				error: "Сетевой сбой: Connection refused",
			}),
			watchLocalDicomFolder: async () => ({ success: true }),
			unwatchLocalDicomFolder: async () => ({ success: true }),
		};

		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mockNativeApi };

		const payload: FiscalReceiptPrintPayload = {
			operationType: "income",
			customerContact: "+79991234567",
			cashierFullName: "Иванова А. С.",
			items: [{ name: "Осмотр", priceRub: 500, quantity: 1, amountRub: 500 }],
			totalRub: 500,
		};

		// 1. Initial state: CLOSED
		let telemetry = KktLanPrinterService.getCircuitBreakerTelemetry();
		assert.equal(telemetry.state, "CLOSED");
		assert.equal(telemetry.consecutiveFailures, 0);

		// 2. Perform 5 consecutive failed prints to reach threshold
		for (let i = 0; i < KktLanPrinterService.FAILURE_THRESHOLD; i++) {
			await KktLanPrinterService.printReceipt(payload);
		}

		telemetry = KktLanPrinterService.getCircuitBreakerTelemetry();
		assert.equal(telemetry.state, "OPEN");
		assert.equal(telemetry.consecutiveFailures, 5);
		assert.ok(telemetry.lastFailureTime);
		assert.ok(telemetry.nextAllowedAttemptTime);

		// 3. Fast-fail while OPEN
		const fastFailResult = await KktLanPrinterService.printReceipt(payload);
		assert.equal(fastFailResult.success, false);
		assert.equal(fastFailResult.status, "hardware_offline");
		assert.doesNotMatch(fastFailResult.error || "", /Circuit Breaker/i);
		assert.doesNotMatch(fastFailResult.error || "", /помещен в буфер/i);
		assert.match(fastFailResult.error || "", /через 15 секунд/i);

		const openHealth = await KktLanPrinterService.checkDeviceHealth();
		assert.equal(openHealth.online, false);
		assert.doesNotMatch(openHealth.error || "", /Circuit Breaker/i);
		assert.match(openHealth.error || "", /через 15 секунд/i);

		// 4. Reset
		KktLanPrinterService.resetCircuitBreaker();
		const resetTelemetry = KktLanPrinterService.getCircuitBreakerTelemetry();
		assert.equal(resetTelemetry.state, "CLOSED");
		assert.equal(resetTelemetry.consecutiveFailures, 0);
	});

	it("printRefundReceipt sends POST /api/fiscal/refund with Idempotency-Key and handles printed / hardware_offline / HTTP 500", async () => {
		KktLanPrinterService.resetCircuitBreaker();
		// @ts-expect-error clean desktop context so web fetch branch runs
		delete globalThis.window;

		const originalFetch = globalThis.fetch;
		const capturedRequests: Array<{ url: string; method?: string; idempotencyKey: string | null; body: string }> = [];

		const refundPayload: FiscalRefundPayloadInput = {
			clientMutationId: "01950f4b-8e2a-7c1d-9a0b-1234567890ab",
			patientId: "11111111-1111-4111-8111-111111111111",
			originalReceiptNumber: "CHK-104",
			refundCashKopecks: 0,
			refundElectronicKopecks: 250000,
			refundPrepaidKopecks: 0,
			totalRefundKopecks: 250000,
			reason: "Отказ от услуги до оказания",
			cashierFullName: "Иванова А. С.",
			items: [
				{
					name: "Профессиональная гигиена",
					priceKopecks: 250000,
					quantity: 1,
					amountKopecks: 250000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
		};

		try {
			// 1. Printed 200 OK
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const headers = new Headers(init?.headers);
				capturedRequests.push({
					url,
					method: init?.method,
					idempotencyKey: headers.get("Idempotency-Key"),
					body: typeof init?.body === "string" ? init.body : "",
				});
				return new Response(
					JSON.stringify({
						success: true,
						status: "printed",
						refundQueueId: "rfq-1",
						fnSerial: "9999078900012345",
						fiscalDocumentNumber: 77,
						fiscalSign: "3216549870",
						ofdVerificationUrl: "https://ofd.ru/check?fd=77",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const okResult = await KktLanPrinterService.printRefundReceipt(refundPayload);
			assert.equal(okResult.success, true);
			assert.equal(okResult.status, "printed");
			assert.equal(okResult.queueId, "rfq-1");
			assert.equal(okResult.fiscalDocNum, "77");
			assert.equal(okResult.fiscalSign, "3216549870");
			assert.equal(capturedRequests.length, 1);
			assert.equal(capturedRequests[0]?.url, "/api/fiscal/refund");
			assert.equal(capturedRequests[0]?.method, "POST");
			assert.equal(capturedRequests[0]?.idempotencyKey, "01950f4b-8e2a-7c1d-9a0b-1234567890ab");

			// 2. Buffered hardware_offline 200 OK
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						success: false,
						status: "hardware_offline",
						refundQueueId: "rfq-offline-2",
						message: "ККТ оффлайн, чек возврата поставлен в очередь",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);

			const offlineResult = await KktLanPrinterService.printRefundReceipt(refundPayload);
			assert.equal(offlineResult.success, false);
			assert.equal(offlineResult.status, "hardware_offline");
			assert.equal(offlineResult.queueId, "rfq-offline-2");
			assert.match(offlineResult.error || "", /оффлайн/i);

			// 3. Server HTTP 500 error
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({ message: "Фискальный шлюз недоступен" }),
					{ status: 500, headers: { "Content-Type": "application/json" } },
				);

			const errResult = await KktLanPrinterService.printRefundReceipt(refundPayload);
			assert.equal(errResult.success, false);
			assert.equal(errResult.status, "hardware_offline");
			assert.equal(errResult.error, "Фискальный шлюз недоступен");
		} finally {
			globalThis.fetch = originalFetch;
			KktLanPrinterService.resetCircuitBreaker();
		}
	});

	it("does not fabricate modelName, latencyMs, shiftNum, or taxationSystem when absent", async () => {
		KktLanPrinterService.resetCircuitBreaker();
		const originalFetch = globalThis.fetch;

		const mockNativeApi: DesktopNativeApi = {
			isDesktop: true,
			platform: "win32",
			version: "0.1.0",
			listSerialPorts: async () => [],
			listTwainDevices: async () => [],
			acquireTwainImage: async () => ({ success: true }),
			printFiscalReceiptTcp: async () => ({
				success: true,
				fiscalSign: "1122334455",
				fiscalDocNum: "12",
				fnSerial: "7777888899990001",
			}),
			checkKktStatusTcp: async () => ({
				online: true,
				paperOk: true,
				coverClosed: true,
				fnPresent: true,
				fnFiscalized: true,
				latencyMs: 0,
			}),
			watchLocalDicomFolder: async () => ({ success: true }),
			unwatchLocalDicomFolder: async () => ({ success: true }),
		};

		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mockNativeApi };

		const desktopHealth = await KktLanPrinterService.checkDeviceHealth();
		assert.equal(desktopHealth.modelName, undefined);

		const desktopReceipt = await KktLanPrinterService.printReceipt({
			operationType: "income",
			cashierFullName: "Петрова М. В.",
			items: [{ name: "Осмотр", priceRub: 1000, quantity: 1, amountRub: 1000 }],
			totalRub: 1000,
		});
		assert.equal(desktopReceipt.success, true);
		assert.equal(desktopReceipt.shiftNum, undefined);

		// @ts-expect-error test web API branch
		delete globalThis.window;
		const sentBodies: Array<Record<string, unknown>> = [];
		try {
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url === "/api/fiscal/devices/status") {
					return new Response(
						JSON.stringify({ status: { online: true, paperOk: true, coverClosed: true, fnPresent: true, fnFiscalized: true } }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				sentBodies.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>);
				return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
			};

			const webHealth = await KktLanPrinterService.checkDeviceHealth();
			assert.equal(webHealth.online, true);
			assert.equal(webHealth.latencyMs, 0);
			assert.equal(webHealth.modelName, undefined);

			const emptyStatusReceipt = await KktLanPrinterService.printReceipt({
				operationType: "income",
				cashierFullName: "Петрова М. В.",
				items: [{ name: "Осмотр", priceRub: 1000, quantity: 1, amountRub: 1000 }],
				totalRub: 1000,
			});
			assert.equal(emptyStatusReceipt.success, false);
			assert.equal(emptyStatusReceipt.status, "hardware_offline");
			assert.equal("taxationSystem" in (sentBodies[0] ?? {}), false, "Must omit taxationSystem so backend resolves org config");
		} finally {
			globalThis.fetch = originalFetch;
			KktLanPrinterService.resetCircuitBreaker();
		}
	});

	it("rejects negative and NaN totals honestly and returns zero warranty receipt without fake fiscal signs", async () => {
		const negReceipt = await KktLanPrinterService.printReceipt({
			operationType: "income",
			cashierFullName: "",
			items: [{ name: "Ошибка", priceRub: -100, quantity: 1, amountRub: -100 }],
			totalRub: -100,
		});
		assert.equal(negReceipt.success, false);
		assert.equal(negReceipt.fiscalSign, undefined);

		const nanReceipt = await KktLanPrinterService.printReceipt({
			operationType: "income",
			cashierFullName: "",
			items: [{ name: "Ошибка", priceRub: 0, quantity: 1, amountRub: 0 }],
			totalRub: Number.NaN,
		});
		assert.equal(nanReceipt.success, false);

		const zeroReceipt = await KktLanPrinterService.printReceipt({
			operationType: "income",
			cashierFullName: "",
			items: [{ name: "Гарантия", priceRub: 0, quantity: 1, amountRub: 0 }],
			totalRub: 0,
		});
		assert.equal(zeroReceipt.success, true);
		assert.equal(zeroReceipt.fiscalSign, undefined);
		assert.equal(zeroReceipt.fiscalDocNum, undefined);
		assert.equal(zeroReceipt.fnSerial, undefined);

		const negRefund = await KktLanPrinterService.printRefundReceipt({
			clientMutationId: "01950f4b-8e2a-7c1d-9a0b-1234567890ac",
			patientId: "11111111-1111-4111-8111-111111111111",
			originalReceiptNumber: "CHK-104",
			refundCashKopecks: 0,
			refundElectronicKopecks: 0,
			refundPrepaidKopecks: 0,
			totalRefundKopecks: -500,
			reason: "Тест",
			cashierFullName: "",
			items: [],
		});
		assert.equal(negRefund.success, false);

		const nanRefund = await KktLanPrinterService.printRefundReceipt({
			clientMutationId: "01950f4b-8e2a-7c1d-9a0b-1234567890ad",
			patientId: "11111111-1111-4111-8111-111111111111",
			originalReceiptNumber: "CHK-104",
			refundCashKopecks: 0,
			refundElectronicKopecks: 0,
			refundPrepaidKopecks: 0,
			totalRefundKopecks: Number.NaN,
			reason: "Тест",
			cashierFullName: "",
			items: [],
		});
		assert.equal(nanRefund.success, false);
	});
});

