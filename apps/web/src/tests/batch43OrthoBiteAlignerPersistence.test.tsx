import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlignerCaseTracker } from "../components/orthodontics/AlignerCaseTracker";
import { BiteClassificationCard } from "../components/orthodontics/BiteClassificationCard";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import {
	createDefaultOrthoProtocolState,
	type OrthoProtocolState,
} from "../components/orthodontics/orthodonticsCatalogData";
import { saveOrthodonticProtocolToApi } from "../components/orthodontics/orthodonticsStudioPersistence";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

describe("Batch43: BiteClassificationCard null/0, AlignerCaseTracker inputs, StudioModal & Persistence (zero-DOM 8wx)", () => {
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		origFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
	});

	it("1. BiteClassificationCard distinguishes undefined/null/NaN from valid 0 and emits null on clear", async () => {
		for (const missingVal of [undefined, null, Number.NaN]) {
			const html = renderToStaticMarkup(
				React.createElement(BiteClassificationCard, {
					angleClass: "class_1",
					onAngleClassChange: () => {},
					overjetMm: missingVal,
					onOverjetMmChange: () => {},
					overbitePercent: missingVal,
					onOverbitePercentChange: () => {},
				}),
			);
			const overjetMatch = html.match(/<input[^>]*data-testid="overjet-mm-input"[^>]*>/);
			const overbiteMatch = html.match(/<input[^>]*data-testid="overbite-percent-input"[^>]*>/);
			assert.ok(overjetMatch && overbiteMatch);
			assert.ok(overjetMatch[0].includes('value=""'));
			assert.ok(overjetMatch[0].includes('placeholder="—"'));
			assert.equal(overjetMatch[0].includes('value="2"'), false);
			assert.ok(overbiteMatch[0].includes('value=""'));
			assert.ok(overbiteMatch[0].includes('placeholder="—"'));
			assert.equal(overbiteMatch[0].includes('value="30"'), false);
		}

		const zeroHtml = renderToStaticMarkup(
			React.createElement(BiteClassificationCard, {
				angleClass: "class_1",
				onAngleClassChange: () => {},
				overjetMm: 0,
				onOverjetMmChange: () => {},
				overbitePercent: 0,
				onOverbitePercentChange: () => {},
			}),
		);
		const overjetZero = zeroHtml.match(/<input[^>]*data-testid="overjet-mm-input"[^>]*>/);
		const overbiteZero = zeroHtml.match(/<input[^>]*data-testid="overbite-percent-input"[^>]*>/);
		assert.ok(overjetZero?.[0].includes('value="0"'));
		assert.ok(overbiteZero?.[0].includes('value="0"'));

		const overjetEvents: Array<number | null> = [];
		const overbiteEvents: Array<number | null> = [];
		const runner = createComponentRunner(() =>
			React.createElement(BiteClassificationCard, {
				angleClass: "class_1",
				onAngleClassChange: () => {},
				overjetMm: 2.5,
				onOverjetMmChange: (v) => overjetEvents.push(v),
				overbitePercent: 40,
				onOverbitePercentChange: (v) => overbiteEvents.push(v),
			}),
		);
		try {
			runner.render(undefined);
			const overjetInput = runner.findByTestId("overjet-mm-input");
			const overbiteInput = runner.findByTestId("overbite-percent-input");
			assert.ok(overjetInput && overbiteInput);

			await runner.change(overjetInput, "-0");
			await runner.change(overjetInput, "0");
			await runner.change(overjetInput, "25");
			await runner.change(overjetInput, "abc");
			await runner.change(overjetInput, "");

			await runner.change(overbiteInput, "-0");
			await runner.change(overbiteInput, "0");
			await runner.change(overbiteInput, "12.5");
			await runner.change(overbiteInput, "abc");
			await runner.change(overbiteInput, "");

			assert.deepEqual(overjetEvents, [0, 0, null]);
			assert.deepEqual(overbiteEvents, [0, 0, null]);
			assert.equal(Object.is(overjetEvents[0], -0), false);
			assert.equal(Object.is(overbiteEvents[0], -0), false);

			await runner.change(overjetInput, "4");
			await runner.change(overjetInput, "abc");
			assert.equal(overjetEvents[overjetEvents.length - 1], 4);
			assert.ok(runner.getText().includes("Укажите значение от 0 до 20 мм."));
			assert.equal(runner.getText().includes("NaN"), false);

			await runner.change(overbiteInput, "35");
			await runner.change(overbiteInput, "abc");
			assert.equal(overbiteEvents[overbiteEvents.length - 1], 35);
			assert.ok(runner.getText().includes("Укажите целое значение от 0 до 100%."));
			assert.equal(runner.getText().includes("NaN"), false);
		} finally {
			runner.unmount();
		}
	});

	it("2. createDefaultOrthoProtocolState starts empty and AlignerCaseTracker exposes editable totalSteps/wearDays inputs", async () => {
		const defaults = createDefaultOrthoProtocolState();
		assert.equal(defaults.alignerTracking.currentStep, 0);
		assert.equal(defaults.alignerTracking.totalSteps, 0);
		assert.equal(defaults.alignerTracking.wearDaysPerStep, 0);
		assert.equal(defaults.alignerTracking.issuedSetsCount, 0);
		assert.equal(defaults.overjetMm, undefined);
		assert.equal(defaults.overbitePercent, undefined);

		let current = { ...defaults.alignerTracking };
		const totalHistory: number[] = [];
		const wearHistory: number[] = [];
		const runner = createComponentRunner(() =>
			React.createElement(AlignerCaseTracker, {
				tracking: current,
				onChange: (updater) => {
					const next = updater(current);
					if (next.totalSteps !== current.totalSteps) totalHistory.push(next.totalSteps);
					if (next.wearDaysPerStep !== current.wearDaysPerStep) wearHistory.push(next.wearDaysPerStep);
					current = next;
				},
			}),
		);
		try {
			runner.render(undefined);
			const totalInput = runner.findByTestId("aligner-total-steps-input");
			const wearInput = runner.findByTestId("aligner-wear-days-input");
			assert.ok(totalInput && wearInput);

			await runner.change(totalInput, "150");
			await runner.change(totalInput, "20");
			await runner.change(totalInput, "");
			await runner.change(wearInput, "1");
			await runner.change(wearInput, "14");
			await runner.change(wearInput, "35");
			await runner.change(wearInput, "");

			assert.deepEqual(totalHistory, [20, 0]);
			assert.deepEqual(wearHistory, [1, 14, 0]);
			assert.equal(current.totalSteps, 0);
			assert.equal(current.wearDaysPerStep, 0);
		} finally {
			runner.unmount();
		}
	});

	it("3. OrthodonticsTabsContent + Добавить каппу starts from 0 -> 2 (never 26) and clears overjet/overbite keys", async () => {
		let state: OrthoProtocolState = {
			...createDefaultOrthoProtocolState(),
			applianceCategory: "aligners",
			overjetMm: 3,
			overbitePercent: 35,
		};
		const setProtocol: React.Dispatch<React.SetStateAction<OrthoProtocolState>> = (updater) => {
			state = typeof updater === "function" ? updater(state) : updater;
		};

		const runner = createComponentRunner(() =>
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "aligners",
				protocol: state,
				setProtocol,
				selectedElasticSize: "3/16 Medium",
				setSelectedElasticSize: () => {},
				handleToggleAction: () => {},
				handleSyncUpperToLower: () => {},
				handleAdvanceAlignerStep: () => {},
				handleTogglePhotoSlot: () => {},
				handleCopyText: () => {},
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: () => {},
				onOpenCephModal: () => {},
			}),
		);
		try {
			runner.render(undefined);
			const addBtn = runner.findByTestId("add-aligner-btn");
			assert.ok(addBtn);
			await runner.click(addBtn);
			assert.equal(state.alignerTracking.totalSteps, 2);

			const overjetInput = runner.findByTestId("overjet-mm-input");
			const overbiteInput = runner.findByTestId("overbite-percent-input");
			assert.ok(overjetInput && overbiteInput);
			await runner.change(overjetInput, "");
			await runner.change(overbiteInput, "");
			assert.equal("overjetMm" in state, false);
			assert.equal("overbitePercent" in state, false);
		} finally {
			runner.unmount();
		}
	});

	it("4. OrthodonticsStudioModal footer prints honest aligner plan states without 'шаг 0 из 24'", () => {
		const renderAligners = (currentStep: number, totalSteps: number) =>
			renderToStaticMarkup(
				React.createElement(OrthodonticsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тестовый Пациент",
					initialTab: "aligners",
					initialProtocol: {
						...createDefaultOrthoProtocolState(),
						applianceCategory: "aligners",
						alignerTracking: {
							...createDefaultOrthoProtocolState().alignerTracking,
							currentStep,
							totalSteps,
						},
					},
				}),
			);

		const empty = renderAligners(0, 0);
		assert.ok(empty.includes("Элайнеры: план капп не задан"));
		assert.equal(empty.includes("шаг 0 из 24"), false);

		const planned = renderAligners(0, 24);
		assert.ok(planned.includes("Элайнеры: план 24 каппы, выдача не начата"));
		assert.equal(planned.includes("шаг 0 из 24"), false);

		const active = renderAligners(3, 24);
		assert.ok(active.includes("Элайнеры: шаг 3 из 24"));

		const noTotal = renderAligners(2, 0);
		assert.ok(noTotal.includes("Элайнеры: шаг 2"));
		assert.equal(noTotal.includes("из 0"), false);
	});

	it("5. saveOrthodonticProtocolToApi validates issuedSetsCount/wearDaysPerStep/totalSteps honestly without inventing 1/14/24", async () => {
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

		const base = {
			...createDefaultOrthoProtocolState(),
			applianceCategory: "aligners" as const,
		};

		const invalidCases = [
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 0, wearDaysPerStep: 14 } },
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 21, wearDaysPerStep: 14 } },
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 2, wearDaysPerStep: 0 } },
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 2, wearDaysPerStep: 2 } },
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 2, wearDaysPerStep: 31 } },
			{ ...base, alignerTracking: { ...base.alignerTracking, issuedSetsCount: 2, wearDaysPerStep: 14, totalSteps: 101 } },
		];
		for (const badProtocol of invalidCases) {
			const ok = await saveOrthodonticProtocolToApi({
				protocol: badProtocol,
				soapSummary: "SOAP",
				skeletalClass: "",
				patientId: "pat-aligner-invalid",
			});
			assert.equal(ok, false);
		}
		assert.equal(requests.length, 0, "Invalid aligner parameters must not send HTTP requests");

		const okNoTotal = await saveOrthodonticProtocolToApi({
			protocol: {
				...base,
				alignerTracking: { ...base.alignerTracking, currentStep: 0, totalSteps: 0, issuedSetsCount: 2, wearDaysPerStep: 14 },
			},
			soapSummary: "SOAP",
			skeletalClass: "",
			patientId: "pat-aligner-no-total",
		});
		assert.equal(okNoTotal, true);
		assert.equal(requests.length, 1);
		assert.equal(requests[0]?.body.alignerCount, 2);
		assert.equal(requests[0]?.body.wearDaysPerAligner, 14);
		assert.equal("totalAligners" in (requests[0]?.body ?? {}), false);
		assert.equal(requests[0]?.body.note, "Выдача комплекта элайнеров");

		requests.length = 0;
		const okPlanned = await saveOrthodonticProtocolToApi({
			protocol: {
				...base,
				alignerTracking: { ...base.alignerTracking, currentStep: 0, totalSteps: 20, issuedSetsCount: 2, wearDaysPerStep: 10 },
			},
			soapSummary: "SOAP",
			skeletalClass: "",
			patientId: "pat-aligner-planned",
		});
		assert.equal(okPlanned, true);
		assert.equal(requests[0]?.body.totalAligners, 20);
		assert.equal(requests[0]?.body.note, "Выдача комплекта элайнеров (план 20 капп)");

		requests.length = 0;
		const okActive = await saveOrthodonticProtocolToApi({
			protocol: {
				...base,
				alignerTracking: { ...base.alignerTracking, currentStep: 4, totalSteps: 20, issuedSetsCount: 2, wearDaysPerStep: 10 },
			},
			soapSummary: "SOAP",
			skeletalClass: "",
			patientId: "pat-aligner-active",
		});
		assert.equal(okActive, true);
		assert.equal(requests[0]?.body.note, "Выдача комплекта элайнеров (шаг 4 из 20)");
	});
});
