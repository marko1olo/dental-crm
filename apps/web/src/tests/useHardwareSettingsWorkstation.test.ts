/**
 * apps/web/src/tests/useHardwareSettingsWorkstation.test.ts
 *
 * Wave S5-A Behavioral Verification for useHardwareSettings.ts:
 * - Electron getWorkstationIdentity() & browser localStorage passport resolution
 * - Strict sync payload serialization (compatible with Zod .strict() on /api/hardware/devices/sync)
 * - Honest error propagation in syncWorkstationHardwareDevices & fetchConfiguredHardwareDevices (0 silent swallow)
 * - Real DOM toggling of .low-spec-mode via applyLowSpecOverrideToDom
 */

import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, describe, it } from "node:test";
import {
	applyLowSpecOverrideToDom,
	buildHardwareDeviceSyncPayload,
	fetchConfiguredHardwareDevices,
	resolveLocalWorkstationPassport,
	syncWorkstationHardwareDevices,
	upsertWorkstationHeartbeatOnServer,
} from "../hooks/useHardwareSettings.js";
import { hasRealClinicAuthSession } from "../lib/denteRequestHeaders.js";
import { clearInMemoryStorageCache, resetInMemoryAuthTokens } from "../lib/safeLocalStorage.js";
import { setRuntimeDemoMode } from "../utils/demoModeModules/predicates.js";
import {
	createDefaultDeviceConfig,
	getHardwarePresetById,
} from "../services/hardware/hardwarePresets.js";
import { _resetEvaluatorStateForTests } from "../lib/hardwareCapabilities/index.js";

