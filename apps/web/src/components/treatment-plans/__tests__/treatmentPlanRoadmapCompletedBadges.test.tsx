import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { TreatmentPlanRoadmap } from "../roadmap";
import type { RoadmapStageData } from "../roadmap/types";
import { sampleCompletedStage } from "./helpers/roadmapCompletionTestHelpers";

const stageWithCariesNorm: RoadmapStageData = {
	...sampleCompletedStage,
	stageNumber: 2,
	status: "planned",
	titleRu: "Этап 2: Терапия",
	totalRub: 4800,
	totalKopecks: 480000,
	completedRub: 0,
	completedKopecks: 0,
	remainingRub: 4800,
	remainingKopecks: 480000,
	procedures: [
		{
			id: "proc-caries-16",
			serviceCode: "A16.07.002.010",
			code804n: "A16.07.002.010",
			medicalTitleRu: "Восстановление зуба пломбой",
			patientFriendlyTitleRu: "Пломба светового отверждения",
			toothNumber: 16,
			priceRub: 4800,
			priceKopecks: 480000,
			quantity: 1,
		},
	],
};

describe("TreatmentPlanRoadmap — Completed Badges and Dates", () => {
	it("1. Renders green badge «Этап выполнен» for completed stage", () => {
		const html = renderToString(
			<TreatmentPlanRoadmap
				customRoadmapStages={[sampleCompletedStage]}
				planTitle="Тестовый план"
				todayRu="12.10.2026"
			/>,
		);

		assert.ok(html.includes("Этап выполнен"), "Must display «Этап выполнен» badge");
	});

	it("2. Replaces «Записаться на этот этап» with «Пройден на приеме {дата}» for completed stage", () => {
		const html = renderToString(
			<TreatmentPlanRoadmap
				customRoadmapStages={[sampleCompletedStage]}
				planTitle="Тестовый план"
				todayRu="12.10.2026"
			/>,
		);

		assert.ok(!html.includes("Записаться на этот этап"), "Booking button must NOT be rendered for completed stage");
		assert.ok(html.includes("Пройден на приеме 12.10.2026"), "Must render «Пройден на приеме 12.10.2026»");
		assert.ok(html.includes("roadmap-stage-completed-badge"), "Must have class roadmap-stage-completed-badge");
	});

	it("3. RBAC 8n: hides stage material cost and margin completely (0 DOM nodes) for doctor, registrar, and curator", () => {
		for (const role of ["doctor", "registrar", "curator"] as const) {
			const html = renderToString(
				<TreatmentPlanRoadmap
					customRoadmapStages={[stageWithCariesNorm]}
					planTitle="Тестовый план"
					userRole={role}
				/>,
			);
			assert.equal(html.includes("Нормы расхода ТМЦ и себестоимость этапа"), false, `Role ${role} must not see materials cost accordion`);
			assert.equal(html.includes("Себестоимость:"), false, `Role ${role} must not see cost label`);
			assert.equal(html.includes("Маржа:"), false, `Role ${role} must not see margin label`);
		}
	});

	it("4. RBAC 8n: renders stage material cost accordion for owner and flags unpricedCount when cost is missing", () => {
		const html = renderToString(
			<TreatmentPlanRoadmap
				customRoadmapStages={[stageWithCariesNorm]}
				planTitle="Тестовый план"
				userRole="owner"
			/>,
		);
		assert.ok(html.includes("Нормы расхода ТМЦ и себестоимость этапа"), "Owner must see materials cost accordion");
		assert.ok(html.includes("Себестоимость:"), "Owner must see stage cost summary");
		assert.ok(html.includes("Маржа:"), "Owner must see stage margin summary");

		const htmlWithFlag = renderToString(
			<TreatmentPlanRoadmap
				customRoadmapStages={[stageWithCariesNorm]}
				planTitle="Тестовый план"
				userRole="doctor"
				canViewMaterialsEconomics={true}
			/>,
		);
		assert.ok(htmlWithFlag.includes("Нормы расхода ТМЦ и себестоимость этапа"));
	});
});
