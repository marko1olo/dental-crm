/**
 * doctorShiftEarnings.test.ts — Unit tests for Doctor Shift Earnings Widget.
 */

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
	calculateChairsideShiftEarnings,
	createSampleChairsideShiftAppointments,
} from "@dental/shared";
import { useSettingsStore } from "../../../store/settingsStore";
import { DoctorShiftEarningsWidget } from "../DoctorShiftEarningsWidget.js";

afterEach(() => {
	useSettingsStore.getState().setClinicMode(null);
});

describe("Doctor Workstation: Chairside Shift Earnings Widget", () => {
	it("1. Accurate net revenue calculation: Gross - Lab - Materials = Net Base * 25% = Accrual", () => {
		const appointments = createSampleChairsideShiftAppointments(
			"doc-1",
			"Д-р Смирнов",
			"2026-09-25",
		);

		const result = calculateChairsideShiftEarnings({
			appointments,
			doctorId: "doc-1",
			shiftDateIso: "2026-09-25",
			defaultCommissionPercent: 25,
		});

		assert.equal(result.patientsCompletedCount, 3, "3 completed patients");
		assert.equal(result.patientsInChairCount, 1, "1 patient in chair");

		assert.equal(result.grossRevenueKop, 6150000);
		assert.equal(result.labCostKop, 1200000);
		assert.equal(result.materialsCostKop, 410000);
		assert.equal(result.netBaseRevenueKop, 4540000);
		assert.equal(result.totalEarnedPayoutKop, 1170000);

		assert.ok(
			result.formattedEarnedPayout.includes("11") &&
				result.formattedEarnedPayout.includes("700"),
		);
		assert.ok(result.formulaExplanationRu.includes("Выручка"));
	});

	it("2. DoctorShiftEarningsWidget renders UI Kit trigger cleanly via SSR", () => {
		useSettingsStore.getState().setClinicMode("small_clinic");
		const appointments = createSampleChairsideShiftAppointments(
			"doc-1",
			"Д-р Смирнов А. П.",
			"2026-09-25",
		);
		const html = renderToString(
			createElement(DoctorShiftEarningsWidget, {
				doctorId: "doc-1",
				doctorName: "Д-р Смирнов А. П.",
				shiftDateIso: "2026-09-25",
				commissionPercent: 25,
				appointments,
			}),
		);

		assert.ok(
			html.includes('data-testid="doctor-shift-earnings-widget"'),
			"Renders container",
		);
		assert.ok(
			html.includes('data-testid="btn-toggle-shift-earnings-hud"'),
			"Renders DenteButton toggle",
		);
		assert.ok(
			html.includes("11") && html.includes("700"),
			"Contains formatted earnings amount",
		);
		assert.equal(html.includes("Chairside HUD"), false);
		assert.equal(html.includes("Gross"), false);
		assert.equal(html.includes("Net Base"), false);
	});

	it("3. solo_doctor (8n): returns empty markup (0px payroll widget for solo practitioner)", () => {
		useSettingsStore.getState().setClinicMode("solo_doctor");
		const appointments = createSampleChairsideShiftAppointments(
			"doc-1",
			"Д-р Смирнов А. П.",
			"2026-09-25",
		);
		const html = renderToString(
			createElement(DoctorShiftEarningsWidget, {
				doctorId: "doc-1",
				doctorName: "Д-р Смирнов А. П.",
				shiftDateIso: "2026-09-25",
				commissionPercent: 25,
				appointments,
			}),
		);
		assert.equal(html, "", "Solo doctor must see 0px piece-rate widget");
	});

	it("4. Isolated doctor filter: does not include appointments belonging to other doctors", () => {
		const appointments = createSampleChairsideShiftAppointments(
			"doc-target",
			"Д-р Целевой",
			"2026-09-25",
		);

		const result = calculateChairsideShiftEarnings({
			appointments,
			doctorId: "doc-other",
			shiftDateIso: "2026-09-25",
		});

		assert.equal(
			result.patientsTotalCount,
			0,
			"No appointments for other doctor",
		);
		assert.equal(result.totalEarnedPayoutKop, 0);
	});
});
