import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ResponseSizeLimitError } from "../components/radiology/dicomLoader/realDicomTypes";
import { buildVolumeFromDicomweb } from "../components/radiology/dicomLoader/realDicomWebClient";
import { MAX_SINGLE_DICOM_FILE_BYTES } from "../components/radiology/dicomLoader/realDicomZipLoader";
import { describeImagingIoErrorRu } from "../components/radiology/mpr/cbctHumanErrorMessages";
import { formatCbctLoadErrorRu } from "../components/radiology/mpr/dicomLoader/dicomLoaderPrimitives";
import {
	executeDicomwebCbctLoad,
	executeImageIdsCbctLoad,
	type SourceLoadBaseDeps,
} from "../components/radiology/mpr/dicomLoader/sourceLoadPipelines";
import { useAuthLogic } from "../hooks/domains/useAuthLogic";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import {
	formatApiError,
	getUserFriendlyErrorText,
} from "../utils/commonHelpers/errorHandlingModules/errorExtractorCore";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

function makeTrackedStreamResponse(params: {
	readonly status?: number;
	readonly statusText?: string;
	readonly headers?: Record<string, string>;
	readonly chunks?: Uint8Array[];
}) {
	let cancelCalls = 0;
	let pullCalls = 0;
	let idx = 0;
	const chunks = params.chunks ?? [new Uint8Array(16)];
	const stream = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				pullCalls += 1;
				const next = chunks[idx++];
				if (!next) {
					controller.close();
					return;
				}
				controller.enqueue(next);
			},
			cancel() {
				cancelCalls += 1;
			},
		},
		{ highWaterMark: 0 },
	);
	const res = new Response(stream, {
		status: params.status ?? 200,
		statusText: params.statusText ?? "OK",
		...(params.headers ? { headers: params.headers } : {}),
	});
	return {
		res,
		getCancelCalls: () => cancelCalls,
		getPullCalls: () => pullCalls,
	};
}

function createSourceLoadSpy(signal: AbortSignal) {
	const statuses: Array<string | null> = [];
	const progresses: number[] = [];
	const errors: Array<string | null> = [];
	let currentLoad = true;
	const deps: SourceLoadBaseDeps = {
		loadId: 1,
		signal,
		resolvedPatientName: "Тест Пациент",
		isCurrentLoad: () => currentLoad,
		setVolume: () => {},
		setLoadedSliceCount: () => {},
		setPatientDisplayName: () => {},
		setWindowWidth: () => {},
		setWindowLevel: () => {},
		setDicomLoadingStatus: (value) => {
			if (typeof value === "function") {
				statuses.push(value(statuses[statuses.length - 1] ?? null));
			} else {
				statuses.push(value);
			}
		},
		setDicomProgress: (value) => {
			if (typeof value === "function") {
				progresses.push(value(progresses[progresses.length - 1] ?? 0));
			} else {
				progresses.push(value);
			}
		},
		setDicomLoadError: (value) => {
			if (typeof value === "function") {
				errors.push(value(errors[errors.length - 1] ?? null));
			} else {
				errors.push(value);
			}
		},
		alignArchAndCrosshair: () => {
			throw new Error("alignArchAndCrosshair must not run on error");
		},
		handleProgressiveVolumeReady: () => {},
		clearRetry: () => {},
	};
	return {
		deps,
		statuses,
		progresses,
		errors,
		markSuperseded: () => {
			currentLoad = false;
		},
	};
}

async function captureToastsAsync(fn: () => Promise<void>): Promise<ToastPayload[]> {
	const toasts: ToastPayload[] = [];
	const off = onClinicEvent("toast:show", (detail) => {
		toasts.push(detail);
	});
	try {
		await fn();
	} finally {
		off();
	}
	return toasts;
}

