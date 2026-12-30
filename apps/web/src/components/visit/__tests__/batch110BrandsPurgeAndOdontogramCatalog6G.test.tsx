import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CatalogItemLike } from "@dental/shared";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { useVisitStore } from "../../../store/visitStore";
import { useOdontogramApplyToothState } from "../../odontogram/useOdontogramApplyToothState";
import { useOdontogramToothClickHandler } from "../../odontogram/useOdontogramToothClickHandler";
import type { ToothData, ToothState } from "../../odontogram/ToothChart";
import { HYGIENE_SECTION } from "../clinicalSpecialtyTherapy";
import { ClinicalTopScenariosSubbar } from "../presets/ClinicalTopScenariosSubbar";
import {
	executeApplyAnesthesiaPresetAutonomy,
	executeApplyHygienePresetAutonomy,
} from "../view/visitViewAutonomyActions";
import { useVisitToothHandlers } from "../view/viewStateModules/useVisitToothHandlers";

const BRAND_RE = /Air-?Flow|Woodpecker|Kerr Cleanic|Bifluorid|Скандонест|Sol\.\s*(?:Articaini|Mepivacaini)/i;

const LIVE_CATALOG: readonly CatalogItemLike[] = [
	{ id: "cat-anes", code: "B01.003.004.005", title: "Анестезия", basePriceRub: 1234, active: true },
	{ id: "cat-caries", code: "A16.07.002", title: "Лечение кариеса", priceKopecks: 567800, active: true },
];

