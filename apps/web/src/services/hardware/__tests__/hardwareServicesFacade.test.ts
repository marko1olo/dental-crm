import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { HardwareScanResult } from "@dental/shared";
import { hardwareScanner, HardwareScanner } from "../HardwareScanner.js";
import { hardwarePrinter, HardwarePrinter } from "../HardwarePrinter.js";
import { callKitBridge, CallKitBridge } from "../../telephony/CallKitBridge.js";
import { useTelephonyStore } from "../../../store/telephonyStore.js";
import { FiscalReceiptQueueManager } from "../fiscalReceiptQueueManager.js";
import type { FiscalReceiptPrintPayload } from "../hardwareTypes.js";
import {
	KNOWN_CLINIC_NETWORK_PORTS,
	detectNetworkDeviceKind,
	scanLocalNetworkDevices,
} from "../hardwareScannerModules/networkDeviceScanner.js";

describe("Hardware Services Facade Suite — Scanner, Printer & CallKit", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const originalUrlDesc = Object.getOwnPropertyDescriptor(globalThis, "URL");
	const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

	beforeEach(() => {
		FiscalReceiptQueueManager.clearQueue();
		if (typeof window !== "undefined" && typeof window.dispatchEvent !== "function") {
			Object.defineProperty(window, "dispatchEvent", {
				value: () => true,
				configurable: true,
				writable: true,
			});
		}
	});

	afterEach(() => {
		FiscalReceiptQueueManager.clearQueue();

		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			// @ts-expect-error cleanup
			delete globalThis.window;
		}

		if (originalDocDesc) {
			Object.defineProperty(globalThis, "document", originalDocDesc);
		} else {
			// @ts-expect-error cleanup
			delete globalThis.document;
		}

		if (originalUrlDesc) {
			Object.defineProperty(globalThis, "URL", originalUrlDesc);
		} else {
			// @ts-expect-error cleanup
			delete globalThis.URL;
		}
	});

	describe("1. HardwareScanner — WebRTC & ML Kit", () => {
		it("should initialize in idle state and support subscriber callbacks", () => {
			const scanner = new HardwareScanner();
			assert.equal(scanner.getState(), "idle");

			let receivedResult: HardwareScanResult | null = null;
			const unsubscribe = scanner.subscribe((res) => {
				receivedResult = res;
			});

			assert.equal(typeof unsubscribe, "function");
			unsubscribe();
			assert.equal(receivedResult, null);
		});

		it("should deliver scanned barcodes to subscribers and debounce duplicate codes", () => {
			const scanner = new HardwareScanner();
			const received: HardwareScanResult[] = [];
			const unsubscribe = scanner.subscribe((res) => received.push(res));
			try {
				scanner.handleScannedCode("  010460123456789021ABCD  ", "data_matrix", "usb_hid_keyboard");
				scanner.handleScannedCode("010460123456789021ABCD", "data_matrix", "usb_hid_keyboard");
				scanner.handleScannedCode("   ", "unknown", "usb_hid_keyboard");
				assert.equal(received.length, 1);
				assert.equal(received[0]?.rawCode, "010460123456789021ABCD");
				assert.equal(received[0]?.format, "data_matrix");
				assert.equal(received[0]?.source, "usb_hid_keyboard");
			} finally {
				unsubscribe();
			}
		});

		it("should execute Capacitor Mobile native scan via ML Kit when mobile wrapper is present", async () => {
			const scanner = new HardwareScanner();

			// Set simulated Capacitor Android native environment
			Object.defineProperty(globalThis, "window", {
				value: {
					denteMobileNative: {
						isMobileApp: true,
						platform: "android",
						scanBarcode: async () => ({
							success: true,
							barcode: "010460123456789021ABCD123456789\u001d91EE06\u001d92qwer",
							format: "DATA_MATRIX",
						}),
						hapticFeedback: () => {},
					},
					location: { hostname: "crm.dente.ru" },
				},
				configurable: true,
				writable: true,
			});

			const result = await scanner.scanSingleCode();
			assert.equal(result.success, true);
			assert.equal(result.format, "data_matrix");
			assert.equal(result.source, "camera_mlkit_native");
			assert.ok(result.rawCode.includes("0104601234567890"));
		});

		it("should return instructional error on web platform for scanSingleCode", async () => {
			const scanner = new HardwareScanner();
			// @ts-expect-error mock window
			delete globalThis.window;

			const result = await scanner.scanSingleCode();
			assert.equal(result.success, false);
			assert.equal(result.source, "camera_webrtc");
			assert.ok(result.error?.includes("видеопотока"));
		});

		it("should guarantee camera tracks are stopped and activeMediaStream cleared on video play error", async () => {
			const scanner = new HardwareScanner();
			let tracksStopped = 0;

			const mockTrack = {
				kind: "video",
				stop: () => {
					tracksStopped++;
				},
			};

			const mockStream = {
				getTracks: () => [mockTrack],
			};

			const mockVideoElement = {
				srcObject: null,
				setAttribute: () => {},
				muted: false,
				play: async () => {
					throw new Error("NotAllowedError: Autoplay blocked");
				},
			};

			// Mock navigator.mediaDevices.getUserMedia
			const mockNavigator = {
				mediaDevices: {
					getUserMedia: async () => mockStream,
					enumerateDevices: async () => [{ kind: "videoinput" }],
				},
			};

			Object.defineProperty(globalThis, "navigator", {
				value: mockNavigator,
				configurable: true,
				writable: true,
			});

			await assert.rejects(
				async () => {
					await scanner.startCameraStream(mockVideoElement);
				},
				{
					message: /Autoplay blocked|камер/i,
				},
			);

			assert.equal(tracksStopped, 1);
			assert.equal(scanner.getState(), "error");
		});
	});

	describe("2. HardwarePrinter — ESC/POS, CP866 Cyrillic, 54-FZ QR & Popup Fallback", () => {
		it("should accurately encode Russian Cyrillic characters into CP866 binary table", () => {
			const printer = new HardwarePrinter();

			// 1. ASCII
			const ascii = printer.encodeCp866("DENTE 54-FZ");
			assert.equal(new TextDecoder("ascii").decode(ascii), "DENTE 54-FZ");

			// 2. Russian uppercase: 'А' -> 0x80, 'Я' -> 0xAF (except 'р'..'я' 0xE0..0xEF)
			const cyrillicA = printer.encodeCp866("А");
			assert.equal(cyrillicA[0], 0x80);

			const cyrillicP = printer.encodeCp866("п");
			assert.equal(cyrillicP[0], 0xaf);

			const cyrillicR = printer.encodeCp866("р");
			assert.equal(cyrillicR[0], 0xe0);

			const cyrillicYa = printer.encodeCp866("я");
			assert.equal(cyrillicYa[0], 0xef);

			// 3. Special characters 'Ё' (0xF0), 'ё' (0xF1), '№' (0xFC), '₽' (0xE0)
			const special = printer.encodeCp866("Ёё№₽");
			assert.equal(special[0], 0xf0);
			assert.equal(special[1], 0xf1);
			assert.equal(special[2], 0xfc);
			assert.equal(special[3], 0xe0);
		});

		it("should generate binary ESC/POS buffer with code page 17, 54-FZ tags and 2D QR-code", () => {
			const printer = new HardwarePrinter({ autoCut: true });

			const payload: FiscalReceiptPrintPayload = {
				operationType: "income",
				cashierFullName: "Иванова А. С.",
				cashierInn: "7701234567",
				customerContact: "+79991234567",
				items: [
					{
						name: "Профессиональная гигиена полости рта",
						priceRub: 6000,
						quantity: 1,
						amountRub: 6000,
						medicalServiceCode804n: "A16.07.051",
						markingCode: "010460123456789021ABCD123456",
					},
				],
				totalRub: 6000,
				electronicRub: 4000,
				sbpRub: 2000,
			};

			const buffer = printer.buildEscPosFiscalReceipt(payload);
			assert.ok(buffer instanceof Uint8Array);
			assert.ok(buffer.length > 100);

			// Initial ESC @ (0x1B, 0x40)
			assert.equal(buffer[0], 0x1b);
			assert.equal(buffer[1], 0x40);

			// Code page CP866 ESC t 17 (0x1B, 0x74, 0x11)
			assert.equal(buffer[2], 0x1b);
			assert.equal(buffer[3], 0x74);
			assert.equal(buffer[4], 0x11);

			// Auto Cut at end (GS V 0 -> 0x1D, 0x56, 0x00)
			const len = buffer.length;
			assert.equal(buffer[len - 3], 0x1d);
			assert.equal(buffer[len - 2], 0x56);
			assert.equal(buffer[len - 1], 0x00);
		});

		it("should build native ESC/POS QR-code command sequence (GS ( k)", () => {
			const printer = new HardwarePrinter();
			const qrBytes = printer.buildEscPosQrCode("t=20260901T1200&s=1500.00&fn=9999078900012345&i=1001&fp=1234567890&n=1");

			assert.ok(qrBytes.length > 20);
			// Model 2 select
			assert.equal(qrBytes[0], 0x1d);
			assert.equal(qrBytes[1], 0x28);
			assert.equal(qrBytes[2], 0x6b);
		});

		it("should omit fake FN/FD/FPD/QR in ESC/POS buffer without confirmed KKT requisites and include them when confirmed", () => {
			const printer = new HardwarePrinter({ autoCut: true });
			let qrCallCount = 0;
			const unconfirmedPayload: FiscalReceiptPrintPayload = {
				operationType: "income",
				cashierFullName: "Петрова М. В.",
				items: [{ name: "Пломба", priceRub: 4500, quantity: 1, amountRub: 4500, vatRate: "vat_20" }],
				totalRub: 4500,
				cashRub: 4500,
				taxationSystem: "osn",
				clinicTimezone: "Asia/Vladivostok",
			};
			const plainBuf = printer.buildEscPosFiscalReceipt(unconfirmedPayload);
			const plainLatin = new TextDecoder("latin1").decode(plainBuf);
			assert.equal(plainLatin.includes("9960440302145896"), false, "Must never emit hardcoded fake FN");
			assert.equal(plainLatin.includes("www.nalog.gov.ru"), false, "Must never emit fake FNS URL");
			assert.equal(plainLatin.includes("t="), false, "Must never emit fake QR payload");

			// With confirmed KKT requisites, QR command (GS ( k = 0x1d 0x28 0x6b) is appended
			const confirmedBuf = printer.buildEscPosFiscalReceipt({
				...unconfirmedPayload,
				fnSerial: "7777888899990001",
				fiscalDocNum: "42",
				fiscalSign: "1234567890",
				issuedAt: "2026-12-31T22:30:00.000Z",
			});
			for (let i = 0; i < confirmedBuf.length - 2; i++) {
				if (confirmedBuf[i] === 0x1d && confirmedBuf[i + 1] === 0x28 && confirmedBuf[i + 2] === 0x6b) {
					qrCallCount++;
					break;
				}
			}
			assert.equal(qrCallCount, 1, "Confirmed KKT receipt must include ESC/POS QR command");
			const confirmedLatin = new TextDecoder("latin1").decode(confirmedBuf);
			assert.equal(confirmedLatin.includes("9960440302145896"), false);
			assert.equal(confirmedLatin.includes("7777888899990001"), true);
		});

		it("should generate non-fiscal preliminary HTML without fake FN/FD/FPD/QR when KKT data is absent", () => {
			const printer = new HardwarePrinter({ paperWidthMm: 58 });

			const payload: FiscalReceiptPrintPayload = {
				operationType: "income",
				cashierFullName: "Петрова М. В.",
				items: [
					{
						name: "Пломбирование зуба светоотверждаемым композитом",
						priceRub: 4500,
						quantity: 1,
						amountRub: 4500,
						medicalServiceCode804n: "A16.07.002.001",
						vatRate: "vat_20",
					},
				],
				totalRub: 4500,
				cashRub: 4500,
				taxationSystem: "osn",
				clinicTimezone: "Asia/Vladivostok",
				issuedAt: "2026-12-31T22:30:00.000Z",
			};

			const html = printer.generatePrintableReceiptHtml(payload);
			assert.ok(html.includes("<!DOCTYPE html>"));
			assert.ok(html.includes("Пломбирование зуба"));
			assert.ok(html.includes("A16.07.002.001"));
			assert.ok(html.includes("4500.00 ₽"));
			assert.ok(html.includes("ПРЕДВАРИТЕЛЬНЫЙ ЧЕК"));
			assert.ok(html.includes("Ожидает фискализации на кассовом аппарате"));
			assert.ok(html.includes("СНО: ОСН"), "Must reflect payload taxationSystem, not hardcoded УСН");
			assert.ok(html.includes("НДС 20%"), "Must reflect item vatRate, not hardcoded Без НДС");
			assert.ok(html.includes("01.01.2027"), "Must format date in clinicTimezone (Vladivostok UTC+10)");
			assert.equal(html.includes("9960440302145896"), false, "Must never contain hardcoded fake FN");
			assert.equal(html.includes("ФН:"), false, "Must omit FN line without KKT confirmation");
			assert.equal(html.includes("ФД:"), false, "Must omit FD line without KKT confirmation");
			assert.equal(html.includes("ФПД:"), false, "Must omit FPD line without KKT confirmation");
			assert.equal(html.includes("www.nalog.gov.ru"), false, "Must omit FNS URL without KKT confirmation");

			const confirmedHtml = printer.generatePrintableReceiptHtml({
				...payload,
				fnSerial: "7777888899990001",
				fiscalDocNum: "42",
				fiscalSign: "1234567890",
				fnsVerificationUrl: "https://ofd.ru/check?fn=7777888899990001&fd=42&fpd=1234567890",
			});
			assert.ok(confirmedHtml.includes("КАССОВЫЙ ЧЕК / ПРИХОД"));
			assert.ok(confirmedHtml.includes("ФН: 7777888899990001"));
			assert.ok(confirmedHtml.includes("ФД: 42"));
			assert.ok(confirmedHtml.includes("ФПД: 1234567890"));
			assert.ok(confirmedHtml.includes("ПРОВЕРКА КАССОВОГО ЧЕКА"));
		});

		it("should intercept popup blockers and trigger hidden iframe and download fallbacks", async () => {
			const printer = new HardwarePrinter();

			let popupBlockedCalled = false;
			let fallbackTypeExecuted: string | null = null;
			let appendChildCalled = false;

			const mockWindow = {
				open: () => null, // Simulate browser popup blocker returning null
				document: {
					createElement: (tag: string) => {
						if (tag === "iframe") {
							return {
								style: {},
								setAttribute: () => {},
								contentDocument: null,
								contentWindow: { document: null },
							};
						}
						if (tag === "a") {
							return {
								style: {},
								click: () => {},
							};
						}
						return {};
					},
					body: {
						appendChild: () => {
							appendChildCalled = true;
						},
						removeChild: () => {},
					},
				},
				URL: {
					createObjectURL: () => "blob:http://localhost/test-receipt",
					revokeObjectURL: () => {},
				},
			};

			Object.defineProperty(globalThis, "window", {
				value: mockWindow,
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: mockWindow.document,
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "URL", {
				value: mockWindow.URL,
				configurable: true,
				writable: true,
			});

			const result = await printer.printHtmlWithPopupFallback("<div>Receipt</div>", {
				onPopupBlocked: () => {
					popupBlockedCalled = true;
				},
				onFallbackExecuted: (type) => {
					fallbackTypeExecuted = type;
				},
			});

			assert.equal(result.success, false);
			assert.equal(result.status, "failed");
			assert.equal(popupBlockedCalled, true);
			assert.equal(fallbackTypeExecuted, "download");
			assert.ok(result.error?.includes("Файл сохранён для ручной печати"));
			assert.equal(appendChildCalled, true);
		});

		it("should enqueue receipt in FiscalReceiptQueueManager without double fiscalization if mobile Bluetooth print fails", async () => {
			const printer = new HardwarePrinter();

			const payload: FiscalReceiptPrintPayload = {
				operationType: "income",
				cashierFullName: "Иванова А. С.",
				customerContact: "+79991112233",
				items: [{ name: "Консультация", priceRub: 1500, quantity: 1, amountRub: 1500 }],
				totalRub: 1500,
			};

			// Mock Capacitor Mobile environment with failing Bluetooth printer
			Object.defineProperty(globalThis, "window", {
				value: {
					dispatchEvent: () => true,
					denteMobileNative: {
						isMobileApp: true,
						platform: "android",
						printThermalBinary: async () => ({
							success: false,
							error: "BT_DISCONNECTED: Bluetooth printer is powered off",
						}),
						hapticFeedback: () => {},
					},
					location: { hostname: "crm.dente.ru" },
				},
				configurable: true,
				writable: true,
			});

			const result = await printer.printFiscalReceipt(payload);

			assert.equal(result.success, false);
			assert.equal(result.status, "queued");
			assert.equal(result.interfaceUsed, "bluetooth_le");
			assert.ok(result.error?.includes("Bluetooth"));

			// Check that receipt was safely buffered in queue
			const queued = FiscalReceiptQueueManager.getPendingItems();
			assert.equal(queued.length, 1);
			assert.equal(queued[0]?.payload.totalRub, 1500);
		});
	});

	describe("3. CallKitBridge — SIP Incoming Screen, ConnectionService & Audio Client Handoff", () => {
		it("should report incoming call to RNCallKeep and synchronize with Telephony Zustand Store", async () => {
			const bridge = new CallKitBridge();

			let displayedCallId = "";
			let displayedPhone = "";
			let displayedName = "";

			Object.defineProperty(globalThis, "window", {
				value: {
					RNCallKeep: {
						setup: async () => {},
						displayIncomingCall: (uuid: string, handle: string, localizedCallerName?: string) => {
							displayedCallId = uuid;
							displayedPhone = handle;
							displayedName = localizedCallerName || "";
						},
						addEventListener: () => {},
						removeEventListener: () => {},
						answerIncomingCall: () => {},
						endCall: () => {},
					},
					Capacitor: {
						isNativePlatform: () => true,
						getPlatform: () => "android",
					},
				},
				configurable: true,
				writable: true,
			});

			await bridge.reportIncomingCall({
				callId: "sip-call-7788",
				phone: "+79998887766",
				patientName: "Смирнов Алексей Викторович",
				patientId: "patient-101",
			});

			assert.equal(displayedCallId, "sip-call-7788");
			assert.equal(displayedPhone, "+79998887766");
			assert.ok(displayedName.includes("Смирнов Алексей Викторович"));
			assert.equal(bridge.getActiveCallId(), "sip-call-7788");

			// Check Telephony store state
			const storeState = useTelephonyStore.getState();
			assert.equal(storeState.activeCall?.callId, "sip-call-7788");
			assert.equal(storeState.activeCall?.patientName, "Смирнов Алексей Викторович");
		});

		it("should handoff call on answer to UnifiedAudioClient and trigger onCallAnswered callback", async () => {
			const bridge = new CallKitBridge({ autoConnectAudioOnAnswer: false });

			let answeredCallId = "";
			await bridge.initialize({
				onCallAnswered: (id) => {
					answeredCallId = id;
				},
			});

			await bridge.handleNativeCallAnswered("sip-call-7788");
			assert.equal(answeredCallId, "sip-call-7788");

			const storeState = useTelephonyStore.getState();
			assert.equal(storeState.callHistory[0]?.status, "answered");
		});

		it("should handle native call termination and synchronize store state", () => {
			const bridge = new CallKitBridge();

			let endedCallId = "";
			let endReason = "";

			bridge.initialize({
				onCallEnded: (id, reason) => {
					endedCallId = id;
					endReason = reason || "";
				},
			});

			bridge.handleNativeCallEnded("sip-call-7788", "completed");
			assert.equal(endedCallId, "sip-call-7788");
			assert.equal(endReason, "completed");
			assert.equal(bridge.getActiveCallId(), null);

			const storeState = useTelephonyStore.getState();
			assert.equal(storeState.activeCall, null);
		});
	});

	describe("4. NetworkDeviceScanner — Clinical Hardware Labels (Mandate 8x/8ap)", () => {
		it("omits bureaucratic regulatory codes (54-FZ, TsSO, 043/u, 804n, 257/u, FFD) from visible device names", () => {
			assert.ok(KNOWN_CLINIC_NETWORK_PORTS.length >= 5);
			const bannedTokens = ["54-ФЗ", "ЦСО", "043/у", "804н", "257/у", "ФФД"];
			for (const descriptor of KNOWN_CLINIC_NETWORK_PORTS) {
				for (const token of bannedTokens) {
					assert.equal(
						descriptor.name.includes(token),
						false,
						`Port ${descriptor.port} name '${descriptor.name}' must not leak '${token}'`,
					);
				}
			}
			const thermal = KNOWN_CLINIC_NETWORK_PORTS.find((p) => p.port === 9100);
			assert.ok(thermal?.name.includes("стерилизационной"));
			const atol = KNOWN_CLINIC_NETWORK_PORTS.find((p) => p.port === 5555);
			assert.equal(atol?.name, "Сетевой фискальный регистратор АТОЛ LAN");
			const shtrih = KNOWN_CLINIC_NETWORK_PORTS.find((p) => p.port === 4001);
			assert.equal(shtrih?.name, "Сетевой фискальный регистратор Штрих-М LAN");
		});

		it("maps known clinic ports to device kinds and skips loopback/link-local hosts", async () => {
			assert.equal(detectNetworkDeviceKind(104), "visiograph_sensor");
			assert.equal(detectNetworkDeviceKind(11112), "visiograph_sensor");
			assert.equal(detectNetworkDeviceKind(9100), "thermal_printer");
			assert.equal(detectNetworkDeviceKind(5555), "fiscal_kkt");
			assert.equal(detectNetworkDeviceKind(4001), "fiscal_kkt");
			assert.equal(detectNetworkDeviceKind(9999), "unknown");

			const skipped = await scanLocalNetworkDevices({
				ipRange: ["", "127.0.0.1", "::1", "169.254.1.5"],
			});
			assert.deepEqual(skipped, []);
		});
	});
});
