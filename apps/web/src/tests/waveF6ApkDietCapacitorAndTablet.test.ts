import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	OpgModelStorage,
	assertLocalUrl,
	calculateSha256,
	resolveModelApiEndpoint,
} from "../services/offline/opgModelStorage";
import {
	clearModalBackStack,
	getModalBackStackDepth,
	handleHardwareBackAction,
	initCapacitorHardwareBackStack,
	pushModalBackHandler,
} from "../native/mobile/modalBackStack";
import {
	DENTE_PATIENT_DISPLAY_CHANNEL,
	DENTE_PRESENTATION_SYNC_CHANNEL,
	broadcastPatientDisplayPayload,
} from "../components/photography/presentationSyncProtocol";
import { PatientPresentationStandaloneView } from "../components/photography/PatientPresentationStandaloneView";
import { TelegramMiniAppView } from "../components/portal/telegramMiniApp/TelegramMiniAppView";
import {
	applyTelegramThemeParams,
	buildTelegramReferralLink,
	normalizeTelegramBotUsername,
	syncTelegramBackButton,
	syncTelegramMainButton,
} from "../components/portal/telegramMiniApp/telegramBotLink";
import {
	TabletPatientHandoffOverlay,
	registerPinnedKioskBackHandler,
	verifyStaffExitPin,
} from "../appModules/TabletPatientHandoffOverlay";