describe("Batch110: VisitBrandsPurge, OdontogramCatalogCtx & AutonomyActions", () => {
	beforeEach(() => {
		useVisitStore.getState().resetDraft();
	});

	it("1. ClinicalTopScenariosSubbar & HYGIENE_SECTION render zero Air-Flow/Woodpecker brands", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicalTopScenariosSubbar, {
				currentTooth: 16,
				onSelectPreset: () => {},
			}),
		);
		assert.equal(BRAND_RE.test(html), false, "ClinicalTopScenariosSubbar must not render commercial brands");
		assert.ok(html.includes("воздушно-абразивная полировка"));
		assert.ok(html.includes("УЗ-скейлинг, воздушно-абразивная полировка, антисептик"));

		assert.ok(HYGIENE_SECTION.items.length >= 4);
		for (const item of HYGIENE_SECTION.items) {
			const combined = `${item.label} ${item.subtext ?? ""} ${item.compactSubtext ?? ""}`;
			assert.equal(BRAND_RE.test(combined), false, `HYGIENE_SECTION item ${item.presetId} leaks brand: ${combined}`);
		}
		assert.equal(
			HYGIENE_SECTION.items.find((i) => i.presetId === "hygiene_complex")?.subtext,
			"УЗ + воздушно-абразивная чистка",
		);
		assert.equal(
			HYGIENE_SECTION.items.find((i) => i.presetId === "hygiene_and_caries_mixed")?.subtext,
			"Воздушно-абразивная чистка",
		);
	});

	it("2. executeApplyHygienePresetAutonomy & executeApplyAnesthesiaPresetAutonomy emit zero trade brands or Latin trade labels", () => {
		const fields: Record<string, string> = {};
		const toasts: string[] = [];
		const hygieneRes = executeApplyHygienePresetAutonomy({
			visitNoteForm: {},
			updateVisitNoteField: (field, val) => {
				fields[field] = val;
			},
			showToastFn: (msg) => {
				toasts.push(msg);
			},
		});
		assert.equal(hygieneRes.executed, true);
		const hygieneAll = Object.values(fields).join("\n") + "\n" + toasts.join("\n");
		assert.equal(BRAND_RE.test(hygieneAll), false, `Hygiene autonomy leaks brand: ${hygieneAll}`);
		assert.ok((fields["treatmentPlan"] ?? "").includes("ультразвуковой скалер"));
		assert.ok((fields["treatmentPlan"] ?? "").includes("воздушно-абразивная полировка"));
		assert.ok((fields["treatmentPlan"] ?? "").includes("фторлаком 5% NaF"));

		// Appends cleanly without erasing existing treatment plan
		const appendFields: Record<string, string> = {};
		executeApplyHygienePresetAutonomy({
			visitNoteForm: { treatmentPlan: "Предварительный этап." },
			updateVisitNoteField: (field, val) => {
				appendFields[field] = val;
			},
			showToastFn: () => {},
		});
		assert.ok((appendFields["treatmentPlan"] ?? "").startsWith("Предварительный этап.\n\n"));

		// Anesthesia presets: standard, cardio, allergy, pregnancy
		const cases = [
			{ patient: null, expectSub: "артикаин 4% с эпинефрином 1:100 000" },
			{ patient: { somaticNotes: "гипертоническая болезнь" }, expectSub: "мепивакаин 3% без вазоконстриктора" },
			{ patient: { allergies: "артикаин" }, expectSub: "гипоаллергенный протокол" },
			{ patient: { somaticNotes: "беременность 2 триместр" }, expectSub: "1:200 000" },
		];
		for (const c of cases) {
			const anesToasts: string[] = [];
			const res = executeApplyAnesthesiaPresetAutonomy({
				activePatient: c.patient,
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				showToastFn: (msg) => anesToasts.push(msg),
			});
			assert.equal(res.executed, true);
			assert.ok(res.anesthesiaText.includes(c.expectSub), `Missing expected text: ${c.expectSub}`);
			assert.equal(BRAND_RE.test(res.anesthesiaText + " " + anesToasts.join(" ")), false);
		}
	});

	it("3. useOdontogramApplyToothState & useOdontogramToothClickHandler forward live catalog (and keep Day-1 empty catalog unpriced)", () => {
		const runApply = (catalog: readonly CatalogItemLike[] | null | undefined, isTreatmentPerformedToday: boolean) => {
			let captured: ((state: ToothState, opts?: { isTreatmentPerformedToday?: boolean }) => void) | null = null;
			let radialCleared = false;
			let menuCleared = false;
			const updatedCalls: Array<{ targets: number[]; state: ToothState; surfaces: readonly string[] }> = [];
			const Probe = () => {
				captured = useOdontogramApplyToothState({
					selectedTeeth: [36],
					activeSurfaces: ["O"],
					updateToothState: async (targets, state, surfaces) => {
						updatedCalls.push({ targets, state, surfaces });
					},
					patientId: "pat-b110",
					catalog,
					setRadialMenuData: () => {
						radialCleared = true;
					},
					setMenuConfig: () => {
						menuCleared = true;
					},
				});
				return null;
			};
			renderToStaticMarkup(React.createElement(Probe));
			assert.ok(captured !== null);

			const events: Array<{ services: Array<Record<string, unknown>> }> = [];
			const unsub = onClinicEvent("billing:add-services-to-invoice", (payload) => {
				events.push(payload as { services: Array<Record<string, unknown>> });
			});
			try {
				(captured as (state: ToothState, opts?: { isTreatmentPerformedToday?: boolean }) => void)("Caries", {
					isTreatmentPerformedToday,
				});
			} finally {
				unsub();
			}
			return { events, updatedCalls, radialCleared, menuCleared };
		};

		const live = runApply(LIVE_CATALOG, true);
		assert.equal(live.updatedCalls.length, 1);
		assert.equal(live.radialCleared, true);
		assert.equal(live.menuCleared, true);
		assert.equal(live.events.length, 1);
		const liveServices = live.events[0]?.services ?? [];
		assert.ok(liveServices.some((s) => s["priceRub"] === 1234 && !s["requiresManualPricing"]));

		// Negative: empty catalog stays Day-1 unpriced (no phantom prices)
		const empty = runApply([], true);
		assert.equal(empty.events.length, 1);
		const emptyServices = empty.events[0]?.services ?? [];
		assert.ok(emptyServices.length > 0);
		assert.ok(emptyServices.every((s) => s["requiresManualPricing"] === true && !("priceRub" in s)));

		// Negative: primary exam (isTreatmentPerformedToday: false) never adds invoice items even with live catalog
		const exam = runApply(LIVE_CATALOG, false);
		assert.equal(exam.events.length, 0);

		// Also verify facade hook useOdontogramToothClickHandler passes catalog down
		let clickApply: ((state: ToothState, opts?: { isTreatmentPerformedToday?: boolean }) => void) | null = null;
		const teethRef: React.MutableRefObject<ToothData[]> = { current: [{ toothNumber: 26, state: "Healthy" }] };
		const ClickProbe = () => {
			const res = useOdontogramToothClickHandler({
				selectedTeeth: [26],
				setSelectedTeeth: () => {},
				activeSurfaces: [],
				setActiveSurfaces: () => {},
				isMultiSelectMode: false,
				setRadialMenuData: () => {},
				teethDataRef: teethRef,
				updateToothState: async () => {},
				patientId: "pat-b110-click",
				catalog: LIVE_CATALOG,
			});
			clickApply = res.handleApplyToothState;
			return null;
		};
		renderToStaticMarkup(React.createElement(ClickProbe));
		assert.ok(clickApply !== null);
		const clickEvents: Array<{ services: Array<Record<string, unknown>> }> = [];
		const unsubClick = onClinicEvent("billing:add-services-to-invoice", (payload) => {
			clickEvents.push(payload as { services: Array<Record<string, unknown>> });
		});
		try {
			(clickApply as (state: ToothState, opts?: { isTreatmentPerformedToday?: boolean }) => void)("Caries", {
				isTreatmentPerformedToday: true,
			});
		} finally {
			unsubClick();
		}
		assert.equal(clickEvents.length, 1);
		assert.ok((clickEvents[0]?.services ?? []).some((s) => s["priceRub"] === 1234 && !s["requiresManualPricing"]));
	});

	it("4. useVisitToothHandlers forwards live catalog into dispatchOdontogramSoapAndBundle and keeps Day-1 unpriced", () => {
		const runSelect = (catalog: readonly CatalogItemLike[] | null | undefined, state: ToothState) => {
			let selectFn: ((s: string, text?: string, field?: string) => void) | null = null;
			const updatedFields: Record<string, string> = {};
			const Probe = () => {
				const h = useVisitToothHandlers({
					activePatient: { id: "pat-visit-b110", fullName: "Тестов И.И." },
					toothStateByCode: {},
					setToothState: () => {},
					visitNoteForm: {},
					updateVisitNoteField: (field, val) => {
						updatedFields[field] = String(val ?? "");
					},
					activeStamp: "idle",
					selectedToothForMenu: { code: "36", state: "Healthy" },
					setSelectedToothForMenu: () => {},
					selectedSurfaces: ["O"],
					setSelectedSurfaces: () => {},
					catalog,
				});
				selectFn = h.handleToothDiagnosisSelect;
				return null;
			};
			renderToStaticMarkup(React.createElement(Probe));
			assert.ok(selectFn !== null);

			const events: Array<{ services: Array<Record<string, unknown>> }> = [];
			const unsub = onClinicEvent("billing:add-services-to-invoice", (payload) => {
				events.push(payload as { services: Array<Record<string, unknown>> });
			});
			try {
				(selectFn as (s: string, text?: string, field?: string) => void)(state, "Кариес дентина", "diagnosis");
			} finally {
				unsub();
			}
			return { events, updatedFields };
		};

		const live = runSelect(LIVE_CATALOG, "Caries");
		assert.equal(live.events.length, 1);
		assert.ok((live.events[0]?.services ?? []).some((s) => s["priceRub"] === 1234 && !s["requiresManualPricing"]));
		assert.ok((live.updatedFields["diagnosis"] ?? "").includes("36"));

		const empty = runSelect([], "Caries");
		assert.equal(empty.events.length, 1);
		assert.ok((empty.events[0]?.services ?? []).every((s) => s["requiresManualPricing"] === true && !("priceRub" in s)));

		// Negative: anamnesis state (Crown) does not emit invoice line even with live catalog
		const crown = runSelect(LIVE_CATALOG, "Crown");
		assert.equal(crown.events.length, 0);
	});
});