describe("batch269: realDicomWebClient & sourceLoadPipelines maxBytes + SSOT body cancel", () => {
	it("buildVolumeFromDicomweb rejects content-length > MAX_SINGLE_DICOM_FILE_BYTES before reading chunks and cancels stream", async () => {
		const metaPayload = [{ "00080018": { Value: ["1.2.826.0.1.3680043.269.1"] } }];
		const oversized = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 1) },
			chunks: [new Uint8Array(64)],
		});

		const fetchMock: typeof fetch = async (input) => {
			const url = String(input);
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metaPayload), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return oversized.res;
		};

		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-b269", "series-b269", {
					baseUrl: "http://mock.local",
					fetchFn: fetchMock,
				}),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assert.equal(err.message, "Снимок КЛКТ превышает лимит 256 МБ.");
				assert.equal(err.message.includes("(256 МБ)"), false);
				return true;
			},
		);
		assert.equal(oversized.getCancelCalls(), 1, "Oversized DICOMweb slice must cancel body");
		assert.equal(oversized.getPullCalls(), 0, "Must not pull body chunks after oversized content-length");
	});

	it("buildVolumeFromDicomweb cancels response bodies on HTTP errors in metadata and slice requests and on aborted race", async () => {
		const badMeta = makeTrackedStreamResponse({ status: 500, statusText: "Server Error" });
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-meta-500", "series-1", {
					baseUrl: "http://mock.local",
					fetchFn: async () => badMeta.res,
				}),
			/HTTP 500/,
		);
		assert.equal(badMeta.getCancelCalls(), 1, "Failed metadata response body must be cancelled");

		const badSlice = makeTrackedStreamResponse({ status: 502, statusText: "Bad Gateway" });
		const metaPayload = [{ "00080018": { Value: ["1.2.826.0.1.3680043.269.2"] } }];
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-slice-502", "series-1", {
					baseUrl: "http://mock.local",
					fetchFn: async (input) =>
						String(input).endsWith("/metadata")
							? new Response(JSON.stringify(metaPayload), {
									status: 200,
									headers: { "content-type": "application/json" },
								})
							: badSlice.res,
				}),
			/HTTP 502/,
		);
		assert.equal(badSlice.getCancelCalls(), 1, "Failed slice response body must be cancelled");

		const abortCtrl = new AbortController();
		const lateSlice = makeTrackedStreamResponse({
			headers: { "content-length": "1024" },
			chunks: [new Uint8Array(1024)],
		});
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-race-abort", "series-1", {
					baseUrl: "http://mock.local",
					signal: abortCtrl.signal,
					fetchFn: async (input) => {
						if (String(input).endsWith("/metadata")) {
							return new Response(JSON.stringify(metaPayload), {
								status: 200,
								headers: { "content-type": "application/json" },
							});
						}
						abortCtrl.abort();
						return lateSlice.res;
					},
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.equal(lateSlice.getCancelCalls(), 1, "Aborted slice response body must be cancelled");
	});

	it("executeImageIdsCbctLoad enforces MAX_SINGLE_DICOM_FILE_BYTES, cancels body, and surfaces RU limit message verbatim", async () => {
		const singleCtrl = new AbortController();
		const singleSpy = createSourceLoadSpy(singleCtrl.signal);
		const oversizedSingle = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 1) },
			chunks: [new Uint8Array(64)],
		});
		await executeImageIdsCbctLoad(
			["http://mock.local/single.dcm"],
			singleSpy.deps,
			async () => oversizedSingle.res,
		);
		assert.equal(oversizedSingle.getCancelCalls(), 1);
		assert.equal(oversizedSingle.getPullCalls(), 0);
		assert.equal(singleSpy.statuses[singleSpy.statuses.length - 1], null);
		assert.equal(singleSpy.progresses[singleSpy.progresses.length - 1], 0);
		assert.equal(singleSpy.errors[singleSpy.errors.length - 1], "Снимок КЛКТ превышает лимит 256 МБ.");

		const multiCtrl = new AbortController();
		const multiSpy = createSourceLoadSpy(multiCtrl.signal);
		const oversizedSlice = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 10 * 1024 * 1024) },
			chunks: [new Uint8Array(64)],
		});
		const validSlice = makeTrackedStreamResponse({ status: 200, chunks: [new Uint8Array(8)] });
		let callIdx = 0;
		await executeImageIdsCbctLoad(
			["http://mock.local/s1.dcm", "http://mock.local/s2.dcm"],
			multiSpy.deps,
			async () => {
				callIdx += 1;
				return callIdx === 2 ? oversizedSlice.res : validSlice.res;
			},
		);
		assert.equal(oversizedSlice.getCancelCalls(), 1);
		assert.equal(oversizedSlice.getPullCalls(), 0);
		assert.equal(
			multiSpy.errors[multiSpy.errors.length - 1],
			"Срез КЛКТ №2 превышает лимит 256 МБ (266 МБ).",
		);

		const errCtrl = new AbortController();
		const errSpy = createSourceLoadSpy(errCtrl.signal);
		const badHttp = makeTrackedStreamResponse({ status: 503, statusText: "Unavailable" });
		await executeImageIdsCbctLoad(
			["http://mock.local/err.dcm"],
			errSpy.deps,
			async () => badHttp.res,
		);
		assert.equal(badHttp.getCancelCalls(), 1, "HTTP error body must be cancelled via SSOT cancelResponseBodyQuietly");
	});

	it("executeDicomwebCbctLoad preserves ResponseSizeLimitError RU text instead of overwriting with generic IO error", async () => {
		const metaPayload = [{ "00080018": { Value: ["1.2.826.0.1.3680043.269.3"] } }];
		const oversized = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 10 * 1024 * 1024) },
			chunks: [new Uint8Array(64)],
		});
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			if (String(input).endsWith("/metadata")) {
				return new Response(JSON.stringify(metaPayload), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return oversized.res;
		}) as typeof fetch;

		const ctrl = new AbortController();
		const spy = createSourceLoadSpy(ctrl.signal);
		await executeDicomwebCbctLoad("study-b269-web", "series-b269-web", spy.deps);
		assert.equal(oversized.getCancelCalls(), 1);
		assert.equal(oversized.getPullCalls(), 0);
		assert.equal(
			spy.errors[spy.errors.length - 1],
			"Снимок КЛКТ превышает лимит 256 МБ (266 МБ).",
		);
	});
});

