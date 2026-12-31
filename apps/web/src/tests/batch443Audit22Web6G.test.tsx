/**
 * Batch443 Web 6G Verification Suite:
 * 1. buildShiftAutofillRequestBody emits honest draft payload (no 134/2.15/5/kraft_pouch/chemicalIndicatorControlPassed).
 * 2. SterilizationBatchCycleModal never fabricates fake АК-01..АК-05 options on Day 1.
 * 3. processBatchWithRetry replays DOCUMENT_DRAFT mutations to allowlisted REST endpoint with Idempotency-Key
 *    (and quarantines disallowed endpoints instead of routing them as "visit" to /api/sync/gateway).
 * 4. ctViewerBridge attaches auth headers and surfaces honest 401 message instead of ".EXE" fallback.
 * 5. DentalLabBleachGrid uses md: breakpoints and semantic CSS variables (no #ffffff/#ded9cc).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildShiftAutofillRequestBody } from "../components/sanpin/journalModules/useSanPinBatchActions";
import { SterilizationBatchCycleModal } from "../components/sanpin/SterilizationBatchCycleModal";
import { DentalLabBleachGrid } from "../components/lab/shades/DentalLabBleachGrid";
import { launchExternalCtViewer } from "../native/desktop/ctViewerBridge";
import { processBatchWithRetry } from "../services/offline/sync/syncBatchProcessor";
import type { OfflineMutation } from "../services/offline/types";

describe("Batch443 Web: SanPiN draft honesty, DOCUMENT_DRAFT replay, ctViewerBridge auth, bleach grid", () => {
	it("1. buildShiftAutofillRequestBody emits zero fabricated sterilization telemetry or passed flags", () => {
		const body = buildShiftAutofillRequestBody({
			targetPeriod: "shift",
			todayStr: "2026-12-31",
			year: 2026,
			month: 12,
			shiftAutoclave: { id: "dev-1", brandModelRu: "Автоклав тест", serialNumber: "", chamberVolumeLiters: 18 },
		});
		const serialized = JSON.stringify(body);
		assert.equal(serialized.includes("134"), false);
		assert.equal(serialized.includes("2.15"), false);
		assert.equal(serialized.includes("kraft_pouch"), false);
		assert.equal(serialized.includes("chemicalIndicatorControlPassed"), false);
		assert.equal(serialized.includes("actualTemperatureCelsius"), false);
	});

	it("2. SterilizationBatchCycleModal shows honest empty autoclave option instead of АК-01..АК-05", () => {
		const html = renderToStaticMarkup(
			React.createElement(SterilizationBatchCycleModal, {
				isOpen: true,
				onClose: () => {},
				isDemo: false,
			}),
		);
		assert.equal(html.includes("АК-01"), false);
		assert.equal(html.includes("АК-02"), false);
		assert.equal(html.includes("АК-03"), false);
		assert.equal(html.includes("АК-04"), false);
		assert.equal(html.includes("АК-05"), false);
	});

	it("3. processBatchWithRetry replays DOCUMENT_DRAFT to its allowlisted endpoint with Idempotency-Key and rejects unsafe endpoints", async () => {
		const seenCalls: Array<{ url: string; headers: Headers; method: string }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			seenCalls.push({
				url: String(input),
				headers: new Headers(init?.headers),
				method: init?.method ?? "GET",
			});
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		const validMut: OfflineMutation = {
			mutationId: "01940000-0000-7000-8000-000000000001",
			idempotencyKey: "01940000-0000-7000-8000-000000000001",
			entityType: "DOCUMENT_DRAFT",
			entityId: "01940000-0000-7000-8000-000000000010",
			action: "create",
			endpoint: "/api/documents/statutory/pdn-consent/01940000-0000-7000-8000-000000000010",
			payload: { allowMessengerNotifications: false },
			timestamp: "2026-12-31T10:00:00.000Z",
			timestampMs: Date.now(),
			status: "pending",
			retryCount: 0,
		};
		const badMut: OfflineMutation = {
			...validMut,
			mutationId: "01940000-0000-7000-8000-000000000002",
			endpoint: "https://evil.example.com/steal",
		};

		const res = await processBatchWithRetry({
			batch: [validMut, badMut],
			clientId: "test-client",
			gatewayUrl: "/api/sync/gateway",
			headers: { Authorization: "Bearer test-token" },
			maxRetries: 0,
			baseBackoffMs: 1,
			maxBackoffMs: 1,
			jitter: false,
			fetchImpl: mockFetch,
			emit: () => {},
		});

		assert.equal(res.appliedCount, 1);
		assert.equal(res.quarantinedCount, 1);
		assert.equal(seenCalls.length, 1);
		assert.equal(seenCalls[0]?.url, validMut.endpoint);
		assert.equal(seenCalls[0]?.method, "POST");
		assert.equal(seenCalls[0]?.headers.get("Idempotency-Key"), validMut.idempotencyKey);
	});

	it("4. ctViewerBridge sends Idempotency-Key and surfaces honest 401 message instead of .EXE fallback", async () => {
		const origWindow = Reflect.get(globalThis, "window");
		const origFetch = globalThis.fetch;
		let sentIdem = "";
		Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
		globalThis.fetch = (async (_url: URL | RequestInfo, init?: RequestInit) => {
			sentIdem = new Headers(init?.headers).get("Idempotency-Key") ?? "";
			return new Response("Unauthorized", { status: 401 });
		}) as typeof fetch;
		try {
			const res = await launchExternalCtViewer({ viewerId: "ez3d", studyPath: "study-1" });
			assert.equal(res.success, false);
			assert.ok(sentIdem.length > 0, "Expected Idempotency-Key header");
			assert.ok(res.error?.includes("Войдите"), `Expected 401 message, got: ${res.error}`);
		} finally {
			globalThis.fetch = origFetch;
			if (origWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true });
		}
	});

	it("5. DentalLabBleachGrid uses md: breakpoints and semantic tokens", () => {
		const html = renderToStaticMarkup(
			React.createElement(DentalLabBleachGrid, { selectedShade: "0M1", onSelectShade: () => {} }),
		);
		assert.ok(html.includes("md:flex-row"));
		assert.equal(html.includes("sm:flex-row"), false);
		assert.equal(html.includes("#ffffff"), false);
		assert.equal(html.includes("#ded9cc"), false);
	});
});
