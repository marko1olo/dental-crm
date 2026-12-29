/**
 * treatmentPlanStageCardDoctor.test.tsx — бейдж и селектор врача в карточке этапа.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { TreatmentPlanStageHeader } from "../TreatmentPlanStageHeader";
import {
	formatStageDoctorOptionLabel,
	resolveStageDoctorAssignment,
} from "../TreatmentPlanStageDoctorSelector";
import type { TreatmentPlanStage } from "../types";
import {
	mockDoctorsConsortium,
	mockItemWithDoctorConsortium,
	mockItemWithoutDoctorConsortium,
} from "./helpers/doctorConsortiumTestHelpers";

const mockStageWithDoctor: TreatmentPlanStage = {
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Этап I: Терапевтическая санация",
	subtitle: "Лечение кариеса",
	clinicalGoal: "Санация",
	items: [mockItemWithDoctorConsortium],
	totalRub: 5000,
	totalKopecks: 500000,
	estimatedVisits: 1,
	estimatedWeeks: 1,
	order804nCodes: ["A16.07.002"],
	doctorId: "doc-therapist-1",
	doctorName: "Д-р Смирнова Е.А.",
	doctorSpecialty: "Терапевт",
};

const mockStageWithoutDoctor: TreatmentPlanStage = {
	stageNumber: 2,
	stageKind: "stage_2_surgery",
	title: "Этап II: Хирургический этап",
	subtitle: "Имплантация",
	clinicalGoal: "Восстановление",
	items: [mockItemWithoutDoctorConsortium],
	totalRub: 35000,
	totalKopecks: 3500000,
	estimatedVisits: 1,
	estimatedWeeks: 12,
	order804nCodes: ["A16.07.006"],
};

describe("Multi-Doctor Consortium — TreatmentPlanStageCard", () => {
	it("3. TreatmentPlanStageCard renders stage doctor badge in header when assigned", () => {
		const html = renderToString(
			<TreatmentPlanStageHeader
				stage={mockStageWithDoctor}
				isExpanded={true}
				onToggleExpanded={() => {}}
				currentStatus="agreed"
				isStatusMenuOpen={false}
				setIsStatusMenuOpen={() => {}}
				onSelectStatus={() => {}}
				doctors={mockDoctorsConsortium}
				onAssignStageDoctor={() => {}}
				hasDeficit={false}
				deficitCount={0}
			/>,
		);

		assert.ok(html.includes("stage-1-doctor-badge"));
		assert.ok(html.includes("Д-р Смирнова Е.А."));
	});

	it("4. TreatmentPlanStageCard renders stage doctor selector when stage is unassigned", () => {
		const html = renderToString(
			<TreatmentPlanStageHeader
				stage={mockStageWithoutDoctor}
				isExpanded={true}
				onToggleExpanded={() => {}}
				currentStatus="agreed"
				isStatusMenuOpen={false}
				setIsStatusMenuOpen={() => {}}
				onSelectStatus={() => {}}
				doctors={mockDoctorsConsortium}
				onAssignStageDoctor={() => {}}
				hasDeficit={false}
				deficitCount={0}
			/>,
		);

		assert.ok(html.includes("assign-stage-doctor-select-2"));
		assert.ok(html.includes("+ Врач этапа"));
	});

	it("5. Suppresses dangling separators, raw role codes, and phantom fallbacks when specialty/name are empty", () => {
		const stageNoSpec: TreatmentPlanStage = { ...mockStageWithDoctor, doctorSpecialty: "unknown_code" };
		const html = renderToString(
			<TreatmentPlanStageHeader
				stage={stageNoSpec} isExpanded={true} onToggleExpanded={() => {}}
				currentStatus="agreed" isStatusMenuOpen={false} setIsStatusMenuOpen={() => {}}
				onSelectStatus={() => {}} doctors={mockDoctorsConsortium} onAssignStageDoctor={() => {}}
				hasDeficit={false} deficitCount={0}
			/>,
		);
		assert.ok(!html.includes("· unknown_code") && !html.includes("()"));
		assert.equal(formatStageDoctorOptionLabel({ id: "d1", fullName: "Иванов И.", specialty: "therapist" }), "Иванов И. (Стоматолог-терапевт)");
		assert.equal(formatStageDoctorOptionLabel({ id: "d2", fullName: "Петров П.", specialty: "   " }), "Петров П.");
		assert.equal(formatStageDoctorOptionLabel({ id: "d3", fullName: "Сидоров С.", specialty: "unknown_code" }), "Сидоров С.");
		assert.deepEqual(
			resolveStageDoctorAssignment([{ id: "d4", fullName: "  ", role: "doctor", specialty: "" }], "d4"),
			{ doctorId: "d4", doctorName: "", doctorSpecialty: null },
		);
		assert.deepEqual(
			resolveStageDoctorAssignment([{ id: "d5", fullName: "Владелец", role: "owner", specialty: "therapist" }], "d5"),
			{ doctorId: "d5", doctorName: "Владелец", doctorSpecialty: "Стоматолог-терапевт" },
		);
	});
});
