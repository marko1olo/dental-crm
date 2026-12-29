import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateInformedConsent1051nText,
	generateStatutoryConsent1051nPayload,
	kopecksToRubles,
} from "@dental/shared";
import type { PatientTreatmentPlanStage } from "../components/portal/patientPortalTypes.js";
import {
	calculateDentalHealthIndex,
	computePatientTeethFromStages,
} from "../components/portal/patientCabinet/patientDentalFormulaEngine.js";
import { TreatmentPlanStageCard } from "../components/portal/patientCabinet/tabs/treatmentPlan/TreatmentPlanStageCard.js";

describe("Patient PWA Portal: Interactive Treatment Timeline & Statutory 323-FZ Suite", () => {
	it("Treatment roadmap maps canonical stages to dental formula statuses and renders stage card", () => {
		const stages = [
			{
				id: "st-therapy",
				orderIndex: 1,
				titleRu: "Терапия зуба 16",
				categoryRu: "Терапия" as const,
				teethFdi: ["16"],
				costRub: 20500,
				status: "completed" as const,
				procedures: ["Пломба"],
			},
			{
				id: "st-surgery",
				orderIndex: 2,
				titleRu: "Хирургия зуба 36",
				categoryRu: "Хирургия" as const,
				teethFdi: ["36"],
				costRub: 35000,
				status: "in_progress" as const,
				procedures: ["Подготовка"],
			},
			{
				id: "st-ortho",
				orderIndex: 3,
				titleRu: "Ортопедия зуба 46",
				categoryRu: "Ортопедия" as const,
				teethFdi: ["46"],
				costRub: 28000,
				status: "planned" as const,
				procedures: ["Коронка"],
			},
			{
				id: "st-hygiene",
				orderIndex: 4,
				titleRu: "Гигиена полости рта",
				categoryRu: "Гигиена" as const,
				teethFdi: [],
				costRub: 6500,
				status: "planned" as const,
				procedures: ["Ультразвук и AirFlow"],
			},
		];

		const teeth = computePatientTeethFromStages(stages);
		assert.equal(teeth.length, 32);
		assert.equal(teeth.find((t) => t.fdiCode === "16")?.status, "healthy");
		assert.equal(teeth.find((t) => t.fdiCode === "36")?.status, "in_treatment");
		assert.equal(teeth.find((t) => t.fdiCode === "46")?.status, "needs_treatment");

		const index = calculateDentalHealthIndex(teeth);
		assert.equal(index.totalTeeth, 32);
		assert.equal(index.inTreatmentCount, 1);
		assert.equal(index.needsTreatmentCount, 1);

		const cardHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanStageCard, {
				stage: stages[1]!,
				idx: 1,
				isExpanded: true,
				onToggle: () => {},
				onPayStageWithSbp: () => {},
				onBookAppointment: () => {},
			}),
		);
		assert.ok(cardHtml.includes("Хирургия зуба 36"));
		assert.ok(cardHtml.includes("В процессе"));
	});

	it("Stage costs and procedures are computed exact to the kopeck without floating-point errors", () => {
		const stage: PatientTreatmentPlanStage = {
			id: "stage-1-therapy",
			orderIndex: 1,
			titleRu: "Терапия",
			categoryRu: "Терапия",
			teethFdi: ["14", "26"],
			costKopecks: 2050000, // 20 500.00 ₽
			costRub: 20500,
			status: "completed",
			procedures: [
				{
					id: "p1",
					code804n: "A16.07.002.001",
					nameRu: "Пломба",
					quantity: 1,
					unitPriceKopecks: 650000,
					unitPriceRub: 6500,
					totalKopecks: 650000,
					totalRub: 6500,
				},
				{
					id: "p2",
					code804n: "A16.07.004.001",
					nameRu: "Каналы 3D",
					quantity: 1,
					unitPriceKopecks: 1400000,
					unitPriceRub: 14000,
					totalKopecks: 1400000,
					totalRub: 14000,
				},
			],
		};

		const sumProceduresKopecks = stage.procedures.reduce((acc, p) => acc + p.totalKopecks, 0);
		assert.equal(sumProceduresKopecks, stage.costKopecks, "Procedure total kopecks must equal stage cost");
		assert.equal(kopecksToRubles(stage.costKopecks), stage.costRub, "Kopecks to Rub conversion must be exact");
	});

	it("Statutory Informed Consent generators fulfill Federal Law 323-FZ Article 20 and Order 1051n", () => {
		const payload = generateStatutoryConsent1051nPayload({
			consentType: "therapy",
			patient: {
				fullName: "Иванов Пётр Сергеевич",
				birthDate: "12.05.1988",
			},
			doctor: {
				fullName: "Смирнова Анна Игоревна",
				specialty: "Врач-стоматолог-терапевт",
			},
		});

		assert.equal(payload.consentTitle.includes("ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ"), true);
		assert.equal(payload.confirmedVoluntary, true);
		assert.equal(payload.questionsAnswered, true);
		assert.ok(payload.explainedRisks.length >= 3, "Must list at least 3 clinical risks");
		assert.ok(payload.alternatives.length >= 1, "Must list clinical alternatives");

		const renderedText = generateInformedConsent1051nText({
			patientFullName: "Иванов Пётр Сергеевич",
			patientBirthDate: "12.05.1988",
			doctorFullName: "Смирнова Анна Игоревна",
			toothNumbers: "16",
			diagnosisIcd: "K02.1",
			consentDate: "01.12.2026",
		});

		assert.equal(renderedText.includes("статьей 20 Федерального закона"), true);
		assert.equal(renderedText.includes("323-ФЗ"), true);
		assert.equal(renderedText.includes("1051н"), true);
		assert.equal(renderedText.includes("Иванов Пётр Сергеевич"), true);
		assert.equal(renderedText.includes("K02.1"), true);
	});
});
