/**
 * chairsideErgonomics.test.ts — Comprehensive Test Suite for Clinical Ergonomics & Hardware.
 *
 * Verifies:
 * 1. Procedural Web Audio Earcons (0 bytes, soft envelope, 6 clinical types)
 * 2. Barcode & DataMatrix ("Честный Знак") Classifier & Hardware Sniffer
 * 3. Patient Privacy Shield ("Alt+H" / "Alt+Р") Quick Toggle & DOM State
 * 4. Clipboard Image Paste ("Ctrl+V") Anywhere Interception & Size Boundary
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	classifyBarcode,
	togglePatientPrivacyShield,
	isPatientPrivacyShieldActive,
	playTactileEarcon,
	setupHardwareBarcodeSniffer,
	setupClipboardImagePaste,
	setupPrivacyShieldHotkey,
	DENTE_PRIVACY_SHIELD_ATTR,
	MAX_CLIPBOARD_IMAGE_BYTES,
	type PastedImageDetail,
	type ScannedBarcodeDetail,
} from "../chairsideErgonomics";
import { onClinicEvent } from "../clinicEventBus";

describe("Chairside Clinical Ergonomics & Hardware Suite", () => {
	let originalDocument: typeof globalThis.document;
	let originalWindow: typeof globalThis.window;

	beforeEach(() => {
		originalDocument = globalThis.document;
		originalWindow = globalThis.window;

		const attributes: Record<string, string> = {};
		const eventListeners: Record<string, ((e: Event) => void)[]> = {};

		const mockDocElement = {
			getAttribute: (name: string) => attributes[name] ?? null,
			setAttribute: (name: string, value: string) => {
				attributes[name] = value;
			},
			removeAttribute: (name: string) => {
				delete attributes[name];
			},
		} as unknown as HTMLElement;

		const mockWindow = {
			addEventListener: (event: string, handler: (e: Event) => void) => {
				if (!eventListeners[event]) eventListeners[event] = [];
				eventListeners[event].push(handler);
			},
			removeEventListener: (event: string, handler: (e: Event) => void) => {
				if (!eventListeners[event]) return;
				eventListeners[event] = eventListeners[event].filter((h) => h !== handler);
			},
			dispatchEvent: (event: Event) => {
				const handlers = eventListeners[event.type] || [];
				handlers.forEach((h) => h(event));
				return true;
			},
			CustomEvent: class<T> extends Event {
				detail: T;
				constructor(type: string, init?: { detail?: T; bubbles?: boolean }) {
					super(type);
					this.detail = init?.detail as T;
				}
			},
		} as unknown as Window & typeof globalThis;

		globalThis.document = {
			documentElement: mockDocElement,
			activeElement: null,
		} as unknown as Document;
		globalThis.window = mockWindow;
		globalThis.CustomEvent = mockWindow.CustomEvent as unknown as typeof CustomEvent;

		class MockKeyboardEvent extends Event {
			key: string;
			code: string;
			altKey: boolean;
			ctrlKey: boolean;
			shiftKey: boolean;
			metaKey: boolean;
			repeat: boolean;

			constructor(type: string, init?: Partial<KeyboardEvent>) {
				super(type);
				this.key = init?.key ?? "";
				this.code = init?.code ?? "";
				this.altKey = init?.altKey ?? false;
				this.ctrlKey = init?.ctrlKey ?? false;
				this.shiftKey = init?.shiftKey ?? false;
				this.metaKey = init?.metaKey ?? false;
				this.repeat = init?.repeat ?? false;
			}
		}
		globalThis.KeyboardEvent = MockKeyboardEvent as unknown as typeof KeyboardEvent;
	});

	afterEach(() => {
		globalThis.document = originalDocument;
		globalThis.window = originalWindow;
	});

	describe("1. Barcode & DataMatrix Classifier («Честный Знак» / МДЛП)", () => {
		it("identifies Russian Честный Знак Pharma DataMatrix with AI 01 GTIN", () => {
			const honestSignCode = "0104607008311234215s123456789";
			assert.strictEqual(classifyBarcode(honestSignCode), "datamatrix");
		});

		it("identifies DataMatrix with GS1 ASCII 29 separator", () => {
			const gs1Code = "01046070083112342151234567\u001d91EE06\u001d92qwer";
			assert.strictEqual(classifyBarcode(gs1Code), "datamatrix");
		});

		it("identifies EAN-13 retail barcode", () => {
			assert.strictEqual(classifyBarcode("4601234567890"), "ean13");
		});

		it("identifies EAN-8 compact retail barcode", () => {
			assert.strictEqual(classifyBarcode("46012345"), "ean8");
		});

		it("identifies standard Code-128 warehouse batch string", () => {
			assert.strictEqual(classifyBarcode("BATCH-2026-X9"), "code128");
		});

		it("returns unknown for short junk strings below 4 chars", () => {
			assert.strictEqual(classifyBarcode("AB"), "unknown");
		});
	});

	describe("2. Patient Privacy Shield Quick Toggle («Экран пациента»)", () => {
		it("starts inactive", () => {
			assert.strictEqual(isPatientPrivacyShieldActive(), false);
		});

		it("toggles active state and sets attribute data-dente-privacy-shield='active'", () => {
			const activeState = togglePatientPrivacyShield();
			assert.strictEqual(activeState, true);
			assert.strictEqual(isPatientPrivacyShieldActive(), true);
			assert.strictEqual(
				document.documentElement.getAttribute(DENTE_PRIVACY_SHIELD_ATTR),
				"active",
			);

			// Toggle off
			const nextState = togglePatientPrivacyShield();
			assert.strictEqual(nextState, false);
			assert.strictEqual(isPatientPrivacyShieldActive(), false);
			assert.strictEqual(
				document.documentElement.getAttribute(DENTE_PRIVACY_SHIELD_ATTR),
				null,
			);
		});

		it("dispatches dente:privacy-shield-toggled custom DOM event", () => {
			const captured: { event: { active: boolean; timestamp: number } | null } = {
				event: null,
			};
			const unsub = onClinicEvent("ui:privacy-shield-toggled", (detail) => {
				captured.event = detail;
			});

			try {
				togglePatientPrivacyShield(true);
				assert.notStrictEqual(captured.event, null);
				assert.strictEqual(captured.event?.active, true);
			} finally {
				unsub();
			}
		});

		it("responds to Alt+H keyboard hotkey", () => {
			let toggledState: boolean | null = null;
			const cleanup = setupPrivacyShieldHotkey({
				onToggle: (state) => {
					toggledState = state;
				},
			});

			// Simulate Alt+H
			const altHEvent = new KeyboardEvent("keydown", {
				key: "h",
				code: "KeyH",
				altKey: true,
			});
			window.dispatchEvent(altHEvent);

			assert.strictEqual(toggledState, true);
			cleanup();
		});

		it("responds to Russian layout Alt+Р hotkey", () => {
			let toggledState: boolean | null = null;
			const cleanup = setupPrivacyShieldHotkey({
				onToggle: (state) => {
					toggledState = state;
				},
			});

			// Simulate Alt+Р
			const altREvent = new KeyboardEvent("keydown", {
				key: "р",
				code: "KeyH",
				altKey: true,
			});
			window.dispatchEvent(altREvent);

			assert.strictEqual(toggledState, true);
			cleanup();
		});
	});

	describe("3. Procedural Tactile Earcons", () => {
		it("safely invokes all 6 earcon types without throw in non-audio environment", () => {
			let oscCount = 0;
			let startCount = 0;
			class SpyAudioContext {
				currentTime = 0;
				state = "running";
				destination = {};
				resume = async () => {};
				createOscillator() {
					oscCount++;
					return {
						type: "sine",
						frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
						connect: () => {},
						start: () => { startCount++; },
						stop: () => {},
					};
				}
				createGain() {
					return {
						gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
						connect: () => {},
					};
				}
			}
			Object.assign(globalThis.window, { AudioContext: SpyAudioContext });

			const earconTypes: ("save" | "norm" | "pay" | "warning" | "scan" | "privacy")[] = [
				"save",
				"norm",
				"pay",
				"warning",
				"scan",
				"privacy",
			];

			earconTypes.forEach((type) => {
				playTactileEarcon(type);
			});
			assert.ok(oscCount >= 6);
			assert.strictEqual(startCount, oscCount);
		});
	});

	describe("4. Clipboard Image Paste Boundary Guard", () => {
		it("asserts 25 MB ceiling constant", () => {
			assert.strictEqual(MAX_CLIPBOARD_IMAGE_BYTES, 25 * 1024 * 1024);
		});

		it("setupClipboardImagePaste returns cleanup function", () => {
			const errors: string[] = [];
			const cleanup = setupClipboardImagePaste({
				onError: (msg) => errors.push(msg),
			});
			const makePasteEvent = () => {
				const ev = new Event("paste") as Event & { clipboardData?: unknown };
				ev.preventDefault = () => {};
				ev.clipboardData = {
					items: [{
						type: "image/png",
						getAsFile: () => ({ size: MAX_CLIPBOARD_IMAGE_BYTES + 1024, type: "image/png" }),
					}],
				};
				return ev;
			};
			window.dispatchEvent(makePasteEvent());
			assert.strictEqual(errors.length, 1);
			assert.strictEqual(errors[0]?.includes("превышает лимит 25 МБ"), true);
			cleanup();
			window.dispatchEvent(makePasteEvent());
			assert.strictEqual(errors.length, 1);
		});
	});

	describe("5. Hardware Barcode Sniffer Lifecycle", () => {
		it("setupHardwareBarcodeSniffer returns cleanup function and registers listener", () => {
			const scanned: ScannedBarcodeDetail[] = [];
			const cleanup = setupHardwareBarcodeSniffer({
				intervalThresholdMs: 200,
				onScan: (detail) => {
					scanned.push(detail);
				},
			});

			for (const key of ["4", "6", "0", "1", "Enter"]) {
				window.dispatchEvent(new KeyboardEvent("keydown", { key }));
			}
			assert.strictEqual(scanned.length, 1);
			assert.strictEqual(scanned[0]?.code, "4601");
			assert.strictEqual(scanned[0]?.type, "code128");

			cleanup();
			for (const key of ["9", "9", "9", "9", "Enter"]) {
				window.dispatchEvent(new KeyboardEvent("keydown", { key }));
			}
			assert.strictEqual(scanned.length, 1);
		});
	});
});
