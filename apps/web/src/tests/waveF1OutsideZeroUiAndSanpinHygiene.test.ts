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
import { SanPinShiftRegistersPanel } from "../components/sanpin/SanPinShiftRegistersPanel.js";
import { PnlExpensesJournalSection } from "../components/finance/pnl/dashboardModules/PnlExpensesJournalSection.js";
import { PnlActionFooter } from "../components/finance/pnl/dashboardModules/PnlActionFooter.js";
import { PsoTableBody } from "../components/sanpin/pso/PsoTableBody.js";
import { MedicalWasteMovementRow } from "../components/sanpin/waste/MedicalWasteMovementRow.js";
import { MedicalWasteMovementsTable } from "../components/sanpin/waste/MedicalWasteMovementsTable.js";
import { RetroactiveParametersSelectors } from "../components/sanpin/retroactive/RetroactiveParametersSelectors.js";
import { CabinetBactericidalTimer } from "../components/sanpin/cabinetReadiness/CabinetBactericidalTimer.js";
import { CabinetLampStatusBadge } from "../components/sanpin/cabinetReadiness/CabinetLampStatusBadge.js";
import { CabinetReadinessKpiStrip } from "../components/sanpin/cabinetReadiness/CabinetReadinessKpiStrip.js";
import { BactericidalAddEquipmentFormFields } from "../components/sanpin/bactericidal/BactericidalAddEquipmentFormFields.js";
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

	it("renders PnlExpensesJournalSection collapsed by default and PnlActionFooter with reconciliation CTA", () => {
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
		assert.ok(footerHtml.includes("Сверка учёта"));
		assert.ok(footerHtml.includes('data-testid="pnl-reconciliation-btn"'));
		assert.equal(footerHtml.includes("P&amp;L"), false);
	});

	it("renders SanPinShiftRegistersPanel cleanly without forbidden codes or Pozis brand", () => {
		const html = renderToStaticMarkup(
			React.createElement(SanPinShiftRegistersPanel, { operatorName: "Иванова А.П." }),
		);
		assert.ok(html.includes('data-testid="sanpin-shift-registers-panel"'));
		assert.equal(html.includes("Pozis"), false);
		assert.equal(html.includes("257/у"), false);
	});

	it("renders SanPiN components with zero fabricated Медсестра ЦСО or hardcoded brands (Дезар/Melag/Pozis)", () => {
		const psoHtml = renderToStaticMarkup(
			React.createElement(PsoTableBody, {
				loading: false,
				logs: [
					{
						id: "pso-1",
						organizationId: "org-1",
						timestamp: "2026-12-20T09:00:00.000Z",
						instrumentName: "Лоток терапевтический",
						batchItemCount: 20,
						testedSampleCount: 3,
						isAzopyramNegative: true,
						isPhenolphthaleinNegative: true,
						isBatchApproved: true,
						operatorName: "",
					},
				],
				logsSlice: [
					{
						id: "pso-1",
						organizationId: "org-1",
						timestamp: "2026-12-20T09:00:00.000Z",
						instrumentName: "Лоток терапевтический",
						batchItemCount: 20,
						testedSampleCount: 3,
						isAzopyramNegative: true,
						isPhenolphthaleinNegative: true,
						isBatchApproved: true,
						operatorName: "",
					},
				],
			}),
		);
		assert.equal(psoHtml.includes("Медсестра ЦСО"), false);

		const wasteLog = {
			id: "w-1",
			organizationId: "org-1",
			logDate: "2026-12-20T10:00:00.000Z",
			wasteClass: "class_B" as const,
			wasteDescription: "Перчатки и маски",
			packageType: "yellow_bag" as const,
			packageCount: 2,
			weightKg: "1.500",
			disinfectionMethod: "chemical_soaking" as const,
			responsibleStaffName: "",
		};
		const wasteRowHtml = renderToStaticMarkup(
			React.createElement("table", null, React.createElement("tbody", null, React.createElement(MedicalWasteMovementRow, { log: wasteLog }))),
		);
		const wasteTableHtml = renderToStaticMarkup(
			React.createElement(MedicalWasteMovementsTable, { loading: false, logs: [wasteLog] }),
		);
		assert.equal(wasteRowHtml.includes("Медсестра ЦСО"), false);
		assert.equal(wasteTableHtml.includes("Медсестра ЦСО"), false);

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

		const timerHtml = renderToStaticMarkup(
			React.createElement(CabinetBactericidalTimer, {
				selectedCabinet: "Кабинет 1",
				nurseName: "",
			}),
		);
		const lampBadgeHtml = renderToStaticMarkup(
			React.createElement(CabinetLampStatusBadge, {
				lampModel: "Рециркулятор",
				selectedCabinet: "Кабинет 1",
				operatingHours: 100,
				maxLampHours: 8000,
				lampStatus: "normal",
				remainingPercent: 98,
			}),
		);
		const kpiHtml = renderToStaticMarkup(
			React.createElement(CabinetReadinessKpiStrip, {
				selectedCabinet: "Кабинет 1",
				currentPreset: {
					id: "therapy",
					titleRu: "Терапия",
					shortLabelRu: "Терапия",
					disinfectantName: "Средство",
					exposureMinutes: 5,
					checklistItems: [],
				},
				isFullyReady: true,
				disinfectionCompleted: true,
				turbineSterile: true,
				contraAngleSterile: true,
				bactericidalActive: true,
			}),
		);
		const bactFieldsHtml = renderToStaticMarkup(
			React.createElement(BactericidalAddEquipmentFormFields, {
				newRoomName: "",
				setNewRoomName: () => {},
				newRoomVolume: 40,
				setNewRoomVolume: () => {},
				newDeviceBrand: "",
				setNewDeviceBrand: () => {},
				newSerialNumber: "",
				setNewSerialNumber: () => {},
				newDeviceType: "recirculator_closed",
				setNewDeviceType: () => {},
				newMaxHours: 8000,
				setNewMaxHours: () => {},
			}),
		);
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

		for (const chunk of [timerHtml, lampBadgeHtml, kpiHtml, bactFieldsHtml, sterilIdentityHtml]) {
			assert.equal(chunk.includes("Дезар"), false, "Must not contain hardcoded Дезар brand");
			assert.equal(chunk.includes("Melag"), false, "Must not contain hardcoded Melag brand");
			assert.equal(chunk.includes("MEL-2024"), false, "Must not contain hardcoded MEL-2024 serial");
			assert.equal(chunk.includes("Philips"), false, "Must not contain hardcoded Philips brand");
		}
		assert.ok(kpiHtml.includes("Рециркулятор активен"));
	});
});