describe("batch269: cbctHumanErrorMessages preserves ResponseSizeLimitError verbatim", () => {
	it("returns SIZE_LIMIT_EXCEEDED with exact RU message even when filename contains other error keywords", () => {
		const msg = "Снимок «bitlocker_aborted.dcm» превышает лимит 256 МБ (300 МБ).";
		const limitErr = new ResponseSizeLimitError(msg);
		const desc = describeImagingIoErrorRu(limitErr);
		assert.equal(desc.code, "SIZE_LIMIT_EXCEEDED");
		assert.equal(desc.titleRu, msg);
		assert.equal(desc.hintRu, "");
		assert.equal(formatCbctLoadErrorRu(limitErr), msg);

		const wrapped = new Error("Wrapper", { cause: limitErr });
		const wrappedDesc = describeImagingIoErrorRu(wrapped);
		assert.equal(wrappedDesc.code, "SIZE_LIMIT_EXCEEDED");
		assert.equal(wrappedDesc.titleRu, msg);
		assert.equal(wrappedDesc.hintRu, "");

		const emptyLimit = describeImagingIoErrorRu(new ResponseSizeLimitError(""));
		assert.equal(emptyLimit.code, "SIZE_LIMIT_EXCEEDED");
		assert.ok(emptyLimit.titleRu.includes("превышает допустимый размер"));
		assert.ok(emptyLimit.hintRu.length >= 15);
	});
});

