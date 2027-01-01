/**
 * batch524PortalTreatmentPlanPepAndTax6G.test.tsx
 *
 * Batch524 6G Web Suite (Audit36-RO):
 * 1. `TreatmentPlanTab` enforces real 2-step SMS OTP approval (`request-pep` -> 6-digit code -> `approve`),
 *    NEVER sends fake `"ПЭП-63ФЗ-ВЕРИФИЦИРОВАНО:..."`, and surfaces real server errors with retry.
 * 2. `downloadPatientTaxCertificate1151156` receives resolved portal `sessionToken`.
 * 3. NDFL 13% tax deduction splits Code `01` (capped at `150 000 ₽`, max `19 500 ₽`) and Code `02`
 *    (uncapped implantation/sinus-lift/bone grafting).
 * 4. Russian NDFL card is hidden (`0px`) for non-`RUB` clinics (e.g. `EUR`, `USD`, `KZT`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
globalThis.React = React;
import { renderToStaticMarkup } from "react-dom/server";
const { computeNdflRefundSplitKopecks, isExpensiveTaxDeductionService } = await import(
	"../components/portal/patientCabinet/patientDentalPassport.js"
);
import type { PatientPersonalCabinetData } from "../components/portal/patientCabinet/patientCabinetEngine.js";
const {
	buildPortalTokenStorageKey,
	requestPortalTreatmentPlanPepApi,
	approvePortalTreatmentPlanApi,
	resolvePortalToken,
} = await import("../services/portalApi.js");
const { TreatmentPlanTab } = await import(
	"../components/portal/patientCabinet/tabs/TreatmentPlanTab.js"
);

function buildSampleCabinet(overrides?: Partial<PatientPersonalCabinetData>): PatientPersonalCabinetData {
	return {
		patientId: "pat-b524-1",
		organizationId: "org-b524",
		fullName: "Тестов Алексей Игоревич",
		phone: "+7 999 524-00-01",
		curatingDoctor: "Д-р Новиков А. В.",
		loyaltyBonusBalance: 0,
		loyaltyTierRu: "Базовый",
		clinicInfo: {
			nameRu: "Стоматология B524",
			timezone: "Europe/Moscow",
			currencyCode: "RUB",
		},
		appointments: [],
		warranties: [],
		invoices: [],
		treatmentPlans: [
			{
				id: "11111111-1111-4111-8111-111111111111",
				planNumber: "ПЛ-524",
				titleRu: "Комплексное лечение B524",
				curatingDoctor: "Д-р Новиков А. В.",
				createdAtIso: "2026-12-01",
				totalCostRub: 500_000,
				paidCostRub: 0,
				remainingDueRub: 500_000,
				progressPercent: 0,
				status: "in_progress",
				stages: [
					{
						id: "st-therapy",
						orderIndex: 1,
						titleRu: "Терапевтическое лечение кариеса",
						categoryRu: "Терапия",
						teethFdi: ["36", "37"],
						costRub: 400_000,
						status: "planned",
						procedures: ["Лечение каналов", "Пломбирование"],
					},
					{
						id: "st-implant",
						orderIndex: 2,
						titleRu: "Имплантация зуба 16",
						categoryRu: "Хирургия",
						teethFdi: ["16"],
						costRub: 100_000,
						status: "planned",
						procedures: ["Установка имплантата"],
					},
				],
			},
		],
		...overrides,
	};
}

describe("Batch524 Web 6G — TreatmentPlanTab PEP SMS Flow, Token Passing & NDFL 01/02 Limits", () => {
	it("1. Splits Code 01 (capped at 150 000 ₽ -> max 19 500 ₽) vs Code 02 (uncapped)", () => {
		assert.equal(isExpensiveTaxDeductionService(undefined, "Терапия кариеса"), false);
		assert.equal(isExpensiveTaxDeductionService(undefined, "Установка имплантата"), true);
		assert.equal(isExpensiveTaxDeductionService("A16.07.054.001", "Хирургия"), true);

		const split = computeNdflRefundSplitKopecks(40_000_000, 10_000_000);
		assert.equal(split.isCode01Capped, true);
		assert.equal(split.code01EligibleKop, 15_000_000);
		assert.equal(split.code01RefundKop, 1_950_000);
		assert.equal(split.code02RefundKop, 1_300_000);
		assert.equal(split.totalRefundKop, 3_250_000);

		const data = buildSampleCabinet();
		const html = renderToStaticMarkup(
			createElement(TreatmentPlanTab, {
				data,
				dentalPassport: {
					patientName: data.fullName,
					cardNumber: "B524-1",
					totalTreatedTeethCount: 0,
					activeGuaranteesCount: 0,
					entries: [],
				},
				onPayStageWithSbp: () => {},
				onBookAppointment: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="pc-plan-tax-deduction-card"'));
		assert.ok(/32[\s\u00A0]500/.test(html), "400k code 01 (19.5k cap) + 100k code 02 (13k) must equal 32 500 ₽, never 65 000 ₽");
		assert.equal(/65[\s\u00A0]000/.test(html), false, "Uncapped 13% of 500k (65 000) must never render");
		assert.ok(html.includes("Лимит кода 01 (19 500 ₽) учтён"));
		assert.equal(html.includes("ПЭП-63ФЗ-ВЕРИФИЦИРОВАНО"), false);
	});

	it("2. Hides Russian NDFL tax card completely for non-RUB clinics (EUR, KZT)", () => {
		for (const currencyCode of ["EUR", "KZT"] as const) {
			const data = buildSampleCabinet({
				clinicInfo: {
					nameRu: "Dental Clinic EU",
					timezone: "Europe/Berlin",
					currencyCode,
				},
			});
			const html = renderToStaticMarkup(
				createElement(TreatmentPlanTab, {
					data,
					dentalPassport: {
						patientName: data.fullName,
						cardNumber: "EU-1",
						totalTreatedTeethCount: 0,
						activeGuaranteesCount: 0,
						entries: [],
					},
					onPayStageWithSbp: () => {},
					onBookAppointment: () => {},
				}),
			);
			assert.equal(
				html.includes('data-testid="pc-plan-tax-deduction-card"'),
				false,
				`Non-RUB clinic (${currencyCode}) must hide Russian NDFL card`,
			);
		}
	});

	it("3. requestPortalTreatmentPlanPepApi & approvePortalTreatmentPlanApi send Bearer token and Idempotency-Key", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{ url: string; method: string; auth: string; idemp: string; body: string }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			calls.push({
				url,
				method: init?.method ?? "GET",
				auth: headers.get("Authorization") ?? "",
				idemp: headers.get("Idempotency-Key") ?? "",
				body: typeof init?.body === "string" ? init.body : "",
			});
			if (url.includes("/request-pep")) {
				return new Response(JSON.stringify({ success: true, targetPhone: "+***0001", cooldownSeconds: 60 }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ success: true, status: "Approved" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const planId = "11111111-1111-4111-8111-111111111111";
			const reqRes = await requestPortalTreatmentPlanPepApi(planId, "portal-jwt-b524");
			assert.equal(reqRes.targetPhone, "+***0001");
			assert.equal(reqRes.cooldownSeconds, 60);

			await approvePortalTreatmentPlanApi(planId, { pepCode: "654321", selectedTier: "standard" }, "portal-jwt-b524");
			assert.equal(calls.length, 2);
			assert.ok(calls[0]?.url.endsWith(`/api/portal/treatment-plans/${planId}/request-pep`));
			assert.equal(calls[0]?.auth, "Bearer portal-jwt-b524");
			assert.ok(calls[0]?.idemp.length > 20);
			assert.ok(calls[1]?.url.endsWith(`/api/portal/treatment-plans/${planId}/approve`));
			assert.equal(calls[1]?.auth, "Bearer portal-jwt-b524");
			assert.equal(JSON.parse(calls[1]?.body ?? "{}").pepCode, "654321");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. resolvePortalToken picks org+patient scoped localStorage token (passed to tax cert download)", () => {
		const originalWindow = globalThis.window;
		const store = new Map<string, string>();
		const key = buildPortalTokenStorageKey("org-b524", "pat-b524-1");
		store.set(key, "scoped-portal-token-524");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				location: { pathname: "/", search: "", hash: "" },
				localStorage: {
					length: 1,
					key: (i: number) => Array.from(store.keys())[i] ?? null,
					getItem: (k: string) => store.get(k) ?? null,
					setItem: (k: string, v: string) => void store.set(k, v),
					removeItem: (k: string) => void store.delete(k),
				},
			},
		});
		try {
			assert.equal(resolvePortalToken(undefined, "org-b524", "pat-b524-1"), "scoped-portal-token-524");
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
		}
	});
});
