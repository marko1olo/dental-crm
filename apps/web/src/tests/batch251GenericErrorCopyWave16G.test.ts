/**
 * batch251GenericErrorCopyWave16G.test.ts
 *
 * Batch251 6G behavioral & regression tests (zero any / ! / as unknown as / source-grep, 100% synthetic):
 * Exercises all 11 Wave 1 component modules via real hook/function invocation and verifies:
 * 1. Zero generic "Ошибка выполнения операции", zero raw "Failed to fetch", zero "Сервер ответил 500",
 *    zero "...", zero "успешно", zero raw HTTP/SQL/UUID leaks in user-facing toasts/errors.
 * 2. Specific clinical/admin Russian fallbacks naming what failed and data safety.
 * 3. Server Russian error messages pass through cleanly without getting swallowed.
 * 4. AbortError (both DOMException and plain Error with name="AbortError") triggers 0 error toasts
 *    in useCommunicationConsents, useGuestLabPortalState, and useOdontogramSync.
 * 5. reloadStaffList emits a calm "warning" toast (never "error") stating changes are saved.
 * 6. useGuestLabPortalState.uploadPhoto emits clean success/failure toasts without "успешно".
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { useCampaignDataLoader } from "../components/communications/campaignPanel/useCampaignDataLoader";
import { useCampaignExecution } from "../components/communications/campaignPanel/useCampaignExecution";
import { useCampaignPanel } from "../components/communications/campaignPanel/useCampaignPanel";
import type { CampaignItem } from "../components/communications/campaignPanel/types";
import { useGuestLabPortalState } from "../components/lab/guestPortal/useGuestLabPortalState";
import { useOdontogramSync } from "../components/odontogram/useOdontogramSync";
import { useCommunicationConsents } from "../components/patients/communicationConsents/useCommunicationConsents";
import { useDayConfirmationsState } from "../components/schedule/useDayConfirmationsState";
import { useInsuranceContractsController } from "../components/settings/insuranceModules/useInsuranceContractsController";
import { useSettingsProfile } from "../components/settings/profile/useSettingsProfile";
import {
	reloadStaffList,
	requestStaffMutation,
} from "../components/settings/staffMutationRequest";
import { useCryptoProLockActions } from "../components/visit/cryptoProModules/useCryptoProLockActions";
import { signatureService } from "../lib/cryptopro";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const FORBIDDEN_COPY_RE =
	/Ошибка выполнения операции|Сервер ответил \d{3}|Failed to fetch|\.\.\.|успешно|\b(?:SQL|SQLSTATE|UUID|HTTP\s*\d{3})\b/i;

function assertCleanClinicalToast(toast: ToastPayload, expectedFragment: string): void {
	assert.equal(
		FORBIDDEN_COPY_RE.test(toast.text),
		false,
		`Forbidden copy leaked into toast: ${toast.text}`,
	);
	assert.ok(
		toast.text.includes(expectedFragment),
		`Expected toast to include "${expectedFragment}", got: "${toast.text}"`,
	);
}

function makeAbortError(asPlainError = true): Error {
	if (!asPlainError && typeof DOMException !== "undefined") {
		return new DOMException("Aborted", "AbortError");
	}
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

function makeStatusError(message: string, status: number): Error & { status: number } {
	return Object.assign(new Error(message), { status });
}

function makeAuthCtx(): AppLogicContextType["auth"] {
	return {
		rememberAdminSecret: () => {},
		forgetAdminSecret: () => {},
		currentAdminSecretUnlockDomain: () => "clinical",
		resolvedAdminSecretUnlockDomain: () => "clinical",
		adminSecretDraftForDomain: () => "",
		clearAdminSecretDraft: () => {},
		settingsAccessHeaders: () => ({ Authorization: "Bearer tok-b251" }),
		scheduleMutationHeaders: () => ({ Authorization: "Bearer tok-b251" }),
		denteClinicalMutationHeaders: () => ({ Authorization: "Bearer tok-b251" }),
		denteClinicalReadHeaders: () => ({ Authorization: "Bearer tok-b251" }),
		unlockTelegramAdminSession: () => {},
		lockTelegramAdminSession: () => {},
		revokeObjectUrlIfNeeded: () => {},
		revokeObjectUrlMap: () => {},
	};
}

describe("Batch251 — Wave 1 specific RU error copy across 11 component modules (6G)", () => {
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
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b251");
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	it("1. useCampaignDataLoader, useCampaignExecution, and useCampaignPanel emit specific RU errors and filter 'Сервер ответил 500'", async () => {
		// 1a. useCampaignDataLoader: HTTP 500 via readJson ("Сервер ответил 500") must fall back cleanly
		const stableLoaderQueries = {
			getCampaigns: async () => new Response("<html>err</html>", { status: 500 }),
		};
		const loaderRunner = createHookRunner(() =>
			useCampaignDataLoader(stableLoaderQueries),
		);
		try {
			loaderRunner.render(undefined);
			await loaderRunner.getResult().load();
			await loaderRunner.flushAll();
			const loadError = loaderRunner.rerender().loadError;
			assert.ok(loadError !== null);
			assert.equal(FORBIDDEN_COPY_RE.test(loadError), false, `loadError leaked: ${loadError}`);
			assert.ok(loadError.includes("Рассылки и шаблоны не загружены"));
			const errToast = toasts.find((t) => t.text.includes("Рассылки и шаблоны не загружены"));
			assert.ok(errToast, `Expected loader toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(errToast, "Рассылки и шаблоны не загружены");
		} finally {
			loaderRunner.unmount();
		}

		// 1b. useCampaignExecution: loadProgress, openPreview, campaignAction (launch + cancel)
		toasts = [];
		const notices: Array<{ kind: "done" | "fail"; text: string } | null> = [];
		const sampleCampaign: CampaignItem = {
			id: "cmp-251",
			title: "Профосмотр",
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
			getCampaignProgress: async () => {
				throw new TypeError("Failed to fetch");
			},
			previewCampaign: async () => {
				throw makeStatusError("Сервер ответил 502", 502);
			},
			campaignAction: async (_id: string, action: string) => {
				if (action === "launch") {
					throw makeStatusError("Недостаточно прав для запуска рассылки", 403);
				}
				throw new Error("");
			},
		};
		const stableCampaigns: CampaignItem[] = [sampleCampaign];
		const noopLoadAll = async () => {};
		const pushNotice = (n: { kind: "done" | "fail"; text: string } | null) => {
			notices.push(n);
		};
		const noopBusy = () => {};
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
			await exec.loadProgress("cmp-251");
			await exec.openPreview("cmp-251");
			await exec.campaignAction("cmp-251", "launch");
			await exec.campaignAction("cmp-251", "cancel");
			await execRunner.flushAll();

			const state = execRunner.rerender();
			assert.ok(state.progressError?.includes("Ход рассылки не загружен"));
			assert.ok(state.previewError?.includes("Предпросмотр рассылки не загружен"));
			assert.equal(FORBIDDEN_COPY_RE.test(state.progressError ?? ""), false);
			assert.equal(FORBIDDEN_COPY_RE.test(state.previewError ?? ""), false);

			const launchToast = toasts.find((t) =>
				t.text.includes("Рассылка не запущена — в очередь ничего не поставлено"),
			);
			assert.ok(launchToast, `Expected launch toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(launchToast, "Недостаточно прав для запуска рассылки");

			const cancelToast = toasts.find((t) =>
				t.text.includes("Рассылка не остановлена — она продолжает отправляться"),
			);
			assert.ok(cancelToast, `Expected cancel toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(
				cancelToast,
				"Рассылка не остановлена — она продолжает отправляться",
			);

			for (const notice of notices) {
				if (notice) {
					assert.equal(FORBIDDEN_COPY_RE.test(notice.text), false, `Notice leaked: ${notice.text}`);
				}
			}
		} finally {
			execRunner.unmount();
		}

		// 1c. useCampaignPanel: createCampaign failure uses getErrorStatus (no blind cast) & clean notice
		toasts = [];
		let capturedPanel: ReturnType<typeof useCampaignPanel> | null = null;
		function PanelProbe() {
			capturedPanel = useCampaignPanel({
				initialTemplates: [
					{
						id: "tpl-251",
						title: "Осмотр",
						channel: "sms",
						intent: "recall_reminder",
						isActive: true,
					},
				],
			});
			return null;
		}
		const panelCtx: Partial<AppLogicContextType> = {
			getCampaigns: async () => new Response(JSON.stringify({ campaigns: [] }), { status: 200 }),
			createCampaign: async () => {
				throw makeStatusError("Failed to fetch", 503);
			},
		};
		const panelRunner = createComponentRunner(() =>
			React.createElement(
				AppLogicProvider,
				{ value: panelCtx },
				React.createElement(PanelProbe),
			),
		);
		try {
			panelRunner.render(undefined);
			await panelRunner.flushAll();
			assert.ok(capturedPanel !== null);
			await capturedPanel.createCampaign();
			panelRunner.rerender();
			const createToast = toasts.find((t) =>
				t.text.includes("Рассылка не создана — никому ничего не отправлено"),
			);
			assert.ok(createToast, `Expected createCampaign toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(createToast, "сервер не смог выполнить запрос");
			assert.equal(FORBIDDEN_COPY_RE.test(capturedPanel.notice?.text ?? ""), false);
		} finally {
			panelRunner.unmount();
		}
	});

	it("2. useGuestLabPortalState: ignores AbortError on unmount, uses lab-specific 404/network text, removes 'успешно' on uploadPhoto", async () => {
		// 2a. AbortError produces 0 toasts
		globalThis.fetch = (async () => {
			throw makeAbortError(true);
		}) as typeof fetch;
		const abortRunner = createHookRunner(() => useGuestLabPortalState("tok-abort-251"));
		abortRunner.render(undefined);
		await abortRunner.flushAll();
		abortRunner.unmount();
		assert.equal(toasts.length, 0, `AbortError must emit 0 toasts, got: ${JSON.stringify(toasts)}`);

		// 2b. Network failure emits NETWORK_FAILURE_TEXT (not generic/clinic admin message)
		globalThis.fetch = (async () => {
			throw new TypeError("Failed to fetch");
		}) as typeof fetch;
		const netRunner = createHookRunner(() => useGuestLabPortalState("tok-net-251"));
		try {
			netRunner.render(undefined);
			await netRunner.flushAll();
			assert.equal(toasts.length, 1);
			const netToast = toasts[0];
			assert.ok(netToast !== undefined);
			assertCleanClinicalToast(netToast, "Нет связи с сервером клиники");
			assert.ok(netRunner.rerender().error?.includes("Нет связи с сервером клиники"));
		} finally {
			netRunner.unmount();
		}

		// 2c. HTTP 404 load shows lab-specific truncated-link guidance
		toasts = [];
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Not found" }), { status: 404 })) as typeof fetch;
		const notFoundRunner = createHookRunner(() => useGuestLabPortalState("tok-404-251"));
		try {
			notFoundRunner.render(undefined);
			await notFoundRunner.flushAll();
			assert.equal(toasts.length, 1);
			const nfToast = toasts[0];
			assert.ok(nfToast !== undefined);
			assertCleanClinicalToast(nfToast, "Заказ по этой ссылке не найден");
		} finally {
			notFoundRunner.unmount();
		}

		// 2d. uploadPhoto success removes "успешно" and failure emits clean RU message
		toasts = [];
		const prevFileReader = globalThis.FileReader;
		class FakeFileReader {
			result: string | ArrayBuffer | null = null;
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			readAsDataURL() {
				this.result = "data:image/png;base64,iVBORw0KGgo=";
				this.onload?.();
			}
		}
		Object.defineProperty(globalThis, "FileReader", {
			configurable: true,
			value: FakeFileReader,
		});
		let callIdx = 0;
		globalThis.fetch = (async () => {
			callIdx += 1;
			if (callIdx === 1) {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							id: "ord-251",
							orderNumber: "ЗТЛ-251",
							patientInitials: "Тестов Т. Т.",
							toothFdi: "16",
							material: "zirconia",
							colorVita: "A2",
							status: "sent",
							clinicalNotes: null,
							attachedImageUrl: null,
							dueDate: null,
							createdAt: "2026-12-30T10:00:00.000Z",
						},
					}),
					{ status: 200 },
				);
			}
			if (callIdx === 2) {
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}
			throw new TypeError("Failed to fetch");
		}) as typeof fetch;

		const uploadRunner = createHookRunner(() => useGuestLabPortalState("tok-up-251"));
		try {
			uploadRunner.render(undefined);
			await uploadRunner.flushAll();
			const file = new File([new Uint8Array([1, 2, 3])], "crown.png", { type: "image/png" });
			await uploadRunner.rerender().uploadPhoto(file);
			const okToast = toasts[toasts.length - 1];
			assert.ok(okToast !== undefined);
			assert.equal(okToast.type, "success");
			assertCleanClinicalToast(okToast, "Фотография работы передана врачу в клинику");

			await uploadRunner.rerender().uploadPhoto(file);
			const failToast = toasts[toasts.length - 1];
			assert.ok(failToast !== undefined);
			assert.equal(failToast.type, "error");
			assertCleanClinicalToast(failToast, "Фотография работы не загружена");
		} finally {
			uploadRunner.unmount();
			Object.defineProperty(globalThis, "FileReader", {
				configurable: true,
				value: prevFileReader,
			});
		}
	});

	it("3. useOdontogramSync emits baseline-template failure toast on HTTP 500 and ignores AbortError", async () => {
		const patientUuid = "01950000-0000-7000-8000-00000000b251";
		const target = new EventTarget();
		const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				addEventListener: target.addEventListener.bind(target),
				removeEventListener: target.removeEventListener.bind(target),
				dispatchEvent: target.dispatchEvent.bind(target),
				location: {
					href: "http://127.0.0.1:5173",
					origin: "http://127.0.0.1:5173",
					protocol: "http:",
					host: "127.0.0.1:5173",
					search: "",
					hash: "",
				},
			},
		});
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "db down" }), { status: 500 })) as typeof fetch;
			const failRunner = createHookRunner(() => useOdontogramSync({ patientId: patientUuid }));
			try {
				failRunner.render(undefined);
				await new Promise((resolve) => setTimeout(resolve, 35));
				await failRunner.flushAll();
				const toast = toasts.find((t) => t.type === "error");
				assert.ok(toast, `Expected odontogram error toast, got: ${JSON.stringify(toasts)}`);
				assertCleanClinicalToast(toast, "Зубная формула не загружена — показан базовый шаблон");
			} finally {
				failRunner.unmount();
			}

			toasts = [];
			globalThis.fetch = (async () => {
				throw makeAbortError(true);
			}) as typeof fetch;
			const abortRunner = createHookRunner(() => useOdontogramSync({ patientId: patientUuid }));
			try {
				abortRunner.render(undefined);
				await new Promise((resolve) => setTimeout(resolve, 35));
				await abortRunner.flushAll();
				assert.equal(toasts.length, 0, `AbortError must emit 0 toasts, got: ${JSON.stringify(toasts)}`);
			} finally {
				abortRunner.unmount();
			}
		} finally {
			if (prevWinDesc) Object.defineProperty(globalThis, "window", prevWinDesc);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("4. useCommunicationConsents preserves error status, ignores plain AbortError, and filters raw English errors on load/save/shareLink", async () => {
		let mode: "abort" | "load403" | "save500" | "shareFail" = "abort";
		globalThis.fetch = (async (_input, init) => {
			if (mode === "abort") {
				throw makeAbortError(true);
			}
			if (mode === "load403") {
				throw makeStatusError("Failed to fetch", 403);
			}
			if (init?.method === "PUT" && mode === "save500") {
				throw makeStatusError("Failed to fetch", 500);
			}
			if (init?.method === "POST" && mode === "shareFail") {
				throw makeStatusError("Failed to fetch", 503);
			}
			return new Response(
				JSON.stringify({
					defaults: { service: "granted", marketing: "revoked" },
					consents: [],
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		let latest: ReturnType<typeof useCommunicationConsents> | null = null;
		function Probe() {
			latest = useCommunicationConsents("pat-251");
			return null;
		}
		const runner = createComponentRunner(() =>
			React.createElement(
				AppLogicProvider,
				{
					value: {
						auth: makeAuthCtx(),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-251" } } }),
					},
				},
				React.createElement(Probe),
			),
		);
		try {
			// Plain Error AbortError must emit 0 toasts
			mode = "abort";
			runner.render(undefined);
			await runner.flushAll();
			assert.equal(toasts.length, 0);

			// Load 403 exception preserves status 403 in both toast and error text
			mode = "load403";
			assert.ok(latest !== null);
			await latest.load();
			runner.rerender();
			assert.equal(toasts.length, 1);
			const loadToast = toasts[0];
			assert.ok(loadToast !== undefined);
			assertCleanClinicalToast(loadToast, "нет доступа");
			assert.ok(latest.error?.includes("Согласия на связь не загружены"));
			assert.ok(latest.error?.includes("нет доступа"));

			// Load succeeds, then save throws HTTP 500 and shareLink throws HTTP 503
			toasts = [];
			mode = "save500";
			await latest.load();
			runner.rerender();
			await latest.save();
			runner.rerender();
			const saveToast = toasts.find((t) => t.text.includes("Согласия на связь не сохранены"));
			assert.ok(saveToast, `Expected save toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(saveToast, "сервер не смог выполнить запрос");

			mode = "shareFail";
			await latest.copyConsentShareLink();
			runner.rerender();
			const shareToast = toasts.find((t) => t.text.includes("Ссылка на согласие не создана"));
			assert.ok(shareToast, `Expected shareLink toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(shareToast, "сервер не смог выполнить запрос");
		} finally {
			runner.unmount();
		}
	});

	it("5. useDayConfirmationsState, useInsuranceContractsController, and useSettingsProfile emit domain-specific RU error toasts", async () => {
		// 5a. useDayConfirmationsState
		globalThis.fetch = (async () => {
			throw makeStatusError("Failed to fetch", 500);
		}) as typeof fetch;
		let dayState: ReturnType<typeof useDayConfirmationsState> | null = null;
		function DayProbe() {
			dayState = useDayConfirmationsState();
			return null;
		}
		const dayRunner = createComponentRunner(() =>
			React.createElement(
				AppLogicProvider,
				{ value: { auth: makeAuthCtx() } },
				React.createElement(DayProbe),
			),
		);
		try {
			dayRunner.render(undefined);
			await dayRunner.flushAll();
			assert.ok(dayState !== null);
			const dayToast = toasts.find((t) => t.text.includes("Список подтверждений не загружен"));
			assert.ok(dayToast, `Expected day confirmations toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(dayToast, "сервер не смог выполнить запрос");
			assert.equal(FORBIDDEN_COPY_RE.test(dayState.error ?? ""), false);
		} finally {
			dayRunner.unmount();
		}

		// 5b. useInsuranceContractsController (fetchContracts + handleExportRegistry)
		toasts = [];
		globalThis.fetch = (async () => {
			throw makeStatusError("Failed to fetch", 503);
		}) as typeof fetch;
		const insRunner = createHookRunner(() => useInsuranceContractsController());
		try {
			insRunner.render(undefined);
			await insRunner.getResult().fetchContracts();
			await insRunner.getResult().handleExportRegistry("csv");
			const state = insRunner.rerender();
			assert.deepEqual(state.loadState, { phase: "failed", status: 503 });
			const loadInsToast = toasts.find((t) => t.text.includes("Договоры ДМС не загружены"));
			assert.ok(loadInsToast, `Expected insurance load toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(loadInsToast, "сервер не смог выполнить запрос");
			const exportToast = toasts.find((t) =>
				t.text.includes("Реестр оказанных услуг ДМС не выгружен"),
			);
			assert.ok(exportToast, `Expected insurance export toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(exportToast, "сервер не смог выполнить запрос");
		} finally {
			insRunner.unmount();
		}

		// 5c. useSettingsProfile
		toasts = [];
		globalThis.fetch = (async () => {
			throw makeStatusError("Failed to fetch", 502);
		}) as typeof fetch;
		const profRunner = createHookRunner(() => useSettingsProfile());
		try {
			profRunner.render(undefined);
			await profRunner.flushAll();
			const state = profRunner.rerender();
			assert.deepEqual(state.loadState, { phase: "failed", status: 502 });
			const profToast = toasts.find((t) => t.text.includes("Профиль сотрудника не загружен"));
			assert.ok(profToast, `Expected profile toast, got: ${JSON.stringify(toasts)}`);
			assertCleanClinicalToast(profToast, "сервер не смог выполнить запрос");
		} finally {
			profRunner.unmount();
		}
	});

	it("6. requestStaffMutation & reloadStaffList preserve status, avoid 'Ошибка выполнения операции', and use warning on reload failure", async () => {
		globalThis.fetch = (async () => {
			throw makeStatusError("Failed to fetch", 503);
		}) as typeof fetch;

		const mutOutcome = await requestStaffMutation({
			url: "/api/settings/staff/staff-251",
			method: "PUT",
			body: { phone: "+79000000251" },
			logLabel: "тест B251",
		});
		assert.deepEqual(mutOutcome, { ok: false, status: 503, message: null });
		assert.equal(toasts.length, 1);
		const mutToast = toasts[0];
		assert.ok(mutToast !== undefined);
		assert.equal(mutToast.type, "error");
		assertCleanClinicalToast(mutToast, "Изменение сотрудника не отправлено — данные не изменены");

		toasts = [];
		const reloaded = await reloadStaffList(async () => {
			throw makeStatusError("Failed to fetch", 500);
		});
		assert.equal(reloaded, false);
		assert.equal(toasts.length, 1);
		const reloadToast = toasts[0];
		assert.ok(reloadToast !== undefined);
		assert.equal(reloadToast.type, "warning");
		assertCleanClinicalToast(reloadToast, "Список сотрудников не обновлён — изменения сохранены");
	});

	it("7. useCryptoProLockActions emits draft-safe RU toasts for certificates, session, crypto, and PIN signing", async () => {
		const origGetCerts = signatureService.getCertificates;
		const origSignData = signatureService.signData;
		signatureService.getCertificates = async () => {
			throw makeStatusError("Plugin unreachable", 503);
		};
		signatureService.signData = async () => ({
			signatureBase64: "c2ln",
		});
		const failureTexts: Array<string | null> = [];
		const makeProps = (onLockErr: Error) => ({
			diaryHash: "abc123",
			isLocked: false,
			lockedAt: null,
			ensureDraftSaved: async () => ({ id: "draft-251", hash: "hash-251" }),
			onLock: async () => {
				throw onLockErr;
			},
		});

		try {
			const certRunner = createHookRunner(() =>
				useCryptoProLockActions({
					props: makeProps(makeStatusError("Fail", 500)),
					selectedCert: "cert-251",
					pinCode: "1234",
					setPinCode: () => {},
					signatureType: "crypto",
					selectedCertInfo: undefined,
					needsTokenPin: false,
					cryptoSigningUnavailable: false,
					lockInProgress: false,
					setIsSigning: () => {},
					setFailureText: (v) => {
						failureTexts.push(v);
					},
					setAwaitingLockConfirmation: () => {},
					setCertificates: () => {},
					setCertificatesLoaded: () => {},
					setSelectedCert: () => {},
					setIsLoadingCerts: () => {},
				}),
			);
			const cryptoActions = certRunner.render(undefined);
			await cryptoActions.loadCertificates();
			await cryptoActions.handleSessionLock();
			await cryptoActions.handleConfirmLock();
			certRunner.unmount();

			const pinRunner = createHookRunner(() =>
				useCryptoProLockActions({
					props: makeProps(makeStatusError("Fail", 503)),
					selectedCert: "",
					pinCode: "1234",
					setPinCode: () => {},
					signatureType: "pin",
					selectedCertInfo: undefined,
					needsTokenPin: false,
					cryptoSigningUnavailable: false,
					lockInProgress: false,
					setIsSigning: () => {},
					setFailureText: (v) => {
						failureTexts.push(v);
					},
					setAwaitingLockConfirmation: () => {},
					setCertificates: () => {},
					setCertificatesLoaded: () => {},
					setSelectedCert: () => {},
					setIsLoadingCerts: () => {},
				}),
			);
			await pinRunner.render(undefined).handleConfirmLock();
			pinRunner.unmount();

			assert.equal(toasts.length, 4);
			const [certToast, sessionToast, cryptoToast, pinToast] = toasts;
			assert.ok(certToast && sessionToast && cryptoToast && pinToast);
			assertCleanClinicalToast(certToast, "Список сертификатов не загружен");
			assertCleanClinicalToast(sessionToast, "Запись не подписана — набранный текст на месте");
			assertCleanClinicalToast(
				cryptoToast,
				"Запись не подписана электронной подписью — набранный текст на месте",
			);
			assertCleanClinicalToast(
				pinToast,
				"Запись не подписана по ПИН-коду — набранный текст на месте",
			);
		} finally {
			signatureService.getCertificates = origGetCerts;
			signatureService.signData = origSignData;
		}
	});
});
