import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { AiAndVoiceSection } from "../../../features/settings-onboarding/sections/ai/AiAndVoiceSection";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	clearInMemoryStorageCache,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import {
	canNotifyOnlineManifestRecovery,
	ensureBrowserOnlineManifestSyncWatcher,
	extractManifestModelOptions,
	fetchSanitizedModelManifest,
	notifyClientOnlineRecovered,
} from "../../../services/ai/modelManifestClient";
import {
	isAllowedLanMeshBaseUrl,
	LanMeshReplicationService,
} from "../../../services/offline/lanMeshReplicationService";
import { enqueueOfflineMutation } from "../../../services/offline/storage/syncQueue/idbBatchOperations";
import {
	clearSyncedOfflineMutations,
	getOfflineMutationById,
	updateOfflineMutationStatus,
} from "../../../services/offline/storage/syncQueue/idbMutationCrud";
import { inMemoryMutationsMap } from "../../../services/offline/storage/idbMemory";
import { useCopilotStore } from "../../../store/copilotStore";
import { useVisitStore } from "../../../store/visitStore";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { AiActionUndoBar } from "../AiActionUndoBar";
import { CopilotSettingsModal } from "../CopilotSettingsModal";
import {
	CopilotVoiceStenographer,
	parseDictatedToothCommands,
} from "../CopilotVoiceStenographer";
import { syncVisitStoreWithAction } from "../actionConfirm/actionConfirmStoreSync";
import { executeCopilotStudioApiTool } from "../studio/copilotStudioHelpers";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() { return map.size; },
		clear() { map.clear(); },
		getItem(key: string) { return map.get(key) ?? null; },
		key(index: number) { return Array.from(map.keys())[index] ?? null; },
		removeItem(key: string) { map.delete(key); },
		setItem(key: string, value: string) { map.set(key, String(value)); },
	};
}

function makeSyntheticRoleJwt(role: string): string {
	const enc = (obj: Record<string, unknown>) =>
		Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
	return `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ role })}.sig`;
}

