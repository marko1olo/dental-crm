/**
 * @file apps/web/src/components/copilot/__tests__/unauth401GuardsAndLoginHydration6G.test.tsx
 * @description 6G tests verifying zero unauthenticated 401 calls before login,
 * honest hydration once staffToken/clinicToken appears without reload,
 * and memory reset on logout.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	createRemoteSession,
	deleteRemoteSession,
	fetchCopilotSessionEvents,
	fetchRemoteMemoryFacts,
	fetchRemoteMessages,
	fetchRemoteSessions,
	fetchRemoteSettings,
	fetchSpeechGatewayHealth,
	saveRemoteMemoryFacts,
	saveRemoteSettings,
	stopRemoteCopilotRun,
	updateRemoteSession,
} from "../../../store/copilotSessionApi";
import { useCopilotStore } from "../../../store/copilotStore";
import {
	deleteOnDeviceSttModelClient,
	downloadOnDeviceSttModelClient,
	fetchOnDeviceSttStatus,
} from "../../../services/voice/onDeviceSttService";
import { hydrateCopilotThreadMessages } from "../studio/copilotStudioHelpers";
import { hasClinicalAuthToken } from "../../../lib/denteRequestHeaders";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";

const SESSION_UUID = "01945000-0000-7000-8000-000000000901";

describe("Unauth 401 guards for /api/agent/* and /api/speech/*", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	let requestedUrls: string[] = [];

	beforeEach(() => {
		requestedUrls = [];
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		setRuntimeDemoMode(false);
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			requestedUrls.push(url);
			if (url.includes("/api/agent/memory")) {
				return new Response(
					JSON.stringify({ data: { memoryFacts: [{ id: "m-1", category: "preference", fact: "Без адреналина", createdAt: "2026-12-20" }] } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/settings")) {
				return new Response(
					JSON.stringify({ data: { settings: { trustLevel: "balanced" } } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/messages")) {
				return new Response(
					JSON.stringify({ data: { messages: [{ id: "msg-1", role: "user", content: "Зуб 36" }] } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/sessions")) {
				return new Response(
					JSON.stringify({ data: { sessions: [{ id: SESSION_UUID, summary: "Осмотр", updatedAt: new Date().toISOString() }] } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/speech/gateway-health")) {
				return new Response(
					JSON.stringify({ data: { totalAvailableKeys: 1, totalConfiguredKeys: 1, serverTranscriptionEnabled: true } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/speech/on-device/status")) {
				return new Response(
					JSON.stringify({
						data: {
							storageRootPath: "C:\\models\\stt",
							excludedFromBackup: true,
							hardwareTier: "potato_4gb",
							systemRamMb: 4096,
							activeMutexHolder: null,
							readyEngineCount: 0,
							models: [],
							warnings: [],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;
	});

	afterEach(() => {
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		Object.defineProperty(globalThis, "window", {
			value: originalWindow,
			configurable: true,
			writable: true,
		});
	});

	it("makes 0 fetch calls to /api/agent/* and /api/speech/* when no auth token is present", async () => {
		assert.equal(hasClinicalAuthToken(), false);

		assert.equal(await fetchRemoteSessions(), null);
		assert.equal(await fetchRemoteMemoryFacts(), null);
		assert.equal(await fetchRemoteSettings(), null);
		assert.equal(await fetchRemoteMessages(SESSION_UUID), null);
		assert.equal(await createRemoteSession({ id: SESSION_UUID, title: "Тест" }), false);
		assert.equal(await updateRemoteSession(SESSION_UUID, { summary: "Обновлено" }), false);
		assert.equal(await deleteRemoteSession(SESSION_UUID), false);
		assert.equal(await fetchCopilotSessionEvents(SESSION_UUID, 0), null);
		assert.equal(await stopRemoteCopilotRun(SESSION_UUID, SESSION_UUID), false);
		assert.equal(await saveRemoteMemoryFacts([]), false);
		assert.equal(await saveRemoteSettings({}), false);
		assert.equal(await fetchSpeechGatewayHealth(), null);
		assert.equal(await hydrateCopilotThreadMessages(SESSION_UUID), null);

		const sttStatus = await fetchOnDeviceSttStatus();
		assert.equal(sttStatus.ok, false);
		const sttDownload = await downloadOnDeviceSttModelClient("gigaam-v3-e2e-ctc-int8");
		assert.equal(sttDownload.ok, false);
		const sttDelete = await deleteOnDeviceSttModelClient("gigaam-v3-e2e-ctc-int8");
		assert.equal(sttDelete.ok, false);

		await useCopilotStore.getState().hydrateSessionsFromBackend();
		await useCopilotStore.getState().loadRemoteSettings();
		await useCopilotStore.getState().loadThreadMessages(SESSION_UUID);

		assert.deepEqual(requestedUrls, [], "Unauthenticated client must perform 0 requests");
	});

	it("fires requests and hydrates once staffToken appears, even without demo fallback", async () => {
		assert.equal(await fetchRemoteSessions(), null);
		assert.equal(requestedUrls.length, 0);

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-jwt-live");
		assert.equal(hasClinicalAuthToken(), true);

		const [sessions, memoryFacts, settings, health, sttStatus] = await Promise.all([
			fetchRemoteSessions(),
			fetchRemoteMemoryFacts(),
			fetchRemoteSettings(),
			fetchSpeechGatewayHealth(),
			fetchOnDeviceSttStatus(),
		]);

		assert.equal(sessions?.length, 1);
		assert.equal(memoryFacts?.length, 1);
		assert.equal(settings?.trustLevel, "balanced");
		assert.equal(health?.totalAvailableKeys, 1);
		assert.equal(sttStatus.ok, true);
		assert.equal(requestedUrls.length, 5);
		assert.ok(requestedUrls.some((u) => u.includes("/api/agent/sessions")));
		assert.ok(requestedUrls.some((u) => u.includes("/api/agent/memory")));
		assert.ok(requestedUrls.some((u) => u.includes("/api/agent/settings")));
		assert.ok(requestedUrls.some((u) => u.includes("/api/speech/gateway-health")));
		assert.ok(requestedUrls.some((u) => u.includes("/api/speech/on-device/status")));
	});

	it("never treats demo showcase flag alone as a clinical auth token for unauth guards", async () => {
		setRuntimeDemoMode(true);
		assert.equal(hasClinicalAuthToken(), false);
		assert.equal(await fetchSpeechGatewayHealth(), null);
		const sttStatus = await fetchOnDeviceSttStatus();
		assert.equal(sttStatus.ok, false);
		assert.equal(requestedUrls.length, 0);
	});

	it("resets copilot in-memory session state on resetSessionState (logout hygiene)", async () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-jwt-live");
		await useCopilotStore.getState().hydrateSessionsFromBackend();
		assert.equal(useCopilotStore.getState().threads.length, 1);
		assert.equal(useCopilotStore.getState().memoryFacts.length, 1);

		useCopilotStore.getState().resetSessionState();
		assert.equal(useCopilotStore.getState().threads.length, 0);
		assert.equal(useCopilotStore.getState().memoryFacts.length, 0);
		assert.equal(useCopilotStore.getState().activeThreadId, "");
		assert.deepEqual(useCopilotStore.getState().threadMessages, {});
		assert.equal(useCopilotStore.getState().activeDiff, null);
		assert.equal(useCopilotStore.getState().unconfirmedDraft, null);
	});

	it("drops late in-flight hydration responses after logout (race condition guard)", async () => {
		let resolveDelayedMemory: ((res: Response) => void) | null = null;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (url.includes("/api/agent/memory")) {
				return new Promise<Response>((resolve) => {
					resolveDelayedMemory = resolve;
				});
			}
			return new Response(JSON.stringify({ data: {} }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-user-a");
		const inFlight = useCopilotStore.getState().hydrateSessionsFromBackend();

		// User logs out before the network response returns
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		useCopilotStore.getState().resetSessionState();

		resolveDelayedMemory?.(
			new Response(
				JSON.stringify({
					data: {
						memoryFacts: [
							{ id: "leaked-a", category: "preference", fact: "Секрет врача А", createdAt: "2026-12-20" },
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		await inFlight;

		assert.equal(
			useCopilotStore.getState().memoryFacts.length,
			0,
			"Stale response from previous session must never leak into store after logout",
		);
	});
});
