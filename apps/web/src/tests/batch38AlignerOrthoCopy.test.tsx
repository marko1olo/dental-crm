import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	findNodeByTestId,
	setupMockDom,
	type MockDomNode,
} from "../components/booking/__tests__/bookingErgonomics/bookingTestDomHarness";
import { AlignerCaseTracker } from "../components/orthodontics/AlignerCaseTracker";
import { OrthodonticTimeline } from "../components/orthodontics/OrthodonticTimeline";
import {
	APPLIANCES_CATALOG,
	CHAIRSIDE_ACTIONS_CATALOG,
	ORTHO_ACTIVATION_PRESETS,
	createDefaultOrthoProtocolState,
	formatOrthoProtocolSoapEntry,
	type AlignerTrackingState,
} from "../components/orthodontics/orthodonticsCatalogData";
import { saveOrthodonticProtocolToApi } from "../components/orthodontics/orthodonticsStudioPersistence";
import {
	FinanceShiftChannelsStrip,
	type ShiftChannelPaymentInput,
} from "../views/financeView/FinanceShiftChannelsStrip";
import { MAX_SETTINGS_PANEL_SUBJECT } from "../hooks/useMaxSettings";

function getReactProps(node: MockDomNode): Record<string, unknown> | null {
	const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
	if (!key) return null;
	const props: unknown = Reflect.get(node, key);
	return typeof props === "object" && props !== null ? (props as Record<string, unknown>) : null;
}

function makeTracking(overrides: Partial<Record<keyof AlignerTrackingState, unknown>>): AlignerTrackingState {
	return {
		...createDefaultOrthoProtocolState().alignerTracking,
		...(overrides as Partial<AlignerTrackingState>),
	};
}