describe("Wave F6: APK Diet, Capacitor v8 Hardware Back, BroadcastChannel, Telegram Mini App & Tablet Handoff", () => {
	const prevGlobals = {
		window: (globalThis as { window?: unknown }).window,
		document: (globalThis as { document?: unknown }).document,
		caches: (globalThis as { caches?: unknown }).caches,
		BroadcastChannel: (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel,
		fetch: globalThis.fetch,
	};

	beforeEach(() => {
		clearModalBackStack();
	});

	afterEach(() => {
		clearModalBackStack();
		(globalThis as { window?: unknown }).window = prevGlobals.window;
		(globalThis as { document?: unknown }).document = prevGlobals.document;
		(globalThis as { caches?: unknown }).caches = prevGlobals.caches;
		(globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = prevGlobals.BroadcastChannel;
		globalThis.fetch = prevGlobals.fetch;
	});

	it("1. OpgModelStorage: rejects external egress, surfaces honest error on 404, and caches verified ONNX bytes in Cache API", async () => {
		assert.doesNotThrow(() => assertLocalUrl("/api/models/opg/liodon_best.onnx"));
		assert.doesNotThrow(() => assertLocalUrl("/models/opg/liodon_best.onnx"));
		assert.throws(() => assertLocalUrl("https://evil.example.com/model.onnx"), /152-ФЗ/);
		assert.equal(
			resolveModelApiEndpoint({ filename: "liodon_best.onnx", localUrl: "/models/opg/liodon_best.onnx" }),
			"/api/models/opg/liodon_best.onnx",
		);

		// Honest error when /api/models/:name is not mounted (404)
		const unavailableStorage = new OpgModelStorage(async () => new Response("Not Found", { status: 404 }));
		await assert.rejects(
			() => unavailableStorage.getManifest(),
			/Сервис локальных ИИ-моделей \(\/api\/models\/:name\) ещё не развёрнут/,
		);

		// Verified load + CacheStorage hit on second call
		const fakeBytes = new Uint8Array([0x08, 0x09, 0x4f, 0x4e, 0x4e, 0x58, 0x01, 0x02]);
		const expectedSha = await calculateSha256(fakeBytes.buffer);
		const manifestPayload = {
			schemaVersion: "1.0.0",
			generatedAt: "2026-12-03T00:00:00Z",
			securityStandard: "152-ФЗ",
			networkEgressAllowed: false,
			hardwareAccelerationTiers: ["wasm_simd"],
			models: {
				liodon_detector_yolo11n: {
					id: "liodon_detector_yolo11n",
					name: "Liodon",
					filename: "liodon_best.onnx",
					architecture: "YOLO11n",
					localUrl: "/models/opg/liodon_best.onnx",
					fileSize: fakeBytes.byteLength,
					sha256: expectedSha,
					task: "detect",
					recommendedConfidence: 0.25,
					offlineOnly: true,
					law152FzCompliant: true,
				},
			},
		};

		const cacheMap = new Map<string, Response>();
		(globalThis as { caches?: unknown }).caches = {
			open: async () => ({
				match: async (key: string) => cacheMap.get(key)?.clone(),
				put: async (key: string, res: Response) => {
					cacheMap.set(key, res);
				},
			}),
			delete: async () => {
				cacheMap.clear();
				return true;
			},
		};

		let networkCalls = 0;
		const workingStorage = new OpgModelStorage(async (input) => {
			networkCalls++;
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("models_manifest.json")) {
				return new Response(JSON.stringify(manifestPayload), { status: 200 });
			}
			return new Response(fakeBytes, {
				status: 200,
				headers: { "Content-Length": String(fakeBytes.byteLength) },
			});
		});

		const buf1 = await workingStorage.loadModelBuffer("liodon_detector_yolo11n");
		assert.equal(buf1.byteLength, fakeBytes.byteLength);
		assert.equal(networkCalls, 2);

		const isCached = await workingStorage.isModelCached("liodon_detector_yolo11n");
		assert.equal(isCached, true);

		const buf2 = await workingStorage.loadModelBuffer("liodon_detector_yolo11n");
		assert.equal(buf2.byteLength, fakeBytes.byteLength);
		assert.equal(networkCalls, 2, "Second load must hit Cache API without network fetch");
	});

	it("2. initCapacitorHardwareBackStack closes modals in LIFO order and exits only when stack is empty", () => {
		let backCallback: ((data: { canGoBack: boolean }) => void) | null = null;
		let exitCalled = 0;
		let listenerRemoved = false;

		(globalThis as { window?: unknown }).window = {
			Capacitor: {
				isNativePlatform: () => true,
				getPlatform: () => "android",
				Plugins: {
					App: {
						addListener: (_ev: string, cb: (data: { canGoBack: boolean }) => void) => {
							backCallback = cb;
							return {
								remove: () => {
									listenerRemoved = true;
								},
							};
						},
						exitApp: () => {
							exitCalled++;
						},
					},
				},
			},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => true,
		};

		const cleanup = initCapacitorHardwareBackStack();
		assert.ok(backCallback, "Capacitor App backButton listener must be registered");

		const closed: string[] = [];
		pushModalBackHandler("modal-base", () => {
			closed.push("base");
			return true;
		}, 10);
		pushModalBackHandler("modal-top", () => {
			closed.push("top");
			return true;
		}, 20);

		backCallback({ canGoBack: false });
		assert.deepEqual(closed, ["top"]);
		assert.equal(getModalBackStackDepth(), 1);
		assert.equal(exitCalled, 0);

		backCallback({ canGoBack: false });
		assert.deepEqual(closed, ["top", "base"]);
		assert.equal(getModalBackStackDepth(), 0);
		assert.equal(exitCalled, 0);

		backCallback({ canGoBack: false });
		assert.equal(exitCalled, 1, "Empty stack with !canGoBack delegates to App.exitApp");

		cleanup();
		assert.equal(listenerRemoved, true);
	});

	it("3. BroadcastChannel('dente-patient-display') broadcasts presentation updates and PatientPresentationStandaloneView stays isolated", () => {
		const posted: Array<{ channel: string; data: unknown }> = [];
		class FakeBroadcastChannel {
			readonly name: string;
			constructor(name: string) {
				this.name = name;
			}
			postMessage(data: unknown) {
				posted.push({ channel: this.name, data });
			}
			close() {}
		}
		(globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeBroadcastChannel;

		broadcastPatientDisplayPayload({
			clinicName: "Клиника Улыбка",
			patientName: "Петров И. С.",
			mode: "side_by_side",
			splitPercent: 65,
		});

		const channelNames = posted.map((p) => p.channel);
		assert.ok(channelNames.includes(DENTE_PATIENT_DISPLAY_CHANNEL));
		assert.ok(channelNames.includes(DENTE_PRESENTATION_SYNC_CHANNEL));

		const html = renderToStaticMarkup(
			createElement(PatientPresentationStandaloneView, {
				initialClinicName: "Клиника Улыбка",
				initialPatientName: "Петров И. С.",
				initialMode: "side_by_side",
			}),
		);
		assert.ok(html.includes('data-testid="patient-presentation-view"'));
		assert.equal(html.includes("₽"), false);
	});

	it("4. TelegramMiniAppView eliminates DenteClinicBot hardcode and integrates themeParams/BackButton/MainButton", () => {
		assert.equal(normalizeTelegramBotUsername("@my_clinic_bot"), "my_clinic_bot");
		assert.equal(normalizeTelegramBotUsername("bad bot!"), null);
		assert.equal(buildTelegramReferralLink({ botUsername: null, patientId: "p1" }), null);

		const ref = buildTelegramReferralLink({ botUsername: "@clinic_dente_bot", patientId: "p1" });
		assert.equal(ref?.botLink, "https://t.me/clinic_dente_bot?start=ref_p1");

		// Without configured bot username, zero DenteClinicBot leak
		const htmlWithoutBot = renderToStaticMarkup(
			createElement(TelegramMiniAppView, {
				organizationId: "org-1",
				patientId: "pat-1",
				initialTab: "emr",
			}),
		);
		assert.equal(htmlWithoutBot.includes("DenteClinicBot"), false);
		assert.ok(htmlWithoutBot.includes("Реферальная ссылка появится после настройки Telegram-бота клиники"));

		const htmlWithBot = renderToStaticMarkup(
			createElement(TelegramMiniAppView, {
				organizationId: "org-1",
				patientId: "pat-1",
				initialTab: "emr",
				telegramBotUsername: "smile_care_bot",
			}),
		);
		assert.equal(htmlWithBot.includes("DenteClinicBot"), false);
		assert.ok(htmlWithBot.includes("Отправить приглашение другу в Telegram"));

		// Verify themeParams, BackButton, MainButton wiring
		const cssVars = new Map<string, string>();
		const attrs = new Map<string, string>();
		const classSet = new Set<string>();
		const fakeDoc = {
			documentElement: {
				style: {
					setProperty: (k: string, v: string) => { cssVars.set(k, v); },
					removeProperty: (k: string) => cssVars.delete(k),
				},
				setAttribute: (k: string, v: string) => attrs.set(k, v),
				classList: {
					toggle: (cls: string, force?: boolean) => {
						if (force) classSet.add(cls);
						else classSet.delete(cls);
						return Boolean(force);
					},
				},
			},
		};

		let backShown = false;
		let mainText = "";
		let mainShown = false;
		const fakeTg: Record<string, unknown> = {
			colorScheme: "light",
			themeParams: {
				bg_color: "#f8fafc",
				text_color: "#0f172a",
				button_color: "#0f766e",
			},
			BackButton: {
				show: () => { backShown = true; },
				hide: () => { backShown = false; },
				onClick: () => {},
				offClick: () => {},
			},
			MainButton: {
				setText: (t: string) => { mainText = t; },
				show: () => { mainShown = true; },
				hide: () => { mainShown = false; },
				onClick: () => {},
				offClick: () => {},
			},
		};

		const cleanupTheme = applyTelegramThemeParams(fakeTg, fakeDoc);
		assert.equal(cssVars.get("--tg-theme-bg-color"), "#f8fafc");
		assert.equal(attrs.get("data-theme"), "light");
		assert.equal(classSet.has("light"), true);

		const cleanupBack = syncTelegramBackButton(fakeTg, true, () => {});
		assert.equal(backShown, true);

		const cleanupMain = syncTelegramMainButton(fakeTg, {
			visible: true,
			text: "Перейти к записи (2)",
			onClick: () => {},
		});
		assert.equal(mainShown, true);
		assert.equal(mainText, "Перейти к записи (2)");

		cleanupTheme();
		cleanupBack();
		cleanupMain();
		assert.equal(cssVars.has("--tg-theme-bg-color"), false);
		assert.equal(mainShown, false);
	});

	it("5. TabletPatientHandoffOverlay & verifyStaffExitPin work without hardcoded passwords and render clean UI", async () => {
		const html = renderToStaticMarkup(
			createElement(TabletPatientHandoffOverlay, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-100",
				patientName: "Смирнова Анна",
				clinicName: "Стоматология Улыбка",
				treatmentTiers: [
					{
						id: "tier-opt",
						tierLabel: "Оптимум",
						title: "Керамическая реставрация",
						summary: "Восстановление зуба 16 цельнокерамической накладкой",
						totalKopecks: 2450000,
						visitsLabel: "2 визита",
					},
				],
			}),
		);

		assert.ok(html.includes('data-testid="tablet-patient-handoff-overlay"'));
		assert.ok(html.includes('data-dente-modal-surface="true"'));
		assert.equal(html.includes("data-fullscreen-backdrop"), false);
		assert.ok(html.includes('data-testid="handoff-signature-canvas"'));
		assert.ok(html.includes('data-testid="btn-handoff-request-unlock"'));
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);

		// Kiosk back-stack lock: repeated Escape/Back must NEVER leak into underlying CRM modal
		let underlyingClosed = 0;
		let kioskBackCalls = 0;
		const unregisterUnder = pushModalBackHandler("crm-modal", () => {
			underlyingClosed++;
			return true;
		}, 15);
		const unregisterKiosk = registerPinnedKioskBackHandler("tablet-patient-handoff-overlay", () => {
			kioskBackCalls++;
			return true;
		}, 100);
		assert.equal(handleHardwareBackAction(), true);
		assert.equal(handleHardwareBackAction(), true);
		assert.equal(handleHardwareBackAction(), true);
		assert.equal(kioskBackCalls, 3, "Все 3 нажатия Back/Escape обязаны перехватываться киоском");
		assert.equal(underlyingClosed, 0, "Киоск не должен пропускать повторные Escape в CRM врача");
		unregisterKiosk();
		assert.equal(handleHardwareBackAction(), true);
		assert.equal(underlyingClosed, 1, "После выхода врача по PIN нижняя модалка снова обрабатывает Back");
		unregisterUnder();

		// PIN check rejects short PIN and refuses without token or verifier
		const shortRes = await verifyStaffExitPin("12");
		assert.equal(shortRes.ok, false);

		(globalThis as { window?: unknown }).window = { localStorage: { getItem: () => null } };
		const noTokenRes = await verifyStaffExitPin("4829");
		assert.equal(noTokenRes.ok, false);

		// Custom verifier works for valid PIN
		const okRes = await verifyStaffExitPin("4829", {
			onVerifyPin: async (p) => ({ ok: p === "4829" }),
		});
		assert.equal(okRes.ok, true);
	});

	it("6. Public assets diet invariants: radiology/proofs removed, server ONNX weights authorized & stripped from dist/APK, and auth-art <= 600 KB", () => {
		const repoRoot = fs.existsSync(path.resolve(process.cwd(), "apps/web"))
			? process.cwd()
			: path.resolve(process.cwd(), "../..");
		const webRoot = path.join(repoRoot, "apps/web");
		const publicDir = path.join(webRoot, "public");
		const distDir = path.join(webRoot, "dist");

		assert.equal(fs.existsSync(path.join(publicDir, "radiology")), false);
		assert.equal(fs.existsSync(path.join(publicDir, "proofs")), false);
		assert.equal(fs.existsSync(path.join(publicDir, "dente-preview.css")), false);

		// Server-only ONNX models under public/models/ (used by @dental/api cepha29OnnxEngine)
		// must be explicitly registered in MODEL_LICENSE_MANIFEST.json and excluded from built dist/APK.
		const publicModelsDir = path.join(publicDir, "models");
		if (fs.existsSync(publicModelsDir)) {
			const manifestRaw = fs.readFileSync(path.join(repoRoot, "MODEL_LICENSE_MANIFEST.json"), "utf8");
			const manifestParsed: unknown = JSON.parse(manifestRaw);
			const registeredPaths = new Set<string>();
			const trackedExts = new Set<string>([".onnx", ".gguf", ".bin"]);
			if (typeof manifestParsed === "object" && manifestParsed !== null) {
				if ("models" in manifestParsed && Array.isArray(manifestParsed.models)) {
					for (const entry of manifestParsed.models) {
						if (typeof entry === "object" && entry !== null && "path" in entry && typeof entry.path === "string") {
							registeredPaths.add(entry.path.replaceAll("\\", "/"));
						}
					}
				}
				if ("trackedExtensions" in manifestParsed && Array.isArray(manifestParsed.trackedExtensions)) {
					trackedExts.clear();
					for (const ext of manifestParsed.trackedExtensions) {
						if (typeof ext === "string") trackedExts.add(ext.toLowerCase());
					}
				}
			}
			const collectWeights = (dir: string, out: string[] = []): string[] => {
				for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
					const full = path.join(dir, entry.name);
					if (entry.isDirectory()) collectWeights(full, out);
					else if (entry.isFile() && trackedExts.has(path.extname(entry.name).toLowerCase())) {
						out.push(path.relative(repoRoot, full).replaceAll("\\", "/"));
					}
				}
				return out;
			};
			for (const relWeight of collectWeights(publicModelsDir)) {
				assert.ok(
					registeredPaths.has(relWeight),
					`Model weight ${relWeight} must be registered in MODEL_LICENSE_MANIFEST.json`,
				);
			}
		}
		if (fs.existsSync(distDir)) {
			assert.equal(
				fs.existsSync(path.join(distDir, "models")),
				false,
				"Built dist/models must be excluded so server-only ONNX weights never bloat Web dist or Android APK",
			);
		}

		const authArtDir = path.join(publicDir, "auth-art");
		let authArtBytes = 0;
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (entry.isFile()) authArtBytes += fs.statSync(full).size;
			}
		};
		walk(authArtDir);
		assert.ok(authArtBytes > 0 && authArtBytes <= 600 * 1024, `auth-art must be <= 600 KB, got ${authArtBytes} B`);
	});
});
