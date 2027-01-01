/**
 * batch505LoyaltyStateAndRecallApi6G.test.tsx
 *
 * Batch505 6G web behavioral tests (zero any / ! / as unknown as / source-grep):
 * 1. recallMessagingApi:
 *    - emits RFC 9562 UUIDv7 Idempotency-Key;
 *    - case-insensitively strips caller-provided idempotency-key / content-type / accept duplicates;
 *    - forwards warrantyCycleId & noticeStage when provided.
 * 2. useLoyaltyStudioState:
 *    - keeps draft inputs (certSerial, refFriendName, activeTab) intact when initialPointsBalance updates;
 *    - resets drafts cleanly on patientId change;
 *    - aborts in-flight fetch requests on unmount without surfacing error toast;
 *    - deduplicates repeated error labels in loyaltyLoadError via Set;
 *    - surfaces paidPayments fetch rejection instead of silently swallowing via .catch(() => null);
 *    - guards double-tap concurrent handleCreateFamilyGroup calls via inFlightRef and blocks empty patientId;
 *    - never produces synthetic fam-${patientId} fallback id;
 *    - never generates loyalty-ledger-undefined.csv on download when patientId is undefined.
 * 3. sanpinDefaultCycles: zero per-pouch tracking codes (Mandate 8v/8aa).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { useLoyaltyStudioState } from "../components/loyalty/useLoyaltyStudioState";
import { sendRecallCandidateInvite } from "../components/recalls/recallMessagingApi";
import { DEFAULT_CYCLES } from "../components/sanpin/journalModules/sanpinDefaultCycles";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function makeAbortError(): Error {
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

describe("Batch505 — recallMessagingApi UUIDv7 + useLoyaltyStudioState + sanpinDefaultCycles (6G)", () => {
	let origFetch: typeof globalThis.fetch;
	let toasts: ToastPayload[] = [];
	let unsubToast: (() => void) | null = null;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b505");
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	it("1. sendRecallCandidateInvite generates UUIDv7, merges headers case-insensitively, and forwards warranty fields", async () => {
		let capturedHeaders: Record<string, string> = {};
		let capturedBody: Record<string, unknown> = {};
		globalThis.fetch = (async (_input, init) => {
			if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
				capturedHeaders = { ...init.headers };
			}
			capturedBody = typeof init?.body === "string" ? JSON.parse(init.body) : {};
			return jsonResponse({ data: { ok: true, outboxId: "out-505", duplicate: false, message: "Ок" } });
		}) as typeof fetch;

		const warrantyCycleId = "01945000-0000-7000-8000-000000000505";
		const res = await sendRecallCandidateInvite(
			{
				patientId: "pat-505",
				channel: "sms",
				body: "Напоминание о гарантийном осмотре.",
				warrantyCycleId,
				noticeStage: "notice_1_t14d",
			},
			{
				Authorization: "Bearer staff-505",
				"idempotency-key": "stale-caller-key",
				"CONTENT-TYPE": "text/plain",
				accept: "text/html",
			},
		);
		assert.equal(res.ok, true);
		assert.equal(capturedHeaders.Authorization, "Bearer staff-505");
		assert.equal("idempotency-key" in capturedHeaders, false);
		assert.equal("CONTENT-TYPE" in capturedHeaders, false);
		assert.equal("accept" in capturedHeaders, false);
		assert.match(capturedHeaders["Idempotency-Key"] ?? "", UUID_V7_RE);
		assert.equal(capturedHeaders["content-type"], "application/json");
		assert.equal(capturedHeaders.Accept, "application/json");
		assert.equal(capturedBody.warrantyCycleId, warrantyCycleId);
		assert.equal(capturedBody.noticeStage, "notice_1_t14d");
	});

	it("2. useLoyaltyStudioState preserves drafts across initialPointsBalance updates, deduplicates errors, surfaces payments errors, and clears synthetic family id", async () => {
		globalThis.fetch = (async (input) => {
			const url = String(input);
			if (url.includes("/api/loyalty/balance/")) {
				return jsonResponse({ data: { activePoints: 700, cashbackPercent: 5 } });
			}
			if (url.includes("/api/loyalty/family/")) {
				return jsonResponse({ data: { hasFamilyGroup: false, members: [] } });
			}
			if (url.includes("/api/loyalty/transactions/")) {
				return jsonResponse({
					data: {
						transactions: [
							{ id: "bad-1", amountPoints: "NaN", balanceAfterPoints: 10 },
							{ id: "bad-2", amountPoints: "oops", balanceAfterPoints: 10 },
						],
						activeHolds: [{ id: "h-bad", amountPoints: "bad" }],
					},
				});
			}
			if (url.includes("/api/payments")) {
				return jsonResponse({ message: "Payments unavailable" }, 503);
			}
			if (url.includes("/api/referrals/my-code/")) {
				return jsonResponse({ data: { inviteUrl: "https://example.test/ref", referralCode: "R505" } });
			}
			if (url.includes("/api/loyalty/referrals/")) {
				return jsonResponse({ data: { referrals: [] } });
			}
			if (url.includes("/api/loyalty/certificates/list")) {
				return jsonResponse({ data: { certificates: [{ id: "", serialNumber: "BAD" }] } });
			}
			return jsonResponse({}, 404);
		}) as typeof fetch;

		let balanceProp = 100;
		let patientProp = "pat-a";
		const runner = createHookRunner(() =>
			useLoyaltyStudioState({
				isOpen: true,
				patientId: patientProp,
				patientName: "Тест Пациент",
				initialPointsBalance: balanceProp,
				currentInvoiceAmountKop: 200_000,
			}),
		);
		try {
			runner.render(undefined);
			await runner.flushAll();
			await new Promise<void>((resolve) => setTimeout(resolve, 25));
			await runner.flushAll();

			const initialState = runner.rerender();
			assert.equal(initialState.familyPool.familyGroupId, "", "Must never synthesize fam-${patientId}");
			assert.ok(initialState.loyaltyLoadError?.includes("историю оплат"), `Actual error: ${String(initialState.loyaltyLoadError)}`);
			assert.ok(initialState.loyaltyLoadError?.includes("удержанные бонусы"));
			assert.ok(initialState.loyaltyLoadError?.includes("список сертификатов"));
			const txErrMatches = initialState.loyaltyLoadError?.match(/некорректные строки истории операций/g) ?? [];
			assert.equal(txErrMatches.length, 1, `Repeated tx error must be deduplicated: ${String(initialState.loyaltyLoadError)}`);

			// User enters draft values and switches tab
			initialState.setActiveTab("certificates");
			initialState.setCertSerial("7701-1234");
			initialState.setRefFriendName("Друг Тест");

			// Parent re-renders with updated initialPointsBalance -> drafts MUST survive
			balanceProp = 250;
			const afterBalanceProp = runner.rerender();
			assert.equal(afterBalanceProp.activeTab, "certificates");
			assert.equal(afterBalanceProp.certSerial, "7701-1234");
			assert.equal(afterBalanceProp.refFriendName, "Друг Тест");

			// Switching patientId MUST reset drafts
			patientProp = "pat-b";
			runner.rerender();
			await runner.flushAll();
			const afterPatientSwitch = runner.rerender();
			assert.equal(afterPatientSwitch.activeTab, "balance");
			assert.equal(afterPatientSwitch.certSerial, "");
			assert.equal(afterPatientSwitch.refFriendName, "");
		} finally {
			runner.unmount();
		}
	});

	it("3. useLoyaltyStudioState guards double-tap mutations, blocks empty patientId, aborts on unmount, and avoids undefined CSV filename", async () => {
		const signals: AbortSignal[] = [];
		globalThis.fetch = (async (_input, init) => {
			if (init?.signal) signals.push(init.signal);
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(makeAbortError()));
			});
		}) as typeof fetch;

		const abortRunner = createHookRunner(() =>
			useLoyaltyStudioState({
				isOpen: true,
				patientId: "pat-abort-505",
				patientName: "Тест Отмена",
			}),
		);
		abortRunner.render(undefined);
		await Promise.resolve();
		assert.ok(signals.length >= 1, "Initial balance fetch must receive AbortSignal");
		abortRunner.unmount();
		assert.equal(signals[0]?.aborted, true, "Unmount must abort in-flight loyalty fetch");
		await Promise.resolve();
		assert.equal(toasts.length, 0, "Abort on unmount must not show warning toast");

		// Empty patientId guard + safe CSV filename
		let fetchCount = 0;
		globalThis.fetch = (async () => {
			fetchCount += 1;
			return jsonResponse({ data: { id: "fg-1" } });
		}) as typeof fetch;

		const prevCreateObjectUrl = URL.createObjectURL;
		const prevRevokeObjectUrl = URL.revokeObjectURL;
		const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		let downloadedName = "";
		URL.createObjectURL = () => "blob:b505";
		URL.revokeObjectURL = () => {};
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => ({
					href: "",
					setAttribute: (k: string, v: string) => {
						if (k === "download") downloadedName = v;
					},
					click: () => {},
				}),
				body: {
					appendChild: () => {},
					removeChild: () => {},
				},
			},
		});
		const emptyRunner = createHookRunner(() =>
			useLoyaltyStudioState({
				isOpen: true,
				patientId: undefined,
				patientName: "Без Пациента",
			}),
		);
		try {
			const st = emptyRunner.render(undefined);
			await st.handleCreateFamilyGroup();
			assert.equal(fetchCount, 0, "Empty patientId must block createFamilyGroup API call");
			st.handleDownloadCsv();
			assert.equal(downloadedName, "loyalty-ledger-export.csv");
			assert.equal(downloadedName.includes("undefined"), false);
		} finally {
			emptyRunner.unmount();
			URL.createObjectURL = prevCreateObjectUrl;
			URL.revokeObjectURL = prevRevokeObjectUrl;
			if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
			else Reflect.deleteProperty(globalThis, "document");
		}

		// Double-tap concurrency guard on handleCreateFamilyGroup
		let postCalls = 0;
		let releasePost: (() => void) | null = null;
		globalThis.fetch = (async (input, init) => {
			const url = String(input);
			if (url.includes("/api/patients/family-groups") || (init?.method === "POST" && url.includes("family"))) {
				postCalls += 1;
				await new Promise<void>((resolve) => {
					releasePost = resolve;
				});
				return jsonResponse({ data: { id: "fg-505" } });
			}
			return jsonResponse({ data: { activePoints: 0, hasFamilyGroup: false, members: [], transactions: [], referrals: [], certificates: [], data: [] } });
		}) as typeof fetch;

		const raceRunner = createHookRunner(() =>
			useLoyaltyStudioState({
				isOpen: true,
				patientId: "pat-race-505",
				patientName: "Гонка Тест",
			}),
		);
		try {
			const st = raceRunner.render(undefined);
			await raceRunner.flushAll();
			const p1 = st.handleCreateFamilyGroup();
			const p2 = st.handleCreateFamilyGroup();
			assert.equal(postCalls, 1, "inFlightRef must drop concurrent second createFamilyGroup call");
			releasePost?.();
			await Promise.all([p1, p2]);
		} finally {
			raceRunner.unmount();
		}
	});

	it("4. sanpinDefaultCycles contains zero per-pouch tracking codes (Mandate 8v/8aa)", () => {
		assert.equal(DEFAULT_CYCLES.length, 3);
		for (const cycle of DEFAULT_CYCLES) {
			assert.deepEqual(cycle.pouchCodes, []);
		}
	});
});
