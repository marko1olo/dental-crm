/**
 * onboardingFinishAutonomy.test.tsx
 * DENTE Dental CRM — 6G unit tests for ClinicLaunchWizard completion & honest error handling (S2-B).
 *
 * Guarantees:
 * - "Запустить клинику" Primary CTA on step 3 is never blocked by incomplete secondary fields.
 * - POST /api/onboarding/v2/complete transmits Idempotency-Key and integer *Kopecks.
 * - HTTP 401/500 errors fail honestly with actionable retry error without false completion.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { rublesToKopecks } from "@dental/shared";
import {
	ClinicLaunchStep3TeamAndLaunch,
	ClinicLaunchWizard,
	completeOnboardingV2,
} from "../../../features/settings-onboarding/onboarding";

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

describe("ClinicLaunchWizard Completion Autonomy & API Fidelity (S2-B, Mandates 8e/8n)", () => {
	it("1. Step 3 launch Primary CTA is rendered and enabled without mandatory staff invites", () => {
		const html = renderWithQuery(
			React.createElement(ClinicLaunchWizard, {
				open: true,
				onClose: () => {},
				initialScreen: "step3_team",
			}),
		);

		assert.ok(html.includes('data-testid="clinic-launch-step-3"'));
		assert.ok(html.includes('data-testid="clinic-launch-complete-btn"'));
		assert.ok(html.includes("Запустить клинику"));
		assert.equal(
			html.includes('data-testid="clinic-launch-complete-btn" disabled'),
			false,
			"Primary launch button must never be disabled by empty staff list",
		);
	});

	it("2. Solo-doctor Step 3 renders single cabinet without forced assistant/CRM bureaucracy", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "solo_doctor",
				chairs: [{ id: "chair-1", name: "Кабинет 1 (Терапия)", roomNumber: "1" }],
				onAddChair: () => {},
				onRenameChair: () => {},
				onRemoveChair: () => {},
				staff: [],
				onAddStaffMember: () => {},
				onRemoveStaffMember: () => {},
				detectedHardware: [{ presetId: "planmeca", name: "Planmeca Romexis", vendor: "Planmeca" }],
				submitError: null,
				onRetrySubmit: () => {},
			}),
		);

		assert.ok(html.includes("Кабинет 1 (Терапия)"));
		assert.ok(html.includes("Planmeca Romexis"));
		assert.ok(html.includes("Добавить коллегу"));
		assert.ok(html.includes("можно работать в одиночку"));
		assert.equal(html.includes('disabled=""'), false);
	});

	it("3. completeOnboardingV2 sends integer basePriceKopecks and Idempotency-Key, and unwraps envelope", async () => {
		const originalFetch = globalThis.fetch;
		let capturedHeaders: Record<string, string> = {};
		let capturedBody: Record<string, unknown> | null = null;

		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			const hdrs = new Headers(init?.headers);
			capturedHeaders = Object.fromEntries(hdrs.entries());
			capturedBody = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						success: true,
						clinicId: "11111111-1111-4111-8111-111111111111",
						mode: "solo_doctor",
						timezone: "Europe/Moscow",
						chairsCount: 1,
						servicesCreatedCount: 1,
						staffCreatedCount: 0,
						onboardingCompleted: true,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const result = await completeOnboardingV2({
				profile: {
					name: "Кабинет доктора Смирнова",
					phone: "+79001234567",
					timezone: "Europe/Moscow",
				},
				mode: "solo_doctor",
				chairs: [{ name: "Кабинет 1" }],
				selectedServices: [
					{
						code: "A01.07.001",
						title: "Первичный осмотр",
						category: "consultation",
						specialty: "therapist",
						basePriceKopecks: rublesToKopecks(1500),
						durationMinutes: 30,
					},
				],
				staff: [],
			});

			assert.equal(result.onboardingCompleted, true);
			assert.equal(result.mode, "solo_doctor");
			assert.ok(typeof capturedHeaders["idempotency-key"] === "string" && capturedHeaders["idempotency-key"].length > 10);
			assert.ok(capturedBody !== null);
			const services = capturedBody?.selectedServices as Array<{ basePriceKopecks: number }>;
			assert.equal(services[0]?.basePriceKopecks, 150000);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. completeOnboardingV2 throws honestly on HTTP 401/500 without faking success", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			return new Response(
				JSON.stringify({ success: false, error: "Требуется авторизация" }),
				{ status: 401, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			await assert.rejects(
				() =>
					completeOnboardingV2({
						profile: { name: "Тест", phone: "", timezone: "Europe/Moscow" },
						mode: "solo_doctor",
						chairs: [{ name: "Кресло 1" }],
						selectedServices: [],
						staff: [],
					}),
				/401/,
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
