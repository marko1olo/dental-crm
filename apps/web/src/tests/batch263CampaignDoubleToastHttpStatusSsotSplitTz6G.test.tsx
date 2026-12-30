/**
 * batch263CampaignDoubleToastHttpStatusSsotSplitTz6G.test.tsx
 *
 * Batch263 6G behavioral & regression tests (zero any / ! / as unknown as / source-grep, 100% synthetic):
 * 1. Unified `readJson` SSOT (`campaignPanel/types.ts` === `deliveryConsole/constants.ts`):
 *    - HTTP 500 + HTML emits 0 side-effect toasts, throws `HttpResponseError` with `status === 500`,
 *      `code === "NO_SERVER_MESSAGE"`, and clean Russian text without `"500"` / `"Сервер ответил 500"` / `"JSON"`.
 *    - HTTP 403 + JSON `{ message }` throws `HttpResponseError` with `status === 403` and preserves server message.
 *    - HTTP 500 + whitespace `{ message: "   " }` falls back cleanly with `code === "NO_SERVER_MESSAGE"`.
 *    - HTTP 200 + malformed HTML throws `HttpResponseError` (`code === "NO_SERVER_MESSAGE"`) instead of silent `null`.
 *    - HTTP 200 + valid JSON returns parsed payload.
 * 2. `CampaignPanel` and `MessageDeliveryConsole` mounted via `createComponentRunner`:
 *    - On HTTP 500 + HTML each emits exactly 1 error toast (zero double red toast!) and renders
 *      single non-duplicated domain error text (no `"Не удалось получить рассылки:"` / `"Не удалось получить данные:"`).
 * 3. `getErrorStatus` SSOT (and removal of `extractHttpStatus` duplicates from `campaignPanel/types.ts` and
 *    `deliveryConsole/constants.ts`): handles `HttpResponseError`, `{ status }`, `{ status: NaN/Infinity }`,
 *    `{ statusCode }` (`null`, since SSOT only checks `status`), and `null`.
 * 4. `RadiologyConsultationSplit` + `useRadiologyConsultationSplitController`:
 *    - Formats midnight-boundary study date (`2026-12-31T15:30:00.000Z`) according to `clinicTimezone`
 *      (`Europe/Moscow` -> `31.12.2026`, `Asia/Vladivostok` -> `01.01.2027`) on initial render,
 *      `handleToggleSplitMode`, `handleSelectCapturedStudy`, `handleAssignStudyToSlot`, and bottom dock.
 *    - Falls back to store timezone when `clinicTimezone` prop is omitted.
 * 5. `TOOTH_STATES` and `AuditTrailMetricsGrid`: bare `var(--bad-fg)`, `var(--warn-fg)`, `var(--muted)`
 *    without dead hex fallbacks.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { CampaignPanel } from "../components/communications/campaignPanel/index";
import * as campaignTypes from "../components/communications/campaignPanel/types";
import { MessageDeliveryConsole } from "../components/communications/MessageDeliveryConsole";
import * as deliveryConstants from "../components/communications/deliveryConsole/constants";
import { TOOTH_STATES } from "../components/diagnostics/toothSurfacesConstants";
import { RadiologyConsultationSplit } from "../components/radiology/RadiologyConsultationSplit";
import { useRadiologyConsultationSplitController } from "../components/radiology/radiologyConsultationSplitModules/useRadiologyConsultationSplitController";
import { AuditTrailMetricsGrid } from "../components/security/auditTrailHubModalModules/AuditTrailMetricsGrid";
import { HttpResponseError, getErrorStatus } from "../lib/apiResponseHandler";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { useAppStore } from "../store/appStore";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const MIDNIGHT_BOUNDARY_ISO = "2026-12-31T15:30:00.000Z";
// 2026-12-31T15:30:00Z -> Europe/Moscow (UTC+3): 31.12.2026
// 2026-12-31T15:30:00Z -> Asia/Vladivostok (UTC+10): 01.01.2027

const FORBIDDEN_ERROR_TEXT_RE =
	/Сервер ответил \d{3}|\b500\b|\bJSON\b|Failed to fetch|SQL|UUID/i;
const DEAD_CSS_FALLBACK_RE = /var\(\s*--(?:bad-fg|warn-fg|muted)\s*,/i;

function withStoreTimezone<T>(timezone: string, fn: () => T): T {
	const prevDraft = useAppStore.getState().clinicProfileDraft;
	const prevDashboard = useAppStore.getState().dashboard;
	useAppStore.setState({
		dashboard: undefined,
		clinicProfileDraft: { ...(prevDraft ?? {}), timezone } as typeof prevDraft,
	});
	try {
		return fn();
	} finally {
		useAppStore.setState({
			dashboard: prevDashboard,
			clinicProfileDraft: prevDraft,
		});
	}
}

describe("Batch263: readJson SSOT, single red toast, getErrorStatus, split clinicTimezone & bare tokens (6G)", () => {
	let toasts: ToastPayload[] = [];
	let unsubToast: (() => void) | null = null;

	beforeEach(() => {
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
	});

	it("1. readJson SSOT throws HttpResponseError without side-effect toasts on 500 HTML, 403 JSON, blank message, and 200 HTML", async () => {
		assert.equal(campaignTypes.readJson, deliveryConstants.readJson);

		// 1a. HTTP 500 + HTML -> 0 toasts, status 500, NO_SERVER_MESSAGE, clean RU copy without "500"/"JSON"
		await assert.rejects(
			() => campaignTypes.readJson(new Response("<html>500 bad gateway</html>", { status: 500 })),
			(err: unknown) => {
				assert.equal(err instanceof HttpResponseError, true);
				assert.equal(getErrorStatus(err), 500);
				if (err instanceof HttpResponseError) {
					assert.equal(err.code, "NO_SERVER_MESSAGE");
					assert.equal(FORBIDDEN_ERROR_TEXT_RE.test(err.message), false, `Leaked error text: ${err.message}`);
					assert.ok(err.message.includes("сервер не смог выполнить запрос"));
				}
				return true;
			},
		);
		assert.equal(toasts.length, 0, `readJson must not emit side-effect toasts, got: ${JSON.stringify(toasts)}`);

		// 1b. HTTP 403 + JSON server message -> preserves exact server message and status 403
		await assert.rejects(
			() =>
				deliveryConstants.readJson(
					new Response(JSON.stringify({ message: "Доступ к рассылке закрыт" }), { status: 403 }),
				),
			(err: unknown) => {
				assert.equal(err instanceof HttpResponseError, true);
				assert.equal(getErrorStatus(err), 403);
				if (err instanceof HttpResponseError) {
					assert.equal(err.code, undefined);
					assert.equal(err.message, "Доступ к рассылке закрыт");
				}
				return true;
			},
		);
		assert.equal(toasts.length, 0);

		// 1c. HTTP 500 + whitespace-only message -> treated as absent server message
		await assert.rejects(
			() =>
				campaignTypes.readJson(
					new Response(JSON.stringify({ message: "   " }), { status: 500 }),
				),
			(err: unknown) => {
				assert.equal(err instanceof HttpResponseError, true);
				if (err instanceof HttpResponseError) {
					assert.equal(err.code, "NO_SERVER_MESSAGE");
					assert.ok(err.message.trim().length > 0);
					assert.equal(FORBIDDEN_ERROR_TEXT_RE.test(err.message), false);
				}
				return true;
			},
		);
		assert.equal(toasts.length, 0);

		// 1d. HTTP 200 + broken HTML -> throws HttpResponseError instead of returning null as T
		await assert.rejects(
			() => campaignTypes.readJson(new Response("<html>login page</html>", { status: 200 })),
			(err: unknown) => {
				assert.equal(err instanceof HttpResponseError, true);
				assert.equal(getErrorStatus(err), 200);
				if (err instanceof HttpResponseError) {
					assert.equal(err.code, "NO_SERVER_MESSAGE");
					assert.ok(err.message.includes("Не удалось прочитать ответ сервера"));
					assert.equal(FORBIDDEN_ERROR_TEXT_RE.test(err.message), false);
				}
				return true;
			},
		);
		assert.equal(toasts.length, 0);

		// 1e. HTTP 200 + valid JSON -> returns parsed payload
		const ok = await campaignTypes.readJson<{ campaigns: string[] }>(
			new Response(JSON.stringify({ campaigns: ["cmp-1"] }), { status: 200 }),
		);
		assert.deepEqual(ok, { campaigns: ["cmp-1"] });
		assert.equal(toasts.length, 0);
	});

	it("2. CampaignPanel and MessageDeliveryConsole emit exactly 1 error toast on HTTP 500 HTML and avoid duplicate error prefixes", async () => {
		const campCtx: Partial<AppLogicContextType> = {
			getCampaigns: async () => new Response("<html>gateway error</html>", { status: 500 }),
		};
		const campRunner = createComponentRunner(() =>
			React.createElement(AppLogicProvider, { value: campCtx }, React.createElement(CampaignPanel)),
		);
		try {
			campRunner.render(undefined);
			await campRunner.flushAll();
			assert.equal(toasts.length, 1, `Expected exactly 1 toast for CampaignPanel, got: ${JSON.stringify(toasts)}`);
			assert.equal(toasts[0]?.type, "error");
			assert.ok(toasts[0]?.text.includes("Рассылки и шаблоны не загружены"));
			assert.ok(toasts[0]?.text.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_TEXT_RE.test(toasts[0]?.text ?? ""), false);

			const campText = campRunner.getText();
			assert.ok(campText.includes("Рассылки и шаблоны не загружены"), `Unexpected CampaignPanel text: ${campText}`);
			assert.equal(campText.includes("Не удалось получить рассылки"), false, `Duplicate prefix remained: ${campText}`);
		} finally {
			campRunner.unmount();
		}

		toasts = [];
		const delCtx: Partial<AppLogicContextType> = {
			getGatewayStatus: async () => new Response("<html>gateway error</html>", { status: 500 }),
		};
		const delRunner = createComponentRunner(() =>
			React.createElement(AppLogicProvider, { value: delCtx }, React.createElement(MessageDeliveryConsole)),
		);
		try {
			delRunner.render(undefined);
			await delRunner.flushAll();
			assert.equal(toasts.length, 1, `Expected exactly 1 toast for MessageDeliveryConsole, got: ${JSON.stringify(toasts)}`);
			assert.equal(toasts[0]?.type, "error");
			assert.ok(toasts[0]?.text.includes("Не удалось загрузить данные отправки сообщений"));
			assert.ok(toasts[0]?.text.includes("сервер не смог выполнить запрос"));
			assert.equal(FORBIDDEN_ERROR_TEXT_RE.test(toasts[0]?.text ?? ""), false);

			const delText = delRunner.getText();
			assert.ok(delText.includes("Не удалось загрузить данные отправки сообщений"), `Unexpected console text: ${delText}`);
			assert.equal(delText.includes("Не удалось получить данные"), false, `Duplicate prefix remained: ${delText}`);
		} finally {
			delRunner.unmount();
		}
	});

	it("3. getErrorStatus SSOT replaces removed extractHttpStatus duplicates in communications modules", () => {
		assert.equal("extractHttpStatus" in campaignTypes, false);
		assert.equal("extractHttpStatus" in deliveryConstants, false);

		assert.equal(getErrorStatus(new HttpResponseError("Conflict", 409)), 409);
		assert.equal(getErrorStatus({ status: 503 }), 503);
		assert.equal(getErrorStatus({ status: Number.NaN }), null);
		assert.equal(getErrorStatus({ status: Number.POSITIVE_INFINITY }), null);
		// SSOT contract intentionally reads `status` only, not `statusCode`
		assert.equal(getErrorStatus({ statusCode: 502 }), null);
		assert.equal(getErrorStatus(null), null);
		assert.equal(getErrorStatus(undefined), null);
	});

	it("4. RadiologyConsultationSplit and its controller respect clinicTimezone across initial render, toggle, selection, and fallback", () => {
		const baseline = {
			id: "st-pre-263",
			title: "RVG до",
			modality: "intraoral_rvg",
			studyDate: MIDNIGHT_BOUNDARY_ISO,
			teethFdi: ["16"],
		};
		const followup = {
			id: "st-post-263",
			title: "RVG после",
			modality: "intraoral_rvg",
			studyDate: MIDNIGHT_BOUNDARY_ISO,
			teethFdi: ["16"],
		};

		withStoreTimezone("Europe/Moscow", () => {
			const mskHtml = renderToStaticMarkup(
				React.createElement(RadiologyConsultationSplit, {
					patientStudiesHistory: [baseline, followup],
					clinicTimezone: "Europe/Moscow",
				}),
			);
			const mskHits = mskHtml.match(/31\.12\.2026/g) ?? [];
			assert.ok(mskHits.length >= 4, `Expected >=4 Moscow dates (2 viewports + dock), got ${mskHits.length}`);
			assert.equal(mskHtml.includes("01.01.2027"), false);

			const vvoHtml = renderToStaticMarkup(
				React.createElement(RadiologyConsultationSplit, {
					patientStudiesHistory: [baseline, followup],
					clinicTimezone: "Asia/Vladivostok",
				}),
			);
			const vvoHits = vvoHtml.match(/01\.01\.2027/g) ?? [];
			assert.ok(vvoHits.length >= 4, `Expected >=4 Vladivostok dates (2 viewports + dock), got ${vvoHits.length}`);
			assert.equal(vvoHtml.includes("31.12.2026"), false);

			// Controller actions: initial -> atlas -> comparison toggle, capture select, slot assign
			const prevImage = (globalThis as { Image?: unknown }).Image;
			class FakeImage {
				crossOrigin = "";
				onload: (() => void) | null = null;
				src = "";
			}
			Object.defineProperty(globalThis, "Image", {
				configurable: true,
				writable: true,
				value: FakeImage,
			});
			const ctrlRunner = createHookRunner(() =>
				useRadiologyConsultationSplitController({
					patientStudiesHistory: [baseline, followup],
					clinicTimezone: "Asia/Vladivostok",
				}),
			);
			try {
				const init = ctrlRunner.render(undefined);
				assert.equal(init.leftViewport.subtitle, "01.01.2027");
				assert.equal(init.rightViewport.subtitle, "01.01.2027");

				init.handleToggleSplitMode();
				const inAtlas = ctrlRunner.rerender();
				assert.equal(inAtlas.splitMode, "atlas");

				inAtlas.handleToggleSplitMode();
				const backToComp = ctrlRunner.rerender();
				assert.equal(backToComp.splitMode, "comparison");
				assert.equal(backToComp.rightViewport.subtitle, "01.01.2027");

				// Trigger toggle back to comparison using a study with an image URL so Image effect runs cleanly too
				const followupWithImg = { ...followup, imageUrl: "data:image/png;base64,iVBORw0KGgo=" };
				backToComp.handleSelectCapturedStudy(followupWithImg);
				const afterSelect = ctrlRunner.rerender();
				assert.equal(afterSelect.leftViewport.subtitle, "01.01.2027");

				afterSelect.handleAssignStudyToSlot({ ...baseline, imageUrl: "data:image/png;base64,iVBORw0KGgo=" }, "right");
				const afterAssign = ctrlRunner.rerender();
				assert.equal(afterAssign.rightViewport.subtitle, "01.01.2027");
			} finally {
				ctrlRunner.unmount();
				if (prevImage === undefined) {
					Reflect.deleteProperty(globalThis, "Image");
				} else {
					Object.defineProperty(globalThis, "Image", {
						configurable: true,
						writable: true,
						value: prevImage,
					});
				}
			}
		});

		// Store timezone fallback when explicit prop is omitted
		withStoreTimezone("Asia/Vladivostok", () => {
			const fallbackHtml = renderToStaticMarkup(
				React.createElement(RadiologyConsultationSplit, {
					patientStudiesHistory: [baseline, followup],
				}),
			);
			assert.ok((fallbackHtml.match(/01\.01\.2027/g) ?? []).length >= 4);
			assert.equal(fallbackHtml.includes("31.12.2026"), false);
		});
	});

	it("5. TOOTH_STATES and AuditTrailMetricsGrid use bare --bad-fg, --warn-fg, and --muted tokens without dead hex fallbacks", () => {
		const byId = new Map(TOOTH_STATES.map((st) => [st.id, st.color]));
		assert.equal(byId.get("Caries"), "var(--bad-fg)");
		assert.equal(byId.get("Pulpitis"), "var(--bad-fg)");
		assert.equal(byId.get("Missing"), "var(--bad-fg)");
		assert.equal(byId.get("Periodontitis"), "var(--warn-fg)");
		assert.equal(byId.get("Implant"), "var(--muted)");
		for (const st of TOOTH_STATES) {
			assert.equal(DEAD_CSS_FALLBACK_RE.test(st.color), false, `Dead fallback in ${st.id}: ${st.color}`);
		}

		const anomalyHtml = renderToStaticMarkup(
			React.createElement(AuditTrailMetricsGrid, {
				metrics: { total: 12, viewCards: 5, bills: 4, consents: 1, anomaliesCount: 2 },
			}),
		);
		assert.ok(anomalyHtml.includes("border-color:var(--warn-fg)"));
		assert.ok(anomalyHtml.includes("color:var(--bad-fg)"));
		assert.equal(DEAD_CSS_FALLBACK_RE.test(anomalyHtml), false);
		assert.equal(anomalyHtml.includes("#f59e0b"), false);
		assert.equal(anomalyHtml.includes("#ef4444"), false);

		const cleanHtml = renderToStaticMarkup(
			React.createElement(AuditTrailMetricsGrid, {
				metrics: { total: 12, viewCards: 5, bills: 4, consents: 3, anomaliesCount: 0 },
			}),
		);
		assert.ok(cleanHtml.includes("color:var(--ok-fg)"));
		assert.equal(cleanHtml.includes("border-color:var(--warn-fg)"), false);
		assert.equal(DEAD_CSS_FALLBACK_RE.test(cleanHtml), false);
	});
});
