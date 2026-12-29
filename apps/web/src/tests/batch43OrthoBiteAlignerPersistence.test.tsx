import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	clickNode,
	findNodeByTestId,
	setupMockDom,
	type MockDomNode,
} from "../components/booking/__tests__/bookingErgonomics/bookingTestDomHarness";
import { AlignerCaseTracker } from "../components/orthodontics/AlignerCaseTracker";
import { BiteClassificationCard } from "../components/orthodontics/BiteClassificationCard";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import {
	createDefaultOrthoProtocolState,
	type OrthoProtocolState,
} from "../components/orthodontics/orthodonticsCatalogData";
import { saveOrthodonticProtocolToApi } from "../components/orthodontics/orthodonticsStudioPersistence";

function getReactProps(node: MockDomNode): Record<string, unknown> | null {
	const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
	if (!key) return null;
	const props: unknown = Reflect.get(node, key);
	return typeof props === "object" && props !== null ? (props as Record<string, unknown>) : null;
}

describe("Batch43: BiteClassificationCard null/0, AlignerCaseTracker inputs, StudioModal & Persistence", () => {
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

		// Valid explicit 0 (edge-to-edge bite) stays visible as "0"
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

		// Interactive transitions: 0, invalid, clear -> null
		const overjetEvents: Array<number | null> = [];
		const overbiteEvents: Array<number | null> = [];
		await act(async () => {
			root.render(
				React.createElement(BiteClassificationCard, {
					angleClass: "class_1",
					onAngleClassChange: () => {},
					overjetMm: 2.5,
					onOverjetMmChange: (v) => overjetEvents.push(v),
					overbitePercent: 40,
					onOverbitePercentChange: (v) => overbiteEvents.push(v),
				}),
			);
		});

		const overjetInput = findNodeByTestId(mockContainer, "overjet-mm-input");
		const overbiteInput = findNodeByTestId(mockContainer, "overbite-percent-input");
		assert.ok(overjetInput && overbiteInput);
		const onOverjet = getReactProps(overjetInput)?.onChange as ((e: { target: { value: string } }) => void) | undefined;
		const onOverbite = getReactProps(overbiteInput)?.onChange as ((e: { target: { value: string } }) => void) | undefined;

		await act(async () => {
			onOverjet?.({ target: { value: "-0" } });
			onOverjet?.({ target: { value: "0" } });
			onOverjet?.({ target: { value: "25" } });
			onOverjet?.({ target: { value: "abc" } });
			onOverjet?.({ target: { value: "" } });
			onOverbite?.({ target: { value: "-0" } });
			onOverbite?.({ target: { value: "0" } });
			onOverbite?.({ target: { value: "12.5" } });
			onOverbite?.({ target: { value: "abc" } });
			onOverbite?.({ target: { value: "" } });
		});

		assert.deepEqual(overjetEvents, [0, 0, null]);
		assert.deepEqual(overbiteEvents, [0, 0, null]);
		assert.equal(Object.is(overjetEvents[0], -0), false);
		assert.equal(Object.is(overbiteEvents[0], -0), false);

		// Invalid "abc" shows inline RU error and preserves previous committed value without emitting NaN
		await act(async () => {
			onOverjet?.({ target: { value: "4" } });
		});
		await act(async () => {
			onOverjet?.({ target: { value: "abc" } });
		});
		assert.equal(overjetEvents[overjetEvents.length - 1], 4);
		assert.ok((container.textContent ?? "").includes("Укажите значение от 0 до 20 мм."));
		assert.equal((container.textContent ?? "").includes("NaN"), false);

		await act(async () => {
			onOverbite?.({ target: { value: "35" } });
		});
		await act(async () => {
			onOverbite?.({ target: { value: "abc" } });
		});
		assert.equal(overbiteEvents[overbiteEvents.length - 1], 35);
		assert.ok((container.textContent ?? "").includes("Укажите целое значение от 0 до 100%."));
		assert.equal((container.textContent ?? "").includes("NaN"), false);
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
		await act(async () => {
			root.render(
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
		});

		const totalInput = findNodeByTestId(mockContainer, "aligner-total-steps-input");
		const wearInput = findNodeByTestId(mockContainer, "aligner-wear-days-input");
		assert.ok(totalInput && wearInput);
		const onTotal = getReactProps(totalInput)?.onChange as ((e: { target: { value: string } }) => void) | undefined;
		const onWear = getReactProps(wearInput)?.onChange as ((e: { target: { value: string } }) => void) | undefined;

		await act(async () => {
			onTotal?.({ target: { value: "150" } });
			onTotal?.({ target: { value: "20" } });
			onTotal?.({ target: { value: "" } });
			onWear?.({ target: { value: "1" } }); // allows typing first digit of "14"
			onWear?.({ target: { value: "14" } });
			onWear?.({ target: { value: "35" } });
			onWear?.({ target: { value: "" } });
		});

		assert.deepEqual(totalHistory, [20, 0]);
		assert.deepEqual(wearHistory, [1, 14, 0]);
		assert.equal(current.totalSteps, 0);
		assert.equal(current.wearDaysPerStep, 0);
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

		await act(async () => {
			root.render(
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
		});

		const addBtn = findNodeByTestId(mockContainer, "add-aligner-btn");
		assert.ok(addBtn);
		await clickNode(addBtn);
		assert.equal(state.alignerTracking.totalSteps, 2);

		const overjetInput = findNodeByTestId(mockContainer, "overjet-mm-input");
		const overbiteInput = findNodeByTestId(mockContainer, "overbite-percent-input");
		assert.ok(overjetInput && overbiteInput);
		await act(async () => {
			(getReactProps(overjetInput)?.onChange as ((e: { target: { value: string } }) => void))({ target: { value: "" } });
			(getReactProps(overbiteInput)?.onChange as ((e: { target: { value: string } }) => void))({ target: { value: "" } });
		});
		assert.equal("overjetMm" in state, false);
		assert.equal("overbitePercent" in state, false);
	});

	it("4. OrthodonticsStudioModal footer prints honest aligner plan states without 'шаг 0 из 24'", () => {
		const origDocument = Reflect.get(globalThis, "document");
		Reflect.deleteProperty(globalThis, "document");
		try {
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
		} finally {
			Reflect.set(globalThis, "document", origDocument);
		}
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

		// Valid without totalSteps -> omits totalAligners, clean note without 'шаг 0 из 24'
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

		// Valid with totalSteps, unstarted step 0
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

		// Valid active step 4 of 20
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