describe("Batch38: Aligner null/0 honesty, Ortho yo spelling, R4 copy polish", () => {
	let origFetch: typeof globalThis.fetch;
	let container: HTMLElement;
	let mockContainer: MockDomNode;
	let root: Root;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		const { doc } = setupMockDom();
		const el = document.createElement("div");
		document.body.appendChild(el);
		container = el;
		mockContainer = doc.body.children[doc.body.children.length - 1] ?? doc.body;
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.parentNode?.removeChild(container);
		globalThis.fetch = origFetch;
	});

	it("AlignerCaseTracker renders honest empty states for 0, null, undefined, NaN and negative steps without 1/24 or NaN%", () => {
		const unsetCases: Array<Partial<Record<keyof AlignerTrackingState, unknown>>> = [
			{ currentStep: 0, totalSteps: 0, wearDaysPerStep: 0, issuedSetsCount: 0 },
			{ currentStep: null, totalSteps: null, wearDaysPerStep: null, issuedSetsCount: null },
			{ currentStep: undefined, totalSteps: undefined, wearDaysPerStep: undefined, issuedSetsCount: undefined },
			{ currentStep: Number.NaN, totalSteps: -5, wearDaysPerStep: Number.POSITIVE_INFINITY, issuedSetsCount: -1 },
		];

		for (const overrides of unsetCases) {
			const html = renderToStaticMarkup(
				React.createElement(AlignerCaseTracker, {
					tracking: makeTracking(overrides),
					totalSetupCostKopecks: 12_000_000n,
					onChange: () => {},
				}),
			);
			assert.ok(html.includes("План капп ещё не задан"), `Expected empty plan message for ${JSON.stringify(overrides)}`);
			assert.ok(html.includes('data-testid="aligner-progress-percent">—</span>'));
			assert.equal(html.includes("Шаг 1 из 24"), false);
			assert.equal(html.includes("Каппа 1 из 24"), false);
			assert.equal(html.includes("NaN"), false);
			assert.equal(html.includes("Infinity"), false);
			assert.equal(html.includes("Шаги 1–1"), false);
			assert.equal(html.includes("Смена каждые 14"), false);
			const inputMatch = html.match(/<input[^>]*data-testid="aligner-issued-sets-input"[^>]*>/);
			assert.ok(inputMatch, "Missing aligner-issued-sets-input");
			assert.equal(inputMatch[0].includes('value="1"'), false, "Must never default issuedSetsCount to 1");
			assert.ok(inputMatch[0].includes('value=""'), "Unset issuedSetsCount input must stay empty");
			assert.ok(inputMatch[0].includes('placeholder="—"'));
			assert.equal(inputMatch[0].includes('max="0"'), false, "Must never emit invalid max=0");
		}

		// totalSteps set, currentStep unset -> pending schedule, no fake step 1 or paid tranche
		const plannedOnlyHtml = renderToStaticMarkup(
			React.createElement(AlignerCaseTracker, {
				tracking: makeTracking({ currentStep: 0, totalSteps: 24, wearDaysPerStep: 14, issuedSetsCount: 0 }),
				totalSetupCostKopecks: 10_000_000n,
				onChange: () => {},
			}),
		);
		assert.ok(plannedOnlyHtml.includes("План: 24 каппы · шаги ещё не выданы · смена раз в 14 дней"));
		assert.ok(plannedOnlyHtml.includes('data-testid="aligner-progress-percent">—</span>'));
		assert.equal(plannedOnlyHtml.includes("Оплачено"), true); // header "Оплачено: 0 ₽ из ..."
		assert.equal(plannedOnlyHtml.includes("К оплате"), false, "Unstarted course must not mark tranche as due_today");
		assert.equal(plannedOnlyHtml.includes("Шаг 1 из 24"), false);

		// currentStep set, totalSteps unset -> honest missing total
		const stepOnlyHtml = renderToStaticMarkup(
			React.createElement(AlignerCaseTracker, {
				tracking: makeTracking({ currentStep: 3, totalSteps: 0, wearDaysPerStep: 1, issuedSetsCount: 2 }),
				onChange: () => {},
			}),
		);
		assert.ok(stepOnlyHtml.includes("Шаг 3 · общее число капп не задано · смена раз в 1 день"));
		assert.ok(stepOnlyHtml.includes('data-testid="aligner-progress-percent">—</span>'));
		assert.equal(stepOnlyHtml.includes("из 24"), false);

		// Valid active plan computes exact progress and displays real issuedSetsCount
		const activeHtml = renderToStaticMarkup(
			React.createElement(AlignerCaseTracker, {
				tracking: makeTracking({ currentStep: 6, totalSteps: 24, wearDaysPerStep: 14, issuedSetsCount: 2 }),
				onChange: () => {},
			}),
		);
		assert.ok(activeHtml.includes("Шаг 6 из 24 · смена раз в 14 дней"));
		assert.ok(activeHtml.includes('data-testid="aligner-progress-percent">25%</span>'));
		assert.ok(activeHtml.includes('value="2"'));
		assert.ok(activeHtml.includes('max="24"'));
	});

	it("AlignerCaseTracker input allows clearing to 0, clamps to totalSteps, and ignores invalid strings", async () => {
		const updates: AlignerTrackingState[] = [];
		const base = makeTracking({ currentStep: 2, totalSteps: 10, issuedSetsCount: 2 });

		await act(async () => {
			root.render(
				React.createElement(AlignerCaseTracker, {
					tracking: base,
					onChange: (updater) => updates.push(updater(base)),
				}),
			);
		});

		const input = findNodeByTestId(mockContainer, "aligner-issued-sets-input");
		assert.ok(input);
		const onChange = getReactProps(input)?.onChange as ((e: { target: { value: string } }) => void) | undefined;
		assert.equal(typeof onChange, "function");

		await act(async () => {
			onChange?.({ target: { value: "" } });
			onChange?.({ target: { value: "abc" } });
			onChange?.({ target: { value: "-2" } });
			onChange?.({ target: { value: "15" } });
		});

		assert.deepEqual(
			updates.map((u) => u.issuedSetsCount),
			[0, 10],
		);
	});

	it("createDefaultOrthoProtocolState leaves overjetMm, overbitePercent and issuedSetsCount empty and persistence omits unset values", async () => {
		const defaults = createDefaultOrthoProtocolState();
		assert.equal(defaults.overjetMm, undefined);
		assert.equal(defaults.overbitePercent, undefined);
		assert.equal(defaults.alignerTracking.issuedSetsCount, 0);

		const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			requests.push({
				url: String(input),
				body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
			});
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const okUnset = await saveOrthodonticProtocolToApi({
			protocol: defaults,
			soapSummary: "Первичный осмотр",
			skeletalClass: "",
			patientId: "pat-unset-bite",
		});
		assert.equal(okUnset, true);
		const reqUnset = requests.find((r) => r.url.includes("archwire-change"));
		assert.ok(reqUnset);
		assert.equal("overjetMm" in reqUnset.body, false, "Unset overjetMm must be omitted from API payload");
		assert.equal("overbitePercent" in reqUnset.body, false, "Unset overbitePercent must be omitted from API payload");

		requests.length = 0;
		const okZero = await saveOrthodonticProtocolToApi({
			protocol: { ...defaults, overjetMm: 0, overbitePercent: 0 },
			soapSummary: "Осмотр с нулевым перекрытием",
			skeletalClass: "",
			patientId: "pat-zero-bite",
		});
		assert.equal(okZero, true);
		const reqZero = requests.find((r) => r.url.includes("archwire-change"));
		assert.ok(reqZero);
		assert.equal(reqZero.body.overjetMm, 0, "Explicit numeric 0 must be preserved");
		assert.equal(reqZero.body.overbitePercent, 0, "Explicit numeric 0 must be preserved");
	});

	it("OrthodonticTimeline, catalog, actions, presets and SOAP use yo spelling (съёмный / несъёмный)", () => {
		const alignerTimelineHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 12,
				totalMonths: 12,
				applianceCategory: "aligners",
				startDate: "2026-01-15",
			}),
		);
		const plateTimelineHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 1,
				totalMonths: 8,
				applianceCategory: "plate",
				startDate: "2026-01-15",
			}),
		);
		assert.ok(alignerTimelineHtml.includes("несъёмный ретейнер"));
		assert.ok(plateTimelineHtml.includes("Съёмный аппарат с винтом"));
		assert.equal(/съемн|несъемн/i.test(alignerTimelineHtml), false);
		assert.equal(/съемн|несъемн/i.test(plateTimelineHtml), false);

		const allCatalogStrings = [
			...APPLIANCES_CATALOG.map((a) => `${a.name} ${a.description}`),
			...CHAIRSIDE_ACTIONS_CATALOG.map((a) => a.label),
			...ORTHO_ACTIVATION_PRESETS.map((p) => `${p.title} ${p.stageName}`),
		];
		for (const s of allCatalogStrings) {
			assert.equal(/съемн|несъемн/i.test(s), false, `Missing ё in: ${s}`);
		}
		assert.ok(APPLIANCES_CATALOG.find((a) => a.id === "marco_rosa")?.description.includes("Несъёмный"));
		assert.ok(APPLIANCES_CATALOG.find((a) => a.id === "ortho_plate")?.description.includes("Съёмный"));
		assert.ok(APPLIANCES_CATALOG.find((a) => a.id === "bertoni_plate")?.description.includes("Съёмный"));

		const plateSoap = formatOrthoProtocolSoapEntry({
			...createDefaultOrthoProtocolState(),
			applianceCategory: "plate",
		});
		assert.ok(plateSoap.includes("Съёмная ортодонтическая пластинка"));
		assert.equal(/съемн|несъемн/i.test(plateSoap), false);

		const alignerUnsetSoap = formatOrthoProtocolSoapEntry({
			...createDefaultOrthoProtocolState(),
			applianceCategory: "aligners",
			alignerTracking: makeTracking({ currentStep: 0, totalSteps: 0, wearDaysPerStep: 0, issuedSetsCount: 0 }),
		});
		assert.ok(alignerUnsetSoap.includes("план капп не задан"));
		assert.ok(alignerUnsetSoap.includes("Выдано: —"));
		assert.equal(alignerUnsetSoap.includes("шаг 0 из 24"), false);
		assert.equal(alignerUnsetSoap.includes("Выдано: 1 компл."), false);
	});

	it("FinanceShiftChannelsStrip renders '138 платежей' with single space in font-sans tabular-nums", () => {
		const payments: ShiftChannelPaymentInput[] = Array.from({ length: 138 }, () => ({
			method: "card",
			amountRub: 1000,
			status: "paid",
		}));
		const html = renderToStaticMarkup(
			React.createElement(FinanceShiftChannelsStrip, { dayPayments: payments }),
		);
		assert.ok(html.includes("Выручка смены"));
		assert.ok(html.includes("· 138 платежей"));
		assert.equal(html.includes("138  платежей"), false, "Must never contain double space");
		assert.equal(html.includes("font-mono"), false, "Russian prose label must use font-sans tabular-nums, not font-mono");
		assert.ok(html.includes("font-sans tabular-nums"));
	});

	it("MAX_SETTINGS_PANEL_SUBJECT.emptyHint avoids duplicate words and forbidden jargon", () => {
		const hint = MAX_SETTINGS_PANEL_SUBJECT.emptyHint;
		assert.ok(hint.includes("кабинете MAX для бизнеса"));
		assert.equal((hint.match(/MAX/g) ?? []).length, 1);
		assert.equal((hint.match(/бот/gi) ?? []).length, 1);
		assert.equal(/043\/у|804н|\bAPI\b|Webhook/i.test(hint), false);
	});
});
