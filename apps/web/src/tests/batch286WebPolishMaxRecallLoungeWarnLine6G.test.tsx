/**
 * batch286WebPolishMaxRecallLoungeWarnLine6G.test.tsx
 *
 * Batch286 6G behavioral & PostCSS AST tests (zero any / ! / as unknown as / JS source-grep):
 * 1. useMaxSettings: synchronizes loadState.status and saveError status with getErrorStatus(err)
 *    for plain status rejections (503/403) and network failures (null).
 * 2. useRecallHubActions + recallMessagingApi + recallStatusUpdateApi:
 *    - forwards AbortSignal to fetch in all 3 API functions;
 *    - aborts every in-flight mutation on unmount (concurrent requests stay independent until unmount);
 *    - silently suppresses AbortError and post-unmount resolutions (0 toasts, 0 logger.error, 0 setState, 0 zombie timers);
 *    - still rolls back & toasts on real 500 error while mounted.
 * 3. useLoungeQueueState: resets clinicDisplayName to null when server returns whitespace/empty/null clinic name.
 * 4. AnatomicalJawArchSchema & ImplantPassportCard: trims brand to prevent dangling " · " or double spaces.
 * 5. desktopStockBadges.css & onboardingStepChairs.css: bare --warn-line and --danger tokens resolved across all 11 themes.
 * 6. campaignPanel (data loader, execution, create): keeps filtering foreign "Сервер ответил 502" while passing real RU errors.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { useCampaignDataLoader } from "../components/communications/campaignPanel/useCampaignDataLoader";
import { useCampaignExecution } from "../components/communications/campaignPanel/useCampaignExecution";
import { useCampaignPanel } from "../components/communications/campaignPanel/useCampaignPanel";
import type { CampaignItem } from "../components/communications/campaignPanel/types";
import { AnatomicalJawArchSchema, ImplantPassportCard } from "../components/implants/ImplantPassportCard";
import { createDefaultPassportRecord } from "../components/implants/implantQuickPresets";
import { useLoungeQueueState } from "../components/lounge/useLoungeQueueState";
import {
	sendRecallCandidateInvite,
	type PatientRecallRecord,
	type RecallContactStatus,
} from "../components/recalls/patientRecallEngine";
import { sendRecallCandidateStatusUpdate } from "../components/recalls/recallStatusUpdateApi";
import { useRecallHubActions } from "../components/recalls/useRecallHubActions";
import { useMaxSettings } from "../hooks/useMaxSettings";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import type { ThemeMode } from "../lib/themeClasses.js";
import { clientLogger } from "../services/logging/clientLogger";
import { parseColor, parseTokensCss, resolveToken } from "./helpers/cssTokenContrast.js";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = parseTokensCss(readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"));

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const WARN_OR_DANGER_FALLBACK_RE = /var\(\s*--(?:warn-line|danger)\s*,/i;

function makeCandidate(id: string, status: RecallContactStatus = "due_now"): PatientRecallRecord {
	return {
		id,
		patientId: `pat-${id}`,
		fullName: "Тестовый Пациент",
		phone: "+79001112233",
		lastVisitDate: "2026-01-10",
		cycleType: "standard_prophylaxis",
		dueDate: "2026-07-10",
		daysOverdue: 15,
		urgencyStatus: "due_now",
		status,
	};
}

function makeAbortError(): Error {
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

describe("Batch286: MAX status sync, Recall AbortSignal, Lounge reset, Implant brand trim, CSS tokens, Campaign error guard (6G)", () => {
	let toasts: ToastPayload[] = [];
	let unsubToast: (() => void) | null = null;
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		origFetch = globalThis.fetch;
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b286");
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	it("1. useMaxSettings synchronizes loadState.status and saveError with getErrorStatus(err)", async () => {
		let mode: "load_503" | "load_net" | "seed_404_put_403" | "seed_404_put_net" = "load_503";
		globalThis.fetch = (async (input, init) => {
			const url = String(input);
			if (url.includes("/api/max/status")) {
				return new Response(JSON.stringify({ connected: false, detail: null }), { status: 200 });
			}
			if (mode === "load_503") {
				throw Object.assign(new Error("Service Unavailable"), { status: 503 });
			}
			if (mode === "load_net") {
				throw new TypeError("Failed to fetch");
			}
			if (init?.method === "PUT") {
				if (mode === "seed_404_put_403") {
					throw Object.assign(new Error("Forbidden"), { status: 403 });
				}
				throw new TypeError("Failed to fetch");
			}
			return new Response("{}", { status: 404 });
		}) as typeof fetch;

		const r503 = createHookRunner(() => useMaxSettings());
		try {
			r503.render(undefined);
			await r503.flushAll();
			const st = r503.rerender();
			assert.deepEqual(st.loadState, { phase: "failed", status: 503 });
			assert.equal(st.loadFailureStatus, 503);
			assert.ok(toasts.some((t) => t.text.includes("Настройки MAX не загружены") && t.text.includes("сервер не смог выполнить запрос")));
		} finally {
			r503.unmount();
		}

		toasts = [];
		mode = "load_net";
		const rNet = createHookRunner(() => useMaxSettings());
		try {
			rNet.render(undefined);
			await rNet.flushAll();
			const st = rNet.rerender();
			assert.deepEqual(st.loadState, { phase: "failed", status: null });
			assert.equal(st.loadFailureStatus, null);
			assert.ok(toasts.some((t) => t.text.includes("Настройки MAX не загружены") && t.text.includes("сервер клиники не ответил")));
		} finally {
			rNet.unmount();
		}

		toasts = [];
		mode = "seed_404_put_403";
		const rPut403 = createHookRunner(() => useMaxSettings());
		try {
			rPut403.render(undefined);
			await rPut403.flushAll();
			await rPut403.rerender().save();
			const st = rPut403.rerender();
			assert.equal(st.saveState, "error");
			assert.ok(st.saveError?.includes("у вашей смены нет доступа"), `Expected 403 saveError, got: ${String(st.saveError)}`);
			assert.ok(toasts.some((t) => t.text === st.saveError), "Toast and saveError must match exactly");
		} finally {
			rPut403.unmount();
		}

		toasts = [];
		mode = "seed_404_put_net";
		const rPutNet = createHookRunner(() => useMaxSettings());
		try {
			rPutNet.render(undefined);
			await rPutNet.flushAll();
			await rPutNet.rerender().save();
			const st = rPutNet.rerender();
			assert.equal(st.saveState, "error");
			assert.ok(st.saveError?.includes("сервер клиники не ответил"), `Expected network saveError, got: ${String(st.saveError)}`);
			assert.ok(toasts.some((t) => t.text === st.saveError));
		} finally {
			rPutNet.unmount();
		}
	});

	it("2. useRecallHubActions forwards AbortSignal, aborts all pending mutations on unmount, and ignores AbortError cleanly", async () => {
		// 2a. Direct API signal forwarding
		const forwardedSignals: Array<AbortSignal | undefined> = [];
		globalThis.fetch = (async (_input, init) => {
			forwardedSignals.push(init?.signal ?? undefined);
			return new Response(
				JSON.stringify({ data: { ok: true, outboxId: "ox-1", patientId: "p-1", status: "invited", updatedAt: "2026-12-30T10:00:00.000Z" } }),
				{ status: 200 },
			);
		}) as typeof fetch;

		const directCtrl = new AbortController();
		await sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }, undefined, undefined, directCtrl.signal);
		await sendRecallCandidateStatusUpdate({ patientId: "p-1", status: "invited" }, undefined, directCtrl.signal);
		assert.equal(forwardedSignals.length, 2);
		assert.equal(forwardedSignals[0], directCtrl.signal);
		assert.equal(forwardedSignals[1], directCtrl.signal);

		// 2b. Unmount aborts concurrent pending requests without toasts, logs, setState, or zombie timers
		const pendingSignals: AbortSignal[] = [];
		const rejectors: Array<(err: unknown) => void> = [];
		globalThis.fetch = (async (_input, init) => {
			if (init?.signal) {
				pendingSignals.push(init.signal);
			}
			return new Promise<Response>((_resolve, reject) => {
				rejectors.push(reject);
				init?.signal?.addEventListener("abort", () => {
					reject(makeAbortError());
				});
			});
		}) as typeof fetch;

		const notices: Array<string | null> = [];
		const statusUpdates: RecallContactStatus[] = [];
		const errorLogs: string[] = [];
		const origErrLog = clientLogger.error;
		const origWarnLog = clientLogger.warn;
		const origSetTimeout = globalThis.setTimeout;
		let timersAfterUnmount = 0;
		let unmounted = false;

		clientLogger.error = ((msg: string) => { errorLogs.push(msg); }) as typeof clientLogger.error;
		clientLogger.warn = ((msg: string) => { errorLogs.push(msg); }) as typeof clientLogger.warn;
		globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
			if (unmounted) timersAfterUnmount += 1;
			return origSetTimeout(...args);
		}) as typeof setTimeout;

		let candidateList: readonly PatientRecallRecord[] = [makeCandidate("c1"), makeCandidate("c2")];
		const runner = createHookRunner(() =>
			useRecallHubActions({
				clinicName: "Орбита",
				candidates: candidateList,
				setCandidates: (updater) => {
					if (unmounted) {
						throw new Error("setCandidates called after unmount");
					}
					candidateList = typeof updater === "function" ? updater(candidateList) : updater;
					for (const item of candidateList) statusUpdates.push(item.status);
				},
				setStatusNotice: (msg) => {
					if (unmounted) {
						throw new Error("setStatusNotice called after unmount");
					}
					notices.push(msg);
				},
				setActivePreviewCandidate: () => {},
				setBookingSlot: () => {},
				onSendWhatsApp: async () => {},
				onSendTelegram: async () => {},
			}),
		);

		try {
			const actions = runner.render(undefined);
			const waPromise = actions.handleWhatsApp(makeCandidate("c1"));
			const tgPromise = actions.handleTelegram(makeCandidate("c2"));
			const smsPromise = actions.handleInviteCheckup(makeCandidate("c1"));
			await Promise.resolve();

			assert.equal(pendingSignals.length, 3, `Expected 3 invite-first in-flight requests, got ${pendingSignals.length}`);
			for (const sig of pendingSignals) {
				assert.equal(sig.aborted, false, "Concurrent requests must not abort each other before unmount");
			}

			unmounted = true;
			runner.unmount();

			for (const sig of pendingSignals) {
				assert.equal(sig.aborted, true, "Every pending recall request must abort on unmount");
			}

			await Promise.all([waPromise, tgPromise, smsPromise]);
			await new Promise<void>((resolve) => origSetTimeout(() => resolve(), 10));

			assert.equal(toasts.length, 0, `Abort on unmount must emit 0 toasts, got ${JSON.stringify(toasts)}`);
			assert.equal(errorLogs.length, 0, `Abort on unmount must log 0 errors, got ${JSON.stringify(errorLogs)}`);
			assert.equal(notices.length, 0, `Abort on unmount must set 0 notices, got ${JSON.stringify(notices)}`);
			assert.equal(timersAfterUnmount, 0, "Must not schedule notice clear timer after unmount");
			assert.equal(statusUpdates.length, 0, "Aborted invites must not optimistically flip status to invited");
		} finally {
			globalThis.setTimeout = origSetTimeout;
			clientLogger.error = origErrLog;
			clientLogger.warn = origWarnLog;
		}

		// 2c. Real HTTP 500 while mounted still rolls back optimistic status, logs error, and shows toast
		toasts = [];
		const realErrLogs: string[] = [];
		clientLogger.error = ((msg: string) => { realErrLogs.push(msg); }) as typeof clientLogger.error;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Ошибка БД" }), { status: 500 })) as typeof fetch;

		let mountedList: readonly PatientRecallRecord[] = [makeCandidate("c9", "due_now")];
		const mountedRunner = createHookRunner(() =>
			useRecallHubActions({
				clinicName: "Орбита",
				candidates: mountedList,
				setCandidates: (updater) => {
					mountedList = typeof updater === "function" ? updater(mountedList) : updater;
				},
				setStatusNotice: () => {},
				setActivePreviewCandidate: () => {},
				setBookingSlot: () => {},
			}),
		);
		try {
			mountedRunner.render(undefined).handleStatusUpdate("c9", "contacted", "phone");
			await mountedRunner.flushAll();
			assert.equal(mountedList[0]?.status, "due_now", "Optimistic status must roll back on HTTP 500");
			assert.equal(realErrLogs.length, 1);
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("Не удалось сохранить статус осмотра на сервере")));
		} finally {
			mountedRunner.unmount();
			clientLogger.error = origErrLog;
		}
	});

	it("3. useLoungeQueueState resets clinicDisplayName to null when server sends blank/whitespace/missing clinic name", async () => {
		const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const origSetInterval = globalThis.setInterval;
		const origClearInterval = globalThis.clearInterval;
		const listeners = new Map<string, Set<EventListener>>();
		let pollCallback: (() => void) | null = null;

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				fullscreenElement: null,
				addEventListener: (event: string, cb: EventListener) => {
					let set = listeners.get(event);
					if (!set) {
						set = new Set();
						listeners.set(event, set);
					}
					set.add(cb);
				},
				removeEventListener: (event: string, cb: EventListener) => {
					listeners.get(event)?.delete(cb);
				},
			},
		});
		globalThis.setInterval = ((handler: TimerHandler, timeout?: number) => {
			if (timeout === 15000 && typeof handler === "function") {
				pollCallback = () => {
					handler();
				};
			}
			const handle = origSetInterval(() => {}, 60000);
			if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
				handle.unref();
			}
			return handle;
		}) as typeof setInterval;
		globalThis.clearInterval = ((handle?: ReturnType<typeof setInterval>) => {
			if (handle !== undefined) origClearInterval(handle);
		}) as typeof clearInterval;

		const responses: unknown[] = [
			{
				data: {
					clinic: { name: "Клиника Альфа", phone: "+79001112233", guestWifiSsid: "AlphaWifi" },
					items: [],
				},
			},
			{
				data: {
					clinic: { name: "   ", phone: null, guestWifiSsid: "" },
					items: [],
				},
			},
			{
				data: {
					clinic: { name: "Клиника Бета", phone: "+79004445566", guestWifiSsid: "BetaWifi" },
					items: [],
				},
			},
			{
				data: {
					clinic: null,
					items: [],
				},
			},
		];
		let respIdx = 0;
		globalThis.fetch = (async () => {
			const body = responses[respIdx] ?? responses[responses.length - 1];
			respIdx += 1;
			return new Response(JSON.stringify(body), { status: 200 });
		}) as typeof fetch;

		const runner = createHookRunner(() => useLoungeQueueState());
		try {
			runner.render(undefined);
			await runner.flushAll();
			assert.equal(runner.rerender().clinicDisplayName, "Клиника Альфа");
			assert.equal(runner.rerender().clinicDisplayPhone, "+79001112233");
			assert.equal(runner.rerender().clinicWifiName, "AlphaWifi");

			assert.ok(pollCallback !== null, "Expected 15s polling callback to be registered");
			pollCallback();
			await runner.flushAll();
			assert.equal(runner.rerender().clinicDisplayName, null, "Whitespace clinic name must reset display name to null");
			assert.equal(runner.rerender().clinicDisplayPhone, null);
			assert.equal(runner.rerender().clinicWifiName, null);

			pollCallback();
			await runner.flushAll();
			assert.equal(runner.rerender().clinicDisplayName, "Клиника Бета");

			pollCallback();
			await runner.flushAll();
			assert.equal(runner.rerender().clinicDisplayName, null, "Missing clinic object must reset display name to null");
		} finally {
			runner.unmount();
			globalThis.setInterval = origSetInterval;
			globalThis.clearInterval = origClearInterval;
			if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("4. AnatomicalJawArchSchema trims brand to avoid dangling separator or double spaces", () => {
		const blankBrandHtml = renderToStaticMarkup(
			React.createElement(AnatomicalJawArchSchema, { selectedFdi: 46, brand: "   " }),
		);
		assert.ok(blankBrandHtml.includes("Имплантат #46"));
		assert.equal(blankBrandHtml.includes("Имплантат #46 ·"), false, `Dangling separator leaked: ${blankBrandHtml}`);

		const blankBrandWithDimsHtml = renderToStaticMarkup(
			React.createElement(AnatomicalJawArchSchema, {
				selectedFdi: 46,
				brand: "   ",
				diameterMm: 4,
				lengthMm: 10,
			}),
		);
		assert.ok(blankBrandWithDimsHtml.includes("Имплантат #46 · Ø4.0×10 мм"), `Unexpected legend: ${blankBrandWithDimsHtml}`);
		assert.equal(blankBrandWithDimsHtml.includes("·  Ø"), false, "Must not leave extra space before diameter");

		const spacedBrandWithDimsHtml = renderToStaticMarkup(
			React.createElement(AnatomicalJawArchSchema, {
				selectedFdi: 36,
				brand: "  Osstem  ",
				diameterMm: 4.5,
				lengthMm: 11.5,
			}),
		);
		assert.ok(spacedBrandWithDimsHtml.includes("Имплантат #36 · Osstem Ø4.5×11.5 мм"));

		const defaultBrandHtml = renderToStaticMarkup(
			React.createElement(AnatomicalJawArchSchema, { selectedFdi: 21 }),
		);
		assert.ok(defaultBrandHtml.includes("Имплантат #21 · Имплантат"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, {
				data: {
					...createDefaultPassportRecord({ toothFdi: 46, brand: "   ", patientName: "Тестов Т. Т." }),
					diameterMm: 0,
					lengthMm: 0,
					model: "",
				},
			}),
		);
		assert.equal(cardHtml.includes("Имплантат #46 ·"), false);
	});

	it("5. desktopStockBadges.css and onboardingStepChairs.css bind bare --warn-line / --danger resolved across all 11 themes", () => {
		const badgesCss = readFileSync(path.join(WEB_SRC, "styles/inventoryStyles/desktopStockBadges.css"), "utf8");
		const chairsCss = readFileSync(path.join(WEB_SRC, "styles/onboardingStyles/onboardingStepChairs.css"), "utf8");
		const badgesRoot = postcss.parse(badgesCss, { from: "desktopStockBadges.css" });
		const chairsRoot = postcss.parse(chairsCss, { from: "onboardingStepChairs.css" });

		const fallbackHits: string[] = [];
		let overdraftBorder = "";
		let chairBorder = "";
		let chairColor = "";

		badgesRoot.walkDecls((decl) => {
			if (WARN_OR_DANGER_FALLBACK_RE.test(decl.value)) fallbackHits.push(`badges:${decl.prop}:${decl.value}`);
			if (decl.parent?.type === "rule" && decl.parent.selector === ".inventory-stock-badge.overdraft" && decl.prop === "border") {
				overdraftBorder = decl.value.trim();
			}
		});
		chairsRoot.walkDecls((decl) => {
			if (WARN_OR_DANGER_FALLBACK_RE.test(decl.value)) fallbackHits.push(`chairs:${decl.prop}:${decl.value}`);
			if (decl.parent?.type === "rule" && decl.parent.selector === ".chair-delete-btn:hover:not(:disabled)") {
				if (decl.prop === "border-color") chairBorder = decl.value.trim();
				if (decl.prop === "color") chairColor = decl.value.trim();
			}
		});

		assert.deepEqual(fallbackHits, []);
		assert.equal(overdraftBorder, "1px solid var(--warn-line)");
		assert.equal(chairBorder, "var(--danger)");
		assert.equal(chairColor, "var(--danger)");

		for (const token of ["--warn-line", "--danger"] as const) {
			const rootVal = resolveToken(TOKENS_CSS, token, null);
			assert.ok(rootVal && rootVal.value.trim().length > 0, `Missing ${token} on :root`);
			parseColor(rootVal.value);
			for (const theme of ALL_11_THEMES) {
				const themeVal = resolveToken(TOKENS_CSS, token, theme);
				assert.ok(themeVal && themeVal.value.trim().length > 0, `Missing ${token} in theme ${theme}`);
				parseColor(themeVal.value);
			}
		}

		// Negative AST check proves detector catches both fallbacks
		const badHits: string[] = [];
		postcss.parse(".a { border: 1px solid var(--warn-line, rgba(245,158,11,0.35)); color: var(--danger, #ef4444); }").walkDecls((d) => {
			if (WARN_OR_DANGER_FALLBACK_RE.test(d.value)) badHits.push(d.value);
		});
		assert.equal(badHits.length, 2);
	});

	it("6. campaignPanel hooks keep filtering foreign 'Сервер ответил 502' while preserving real server RU errors", async () => {
		const statusErr = (message: string, status: number) => Object.assign(new Error(message), { status });

		// Loader (stable query object so rerender does not reset loadError via useEffect)
		const stableLoaderQueries = {
			getCampaigns: async () => {
				throw statusErr("Сервер ответил 502", 502);
			},
		};
		const loaderRunner = createHookRunner(() =>
			useCampaignDataLoader(stableLoaderQueries),
		);
		try {
			loaderRunner.render(undefined);
			await loaderRunner.getResult().load();
			await loaderRunner.flushAll();
			const loadError = loaderRunner.rerender().loadError ?? "";
			assert.equal(loadError.includes("Сервер ответил"), false);
			assert.ok(loadError.includes("Рассылки и шаблоны не загружены"), `Unexpected loadError: ${loadError}`);
		} finally {
			loaderRunner.unmount();
		}

		// Execution
		const sample: CampaignItem = {
			id: "cmp-286",
			title: "Напоминание",
			channel: "sms",
			scope: "service",
			status: "draft",
			criteria: { status: "active" },
			scheduledAt: null,
			launchedAt: null,
			completedAt: null,
			createdAt: "2026-12-30T10:00:00.000Z",
		};
		const stableExecQueries = {
			getCampaignProgress: async () => { throw statusErr("Сервер ответил 502", 502); },
			previewCampaign: async () => { throw statusErr("Сервер ответил 503", 503); },
			campaignAction: async (_id: string, action: string) => {
				if (action === "launch") throw statusErr("Сервер ответил 502", 502);
				throw statusErr("Лимит рассылки исчерпан", 429);
			},
		};
		const stableCampaigns: CampaignItem[] = [sample];
		const noopLoadAll = async () => {};
		const noopBusy = () => {};
		const notices: Array<{ kind: "done" | "fail"; text: string } | null> = [];
		const pushNotice = (n: { kind: "done" | "fail"; text: string } | null) => {
			notices.push(n);
		};
		const execRunner = createHookRunner(() =>
			useCampaignExecution(
				stableExecQueries,
				stableCampaigns,
				noopLoadAll,
				pushNotice,
				noopBusy,
			),
		);
		try {
			const exec = execRunner.render(undefined);
			await exec.loadProgress("cmp-286");
			await exec.openPreview("cmp-286");
			await exec.campaignAction("cmp-286", "launch");
			await exec.campaignAction("cmp-286", "cancel");
			const st = execRunner.rerender();
			assert.equal((st.progressError ?? "").includes("Сервер ответил"), false);
			assert.equal((st.previewError ?? "").includes("Сервер ответил"), false);
			assert.ok(toasts.some((t) => t.text.includes("Рассылка не запущена") && !t.text.includes("Сервер ответил")));
			assert.ok(toasts.some((t) => t.text.includes("Лимит рассылки исчерпан")));
			for (const n of notices) {
				if (n) assert.equal(n.text.includes("Сервер ответил"), false);
			}
		} finally {
			execRunner.unmount();
		}

		// Create panel
		toasts = [];
		let panel: ReturnType<typeof useCampaignPanel> | null = null;
		function PanelProbe() {
			panel = useCampaignPanel({
				initialTemplates: [{ id: "t-286", title: "Осмотр", channel: "sms", intent: "recall_reminder", isActive: true }],
			});
			return null;
		}
		const panelCtx: Partial<AppLogicContextType> = {
			getCampaigns: async () => new Response(JSON.stringify({ campaigns: [] }), { status: 200 }),
			createCampaign: async () => { throw statusErr("Сервер ответил 502", 502); },
		};
		const panelRunner = createComponentRunner(() =>
			React.createElement(AppLogicProvider, { value: panelCtx }, React.createElement(PanelProbe)),
		);
		try {
			panelRunner.render(undefined);
			await panelRunner.flushAll();
			assert.ok(panel !== null);
			await panel.createCampaign();
			panelRunner.rerender();
			assert.ok(toasts.some((t) => t.text.includes("Рассылка не создана") && !t.text.includes("Сервер ответил")));
			assert.equal((panel.notice?.text ?? "").includes("Сервер ответил"), false);
		} finally {
			panelRunner.unmount();
		}
	});
});
