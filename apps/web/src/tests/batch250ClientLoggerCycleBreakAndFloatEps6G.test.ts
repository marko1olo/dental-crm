/**
 * batch250ClientLoggerCycleBreakAndFloatEps6G.test.ts — Strict 6G verification suite for:
 * 1. Breaking the real runtime cycle `clientLogger <-> staffTelemetryService <-> batchTransport <-> denteRequestHeaders`
 *    (plus transitive reverse edges via `apiResponseHandler` and `demoModeModules/predicates` -> `utils/logger`).
 *    Verifies DI debug loggers work standalone, clean up cleanly, preserve identical auth headers in
 *    `batchTransport.sendTelemetryBatch`, and auto-wire when `clientLogger` is loaded.
 * 2. IEEE-754 epsilon fix (`TROUGH_TOLERANCE_EPS = 1e-9`) in `modalStatePureHelpers.ts`:
 *    both `resolveFixedPanoTroughPreset` and `resolveVariableTroughThicknessMm` handle `1.15` / `0.85`
 *    and neighboring boundaries consistently without localStorage round-trip collisions.
 *
 * Strictly zero `fs.readFileSync` source-grep / size assertions. 100% synthetic data (152-ФЗ clean).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	denteClinicalMutationHeaders,
	extractStaffTokenClaims,
	getDenteAuthHeaders,
	setDenteRequestHeaderDebugLogger,
} from "../lib/denteRequestHeaders";
import {
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage";
import { sendTelemetryBatch } from "../services/logging/telemetry/batchTransport";
import {
	setDemoPredicateDebugLogger,
	setRuntimeDemoMode,
} from "../utils/demoModeModules/predicates";
import {
	resolveFixedPanoTroughPreset,
	resolveVariableTroughThicknessMm,
} from "../components/radiology/studioModal/state/modalStatePureHelpers";

function encodeBase64Url(input: string): string {
	return Buffer.from(input, "utf8")
		.toString("base64")
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

function createMemoryStorage(initial: Record<string, string> = {}) {
	const map = new Map<string, string>(Object.entries(initial));
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (key: string) => map.get(key) ?? null,
		key: (idx: number) => Array.from(map.keys())[idx] ?? null,
		removeItem: (key: string) => {
			map.delete(key);
		},
		setItem: (key: string, value: string) => {
			map.set(key, value);
		},
	};
}

describe("Batch250: clientLogger cycle break (DI), batchTransport auth headers & trough float epsilon", () => {
	const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

	beforeEach(() => {
		setRuntimeDemoMode(null);
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", {
			value: createMemoryStorage(),
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: { onLine: true, userAgent: "NodeBatch250Test" },
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		setDenteRequestHeaderDebugLogger(undefined);
		setDemoPredicateDebugLogger(undefined);
		setRuntimeDemoMode(null);
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		if (prevLocalStorage) {
			Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
		if (prevWindow) {
			Object.defineProperty(globalThis, "window", prevWindow);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (prevNavigator) {
			Object.defineProperty(globalThis, "navigator", prevNavigator);
		} else {
			Reflect.deleteProperty(globalThis, "navigator");
		}
	});

	it("1. clientLogger automatically wires denteRequestHeaders & predicates DI hooks on load", async () => {
		const { clientLogger } = await import("../services/logging/clientLogger.js");
		clientLogger.clearLogs();

		const malformedJsonSegment = encodeBase64Url("{invalid-token");
		assert.equal(extractStaffTokenClaims(`hdr.${malformedJsonSegment}.sig`).role, null);

		const boom = new Error("storage blocked");
		Object.defineProperty(globalThis, "window", {
			value: { location: { pathname: "/", search: "", hash: "", hostname: "localhost" } },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "localStorage", {
			value: {
				getItem() {
					throw boom;
				},
				setItem() {
					throw boom;
				},
				removeItem() {
					throw boom;
				},
			},
			configurable: true,
			writable: true,
		});
		setRuntimeDemoMode(true);

		const logs = clientLogger.getLogs();
		assert.ok(
			logs.some((l) => l.level === "DEBUG" && l.module === "Auth" && l.message.includes("denteRequestHeaders")),
			`clientLogger must observe malformed token payload via DI hook; got=${JSON.stringify(logs.map((l) => [l.level, l.module, l.message]))}`,
		);
		assert.ok(
			logs.some((l) => l.level === "DEBUG" && l.module === "DemoMode" && l.message.includes("localStorage unavailable")),
			`clientLogger must observe demo predicate storage failures via DI hook; got=${JSON.stringify(logs.map((l) => [l.level, l.module, l.message]))}`,
		);
	});

	it("2. denteRequestHeaders routes malformed JWT payload errors to DI logger, cleans up, and preserves claims/headers", () => {
		const events: Array<{ message: string; error: unknown; module: string }> = [];
		setDenteRequestHeaderDebugLogger((message, error, context) => {
			events.push({ message, error, module: context.module });
		});

		const malformedJsonSegment = encodeBase64Url("{broken-json");
		const badClaims = extractStaffTokenClaims(`hdr.${malformedJsonSegment}.sig`);
		assert.deepEqual(badClaims, {
			role: null,
			userId: null,
			clinicalRole: null,
			canSignMedicalRecords: false,
			isMedicalWorker: undefined,
			specialtiesCount: 0,
		});
		assert.equal(events.length, 1);
		assert.equal(events[0]?.module, "Auth");
		assert.ok(events[0]?.message.includes("denteRequestHeaders"));
		assert.ok(events[0]?.error instanceof SyntaxError);

		// Clearing DI logger prevents further invocations without throwing or breaking claims extraction
		setDenteRequestHeaderDebugLogger(undefined);
		const badClaimsAfterClear = extractStaffTokenClaims(`hdr.${malformedJsonSegment}.sig`);
		assert.equal(badClaimsAfterClear.role, null);
		assert.equal(events.length, 1);

		// Valid signed token payload continues to decode cleanly
		const validPayload = encodeBase64Url(
			JSON.stringify({
				role: "Doctor",
				sub: "01950000-0000-7000-8000-000000000099",
				clinicalRole: "surgeon",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				specialties: ["therapy", "surgery"],
			}),
		);
		const goodClaims = extractStaffTokenClaims(`hdr.${validPayload}.sig`);
		assert.equal(goodClaims.role, "doctor");
		assert.equal(goodClaims.userId, "01950000-0000-7000-8000-000000000099");
		assert.equal(goodClaims.clinicalRole, "surgeon");
		assert.equal(goodClaims.canSignMedicalRecords, true);
		assert.equal(goodClaims.isMedicalWorker, true);
		assert.equal(goodClaims.specialtiesCount, 2);

		// Auth header priority remains strictly staffToken || clinicToken with no admin secret
		Object.defineProperty(globalThis, "localStorage", {
			value: createMemoryStorage({
				dente_clinic_token: "clinic-tok-b250",
				dente_staff_token: "staff-tok-b250",
			}),
			configurable: true,
			writable: true,
		});
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const headers = getDenteAuthHeaders({ Accept: "application/json" });
		assert.equal(headers.Authorization, "Bearer staff-tok-b250");
		assert.equal(headers["x-dente-staff-token"], "staff-tok-b250");
		assert.equal(headers["x-dente-clinic-token"], "clinic-tok-b250");
		assert.equal(headers["x-dente-admin-secret"], undefined);
		assert.ok(typeof headers["X-Dente-Client-Version"] === "string" && headers["X-Dente-Client-Version"].length > 0);
	});

	it("3. demoModeModules/predicates routes storage failures to DI logger without utils/logger coupling", () => {
		const events: Array<{ message: string; error: unknown }> = [];
		setDemoPredicateDebugLogger((message, error) => {
			events.push({ message, error });
		});

		const storageBoom = new Error("quota/private-mode failure");
		Object.defineProperty(globalThis, "window", {
			value: { location: { pathname: "/", search: "", hash: "", hostname: "localhost" } },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "localStorage", {
			value: {
				getItem() {
					throw storageBoom;
				},
				setItem() {
					throw storageBoom;
				},
				removeItem() {
					throw storageBoom;
				},
			},
			configurable: true,
			writable: true,
		});

		setRuntimeDemoMode(true);
		assert.equal(events.length, 1);
		assert.ok(events[0]?.message.includes("localStorage unavailable"));
		assert.equal(events[0]?.error, storageBoom);

		setRuntimeDemoMode(null);
		setDemoPredicateDebugLogger(undefined);
		setRuntimeDemoMode(true);
		assert.equal(events.length, 1);
	});

	it("4. batchTransport.sendTelemetryBatch emits identical auth, version, correlation, and idempotency headers", async () => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createMemoryStorage({
				dente_clinic_token: "clinic-tok-transport",
				dente_staff_token: "staff-tok-transport",
			}),
			configurable: true,
			writable: true,
		});
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();

		const expected = denteClinicalMutationHeaders({ "Content-Type": "application/json" });
		let capturedUrl = "";
		let capturedHeaders: Record<string, string> = {};

		const mockFetch: typeof fetch = async (input, init) => {
			capturedUrl = String(input);
			const raw = init?.headers;
			if (raw && typeof raw === "object" && !Array.isArray(raw) && !(raw instanceof Headers)) {
				capturedHeaders = { ...raw };
			}
			return new Response(JSON.stringify({ success: true, count: 1 }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			});
		};

		const ok = await sendTelemetryBatch(
			[
				{
					id: "01950000-0000-7000-8000-000000000101",
					organizationId: "",
					actionType: "emr_open",
					entityType: "emr",
					entityId: "visit-b250-1",
					patientId: null,
					actorUserId: null,
					actorRole: "doctor",
					actorName: null,
					details: {},
					reason: null,
					clientTimestamp: "2026-01-10T10:00:00.000Z",
					ipAddress: null,
					userAgent: "NodeBatch250Test",
				},
			],
			mockFetch,
		);

		assert.equal(ok, true);
		assert.equal(capturedUrl, "/api/audit/events/batch");
		assert.equal(capturedHeaders.Authorization, expected.Authorization);
		assert.equal(capturedHeaders["x-dente-staff-token"], "staff-tok-transport");
		assert.equal(capturedHeaders["x-dente-clinic-token"], "clinic-tok-transport");
		assert.equal(capturedHeaders["X-Dente-Client-Version"], expected["X-Dente-Client-Version"]);
		assert.equal(capturedHeaders["Content-Type"], "application/json");
		assert.equal(capturedHeaders["x-dente-admin-secret"], undefined);
		assert.ok(typeof capturedHeaders["Idempotency-Key"] === "string" && capturedHeaders["Idempotency-Key"].length > 0);
		assert.ok(typeof capturedHeaders["x-correlation-id"] === "string" && capturedHeaders["x-correlation-id"].length > 0);
	});

	it("5. modalStatePureHelpers handles IEEE-754 boundaries (0.85, 0.1+1.05, 1.15, 1.16) and keeps variable round-trip parity", () => {
		// Exact IEEE-754 traps in Node v24:
		// Math.abs(1.15 - 1.0) === 0.1499999999999999 (already <= 0.15),
		// whereas Math.abs(0.85 - 1.0) === 0.15000000000000002 > 0.15
		// and Math.abs((0.1 + 1.05) - 1.0) === 0.15000000000000013 > 0.15.
		assert.ok(Math.abs(0.85 - 1.0) > 0.15);
		assert.ok(Math.abs((0.1 + 1.05) - 1.0) > 0.15);

		// Fixed preset classification
		assert.equal(resolveFixedPanoTroughPreset(0.84), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(0.85), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(1.0), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(0.1 + 1.05), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(1.15), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(1.16), "6.5mm");

		assert.equal(resolveFixedPanoTroughPreset(6.5), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(11.74), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(11.75), "12mm");
		assert.equal(resolveFixedPanoTroughPreset(12.25), "12mm");
		assert.equal(resolveFixedPanoTroughPreset(12.26), "6.5mm");

		assert.equal(resolveFixedPanoTroughPreset(24.49), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(24.5), "25mm");
		assert.equal(resolveFixedPanoTroughPreset(25.5), "25mm");
		assert.equal(resolveFixedPanoTroughPreset(25.51), "6.5mm");

		// Variable trough collision avoidance matches fixed preset epsilon boundaries
		for (const colliding of [
			undefined,
			null,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			0.85,
			1.0,
			0.1 + 1.05,
			1.15,
			6.25,
			6.5,
			6.75,
			11.75,
			12.0,
			12.25,
			24.5,
			25.0,
			25.5,
		]) {
			assert.equal(
				resolveVariableTroughThicknessMm(colliding),
				14.0,
				`Expected ${String(colliding)} mm to fall back to 14.0 mm`,
			);
		}
		assert.equal(resolveVariableTroughThicknessMm(0.84), 0.84);
		assert.equal(resolveVariableTroughThicknessMm(1.16), 1.16);
		assert.equal(resolveVariableTroughThicknessMm(15.7), 15.7);
	});
});
