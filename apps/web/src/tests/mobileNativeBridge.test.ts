import assert from "node:assert/strict";
import test from "node:test";
import {
	acquireScreenWakeLock,
	authenticateBiometricStaff,
	classifyBiometricFallbackReason,
	clearAppBadgeCount,
	clearModalBackStack,
	createAndroidNotificationChannels,
	createDenteDeepLink,
	generateTelegramDocShareLink,
	generateWhatsAppDocShareLink,
	getDeviceFormFactor,
	getModalBackStackDepth,
	getMobileNativeApi,
	getMobilePlatform,
	getSafeAreaInsets,
	getSecureToken,
	handleHardwareBackAction,
	initHardwareBackButtonListener,
	initMobilePushNotifications,
	isClinicalAudioMuted,
	isMobileApp,
	isMobileSmartphone,
	isNativePlatform,
	isScreenWakeLockActive,
	isTabletDevice,
	isValidStaffPinFormat,
	parseDenteDeepLink,
	parseGs1DataMatrix,
	playClinicalAudioFeedback,
	popModalBackHandler,
	pushModalBackHandler,
	registerSafeSwipeGesture,
	releaseScreenWakeLock,
	removeSecureToken,
	requestPushNotificationPermission,
	saveSecureToken,
	scanDataMatrixWithCamera,
	setAppBadgeCount,
	setClinicalAudioMuted,
	shareClinicalDocumentMobile,
	triggerBackgroundWakeUp,
	triggerHaptic,
	verifyStaffPinCode,
	type MobileNativeApi,
} from "../native/mobileBridge";
import { callKitBridge } from "../services/telephony/CallKitBridge";
import { hardwarePrinter } from "../services/hardware/HardwarePrinter";

function swapGlobalProp(key: PropertyKey, value: unknown): () => void {
	const prev = Object.getOwnPropertyDescriptor(globalThis, key);
	Object.defineProperty(globalThis, key, {
		value,
		configurable: true,
		writable: true,
	});
	return () => {
		if (prev) {
			Object.defineProperty(globalThis, key, prev);
		} else {
			Reflect.deleteProperty(globalThis, key);
		}
	};
}

function swapObjectProp(target: object, key: PropertyKey, value: unknown): () => void {
	const prev = Object.getOwnPropertyDescriptor(target, key);
	Object.defineProperty(target, key, {
		value,
		configurable: true,
		writable: true,
	});
	return () => {
		if (prev) {
			Object.defineProperty(target, key, prev);
		} else {
			Reflect.deleteProperty(target, key);
		}
	};
}

type TouchPointLike = { clientX: number; clientY: number };
type TouchEventLike = { touches?: TouchPointLike[]; changedTouches?: TouchPointLike[] };
type TouchHandlerLike = (event: TouchEventLike) => void;

class MockAudioContext {
	public currentTime = 0;
	public destination: object = {};
	private readonly onStart: () => void;
	private readonly onFrequency: (freq: number) => void;

	constructor(onStart: () => void, onFrequency: (freq: number) => void) {
		this.onStart = onStart;
		this.onFrequency = onFrequency;
	}

	public createOscillator() {
		return {
			type: "sine",
			frequency: {
				setValueAtTime: (freq: number) => {
					this.onFrequency(freq);
				},
			},
			connect: () => {},
			start: () => {
				this.onStart();
			},
			stop: () => {},
		};
	}

	public createGain() {
		return {
			gain: {
				setValueAtTime: () => {},
				exponentialRampToValueAtTime: () => {},
			},
			connect: () => {},
		};
	}
}

