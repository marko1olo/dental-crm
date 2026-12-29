/**
 * treatmentPlanStageItemRowDoctor.test.tsx — назначение врача на строку услуги.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { StageItemMetaAndDoctor } from "../stageRow/StageItemMetaAndDoctor";
import { TreatmentPlanStageItemRow } from "../TreatmentPlanStageItemRow";
import {
	mockDoctorsConsortium,
	mockItemWithDoctorConsortium,
	mockItemWithoutDoctorConsortium,
} from "./helpers/doctorConsortiumTestHelpers";

describe("Multi-Doctor Consortium — TreatmentPlanStageItemRow", () => {
	it("1. TreatmentPlanStageItemRow renders doctor badge when specialist is assigned", () => {
		const html = renderToString(
			<TreatmentPlanStageItemRow
				item={mockItemWithDoctorConsortium}
				doctors={mockDoctorsConsortium}
				onAssignDoctor={() => {}}
			/>,
		);

		assert.ok(html.includes("item-doctor-badge-item-therapy-01"));
		assert.ok(html.includes("Д-р Смирнова Е.А."));
		assert.ok(html.includes("Терапевт"));
	});

	it("2. TreatmentPlanStageItemRow renders doctor assignment selector and invokes onAssignDoctor", () => {
		const html = renderToString(
			<TreatmentPlanStageItemRow
				item={mockItemWithoutDoctorConsortium}
				doctors={mockDoctorsConsortium}
				onAssignDoctor={() => {}}
			/>,
		);
		assert.ok(html.includes("assign-doctor-select-item-surgery-01"));
		assert.ok(html.includes("+ Врач"));

		const assigned: Array<[string, string | null, string | null, string | null]> = [];
		const tree = StageItemMetaAndDoctor({
			item: mockItemWithoutDoctorConsortium,
			doctors: mockDoctorsConsortium,
			onAssignDoctor: (...args) => assigned.push(args),
		});
		const findSelectProps = (node: unknown): { options?: Array<{ value: string; label: string }>; onChange?: (v: string) => void } | null => {
			if (!React.isValidElement<{ children?: unknown; testId?: string; options?: Array<{ value: string; label: string }>; onChange?: (v: string) => void }>(node)) {
				return null;
			}
			if (node.props.testId === "assign-doctor-select-item-surgery-01") return node.props;
			const children = React.Children.toArray(node.props.children);
			for (const child of children) {
				const hit = findSelectProps(child);
				if (hit) return hit;
			}
			return null;
		};
		const selectProps = findSelectProps(tree);
		assert.ok(selectProps?.options?.some((opt) => opt.label.includes("Д-р Барабаш С.В.")));
		assert.ok(selectProps?.options?.some((opt) => opt.label.includes("Д-р Ковалев В.Н.")));
		selectProps?.onChange?.("doc-surgeon-1");
		assert.deepEqual(assigned[0], ["item-surgery-01", "doc-surgeon-1", "Д-р Барабаш С.В.", "Хирург-имплантолог"]);
	});

	it("3. formats ASCII specialty via SSOT labeler and never falls back to role as specialty", () => {
		const rawCodeItem = { ...mockItemWithDoctorConsortium, doctorSpecialty: "therapist" };
		const badgeHtml = renderToString(
			<TreatmentPlanStageItemRow
				item={rawCodeItem}
				doctors={mockDoctorsConsortium}
				onAssignDoctor={() => {}}
			/>,
		);
		assert.ok(badgeHtml.includes("Стоматолог-терапевт"));
		assert.equal(badgeHtml.includes("therapist"), false);

		const doctorsWithAsciiAndRoleOnly = [
			{ id: "doc-ascii", fullName: "Д-р Тестов", role: "doctor", specialty: "orthodontist" },
			{ id: "doc-role-only", fullName: "Д-р Ролевой", role: "doctor" },
		];
		const assigned: Array<[string, string | null, string | null, string | null]> = [];
		const tree = StageItemMetaAndDoctor({
			item: mockItemWithoutDoctorConsortium,
			doctors: doctorsWithAsciiAndRoleOnly,
			onAssignDoctor: (...args) => assigned.push(args),
		});
		const findSelectProps = (node: unknown): { options?: Array<{ value: string; label: string }>; onChange?: (v: string) => void } | null => {
			if (!React.isValidElement<{ children?: unknown; testId?: string; options?: Array<{ value: string; label: string }>; onChange?: (v: string) => void }>(node)) {
				return null;
			}
			if (node.props.testId === "assign-doctor-select-item-surgery-01") return node.props;
			for (const child of React.Children.toArray(node.props.children)) {
				const hit = findSelectProps(child);
				if (hit) return hit;
			}
			return null;
		};
		const selectProps = findSelectProps(tree);
		assert.ok(selectProps?.options?.some((opt) => opt.label === "Д-р Тестов (Стоматолог-ортодонт)"));
		assert.ok(selectProps?.options?.some((opt) => opt.label === "Д-р Ролевой"));

		selectProps?.onChange?.("doc-ascii");
		assert.deepEqual(assigned[0], ["item-surgery-01", "doc-ascii", "Д-р Тестов", "Стоматолог-ортодонт"]);

		selectProps?.onChange?.("doc-role-only");
		assert.deepEqual(assigned[1], ["item-surgery-01", "doc-role-only", "Д-р Ролевой", null]);
	});
});