describe("batch269: useAuthLogic specific RU error toasts & errorExtractorCore clean fallbacks", () => {
	it("unlockTelegramAdminSession and lockTelegramAdminSession emit specific RU toasts and clear secret on unlock failure", async () => {
		const prevApp = useAppStore.getState();
		const prevSettings = useSettingsStore.getState();
		const errors: Array<string | null> = [];
		let rejectWith: unknown = Object.assign(new Error("down"), { status: 503 });

		useAppStore.setState({
			dashboard: null,
			currentView: "settings",
			settingsTab: "general",
			accessUnlockRequired: true,
			accessUnlockMessage: "нужен ключ",
		});
		useSettingsStore.setState({
			clinicalAdminSecretDraft: "synthetic-test-secret",
			clinicalAdminSecretSession: "",
		});

		const runner = createHookRunner(() =>
			useAuthLogic({
				setError: (val) => errors.push(val),
				loadDashboard: async () => {
					throw rejectWith;
				},
				loadTelegramControlPlane: () => {},
			}),
		);

		try {
			const unlockToasts = await captureToastsAsync(async () => {
				runner.render(undefined);
				runner.getResult().unlockTelegramAdminSession("all");
				await Promise.resolve();
				await Promise.resolve();
			});
			assert.equal(unlockToasts.length, 1);
			assert.equal(unlockToasts[0]?.type, "error");
			assert.ok(
				unlockToasts[0]?.text.includes("Не удалось открыть доступ и загрузить данные клиники"),
				`Unexpected unlock toast: ${unlockToasts[0]?.text}`,
			);
			assert.equal(unlockToasts[0]?.text.includes("Операция завершилась ошибкой"), false);
			assert.equal(unlockToasts[0]?.text.includes("..."), false);
			assert.equal(useSettingsStore.getState().clinicalAdminSecretSession, "");

			rejectWith = Object.assign(new Error("crash"), { status: 500 });
			const lockToasts = await captureToastsAsync(async () => {
				runner.rerender(undefined);
				runner.getResult().lockTelegramAdminSession("all");
				await Promise.resolve();
				await Promise.resolve();
			});
			assert.equal(lockToasts.length, 1);
			assert.equal(lockToasts[0]?.type, "error");
			assert.ok(
				lockToasts[0]?.text.includes("Доступ закрыт, но не удалось обновить данные клиники"),
				`Unexpected lock toast: ${lockToasts[0]?.text}`,
			);
			assert.equal(lockToasts[0]?.text.includes("Операция завершилась ошибкой"), false);
			assert.equal(lockToasts[0]?.text.includes("..."), false);
			assert.ok(errors.some((e) => typeof e === "string" && e.includes("Не удалось загрузить данные клиники")));
		} finally {
			runner.unmount();
			useAppStore.setState({
				dashboard: prevApp.dashboard,
				currentView: prevApp.currentView,
				settingsTab: prevApp.settingsTab,
				accessUnlockRequired: prevApp.accessUnlockRequired,
				accessUnlockMessage: prevApp.accessUnlockMessage,
			});
			useSettingsStore.setState({
				clinicalAdminSecretDraft: prevSettings.clinicalAdminSecretDraft,
				clinicalAdminSecretSession: prevSettings.clinicalAdminSecretSession,
				settingsAdminSecretSession: prevSettings.settingsAdminSecretSession,
				scheduleAdminSecretSession: prevSettings.scheduleAdminSecretSession,
				telegramAdminSecretSession: prevSettings.telegramAdminSecretSession,
			});
		}
	});

	it("errorExtractorCore defaults avoid dev jargon API, generic legacy phrase, and duplicate retry clause", () => {
		const apiNull = formatApiError(null);
		assert.equal(apiNull, "Не удалось выполнить запрос к серверу");
		assert.equal(/\bAPI\b/i.test(apiNull), false);
		assert.equal(apiNull.includes("Ошибка выполнения операции"), false);

		const api403 = formatApiError({ status: 403 });
		assert.ok(api403.startsWith("Не удалось выполнить запрос к серверу:"));
		assert.equal(/\bAPI\b/i.test(api403), false);

		const friendlyNull = getUserFriendlyErrorText(null);
		assert.ok(friendlyNull.startsWith("Не удалось выполнить действие:"));
		assert.equal(friendlyNull.includes("Ошибка выполнения операции"), false);
		assert.equal(friendlyNull.includes("повторите попытку"), false);
		assert.equal(/\bAPI\b/i.test(friendlyNull), false);

		const friendlyFetch = getUserFriendlyErrorText(new Error("TypeError: Failed to fetch"));
		assert.equal(
			friendlyFetch,
			"Не удалось выполнить действие: сеть или локальный сервер недоступны. Повторите действие или проверьте подключение к серверу клиники.",
		);
	});
});
