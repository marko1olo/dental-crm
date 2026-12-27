import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DentalArchCurve } from "../components/radiology/dentalCurveEngine.js";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
} from "../components/radiology/dentalCurveEngine.js";
import {
	buildCtPlanningMarkupFromStudioState,
	restoreDentalArchFromWorldPoints,
	restorePlannedImplantsFromStored,
} from "../components/radiology/cbctPlanningMarkupAdapter.js";
import { loadCtPlanningMarkup } from "../components/dicom/ctPlanning/persistenceApi.js";
import { PnlExpensesJournalSection } from "../components/finance/pnl/dashboardModules/PnlExpensesJournalSection.js";
import { PnlActionFooter } from "../components/finance/pnl/dashboardModules/PnlActionFooter.js";
import { RetroactiveParametersSelectors } from "../components/sanpin/retroactive/RetroactiveParametersSelectors.js";
import { SterilizerIdentityFields } from "../components/sanpin/sterilizerEquipment/SterilizerIdentityFields.js";

describe("Wave F1 — 14 outsideZeroUi wiring & SanPiN UI hygiene behavioral tests", () => {
	it("buildCtPlanningMarkupFromStudioState + restore helpers round-trip spline, nerve, and implants accurately", () => {
		const arch: DentalArchCurve = {
			...buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS.slice(0, 4), "mandible"),
			planeZMm: -42.5,
			centerZMm: -42.5,
		};
		const markup = buildCtPlanningMarkupFromStudioState({
			archCurve: arch,
			nervePoints: [
				{ x: -20, y: -15, z: -55 },
				{ x: -18, y: -25, z: -56 },
			],
			plannedImplants: [
				{
					id: "imp-46-1",
					toothFdi: 46,
					specId: "osstem-ts3-4010",
					label: "#46 · Ø4.0×10.0",
					diameterMm: 4.0,
					lengthMm: 10.0,
					platformWorldMm: [-27.5, -24.0, -44.0],
					axisUnit3D: [0, 0, -1],
					buccoLingualDeg: 0,
					mesioDistalDeg: 0,
					prosthetic: {
						showVirtualCrown: true,
						crownHeightMm: 8.5,
						screwChannelExtensionMm: 16,
						abutmentAngleDeg: 0,
						abutmentAzimuthDeg: 0,
						collarHeightMm: 2.0,
					},
				},
			],
			displayMeanHU: 720,
			displayBoneClass: "D2",
			displayNerveClearanceMm: 3.1,
		});

		assert.equal(markup.splinePoints.length, 4);
		assert.equal(markup.splinePoints[0]?.z, -42.5);
		assert.equal(markup.nervePoints.length, 2);
		assert.equal(markup.implants.length, 1);
		assert.deepEqual(markup.implants[0]?.startWorld, [-27.5, -24, -44]);
		assert.deepEqual(markup.implants[0]?.endWorld, [-27.5, -24, -54]);
		assert.equal(markup.implants[0]?.fdiCode, "46");

		const restoredCurve = restoreDentalArchFromWorldPoints(
			markup.splinePoints,
			"mandible",
			arch.anchors,
		);
		assert.ok(restoredCurve);
		assert.equal(restoredCurve.anchors.length, 4);
		assert.equal(restoredCurve.planeZMm, -42.5);

		// Negative case: <2 points cannot form a spline
		assert.equal(
			restoreDentalArchFromWorldPoints([{ x: 1, y: 2, z: 3 }], "mandible", arch.anchors),
			null,
		);

		const restoredImplants = restorePlannedImplantsFromStored(markup.implants);
		assert.equal(restoredImplants.length, 1);
		assert.equal(restoredImplants[0]?.toothFdi, 46);
		assert.equal(restoredImplants[0]?.diameterMm, 4.0);
		assert.equal(restoredImplants[0]?.lengthMm, 10.0);
		assert.deepEqual(restoredImplants[0]?.axisUnit3D, [0, 0, -1]);
	});

	it("loadCtPlanningMarkup aborts cleanly when AbortSignal is aborted (prevents stale studyId race)", async () => {
		const realFetch = globalThis.fetch;
		const controller = new AbortController();
		let receivedSignal: AbortSignal | null | undefined;
		globalThis.fetch = (async (_input, init) => {
			receivedSignal = init?.signal;
			if (init?.signal?.aborted) {
				throw new DOMException("Aborted", "AbortError");
			}
			return new Response(JSON.stringify({ success: true, planning: null }), { status: 200 });
		}) as typeof fetch;

		controller.abort();
		try {
			await assert.rejects(
				() =>
					loadCtPlanningMarkup(
						"c7000000-0000-4000-8000-00000000e001",
						"study-uid-1",
						controller.signal,
					),
				(err: unknown) => err instanceof DOMException && err.name === "AbortError",
			);
			assert.equal(receivedSignal, controller.signal);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	it("renders PnlExpensesJournalSection collapsed by default and PnlActionFooter with privacy note & export/expense CTAs", () => {
		const journalHtml = renderToStaticMarkup(
			React.createElement(PnlExpensesJournalSection, {
				fromDate: "2026-12-01",
				toDate: "2026-12-31",
			}),
		);
		assert.ok(journalHtml.includes("Журнал расходов за период"));
		assert.equal(journalHtml.includes("Загружаем операции"), false);

		const footerHtml = renderToStaticMarkup(
			React.createElement(PnlActionFooter, {
				report: null,
				onOpenQuickExpense: () => {},
				periodLabel: "Декабрь 2026",
			}),
		);
		assert.ok(footerHtml.includes('data-testid="financial-privacy-note"'));
		assert.ok(footerHtml.includes("Защита врачебной тайны: в отчёте только общие суммы без имён пациентов."));
		assert.ok(footerHtml.includes('data-testid="pnl-export-pdf-btn"'));
		assert.ok(footerHtml.includes("Скачать PDF"));
		assert.ok(footerHtml.includes("Экспорт CSV"));
		assert.ok(footerHtml.includes("Печать"));
		assert.ok(footerHtml.includes("Внести расход"));
		assert.equal(footerHtml.includes("P&amp;L"), false);
	});

	it("renders live SanPiN components with zero fabricated Медсестра ЦСО or hardcoded brands (Дезар/Melag/Philips)", () => {
		// 8 simulator components (SanPinShiftRegistersPanel, PsoTableBody, MedicalWaste*, CabinetReadiness*, BactericidalAddEquipmentFormFields) were purged in 875a8a1f18 (ROT-059).
		const retroHtml = renderToStaticMarkup(
			React.createElement(RetroactiveParametersSelectors, {
				nurseFullName: "",
				setNurseFullName: () => {},
				sterilizerModel: "",
				setSterilizerModel: () => {},
				availableSterilizers: [],
				onOpenEquipmentModal: () => {},
				autoclaveRegimeId: "steam_134_5min",
				setAutoclaveRegimeId: () => {},
			}),
		);
		assert.equal(retroHtml.includes("Медсестра ЦСО"), false);
		assert.ok(retroHtml.includes("Ответственный сотрудник"));

		const sterilIdentityHtml = renderToStaticMarkup(
			React.createElement(SterilizerIdentityFields, {
				formData: {
					name: "",
					brandModel: "",
					serialNumber: "",
					inventoryNumber: "",
					deviceType: "steam_autoclave",
					deviceClass: "B",
					chamberVolumeLiters: 23,
					locationRoom: "ЦСО",
					verificationExpiryDate: "",
					lastMaintenanceDate: "",
					nextMaintenanceDate: "",
					commissioningDate: "",
					status: "active",
					notes: "",
				},
				onFieldChange: () => {},
			}),
		);

		for (const chunk of [retroHtml, sterilIdentityHtml]) {
			assert.equal(chunk.includes("Дезар"), false, "Must not contain hardcoded Дезар brand");
			assert.equal(chunk.includes("Melag"), false, "Must not contain hardcoded Melag brand");
			assert.equal(chunk.includes("MEL-2024"), false, "Must not contain hardcoded MEL-2024 serial");
			assert.equal(chunk.includes("Philips"), false, "Must not contain hardcoded Philips brand");
		}
	});
});