describe("Batch437 Audit09: Outbox Org Isolation, LAN Mesh, Manifest, ActionSync & Copilot UX (6G)", () => {
	const origWindow = globalThis.window;
	const origLocalStorage = globalThis.localStorage;
	const origFetch = globalThis.fetch;
	let mockStorage: Storage;

	beforeEach(() => {
		clearInMemoryStorageCache();
		inMemoryMutationsMap.clear();
		mockStorage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: mockStorage });
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: Object.assign(new EventTarget(), {
				localStorage: mockStorage,
				location: { hash: "#schedule", hostname: "localhost", origin: "http://127.0.0.1:5173" },
				matchMedia: () => ({ matches: false }),
			}),
		});
		setRuntimeDemoMode(false);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-b437-jwt");
		useVisitStore.setState({
			visitToothStateByCode: {},
			visitAiDiagnosesByCode: {},
		});
	});

	afterEach(() => {
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		inMemoryMutationsMap.clear();
		globalThis.fetch = origFetch;
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: origWindow });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: origLocalStorage });
	});

	it("1. clearSyncedOfflineMutations(orgId) wipes only synced rows of target organization and fails closed when omitted", async () => {
		const mASynced = await enqueueOfflineMutation({ entityType: "patient", entityId: "p-a1", organizationId: "org-a", payload: { n: 1 } });
		const mAPending = await enqueueOfflineMutation({ entityType: "patient", entityId: "p-a2", organizationId: "org-a", payload: { n: 2 } });
		const mBSynced = await enqueueOfflineMutation({ entityType: "patient", entityId: "p-b1", organizationId: "org-b", payload: { n: 3 } });

		await updateOfflineMutationStatus(mASynced.mutationId, "synced");
		await updateOfflineMutationStatus(mBSynced.mutationId, "synced");

		assert.equal(await clearSyncedOfflineMutations(), 0, "Omitting orgId must fail closed");
		assert.equal(await clearSyncedOfflineMutations(""), 0);
		assert.equal(await clearSyncedOfflineMutations("unscoped_pending"), 0);
		assert.ok(await getOfflineMutationById(mASynced.mutationId));
		assert.ok(await getOfflineMutationById(mBSynced.mutationId));

		const removed = await clearSyncedOfflineMutations("org-a");
		assert.equal(removed, 1);
		assert.equal(await getOfflineMutationById(mASynced.mutationId), null);
		assert.ok(await getOfflineMutationById(mAPending.mutationId), "Pending org-a row must survive");
		assert.ok(await getOfflineMutationById(mBSynced.mutationId), "Synced org-b row must survive");
	});

	it("2. LanMeshReplicationService isolates peers by orgId, validates TLS/LAN URLs, persists vector clock, and resets on logout", async () => {
		assert.equal(isAllowedLanMeshBaseUrl("https://mesh.example.com"), false, "Public HTTPS host must be rejected by LAN mesh SSRF guard");
		assert.equal(isAllowedLanMeshBaseUrl("https://192.168.1.25:4443"), true);
		assert.equal(isAllowedLanMeshBaseUrl("http://192.168.1.25:4100"), true);
		assert.equal(isAllowedLanMeshBaseUrl("http://127.0.0.1:4100"), true);
		assert.equal(isAllowedLanMeshBaseUrl("http://public-attacker.example.com:4100"), false);
		assert.equal(isAllowedLanMeshBaseUrl("http://user:pass@192.168.1.25:4100"), false);
		assert.equal(isAllowedLanMeshBaseUrl("ftp://192.168.1.25"), false);

		const mesh = new LanMeshReplicationService();
		mesh.configure({ organizationId: "org-a", nodeRole: "doctor_tablet" });

		const foreignPeer = {
			nodeId: "peer-b",
			role: "primary_server" as const,
			name: "Foreign Peer",
			organizationId: "org-b",
			baseUrl: "http://192.168.1.50:4100",
			ipAddresses: ["192.168.1.50"],
			port: 4100,
			lastSeenIso: new Date().toISOString(),
			status: "online" as const,
		};
		const publicHttpPeer = {
			...foreignPeer,
			nodeId: "peer-evil",
			organizationId: "org-a",
			baseUrl: "http://evil.example.com/steal",
		};
		const validPeer = {
			...foreignPeer,
			nodeId: "peer-a",
			organizationId: "org-a",
			baseUrl: "http://192.168.1.60:4100",
		};

		mesh.registerPeerNode(foreignPeer);
		mesh.registerPeerNode(publicHttpPeer);
		assert.equal(mesh.getKnownPeers().length, 0, "Foreign and non-LAN HTTP peers must be rejected");

		let fetchCalls = 0;
		const blockedRes = await mesh.replicateWithPeer(foreignPeer, {
			fetchImpl: async () => { fetchCalls += 1; return new Response("{}"); },
		});
		assert.equal(blockedRes, null);
		assert.equal(fetchCalls, 0, "Bearer token must NEVER be sent to a foreign-org peer");

		mesh.registerPeerNode(validPeer);
		assert.equal(mesh.getKnownPeers().length, 1);

		await mesh.replicateWithPeer(validPeer, {
			fetchImpl: async (_url, init) => {
				const req = JSON.parse(String(init?.body ?? "{}")) as { exchangeId: string };
				return new Response(JSON.stringify({
					exchangeId: req.exchangeId,
					responderNodeId: "peer-a",
					responderVectorClock: { "peer-a": 7 },
					processedMutationsCount: 0,
					appliedMutationsCount: 0,
					mergedMutationsCount: 0,
					duplicateMutationsCount: 0,
					returnMutations: [],
					results: [],
					responderTime: new Date().toISOString(),
				}), { status: 200, headers: { "Content-Type": "application/json" } });
			},
		});
		assert.equal(mesh.getVectorClock()["peer-a"], 7);

		// Simulate reload for org-a: vector clock restores from org-scoped storage
		const reloaded = new LanMeshReplicationService();
		reloaded.configure({ organizationId: "org-a" });
		assert.equal(reloaded.getVectorClock()["peer-a"], 7, "Persisted vector clock must restore per orgId");

		// Logout clears peers and orgId
		mesh.configure({ organizationId: undefined });
		assert.equal(mesh.getKnownPeers().length, 0);
		assert.equal(mesh.getVectorClock()["peer-a"], undefined);
	});

	it("3. modelManifestClient excludes tts_*/stt_* from LLM options, avoids double unwrap, and refcounts online watcher", async () => {
		const options = extractManifestModelOptions({
			manifestVersion: 2,
			slots: {
				chairside_fast: { provider: "gemini", models: ["fast-model-v1"] },
				tts_cloud: { provider: "gemini", models: ["tts-only-voice"] },
				stt_live_translate: { provider: "gemini", models: ["translate-only-audio"] },
				stt_cloud_live: { provider: "gemini", models: ["stt-only-audio"] },
			},
		});
		assert.deepEqual(options.map((o) => o.id), ["fast-model-v1"]);

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					data: {
						manifest: {
							slots: {
								clinical_reasoning: { provider: "gemini", models: ["reasoning-v2"] },
							},
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const manifestRes = await fetchSanitizedModelManifest();
		assert.equal(manifestRes.ok, true);
		assert.deepEqual(manifestRes.models.map((m) => m.id), ["reasoning-v2"]);

		// Refcount watcher: 2 mounts, unmount 1 -> still fires on 'online' for system.secrets.write roles; unmount 2 -> stops firing
		let onlineHits = 0;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			if (String(input).includes("/api/ai/models/network-online")) {
				onlineHits += 1;
			}
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		// Non-privileged roles, opaque token without role, demo token, and demo mode MUST NOT call /network-online (no 403 noise)
		for (const deniedToken of [
			"staff-b437-jwt",
			"demo-showcase-staff-token-owner",
			makeSyntheticRoleJwt("doctor"),
			makeSyntheticRoleJwt("registrar"),
			makeSyntheticRoleJwt("admin"),
			makeSyntheticRoleJwt("head_doctor"),
			makeSyntheticRoleJwt("senior_admin"),
			makeSyntheticRoleJwt("accountant"),
		]) {
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, deniedToken);
			assert.equal(canNotifyOnlineManifestRecovery(), false, `Token ${deniedToken} must not trigger /network-online`);
			await notifyClientOnlineRecovered();
		}
		assert.equal(onlineHits, 0, "Denied roles/tokens must generate zero /network-online requests");

		setRuntimeDemoMode(true);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, makeSyntheticRoleJwt("owner"));
		assert.equal(canNotifyOnlineManifestRecovery(), false, "Runtime demo mode must not trigger /network-online");
		await notifyClientOnlineRecovered();
		assert.equal(onlineHits, 0);
		setRuntimeDemoMode(false);

		for (const allowedRole of ["system_admin", "director", "owner"]) {
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, makeSyntheticRoleJwt(allowedRole));
			assert.equal(canNotifyOnlineManifestRecovery(), true, `Role ${allowedRole} must be allowed to notify /network-online`);
		}

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, makeSyntheticRoleJwt("owner"));
		const unsub1 = ensureBrowserOnlineManifestSyncWatcher();
		const unsub2 = ensureBrowserOnlineManifestSyncWatcher();
		unsub1();
		unsub1(); // idempotent double cleanup
		window.dispatchEvent(new Event("online"));
		assert.equal(onlineHits, 1, "Listener must remain active while second subscriber is mounted");
		unsub2();
		window.dispatchEvent(new Event("online"));
		assert.equal(onlineHits, 1, "Listener must be removed after last subscriber unmounts");
	});

	it("4. actionConfirmStoreSync uses exact action maps (no 'implant'->'plan', honest missing/extracted/root/mobility/implant, draft not 'done')", () => {
		syncVisitStoreWithAction("create_implant_passport", { teeth: [36] });
		assert.equal(useVisitStore.getState().visitToothStateByCode["36"], undefined, "'implant' must NOT match 'plan'");

		syncVisitStoreWithAction("crm_call", { domain: "odontogram", action: "extract_tooth", args: { toothNumber: 18 } });
		assert.equal(useVisitStore.getState().visitToothStateByCode["18"], "missing");

		syncVisitStoreWithAction("update_tooth_status", { toothNumber: 16, state: "implant" });
		assert.equal(useVisitStore.getState().visitToothStateByCode["16"], "done");

		syncVisitStoreWithAction("update_tooth_status", { toothNumber: 26, state: "mobility_2" });
		assert.equal(useVisitStore.getState().visitToothStateByCode["26"], "treatment");

		syncVisitStoreWithAction("update_tooth_status", { toothNumber: 46, state: "periodontitis" });
		assert.equal(useVisitStore.getState().visitToothStateByCode["46"], "pulpitis");

		syncVisitStoreWithAction("generate_clinical_protocol_entry", { tooth: 14, diagnosis: "K02.1" });
		assert.equal(useVisitStore.getState().visitToothStateByCode["14"], "treatment", "Draft protocol must NOT set tooth badge to 'done'");
	});

	it("5. CopilotVoiceStenographer parses ALL dictated teeth ('зубы 16, 26 кариес, 36 пульпит'), renders Russian labels & DenteTextarea with single VU button", () => {
		const multiSuffix = parseDictatedToothCommands("зубы 16, 26 кариес, 36 пульпит", null, null);
		assert.deepEqual(
			multiSuffix.map((c) => ({ tooth: c.toothNumber, state: c.toothState })),
			[
				{ tooth: 16, state: "caries" },
				{ tooth: 26, state: "caries" },
				{ tooth: 36, state: "pulpitis" },
			],
		);

		const multiPrefix = parseDictatedToothCommands("кариес 16, 26; пульпит 36", null, null);
		assert.deepEqual(
			multiPrefix.map((c) => ({ tooth: c.toothNumber, state: c.toothState })),
			[
				{ tooth: 16, state: "caries" },
				{ tooth: 26, state: "caries" },
				{ tooth: 36, state: "pulpitis" },
			],
		);

		const html = renderToStaticMarkup(
			React.createElement(CopilotVoiceStenographer, {
				isOpen: true,
				patientName: "Тестова Т.Т.",
				initialTranscript: "зубы 16, 26 кариес, 36 пульпит",
				onClose: () => {},
			}),
		);
		assert.ok(html.includes("<textarea"), "Must use DenteTextarea instead of contentEditable");
		assert.equal(html.includes("contenteditable"), false);
		assert.equal(html.includes("(caries)"), false, "Must NOT leak raw English enum (caries)");
		assert.ok(html.includes("Зуб 16 (кариес)"));
		assert.ok(html.includes("Зуб 26 (кариес)"));
		assert.ok(html.includes("Зуб 36 (пульпит)"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.match(html, /<button[^>]*copilot-stenographer-vu-meter/);
	});

	it("6. copilotStudioHelpers omits confirmed:true, differentiates 403 codes, and removes 'успешно'", async () => {
		const capturedBodies: Array<Record<string, unknown>> = [];
		const logs: Array<{ resultSummary: string; status: string }> = [];
		const toasts: string[] = [];
		const unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload.text);
		});
		try {
			globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
				capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
				const idx = capturedBodies.length;
				if (idx === 1) return new Response(JSON.stringify({ error: "CONFIRMATION_REQUIRED" }), { status: 403 });
				if (idx === 2) return new Response(JSON.stringify({ error: "TAINT_LOCKED" }), { status: 403 });
				if (idx === 3) return new Response(JSON.stringify({ error: "FORBIDDEN_ROLE" }), { status: 403 });
				if (idx === 4) return new Response(JSON.stringify({ error: "DESKTOP_DENIED" }), { status: 403 });
				return new Response(JSON.stringify({ ok: true, data: { ok: true } }), { status: 200 });
			}) as typeof fetch;

			for (let i = 0; i < 5; i++) {
				await executeCopilotStudioApiTool({
					toolKey: "update_tooth_status",
					payload: { toothNumber: 16, state: "caries" },
					activeThreadId: "01945000-0000-7000-8000-000000000001",
					runtimeMode: "web_browser",
					addToolLog: (l) => logs.push({ resultSummary: l.resultSummary, status: l.status }),
				});
			}

			assert.equal(capturedBodies[0]?.confirmed, undefined, "Direct tool call must NOT send confirmed:true");
			assert.ok(logs[0]?.resultSummary.includes("подтверждение"));
			assert.ok(logs[1]?.resultSummary.includes("внешних данных"));
			assert.ok(logs[2]?.resultSummary.includes("роли"));
			assert.ok(logs[3]?.resultSummary.includes("десктопном приложении"));
			assert.equal(logs[4]?.status, "success");
			assert.equal(logs[4]?.resultSummary.includes("успешно"), false);
			assert.equal(toasts.length, 5);
			assert.equal(toasts.some((t) => t.toLowerCase().includes("успешно")), false);
			assert.ok(toasts[0]?.includes("подтверждение"));
			assert.ok(toasts[1]?.includes("внешних данных"));
			assert.ok(toasts[2]?.includes("роли"));
			assert.ok(toasts[3]?.includes("десктопном приложении"));
		} finally {
			unsubToast();
		}
	});

	it("7. CopilotSettingsModal hides Windows radiology paths on web, AiAndVoiceSection starts neutral, AiActionUndoBar supports batch switching, and updateSettings returns false on 500", async () => {
		useCopilotStore.setState({
			settings: {
				...useCopilotStore.getState().settings,
				runtimeMode: "web_browser",
				localDropzonePath: "C:\\Radiology\\Export",
			},
		});
		const modalHtml = renderToStaticMarkup(
			React.createElement(CopilotSettingsModal, {
				isOpen: true,
				embedded: true,
				initialTab: "radiology",
				onClose: () => {},
			}),
		);
		assert.equal(modalHtml.includes("C:\\Radiology\\Export"), false, "Web mode must NOT expose Windows C:\\ paths");
		assert.equal(modalHtml.includes("Папка КЛКТ на ПК"), false, "Web mode must hide desktop radiology tab");

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const aiSectionHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
					React.createElement(AiAndVoiceSection, {
						resolvedSubTab: "main",
						renderRegistryList: () => null,
						skipManifestFetch: true,
					}),
				),
			),
		);
		assert.ok(aiSectionHtml.includes("Проверяю диктовку"), "Must NOT show optimistic green Диктовка готова before server responds");
		assert.equal(aiSectionHtml.includes("Диктовка готова"), false);
		assert.ok(aiSectionHtml.includes("Не задано"), "Day-1 monthlyQuota must start honest as null ('Не задано'), not fabricated 1_000_000");
		assert.ok(aiSectionHtml.includes("Без лимита"));
		assert.equal(aiSectionHtml.includes("1 000 000"), false);
		assert.equal(aiSectionHtml.includes("единиц"), false);

		const undoBarHtml = renderToStaticMarkup(
			React.createElement(AiActionUndoBar, {
				batches: [
					{ undoBatchId: "01945000-0000-7000-8000-00000000b001", summaryRu: "Пакет 1", createdAt: "2026-12-20T10:00:00.000Z" },
					{ undoBatchId: "01945000-0000-7000-8000-00000000b002", summaryRu: "Пакет 2", createdAt: "2026-12-20T09:50:00.000Z" },
				],
			}),
		);
		assert.ok(undoBarHtml.includes("ai-undo-batch-switcher"));
		assert.ok(undoBarHtml.includes("1 / 2"));
		assert.ok(undoBarHtml.includes("max-md:min-h-[44px]"));

		globalThis.fetch = (async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 })) as typeof fetch;
		const savedOk = await useCopilotStore.getState().updateSettings({ customDoctorInstructions: "Проверка 500" });
		assert.equal(savedOk, false, "updateSettings must return false on HTTP 500 so modal does NOT fake success or close");
	});
});