test("Mobile Android (.APK) & GS1 DataMatrix Verification Suite", async (t) => {
	await t.test("parseGs1DataMatrix correctly parses standard Russian MDLP / Chestny ZNAK codes", () => {
		// Example standard GS1 DataMatrix code with FNC1:
		// (01) 04601234567890 (21) abcd123456 (91) EE06 (92) a1b2c3d4e5f6...
		const rawCode = "010460123456789021abcd123456\u001d91EE06\u001d92abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";
		const parsed = parseGs1DataMatrix(rawCode);

		assert.equal(parsed.isValidMdlp, true);
		assert.equal(parsed.gtin, "04601234567890");
		assert.equal(parsed.serialNumber, "abcd123456");
		assert.equal(parsed.cryptoKey, "EE06");
		assert.equal(parsed.cryptoSignature, "abcdefghijklmnopqrstuvwxyz0123456789ABCDEF");
	});

	await t.test("parseGs1DataMatrix parses parenthesized AI notation", () => {
		const rawParenthesized = "(01)04607008371234(21)1A2B3C4D(17)280630(10)LOT998(91)9876(92)ABCDEF12345678901234567890123456789012345678";
		const parsed = parseGs1DataMatrix(rawParenthesized);

		assert.equal(parsed.isValidMdlp, true);
		assert.equal(parsed.gtin, "04607008371234");
		assert.equal(parsed.serialNumber, "1A2B3C4D");
		assert.equal(parsed.expirationDate, "280630");
		assert.equal(parsed.batchLot, "LOT998");
		assert.equal(parsed.cryptoKey, "9876");
	});

	await t.test("parseGs1DataMatrix gracefully handles non-GS1 strings", () => {
		const rawSimple = "4601234567890";
		const parsed = parseGs1DataMatrix(rawSimple);

		assert.equal(parsed.raw, "4601234567890");
		assert.equal(parsed.isValidMdlp, false);
	});

	await t.test("authenticateBiometricStaff provides clear guidance in non-mobile environment", async () => {
		const result = await authenticateBiometricStaff();
		assert.equal(result.success, false);
		assert.equal(result.authenticated, false);
		assert.ok(result.error?.includes("Биометрическая"));
	});

	await t.test("scanDataMatrixWithCamera returns fallback instruction in browser", async () => {
		const result = await scanDataMatrixWithCamera();
		assert.equal(result.success, false);
		assert.ok(result.error?.includes("Android (.apk)"));
	});

	await t.test("triggerHaptic dispatches distinct vibration feedback patterns across platforms", () => {
		// Headless / Browser safe invocation
		assert.doesNotThrow(() => triggerHaptic("light")); // tooth formula tap
		assert.doesNotThrow(() => triggerHaptic("selection")); // menu select
		assert.doesNotThrow(() => triggerHaptic("medium")); // modal open
		assert.doesNotThrow(() => triggerHaptic("heavy")); // delete action
		assert.doesNotThrow(() => triggerHaptic("success")); // GS1 DataMatrix / Passport OCR scan
		assert.doesNotThrow(() => triggerHaptic("warning")); // clinical allergy warning
		assert.doesNotThrow(() => triggerHaptic("error")); // auth lockout / PIN failure

		// Test delegation to MobileNativeApi
		const receivedHaptics: string[] = [];
		const mockHapticApi: MobileNativeApi = {
			isMobileApp: true,
			platform: "android",
			appVersion: "1.0.0",
			scanBarcode: async () => ({ success: true }),
			authenticateBiometric: async () => ({ success: true, authenticated: true }),
			hapticFeedback: (type) => {
				receivedHaptics.push(type || "light");
			},
			shareFile: async () => ({ success: true }),
		};

		const restoreWindow = swapGlobalProp("window", {
			denteMobileNative: mockHapticApi,
		});

		try {
			triggerHaptic("light");
			triggerHaptic("success");
			triggerHaptic("warning");
			triggerHaptic("error");

			assert.deepEqual(receivedHaptics, ["light", "success", "warning", "error"]);
		} finally {
			restoreWindow();
		}
	});

	await t.test("saveSecureToken and getSecureToken store and retrieve session tokens safely", async () => {
		const saveRes = await saveSecureToken("clinic_jwt", "bearer-test-token-123");
		assert.equal(saveRes.success, true);

		const getRes = await getSecureToken("clinic_jwt");
		assert.equal(getRes.success, true);

		const removeRes = await removeSecureToken("clinic_jwt");
		assert.equal(removeRes.success, true);
	});

	await t.test("requestPushNotificationPermission handles browser environment gracefully", async () => {
		const res = await requestPushNotificationPermission();
		assert.equal(typeof res.granted, "boolean");
		assert.ok(["granted", "denied", "default"].includes(res.status));
	});

	await t.test("Device form factor detection handles responsive breakpoints", () => {
		const factor = getDeviceFormFactor();
		assert.ok(["tablet", "phone", "desktop"].includes(factor));
		assert.equal(typeof isTabletDevice(), "boolean");
		assert.equal(typeof isMobileSmartphone(), "boolean");

		const insets = getSafeAreaInsets();
		assert.equal(typeof insets.top, "number");
		assert.equal(typeof insets.bottom, "number");
		assert.equal(typeof insets.left, "number");
		assert.equal(typeof insets.right, "number");
	});

	await t.test("Simulated Android Capacitor bridge delegates biometrics & Keystore properly", async () => {
		const mockTokens = new Map<string, string>();
		const mockNativeApi = {
			isMobileApp: true,
			platform: "android" as const,
			appVersion: "1.4.2",
			scanBarcode: async () => ({
				success: true,
				barcode: "010460123456789021SN102938\u001d91EE06\u001d92SIG12345",
				format: "DATA_MATRIX" as const,
			}),
			authenticateBiometric: async () => ({
				success: true,
				authenticated: true,
				biometryType: "fingerprint" as const,
			}),
			hapticFeedback: () => {},
			shareFile: async () => ({ success: true }),
			setSecureSecret: async (k: string, v: string) => {
				mockTokens.set(k, v);
				return { success: true };
			},
			getSecureSecret: async (k: string) => ({
				success: true,
				value: mockTokens.get(k),
			}),
			removeSecureSecret: async (k: string) => {
				mockTokens.delete(k);
				return { success: true };
			},
			registerPushNotifications: async () => ({
				success: true,
				token: "fcm-registration-token-live-2026",
			}),
		};

		// Inject mock bridge
		const restoreWindow = swapGlobalProp("window", {
			denteMobileNative: mockNativeApi,
		});

		try {
			assert.equal(isMobileApp(), true);
			const bio = await authenticateBiometricStaff("Вход врача в клинику");
			assert.equal(bio.success, true);
			assert.equal(bio.authenticated, true);
			assert.equal(bio.biometryType, "fingerprint");

			const scan = await scanDataMatrixWithCamera();
			assert.equal(scan.success, true);
			assert.equal(scan.format, "DATA_MATRIX");

			await saveSecureToken("auth_pin", "9988");
			const retrieved = await getSecureToken("auth_pin");
			assert.equal(retrieved.value, "9988");

			await removeSecureToken("auth_pin");
			const afterDelete = await getSecureToken("auth_pin");
			assert.equal(afterDelete.value, undefined);
		} finally {
			restoreWindow();
		}
	});

	await t.test("Hardware Back Button LIFO Modal Stack intercepts back actions and closes top modal", () => {
		clearModalBackStack();
		assert.equal(getModalBackStackDepth(), 0);

		// With empty stack, back action is not consumed
		assert.equal(handleHardwareBackAction(), false);

		const closedModals: string[] = [];

		// Push Modal 1 (e.g. PatientCardModal)
		const unsubModal1 = pushModalBackHandler("modal_patient_card", () => {
			closedModals.push("modal_patient_card");
			return true;
		}, 10);

		// Push Submodal 2 (e.g. SbpPaymentSheet on top)
		const unsubModal2 = pushModalBackHandler("submodal_sbp_payment", () => {
			closedModals.push("submodal_sbp_payment");
			return true;
		}, 20);

		assert.equal(getModalBackStackDepth(), 2);

		// First Back Action -> must close top Submodal 2
		const action1Consumed = handleHardwareBackAction();
		assert.equal(action1Consumed, true);
		assert.deepEqual(closedModals, ["submodal_sbp_payment"]);
		assert.equal(getModalBackStackDepth(), 1);

		// Second Back Action -> must close Modal 1
		const action2Consumed = handleHardwareBackAction();
		assert.equal(action2Consumed, true);
		assert.deepEqual(closedModals, ["submodal_sbp_payment", "modal_patient_card"]);
		assert.equal(getModalBackStackDepth(), 0);

		// Third Back Action -> stack is now empty, allows app exit/minimize
		const action3Consumed = handleHardwareBackAction();
		assert.equal(action3Consumed, false);

		// Test explicit unsubscribe
		const unsubModal3 = pushModalBackHandler("modal_temp", () => {
			closedModals.push("modal_temp");
		}, 10);
		assert.equal(getModalBackStackDepth(), 1);
		unsubModal3();
		assert.equal(getModalBackStackDepth(), 0);
	});

	await t.test("Staff PIN validation & constant-time verification protects against side-channel timing attacks", () => {
		// Valid PIN format: 4 to 6 digits
		assert.equal(isValidStaffPinFormat("1234"), true);
		assert.equal(isValidStaffPinFormat("987654"), true);
		assert.equal(isValidStaffPinFormat("123"), false); // too short
		assert.equal(isValidStaffPinFormat("1234567"), false); // too long
		assert.equal(isValidStaffPinFormat("12a4"), false); // letters
		assert.equal(isValidStaffPinFormat(""), false);

		// Constant-time PIN verification
		assert.equal(verifyStaffPinCode("4455", "4455"), true);
		assert.equal(verifyStaffPinCode("4455", "4456"), false);
		assert.equal(verifyStaffPinCode("123456", "123456"), true);
		assert.equal(verifyStaffPinCode("123456", "123457"), false);
	});

	await t.test("Biometric error classification triggers seamless fallback to 4/6-digit PIN", () => {
		const notEnrolled = classifyBiometricFallbackReason("No biometric identities enrolled on device");
		assert.equal(notEnrolled.fallbackRequired, true);
		assert.equal(notEnrolled.reason, "not_enrolled");

		const userCancel = classifyBiometricFallbackReason("User cancelled biometric prompt to use PIN passcode");
		assert.equal(userCancel.fallbackRequired, true);
		assert.equal(userCancel.reason, "user_fallback");

		const lockedOut = classifyBiometricFallbackReason("Biometric sensor locked due to too many failed attempts");
		assert.equal(lockedOut.fallbackRequired, true);
		assert.equal(lockedOut.reason, "locked_out");

		const hwUnavailable = classifyBiometricFallbackReason("Biometric hardware not present");
		assert.equal(hwUnavailable.fallbackRequired, true);
		assert.equal(hwUnavailable.reason, "hardware_unavailable");
	});

	await t.test("Simulated Android device seamlessly falls back to PIN on biometric refusal", async () => {
		const mockNativeWithFallback: MobileNativeApi = {
			isMobileApp: true,
			platform: "android",
			appVersion: "1.0.0",
			scanBarcode: async () => ({ success: true }),
			authenticateBiometric: async () => ({
				success: false,
				authenticated: false,
				biometryType: "fingerprint",
				error: "User selected fallback PIN",
			}),
			hapticFeedback: () => {},
			shareFile: async () => ({ success: true }),
		};

		const restoreWindow = swapGlobalProp("window", {
			denteMobileNative: mockNativeWithFallback,
		});

		try {
			const res = await authenticateBiometricStaff();
			assert.equal(res.success, false);
			assert.equal(res.authenticated, false);
			assert.equal(res.authMethod, "pin");
			assert.equal(res.fallbackRequired, true);
			assert.equal(res.fallbackReason, "user_fallback");
		} finally {
			restoreWindow();
		}
	});

	await t.test("Deep link parser & creator accurately routes dente:// URLs to clinical workspaces", () => {
		// 1. Visit Deep Link: dente://open-visit?patientId=pat-100&visitId=vis-200
		const visitLink = "dente://open-visit?patientId=pat-100&visitId=vis-200";
		const parsedVisit = parseDenteDeepLink(visitLink);
		assert.ok(parsedVisit);
		assert.equal(parsedVisit.protocol, "dente");
		assert.equal(parsedVisit.action, "open-visit");
		assert.equal(parsedVisit.patientId, "pat-100");
		assert.equal(parsedVisit.visitId, "vis-200");

		// 2. Tax Deduction Deep Link: dente://open-tax-cert?patientId=pat-400
		const taxLink = "dente://open-tax-cert?patientId=pat-400";
		const parsedTax = parseDenteDeepLink(taxLink);
		assert.ok(parsedTax);
		assert.equal(parsedTax.action, "open-tax-cert");
		assert.equal(parsedTax.patientId, "pat-400");

		// 3. HTTPS Web PWA fallback routing: https://crm.dente.ru/open-patient?pid=pat-999
		const webLink = "https://crm.dente.ru/open-patient?pid=pat-999";
		const parsedWeb = parseDenteDeepLink(webLink);
		assert.ok(parsedWeb);
		assert.equal(parsedWeb.protocol, "https");
		assert.equal(parsedWeb.action, "open-patient");
		assert.equal(parsedWeb.patientId, "pat-999");

		// 4. Create Deep Link URL
		const generated = createDenteDeepLink("open-visit", {
			patientId: "pat-555",
			visitId: "vis-777",
		});
		assert.equal(generated, "dente://open-visit?patientId=pat-555&visitId=vis-777");
	});

	await t.test("Clinical document messenger sharing dispatches WhatsApp SOS and Telegram links safely", async () => {
		// WhatsApp Share Link (explicit RU countryCode for local 8->7 trunk conversion)
		const waLink = generateWhatsAppDocShareLink("89161234567", "Справка КНД 1151156 готова", "RU");
		assert.ok(waLink.startsWith("https://api.whatsapp.com/send?phone=79161234567&text="));
		assert.ok(waLink.includes(encodeURIComponent("Справка КНД 1151156 готова")));

		// Telegram Share Link
		const tgLink = generateTelegramDocShareLink("Чек 54-ФЗ №1042", "https://crm.dente.ru/receipt/1042");
		assert.ok(tgLink.startsWith("https://t.me/share/url?"));
		assert.ok(tgLink.includes(encodeURIComponent("https://crm.dente.ru/receipt/1042")));

		// Dispatch via shareClinicalDocumentMobile (fallback messenger)
		const res = await shareClinicalDocumentMobile({
			title: "Справка об оплате медицинских услуг (КНД 1151156)",
			text: "Клиника ДЕНТЕ: Ваша справка за 2025 год сформирована.",
			phone: "+7 (999) 111-22-33",
		});
		assert.equal(res.success, true);
		assert.equal(res.sharedVia, "whatsapp_sos");
		assert.ok(res.urlOrPayload?.includes("79991112233"));
	});

	await t.test("Momentum-Scroll and Safe Swipe Gestures prevent accidental dismissal and finger jamming", () => {
		let swipeLeftFired = false;
		let swipeRightFired = false;

		const mockListeners: Record<string, TouchHandlerLike | undefined> = {};
		const mockElement = {
			addEventListener: (event: string, handler: TouchHandlerLike) => {
				mockListeners[event] = handler;
			},
			removeEventListener: (event: string, _handler: TouchHandlerLike) => {
				delete mockListeners[event];
			},
		};

		const unsubscribe: () => void = Reflect.apply(registerSafeSwipeGesture, undefined, [
			mockElement,
			{
				minDistancePx: 48,
				onSwipeLeft: () => {
					swipeLeftFired = true;
				},
				onSwipeRight: () => {
					swipeRightFired = true;
				},
			},
		]);

		// 1. Simulate fast right swipe (> 48px, deltaX +60, deltaY 5)
		const touchStart = mockListeners.touchstart;
		const touchEnd = mockListeners.touchend;
		assert.ok(touchStart, "touchstart listener must be registered");
		assert.ok(touchEnd, "touchend listener must be registered");
		touchStart({
			touches: [{ clientX: 100, clientY: 200 }],
		});
		touchEnd({
			changedTouches: [{ clientX: 165, clientY: 205 }],
		});
		assert.equal(swipeRightFired, true);
		assert.equal(swipeLeftFired, false);

		// 2. Simulate tiny micro-drag (< 48px, e.g. finger jitter) -> should NOT fire
		swipeRightFired = false;
		touchStart({
			touches: [{ clientX: 100, clientY: 200 }],
		});
		touchEnd({
			changedTouches: [{ clientX: 115, clientY: 202 }],
		});
		assert.equal(swipeRightFired, false);
		assert.equal(swipeLeftFired, false);

		// Clean up
		unsubscribe();
		assert.equal(Object.keys(mockListeners).length, 0);
	});

	await t.test("Clinical Web Audio API sound feedback synthesizes soft tones and respects mute toggle", () => {
		// 1. Initially unmuted
		setClinicalAudioMuted(false);
		assert.equal(isClinicalAudioMuted(), false);

		// 2. Mute toggle
		setClinicalAudioMuted(true);
		assert.equal(isClinicalAudioMuted(), true);

		// When muted, play returns false without throwing
		const mutedRes = playClinicalAudioFeedback("scan_success");
		assert.equal(mutedRes, false);

		// 3. Unmute
		setClinicalAudioMuted(false);
		assert.equal(isClinicalAudioMuted(), false);

		// 4. In simulated Web Audio environment
		let oscillatorStarted = false;
		let oscillatorFreq = 0;
		class TestAudioContext extends MockAudioContext {
			constructor() {
				super(
					() => {
						oscillatorStarted = true;
					},
					(freq) => {
						oscillatorFreq = freq;
					},
				);
			}
		}

		const restoreWindow = swapGlobalProp("window", {
			AudioContext: TestAudioContext,
		});

		try {
			// Scan success tone (880 Hz)
			const scanSuccess = playClinicalAudioFeedback("scan_success");
			assert.equal(scanSuccess, true);
			assert.equal(oscillatorStarted, true);
			assert.equal(oscillatorFreq, 880);

			// Protocol/payment save tone (chord)
			const saveSuccess = playClinicalAudioFeedback("save_success");
			assert.equal(saveSuccess, true);

			// Error / warning tone
			const errorSuccess = playClinicalAudioFeedback("error");
			assert.equal(errorSuccess, true);
		} finally {
			restoreWindow();
		}
	});

	await t.test("isNativePlatform and getMobilePlatform correctly identify Capacitor vs Web PWA", () => {
		// 1. Web PWA default
		const restoreWindow = swapGlobalProp("window", undefined);
		try {
			assert.equal(isNativePlatform(), false);
			assert.equal(getMobilePlatform(), "web");

			// 2. Simulated Android Capacitor .APK
			Object.defineProperty(globalThis, "window", {
				value: {
					Capacitor: {
						isNativePlatform: () => true,
						getPlatform: () => "android",
					},
				},
				configurable: true,
				writable: true,
			});
			assert.equal(isNativePlatform(), true);
			assert.equal(isMobileApp(), true);
			assert.equal(getMobilePlatform(), "android");

			// 3. Simulated iOS / iPadOS Capacitor App
			Object.defineProperty(globalThis, "window", {
				value: {
					Capacitor: {
						isNativePlatform: () => true,
						getPlatform: () => "ios",
					},
				},
				configurable: true,
				writable: true,
			});
			assert.equal(isNativePlatform(), true);
			assert.equal(getMobilePlatform(), "ios");

			// 4. Injected custom native bridge
			Object.defineProperty(globalThis, "window", {
				value: {
					denteMobileNative: {
						isMobileApp: true,
						platform: "android",
						appVersion: "1.2.0",
					},
				},
				configurable: true,
				writable: true,
			});
			assert.equal(isNativePlatform(), true);
			assert.equal(getMobilePlatform(), "android");
		} finally {
			restoreWindow();
		}
	});

	await t.test("FCM Push Notifications & Android Channels initialize and trigger background wake-up", async () => {
		const createdChannels: string[] = [];
		const registeredListeners: string[] = [];
		let pushRegistrationCalled = false;
		let receivedToken = "";

		const mockPushPlugin = {
			createChannel: async (channel: { id: string }) => {
				createdChannels.push(channel.id);
			},
			requestPermissions: async () => ({ receive: "granted" as const }),
			register: async () => {
				pushRegistrationCalled = true;
			},
			addListener: (event: string, callback: (data: { value: string }) => void) => {
				registeredListeners.push(event);
				if (event === "registration") {
					setTimeout(() => callback({ value: "fcm_token_doctor_ipad_2026" }), 10);
				}
				return { remove: () => {} };
			},
		};

		const restoreWindow = swapGlobalProp("window", {
			Capacitor: {
				isNativePlatform: () => true,
				getPlatform: () => "android",
				Plugins: {
					PushNotifications: mockPushPlugin,
				},
			},
			dispatchEvent: () => true,
		});

		try {
			const initRes = await initMobilePushNotifications({
				onRegistration: (t) => {
					receivedToken = t;
				},
			});

			assert.equal(initRes.success, true);
			assert.equal(pushRegistrationCalled, true);
			assert.ok(createdChannels.includes("dente_urgent_calls"));
			assert.ok(createdChannels.includes("dente_clinical_alerts"));
			assert.ok(createdChannels.includes("dente_appointments_channel"));

			// Test background wake up trigger
			assert.doesNotThrow(() => {
				triggerBackgroundWakeUp({
					title: "ЭКСТРЕННЫЙ ВЫЗОВ ВРАЧА",
					body: "Пациент в кресле №2: острая боль пульпит FDI 26",
					isUrgentWakeUp: true,
					data: { urgent: "true", type: "doctor_summon" },
				});
			});
		} finally {
			restoreWindow();
		}
	});

	await t.test("Screen Wake Lock API prevents iPad screen dimming in dental operatory", async () => {
		let lockRequested = false;
		let lockReleased = false;

		const mockWakeLock = {
			request: async (type: string) => {
				lockRequested = true;
				return {
					type,
					release: async () => {
						lockReleased = true;
					},
					addEventListener: () => {},
				};
			},
		};

		const restoreWindow = swapGlobalProp("window", {});
		const restoreWakeLock = swapObjectProp(globalThis.navigator, "wakeLock", mockWakeLock);

		try {
			assert.equal(isScreenWakeLockActive(), false);
			const acquired = await acquireScreenWakeLock();
			assert.equal(acquired, true);
			assert.equal(lockRequested, true);
			assert.equal(isScreenWakeLockActive(), true);

			const released = await releaseScreenWakeLock();
			assert.equal(released, true);
			assert.equal(lockReleased, true);
			assert.equal(isScreenWakeLockActive(), false);
		} finally {
			restoreWakeLock();
			restoreWindow();
		}
	});

	await t.test("App Badge counter updates safely on mobile and web", async () => {
		let badgeCount = 0;

		const restoreWindow = swapGlobalProp("window", {
			Capacitor: {
				isNativePlatform: () => true,
				Plugins: {
					Badge: {
						set: async (opt: { count: number }) => {
							badgeCount = opt.count;
						},
						clear: async () => {
							badgeCount = 0;
						},
					},
				},
			},
		});

		try {
			await setAppBadgeCount(5);
			assert.equal(badgeCount, 5);
			await clearAppBadgeCount();
			assert.equal(badgeCount, 0);
		} finally {
			restoreWindow();
		}
	});

	await t.test("Hardware thermal printer creates ESC/POS CP866 receipt and appointment ticket buffers", async () => {
		// 1. CP866 encoding
		const encoded = hardwarePrinter.encodeCp866("ООО «ДЕНТЕ» — Чек 54-ФЗ");
		assert.ok(encoded instanceof Uint8Array);
		assert.ok(encoded.length > 0);

		// 2. Doctor Appointment Ticket
		const ticketBuffer = hardwarePrinter.buildEscPosAppointmentTicket({
			clinicName: "DENTE КЛИНИКА",
			ticketNumber: "B-104",
			patientFullName: "Иванов Петр Сергеевич",
			doctorFullName: "Барабаш С. В.",
			doctorSpecialtyRu: "Стоматолог-хирург",
			cabinetName: "Хирургический кабинет №1",
			appointmentDateRu: "02.09.2026",
			appointmentTimeRu: "16:00",
			toothCodes: ["48"],
			plannedProcedures: ["Атипичное удаление ретинированного зуба мудрости"],
			checkInQrPayload: "DENTE:CHECKIN:vis-204-pat-12",
			paperWidthMm: 58,
			autoCut: true,
		});

		assert.ok(ticketBuffer instanceof Uint8Array);
		assert.ok(ticketBuffer.length > 100);

		// 3. Dispatch appointment ticket print
		const printRes = await hardwarePrinter.printAppointmentTicket({
			ticketNumber: "B-104",
			patientFullName: "Иванов Петр Сергеевич",
			doctorFullName: "Барабаш С. В.",
			cabinetName: "Кабинет №1",
			appointmentDateRu: "02.09.2026",
			appointmentTimeRu: "16:00",
		});
		assert.equal(printRes.success, true);
		assert.equal(printRes.status, "printed");
	});

	await t.test("CallKit & ConnectionService bridge reports and handles incoming SIP calls without web crashes", async () => {
		let nativeCallDisplayed = false;
		let displayedUuid = "";
		let nativeCallEnded = false;

		const restoreWindow = swapGlobalProp("window", {
			RNCallKeep: {
				setup: async () => {},
				displayIncomingCall: (uuid: string) => {
					nativeCallDisplayed = true;
					displayedUuid = uuid;
				},
				answerIncomingCall: () => {},
				endCall: () => {
					nativeCallEnded = true;
				},
				endAllCalls: () => {},
				setMutedCall: () => {},
				setOnHold: () => {},
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			Capacitor: {
				isNativePlatform: () => true,
				getPlatform: () => "ios",
			},
		});

		try {
			assert.equal(callKitBridge.isSupported(), true);
			await callKitBridge.initialize();

			// 1. Incoming Call Report
			await callKitBridge.reportIncomingCall({
				callId: "sip_call_9901",
				phone: "+7 (999) 555-44-33",
				patientName: "Кузнецова Ольга Ивановна",
				patientId: "pat-9901",
				timestamp: new Date("2026-12-15T10:00:00.000Z").toISOString(),
			});

			assert.equal(nativeCallDisplayed, true);
			assert.equal(displayedUuid, "sip_call_9901");
			assert.equal(callKitBridge.getActiveCallId(), "sip_call_9901");

			// 2. Answer Call
			await callKitBridge.handleNativeCallAnswered("sip_call_9901");
			assert.equal(callKitBridge.getActiveCallId(), "sip_call_9901");

			// 3. Mute & Hold
			assert.doesNotThrow(() => callKitBridge.handleNativeMuteToggled("sip_call_9901", true));
			assert.doesNotThrow(() => callKitBridge.handleNativeHoldToggled("sip_call_9901", true));

			// 4. End Call
			callKitBridge.endCall("sip_call_9901");
			assert.equal(nativeCallEnded, true);
			assert.equal(callKitBridge.getActiveCallId(), null);
		} finally {
			restoreWindow();
		}
	});
});