function createMemoryStorage() {
	const map = new Map<string, string>();
	return {
		getItem(key: string) {
			return map.get(key) ?? null;
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
		removeItem(key: string) {
			map.delete(key);
		},
		clear() {
			map.clear();
		},
	};
}

describe("Wave S5-A useHardwareSettings Workstation Bridge & Honest Sync", () => {
	const originalWindow = globalThis.window;
	const originalDocument = globalThis.document;
	const originalLocalStorage = globalThis.localStorage;

	afterEach(() => {
		_resetEvaluatorStateForTests();
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			globalThis.window = originalWindow;
		}
		if (originalDocument === undefined) {
			delete (globalThis as { document?: unknown }).document;
		} else {
			globalThis.document = originalDocument;
		}
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			globalThis.localStorage = originalLocalStorage;
		}
	});

	it("reads Electron workstation identity when running inside DENTE Desktop", async () => {
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			value: storage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: storage,
				denteDesktopNative: {
					isDesktop: true,
					platform: "win32",
					version: "0.1.0",
					async getWorkstationIdentity() {
						return {
							deviceFingerprint: "win-machine-fp-001",
							workstationId: "01950000-0000-7000-8000-000000000055",
							hostname: "CABINET-3",
							platform: "electron_win",
							displayName: "Кабинет 3 — Ортопедия",
							nodeRole: "client_workstation",
							lowSpecOverride: "force_low_spec",
						};
					},
				},
			},
			configurable: true,
			writable: true,
		});

		const passport = await resolveLocalWorkstationPassport();
		assert.equal(passport.deviceFingerprint, "win-machine-fp-001");
		assert.equal(passport.workstationId, "01950000-0000-7000-8000-000000000055");
		assert.equal(passport.displayName, "Кабинет 3 — Ортопедия");
		assert.equal(passport.platform, "electron_win");
		assert.equal(passport.lowSpecOverride, "force_low_spec");
	});

	it("syncWorkstationHardwareDevices sends workstationId + strict payload and throws honestly on HTTP error", async () => {
		const capturedRequests: Array<{ url: string; method: string; body: unknown }> = [];
		let failNextSync = false;

		const srv = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const bodyText = Buffer.concat(chunks).toString("utf8");
				const parsedBody = bodyText ? JSON.parse(bodyText) : null;
				capturedRequests.push({
					url: req.url ?? "",
					method: req.method ?? "GET",
					body: parsedBody,
				});

				if (req.url?.startsWith("/api/hardware/devices/sync")) {
					if (failNextSync) {
						res.writeHead(500, { "content-type": "application/json" });
						res.end(JSON.stringify({ message: "Ошибка записи в PG18" }));
						return;
					}
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							success: true,
							workstationId: "01950000-0000-7000-8000-000000000077",
							devices: [
								{
									id: "01950000-0000-7000-8000-000000000088",
									presetId: "vatech_ezdent",
									name: "Vatech EzDent-i",
									vendor: "Vatech",
									category: "radiography_2d",
									executablePath: "C:\\Vatech\\EzDent-i.exe",
									hotFolderPath: "C:\\DentalImages\\Vatech",
									protocol: "hot_folder",
									protocolTemplate: "",
									supportedExtensions: [".dcm"],
									isActive: true,
									autoAttachToVisit: true,
									status: "ready",
									statusMessage: "Готов",
									lastCheckedAt: null,
									latencyMs: 5,
								},
							],
						}),
					);
					return;
				}

				if (req.url?.startsWith("/api/hardware/devices")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							success: true,
							devices: [
								{
									id: "01950000-0000-7000-8000-000000000088",
									presetId: "vatech_ezdent",
									name: "Vatech EzDent-i",
									vendor: "Vatech",
									category: "radiography_2d",
									executablePath: "C:\\Vatech\\EzDent-i.exe",
									hotFolderPath: "C:\\DentalImages\\Vatech",
									protocol: "hot_folder",
									protocolTemplate: "",
									supportedExtensions: [".dcm"],
									isActive: true,
									autoAttachToVisit: true,
									status: "ready",
									statusMessage: "Готов",
									lastCheckedAt: null,
									latencyMs: 5,
								},
							],
						}),
					);
					return;
				}

				res.writeHead(404);
				res.end();
			});
		});

		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		const baseUrl = `http://127.0.0.1:${port}`;
		const localFetch: typeof fetch = (input, init) => {
			const urlStr = typeof input === "string" ? input : input.toString();
			return fetch(`${baseUrl}${urlStr}`, init);
		};

		try {
			const preset = getHardwarePresetById("vatech_ezdent");
			assert.ok(preset);
			const config = createDefaultDeviceConfig(preset, 1);
			const wsId = "01950000-0000-7000-8000-000000000077";

			// Verify strict payload omits client-only id
			const strictPayload = buildHardwareDeviceSyncPayload(config, wsId);
			assert.equal("id" in strictPayload, false);
			assert.equal(strictPayload.workstationId, wsId);

			const synced = await syncWorkstationHardwareDevices([config], wsId, localFetch);
			assert.equal(synced.length, 1);
			assert.equal(synced[0]?.name, "Vatech EzDent-i");
			assert.equal(capturedRequests[0]?.url, "/api/hardware/devices/sync");

			const fetched = await fetchConfiguredHardwareDevices(wsId, localFetch);
			assert.equal(fetched.length, 1);
			assert.equal(
				capturedRequests[1]?.url,
				`/api/hardware/devices?scope=configured&workstationId=${wsId}`,
			);

			// Honest error propagation on HTTP 500
			failNextSync = true;
			await assert.rejects(
				() => syncWorkstationHardwareDevices([config], wsId, localFetch),
				/Ошибка записи в PG18/,
			);
		} finally {
			await new Promise<void>((resolve) => srv.close(() => resolve()));
		}
	});

	it("toggles .low-spec-mode DOM class and data attributes via applyLowSpecOverrideToDom", () => {
		const attrs = new Map<string, string>();
		const classes = new Set<string>();
		const mockRoot = {
			setAttribute(name: string, val: string) {
				attrs.set(name, val);
			},
			getAttribute(name: string) {
				return attrs.get(name) ?? null;
			},
			removeAttribute(name: string) {
				attrs.delete(name);
			},
			classList: {
				add(...tokens: string[]) {
					for (const t of tokens) classes.add(t);
				},
				remove(...tokens: string[]) {
					for (const t of tokens) classes.delete(t);
				},
				contains(token: string) {
					return classes.has(token);
				},
			},
		};
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			value: storage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: storage, location: { search: "" } },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "document", {
			value: {
				documentElement: mockRoot,
				createElement() {
					return {
						width: 0,
						height: 0,
						getContext() {
							return null;
						},
					};
				},
			},
			configurable: true,
			writable: true,
		});

		applyLowSpecOverrideToDom("force_low_spec");
		assert.equal(classes.has("low-spec-mode"), true);
		assert.equal(attrs.get("data-low-spec"), "true");

		applyLowSpecOverrideToDom("force_full");
		assert.equal(classes.has("low-spec-mode"), false);
		assert.equal(attrs.get("data-low-spec"), undefined);
		assert.equal(attrs.get("data-perf-tier"), "balanced");

		applyLowSpecOverrideToDom("auto");
		assert.equal(storage.getItem("dente:hardware-tier-override"), null);
	});

	it("guards workstation heartbeat against demo showcase sessions while keeping real errors honest", async () => {
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			value: storage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: storage, location: { search: "?demo=1&role=owner", hash: "#settings/hardware?domain=audio" } },
			configurable: true,
			writable: true,
		});

		try {
			// Demo URL without real tokens -> heartbeat must not fire
			setRuntimeDemoMode(null);
			assert.equal(hasRealClinicAuthSession(), false);

			// Demo tokens stored in localStorage outside ?demo=1 -> still not a real session
			setRuntimeDemoMode(null);
			Object.defineProperty(globalThis, "window", {
				value: { localStorage: storage, location: { search: "", hash: "#settings/preferences" } },
				configurable: true,
				writable: true,
			});
			storage.removeItem("dente_demo_showcase");
			storage.setItem("dente_clinic_token", "demo-showcase-token-owner");
			storage.setItem("dente_staff_token", "demo-showcase-staff-token-owner");
			assert.equal(hasRealClinicAuthSession(), false);

			// Real signed tokens outside demo -> allowed
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			storage.setItem("dente_clinic_token", "eyJhbGciOiJIUzI1NiJ9.eyJvcmdJZCI6IjEifQ.sig");
			storage.setItem("dente_staff_token", "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoib3duZXIifQ.sig");
			assert.equal(hasRealClinicAuthSession(), true);

			// Real tokens BUT active ?demo=1 URL -> blocked from mutating showcase DB
			Object.defineProperty(globalThis, "window", {
				value: { localStorage: storage, location: { search: "?demo=1", hash: "#settings/preferences" } },
				configurable: true,
				writable: true,
			});
			assert.equal(hasRealClinicAuthSession(), false);
		} finally {
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			setRuntimeDemoMode(null);
		}

		// Honest 403 propagation when upsertWorkstationHeartbeatOnServer is explicitly invoked
		const failingFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({ message: "Недостаточно прав для регистрации рабочего места" }),
				{ status: 403, headers: { "content-type": "application/json" } },
			);
		await assert.rejects(
			() =>
				upsertWorkstationHeartbeatOnServer(
					{
						workstationId: null,
						deviceFingerprint: "web-test-fp",
						displayName: "Тестовый ПК",
						platform: "web_desktop",
						nodeRole: "client_workstation",
						lowSpecOverride: "auto",
					},
					failingFetch,
				),
			/Недостаточно прав для регистрации рабочего места/,
		);
	});
});
