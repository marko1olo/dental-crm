import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolvePatientActiveTreatmentPlan } from "../../../store/telephonyClinical";
import { TelephonyDrawerTreatmentPlan } from "../drawerModules/activeCallPanel/TelephonyDrawerTreatmentPlan";
import { TelephonyDrawerLeadAndPatientCreate } from "../drawerModules/activeCallPanel/TelephonyDrawerLeadAndPatientCreate";
import type { TreatmentPlanItem, TreatmentPlanScenario } from "@dental/shared";

describe("Telephony Treatment Plan Resolution & Fast Intake (Mandates 8b, 8e, 8n)", () => {
	it("3. Existing Patient: Instant Active Treatment Plan Resolution & Progress Bar", () => {
		const patientId = "pat-202";
		const mockScenarios: Partial<TreatmentPlanScenario>[] = [
			{
				id: "scen-1",
				organizationId: "org-1",
				patientId,
				title: "Комплексная имплантация и протезирование",
				totalRub: 125000,
				durationMonths: 4,
				visitCount: 6,
				includedServiceIds: ["srv-1", "srv-2"],
			},
		];

		const mockItems: Partial<TreatmentPlanItem>[] = [
			{
				id: "item-1",
				organizationId: "org-1",
				patientId,
				serviceId: "srv-1",
				snapshotServiceName: "Установка имплантата Dentium SuperLine (зуб 36)",
				quantity: 1,
				unitPriceRub: 45000,
				discountRub: 0,
				status: "completed",
			},
			{
				id: "item-2",
				organizationId: "org-1",
				patientId,
				serviceId: "srv-2",
				snapshotServiceName: "Формирователь десны и металлокерамическая коронка (зуб 36)",
				quantity: 1,
				unitPriceRub: 80000,
				discountRub: 0,
				status: "in_progress",
			},
		];

		const planSummary = resolvePatientActiveTreatmentPlan(
			patientId,
			mockItems as TreatmentPlanItem[],
			mockScenarios as TreatmentPlanScenario[],
		);

		assert.equal(planSummary.hasActivePlan, true, "Must detect active treatment plan");
		assert.equal(planSummary.planTitle, "Комплексная имплантация и протезирование");
		assert.equal(planSummary.totalCostRub, 125000);
		assert.equal(planSummary.itemsCount, 2);
		assert.equal(planSummary.completedCount, 1);
		assert.equal(planSummary.pendingCount, 1);
		assert.equal(planSummary.progressPercent, 50);

		const planHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerTreatmentPlan, {
				activeTreatmentPlan: planSummary,
			}),
		);
		assert.ok(planHtml.includes('data-testid="telephony-drawer-active-plan-card"'));
		assert.ok(planHtml.includes("Комплексная имплантация и протезирование"));
	});

	it("4. New Patient: Fast Intake Controls Render Without Bureaucratic Red Tape", () => {
		const html = renderToStaticMarkup(
			React.createElement(TelephonyDrawerLeadAndPatientCreate, {
				currentCall: {
					callId: "call-1",
					phone: "+79991234567",
					direction: "inbound",
					status: "ringing",
					startedAt: new Date().toISOString(),
				} as Parameters<typeof TelephonyDrawerLeadAndPatientCreate>[0]["currentCall"],
				isKnownPatient: false,
				callAttribution: null,
				isCapturingLead: false,
				onCaptureLead: () => {},
				newPatientNameInput: "",
				onNewPatientNameChange: () => {},
				isCreatingPatient: false,
				onQuickCreatePatient: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="drawer-quick-create-patient-btn"'));
		assert.ok(html.includes('data-testid="drawer-new-patient-name-input"'));
		assert.ok(html.includes("+ Создать карту пациента"));
	});

	it("5. Empty State / No Plan Safe Handling", () => {
		const emptySummary = resolvePatientActiveTreatmentPlan("unknown-patient-999", [], []);
		assert.equal(emptySummary.hasActivePlan, false);
		assert.equal(emptySummary.totalCostRub, 0);
		assert.equal(emptySummary.formattedTotalCost, "0 ₽");
		assert.equal(emptySummary.itemsCount, 0);
		assert.equal(emptySummary.nextService, null);
	});
});
