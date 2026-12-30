/**
 * batch274ZeroExtractHttpStatusAndApiErrors6G.test.tsx
 *
 * Batch274 6G behavioral & regression tests (zero any / ! / as unknown as / source-grep, 100% synthetic):
 * 1. SSOT `getErrorStatus` replaces removed `extractHttpStatus` exports (`supplyViewModel`, `supplyTab`):
 *    - Handles `HttpResponseError`, `{ status: number }`, rejects `NaN`/`Infinity`/`-Infinity`, `statusCode`, `null`, `undefined`.
 *    - `supplyViewModel.toSectionFailureState` and `useWarehouseSupplyData` classify plain `{ status: 403 }` as forbidden (0 warn logs)
 *      and `{ status: NaN }` as generic error (with warn log).
 * 2. `usePatientDuplicates` + `PatientDuplicateMergeQueuesWidget`:
 *    - HTTP 500 + HTML -> single clean Russian error toast and inline error with NO `"500"`, NO `"Сервер ответил"`, NO double prefix.
 *    - HTTP 403 + `{ message }` -> preserves server message cleanly.
 *    - Rejection with `{ status: NaN }` -> `getErrorStatus` returns `null`, toast explains server did not respond.
 *    - `merge` & `dismiss` HTTP 500 + HTML -> clean toast and notice without raw status leaks.
 * 3. `useMaxSettings`:
 *    - Fetch rejection with `{ status: 503 }` -> server-failure copy.
 *    - Fetch rejection with `{ status: NaN }` -> no-response copy (proves `NaN` rejected).
 *    - `save()` rejection with `{ status: 403 }` after 404 seed -> access-denied copy.
 * 4. `useDicomWorkbenchPlanActions`:
 *    - `previewDicomFirstFrame` / `checkDicomWebConnector` handle `{ status: 429 }` and `{ status: NaN }` via `getErrorStatus`.
 * 5. All 4 API parsers (`sendRecallCandidateInvite`, `sendRecallCandidateStatusUpdate`, `patientDuplicatesApi`, `parseDashboardPayload`):
 *    - `!res.ok` (500 HTML) -> `HttpResponseError` with `status === 500`, `code === "NO_SERVER_MESSAGE"`, clean RU copy, 0 side-effect toasts.
 *    - `!res.ok` (403 whitespace `{ message: "   " }`) -> falls back cleanly with `status === 403`.
 *    - `!res.ok` (422 `{ message }`) -> preserves exact server message and `status === 422`.
 *    - `200` + malformed HTML/JSON -> throws `HttpResponseError` instead of silent lie/null.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { PatientDuplicateMergeQueuesWidget } from "../components/crm/PatientDuplicateMergeQueuesWidget";
import { usePatientDuplicates } from "../components/crm/patientDuplicates/usePatientDuplicates";
import * as supplyTab from "../components/inventory/supplyTab/index";
import * as supplyViewModel from "../components/inventory/supplyTab/supplyViewModel";
import { useWarehouseSupplyData } from "../components/inventory/supplyTab/useWarehouseSupplyData";
import { sendRecallCandidateInvite } from "../components/recalls/recallMessagingApi";
import { sendRecallCandidateStatusUpdate } from "../components/recalls/recallStatusUpdateApi";
import { useDicomWorkbenchPlanActions } from "../hooks/domains/dicomWorkbench/useDicomWorkbenchPlanActions";
import { useDicomWorkbenchState } from "../hooks/domains/dicomWorkbench/useDicomWorkbenchState";
import { useMaxSettings } from "../hooks/useMaxSettings";
import { HttpResponseError, getErrorStatus } from "../lib/apiResponseHandler";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	dismissDuplicatePair,
	fetchDuplicateReport,
	fetchDuplicatesForPatient,
	mergeDuplicatePair,
	type DuplicateCandidate,
} from "../lib/patientDuplicatesApi";
import { EMPTY_BODY_MESSAGE } from "../pages/analyticsDoctorMetricTypes";
import { parseDashboardPayload } from "../pages/analyticsDoctorPayloadParser";
import { clientLogger } from "../services/logging/clientLogger";
import { useImagingStore } from "../store/imagingStore";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const FORBIDDEN_ERROR_RE = /Сервер ответил|\b500\b|\b503\b|\b403\b|Failed to fetch|\bSQL\b|\bUUID\b/i;

function makeAuthCtx(): AppLogicContextType["auth"] {
	return {
		rememberAdminSecret: () => {},
		forgetAdminSecret: () => {},
		currentAdminSecretUnlockDomain: () => "clinical",
		resolvedAdminSecretUnlockDomain: () => "clinical",
		adminSecretDraftForDomain: () => "",
		clearAdminSecretDraft: () => {},
		settingsAccessHeaders: () => ({ Authorization: "Bearer tok-b274" }),
		scheduleMutationHeaders: () => ({ Authorization: "Bearer tok-b274" }),
		denteClinicalMutationHeaders: () => ({ Authorization: "Bearer tok-b274" }),
		denteClinicalReadHeaders: () => ({ Authorization: "Bearer tok-b274" }),
		unlockTelegramAdminSession: () => {},
		lockTelegramAdminSession: () => {},
		revokeObjectUrlIfNeeded: () => {},
		revokeObjectUrlMap: () => {},
	};
}

function makeCandidate(): DuplicateCandidate {
	return {
		leftPatientId: "pat-left-274",
		leftName: "Петров Пётр",
		left: {
			patientId: "pat-left-274",
			fullName: "Петров Пётр",
			phone: "+79001112233",
			birthDate: "1985-04-12",
			email: null,
		},
		rightPatientId: "pat-right-274",
		rightName: "Петров П. С.",
		right: {
			patientId: "pat-right-274",
			fullName: "Петров П. С.",
			phone: "+79001112233",
			birthDate: "1985-04-12",
			email: null,
		},
		reason: "same_name_and_birth_date",
		confidence: 0.94,
		explanation: "Совпали ФИО и дата рождения.",
		caution: null,
	};
}

describe("Batch274: zero extractHttpStatus clones, 4 API error parsers & SSOT guards (6G)", () => {
	let toasts: ToastPayload[] = [];
	let unsubToast: (() => void) | null = null;
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		origFetch = globalThis.fetch;
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
		globalThis.fetch = origFetch;
	});

	it("1. removes extractHttpStatus from supply exports and routes supplyViewModel + useWarehouseSupplyData through getErrorStatus", async () => {
		assert.equal("extractHttpStatus" in supplyViewModel, false);
		assert.equal("extractHttpStatus" in supplyTab, false);

		assert.equal(getErrorStatus(new HttpResponseError("Conflict", 409)), 409);
		assert.equal(getErrorStatus({ status: 503 }), 503);
		assert.equal(getErrorStatus({ status: Number.NaN }), null);
		assert.equal(getErrorStatus({ status: Number.POSITIVE_INFINITY }), null);
		assert.equal(getErrorStatus({ status: Number.NEGATIVE_INFINITY }), null);
		assert.equal(getErrorStatus({ statusCode: 502 }), null);
		assert.equal(getErrorStatus(null), null);
		assert.equal(getErrorStatus(undefined), null);

		const forbidden = supplyViewModel.toSectionFailureState({ status: 403 }, "fallback");
		assert.deepEqual(forbidden, {
			status: "forbidden",
			message: "Этот раздел доступен руководителю.",
		});
		const nanErr = supplyViewModel.toSectionFailureState({ status: Number.NaN }, "fallback");
		assert.deepEqual(nanErr, {
			status: "error",
			message: "fallback",
		});

		const warnCalls: string[] = [];
		const origWarn = clientLogger.warn;
		clientLogger.warn = ((message: string) => {
			warnCalls.push(message);
		}) as typeof clientLogger.warn;
		try {
			globalThis.fetch = (async () => {
				throw Object.assign(new Error("Forbidden"), { status: 403 });
			}) as typeof fetch;
			const r403 = createHookRunner(() => useWarehouseSupplyData("org-b274"));
			try {
				r403.render(undefined);
				await r403.flushAll();
				const state = r403.rerender();
				assert.equal(state.bundle.forecast.status, "forbidden");
				assert.equal(
					warnCalls.length,
					0,
					`Expected 0 warnings for plain { status: 403 }, got: ${JSON.stringify(warnCalls)}`,
				);
			} finally {
				r403.unmount();
			}

			globalThis.fetch = (async () => {
				throw Object.assign(new Error("Bad"), { status: Number.NaN });
			}) as typeof fetch;
			const rNan = createHookRunner(() => useWarehouseSupplyData("org-b274"));
			try {
				rNan.render(undefined);
				await rNan.flushAll();
				const state = rNan.rerender();
				assert.equal(state.bundle.forecast.status, "error");
				assert.ok(warnCalls.length > 0, "Non-403 NaN failure must be logged via clientLogger.warn");
			} finally {
				rNan.unmount();
			}
		} finally {
			clientLogger.warn = origWarn;
		}
	});

	it("2. usePatientDuplicates & PatientDuplicateMergeQueuesWidget handle 500 HTML, 403 message, NaN status, merge & dismiss cleanly", async () => {
		const queryClient = new QueryClient();
		globalThis.fetch = (async () =>
			new Response("<html>bad gateway</html>", { status: 500 })) as typeof fetch;

		const widgetRunner = createComponentRunner(() =>
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: { auth: makeAuthCtx() } },
					React.createElement(PatientDuplicateMergeQueuesWidget),
				),
			),
		);
		try {
			widgetRunner.render(undefined);
			await widgetRunner.flushAll();
			assert.equal(toasts.length, 1);
			assert.ok(toasts[0]?.text.includes("Список дублей не загружен"));
			assert.ok(toasts[0]?.text.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_RE.test(toasts[0]?.text ?? ""), false);

			const text = widgetRunner.getText();
			assert.ok(text.includes("Список дублей не загружен"), `Unexpected widget text: ${text}`);
			assert.equal(
				text.includes("Не удалось загрузить дубли: Список дублей не загружен"),
				false,
				`Double prefix leaked: ${text}`,
			);
			assert.equal(FORBIDDEN_ERROR_RE.test(text), false, `Raw status leaked: ${text}`);
		} finally {
			widgetRunner.unmount();
		}

		// Direct hook check: 403 server message, NaN rejection, merge & dismiss 500 HTML
		let mode: "403_msg" | "nan" | "actions" = "403_msg";
		globalThis.fetch = (async (input) => {
			const url = String(input);
			if (mode === "403_msg") {
				return new Response(JSON.stringify({ message: "Доступ к дублям закрыт" }), { status: 403 });
			}
			if (mode === "nan") {
				throw Object.assign(new Error("boom"), { status: Number.NaN });
			}
			if (url.includes("/merge") || url.includes("/dismiss")) {
				return new Response("<html>500</html>", { status: 500 });
			}
			return new Response(
				JSON.stringify({
					candidates: [makeCandidate()],
					examinedPatients: 2,
					dismissedPairs: 0,
					note: "ok",
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		toasts = [];
		let capturedHook: ReturnType<typeof usePatientDuplicates> | null = null;
		function Probe() {
			capturedHook = usePatientDuplicates();
			return null;
		}
		const hookRunner = createComponentRunner(() =>
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: { auth: makeAuthCtx() } },
					React.createElement(Probe),
				),
			),
		);
		try {
			hookRunner.render(undefined);
			await hookRunner.flushAll();
			assert.equal(capturedHook?.error, "Не удалось загрузить список дублей: Доступ к дублям закрыт");
			assert.equal(toasts[0]?.text, "Не удалось загрузить список дублей: Доступ к дублям закрыт");

			toasts = [];
			mode = "nan";
			await capturedHook?.reload();
			hookRunner.rerender();
			assert.ok(toasts[0]?.text.includes("сервер клиники не ответил"));
			assert.equal(toasts[0]?.text.includes("не распознан"), false);

			toasts = [];
			mode = "actions";
			await capturedHook?.merge(makeCandidate(), true);
			hookRunner.rerender();
			assert.ok(toasts[0]?.text.includes("Карточки не объединены"));
			assert.ok(toasts[0]?.text.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_RE.test(capturedHook?.notice ?? ""), false);

			toasts = [];
			await capturedHook?.dismiss(makeCandidate());
			hookRunner.rerender();
			assert.ok(toasts[0]?.text.includes("Пара дублей не скрыта"));
			assert.ok(toasts[0]?.text.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_RE.test(capturedHook?.notice ?? ""), false);
		} finally {
			hookRunner.unmount();
			queryClient.clear();
		}
	});

	it("3. useMaxSettings rejects NaN status and maps 503/403 plain status errors cleanly", async () => {
		let settingsBehavior: "503" | "nan" | "404_then_403_put" = "503";
		globalThis.fetch = (async (input, init) => {
			const url = String(input);
			if (url.includes("/api/max/status")) {
				return new Response(JSON.stringify({ connected: false, detail: null }), { status: 200 });
			}
			if (settingsBehavior === "503") {
				throw Object.assign(new Error("down"), { status: 503 });
			}
			if (settingsBehavior === "nan") {
				throw Object.assign(new Error("weird"), { status: Number.NaN });
			}
			if (init?.method === "PUT") {
				throw Object.assign(new Error("forbidden"), { status: 403 });
			}
			return new Response("{}", { status: 404 });
		}) as typeof fetch;

		const r503 = createHookRunner(() => useMaxSettings());
		try {
			r503.render(undefined);
			await r503.flushAll();
			assert.ok(toasts.some((t) => t.text.includes("Настройки MAX не загружены") && t.text.includes("сервер не смог выполнить запрос")));
		} finally {
			r503.unmount();
		}

		toasts = [];
		settingsBehavior = "nan";
		const rNan = createHookRunner(() => useMaxSettings());
		try {
			rNan.render(undefined);
			await rNan.flushAll();
			const loadToast = toasts.find((t) => t.text.includes("Настройки MAX не загружены"));
			assert.ok(loadToast, `Expected MAX load toast, got: ${JSON.stringify(toasts)}`);
			assert.ok(loadToast.text.includes("сервер клиники не ответил"));
			assert.equal(loadToast.text.includes("не распознан"), false);
		} finally {
			rNan.unmount();
		}

		toasts = [];
		settingsBehavior = "404_then_403_put";
		const rPut = createHookRunner(() => useMaxSettings());
		try {
			rPut.render(undefined);
			await rPut.flushAll();
			await rPut.rerender().save();
			const saveToast = toasts.find((t) => t.text.includes("Настройки MAX не сохранены"));
			assert.ok(saveToast, `Expected MAX save toast, got: ${JSON.stringify(toasts)}`);
			assert.ok(saveToast.text.includes("у вашей смены нет доступа"));
		} finally {
			rPut.unmount();
		}
	});

	it("4. useDicomWorkbenchPlanActions uses getErrorStatus on 429 and NaN rejections", async () => {
		const prevStore = useImagingStore.getState();
		useImagingStore.setState({
			imagingFolderPath: "C:\\synthetic-scans",
			dicomWebEndpointUrl: "https://pacs.example.test/dicom-web",
		});
		const errorsSeen: Array<string | null> = [];
		let failWith: unknown = Object.assign(new Error("rate"), { status: 429 });
		globalThis.fetch = (async () => {
			throw failWith;
		}) as typeof fetch;

		const runner = createHookRunner(() => {
			const state = useDicomWorkbenchState("imaging", []);
			return useDicomWorkbenchPlanActions({
				auth: makeAuthCtx(),
				state,
				setError: (e) => {
					errorsSeen.push(e);
				},
				ohifBaseUrl: "",
				applyDicomWorkbenchManifest: () => {},
			});
		});
		try {
			const actions = runner.render(undefined);
			await actions.previewDicomFirstFrame("C:\\synthetic-scans");
			const t429 = toasts.find((t) => t.text.includes("Первый срез снимков не показан"));
			assert.ok(t429, `Expected preview toast, got: ${JSON.stringify(toasts)}`);
			assert.ok(t429.text.includes("подождите полминуты"));

			toasts = [];
			failWith = Object.assign(new Error("nan"), { status: Number.NaN });
			await actions.checkDicomWebConnector();
			const tNan = toasts.find((t) => t.text.includes("Проверка архива снимков не выполнена"));
			assert.ok(tNan, `Expected check toast, got: ${JSON.stringify(toasts)}`);
			assert.ok(tNan.text.includes("сервер клиники не ответил"));
			assert.equal(tNan.text.includes("не распознан"), false);
		} finally {
			runner.unmount();
			useImagingStore.setState({
				imagingFolderPath: prevStore.imagingFolderPath,
				dicomWebEndpointUrl: prevStore.dicomWebEndpointUrl,
			});
		}
	});

	it("5. all 4 API parsers throw clean HttpResponseError without 'Сервер ответил' or 200-HTML silent lies", async () => {
		// 5a. recallMessagingApi
		globalThis.fetch = (async () =>
			new Response("<html>500</html>", { status: 500 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }),
			(err: unknown) => {
				assert.equal(err instanceof HttpResponseError, true);
				assert.equal(getErrorStatus(err), 500);
				if (err instanceof HttpResponseError) {
					assert.equal(err.code, "NO_SERVER_MESSAGE");
					assert.ok(err.message.includes("Не удалось отправить приглашение"));
					assert.ok(err.message.includes("сервер не смог выполнить запрос"));
					assert.equal(FORBIDDEN_ERROR_RE.test(err.message), false);
				}
				return true;
			},
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "   " }), { status: 403 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("у вашей смены нет доступа"),
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Нет согласия пациента" }), { status: 422 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 422 &&
				err.code === undefined &&
				err.message === "Нет согласия пациента",
		);

		globalThis.fetch = (async () =>
			new Response("<html>login page</html>", { status: 200 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Не удалось прочитать ответ сервера"),
		);

		// 5b. recallStatusUpdateApi
		globalThis.fetch = (async () =>
			new Response("<html>500</html>", { status: 500 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateStatusUpdate({ patientId: "p-1", status: "invited" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Статус приглашения не обновлён") &&
				err.message.includes("сервер не смог выполнить запрос") &&
				!FORBIDDEN_ERROR_RE.test(err.message),
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "   " }), { status: 403 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateStatusUpdate({ patientId: "p-1", status: "invited" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("у вашей смены нет доступа"),
		);

		globalThis.fetch = (async () =>
			new Response("<html>login page</html>", { status: 200 })) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateStatusUpdate({ patientId: "p-1", status: "invited" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Не удалось прочитать ответ сервера"),
		);

		// 5c. patientDuplicatesApi (all 4 endpoints)
		globalThis.fetch = (async () =>
			new Response("<html>500</html>", { status: 500 })) as typeof fetch;
		await assert.rejects(
			() => fetchDuplicateReport({}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Список дублей не загружен") &&
				!FORBIDDEN_ERROR_RE.test(err.message),
		);
		await assert.rejects(
			() => fetchDuplicatesForPatient("p-1", {}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Дубли карточки не загружены") &&
				!FORBIDDEN_ERROR_RE.test(err.message),
		);
		await assert.rejects(
			() => mergeDuplicatePair({ keepPatientId: "a", mergePatientId: "b" }, {}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Карточки не объединены") &&
				!FORBIDDEN_ERROR_RE.test(err.message),
		);
		await assert.rejects(
			() => dismissDuplicatePair({ leftPatientId: "a", rightPatientId: "b" }, {}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("Пара дублей не скрыта") &&
				!FORBIDDEN_ERROR_RE.test(err.message),
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "   " }), { status: 403 })) as typeof fetch;
		await assert.rejects(
			() => fetchDuplicateReport({}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.code === "NO_SERVER_MESSAGE" &&
				err.message.includes("у вашей смены нет доступа"),
		);

		// 5d. analyticsDoctorPayloadParser
		const r503 = parseDashboardPayload(503, "");
		assert.equal(r503.ok, false);
		if (!r503.ok) {
			assert.notEqual(r503.message, EMPTY_BODY_MESSAGE);
			assert.ok(r503.message.includes("Аналитика не загружена"));
			assert.ok(r503.message.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_RE.test(r503.message), false);
		}
		const r500Html = parseDashboardPayload(500, "<html>500</html>");
		assert.equal(r500Html.ok, false);
		if (!r500Html.ok) {
			assert.ok(r500Html.message.includes("Аналитика не загружена"));
			assert.equal(FORBIDDEN_ERROR_RE.test(r500Html.message), false);
		}
		const r502Blank = parseDashboardPayload(502, JSON.stringify({ message: "   " }));
		assert.equal(r502Blank.ok, false);
		if (!r502Blank.ok) {
			assert.ok(r502Blank.message.includes("Аналитика не загружена"));
			assert.equal(FORBIDDEN_ERROR_RE.test(r502Blank.message), false);
		}
		const r403 = parseDashboardPayload(403, "");
		assert.equal(r403.ok, false);
		if (!r403.ok) {
			assert.ok(r403.message.includes("Нет доступа к аналитике"));
		}

		// Zero side-effect toasts across all 4 API parsers
		assert.equal(
			toasts.length,
			0,
			`API parsers must emit 0 side-effect toasts, got: ${JSON.stringify(toasts)}`,
		);

		// 5e. AbortError propagates untouched without being masked as 500 or network failure
		const makeAbortErr = () => {
			const e = new Error("Aborted");
			e.name = "AbortError";
			return e;
		};
		globalThis.fetch = (async () => {
			throw makeAbortErr();
		}) as typeof fetch;
		await assert.rejects(
			() => sendRecallCandidateInvite({ patientId: "p-1", channel: "sms", body: "Текст" }),
			(err: unknown) => err instanceof Error && err.name === "AbortError" && !(err instanceof HttpResponseError),
		);
		await assert.rejects(
			() => sendRecallCandidateStatusUpdate({ patientId: "p-1", status: "invited" }),
			(err: unknown) => err instanceof Error && err.name === "AbortError" && !(err instanceof HttpResponseError),
		);
		await assert.rejects(
			() => fetchDuplicateReport({}),
			(err: unknown) => err instanceof Error && err.name === "AbortError" && !(err instanceof HttpResponseError),
		);
		assert.equal(toasts.length, 0);
	});
});
