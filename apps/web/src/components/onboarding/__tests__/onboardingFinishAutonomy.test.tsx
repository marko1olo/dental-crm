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
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../../tests/helpers/htmlButtonAssertions.js";
import {
	ClinicLaunchStep3TeamAndLaunch,
	ClinicLaunchWizard,
	completeOnboardingV2,
} from "../../../features/settings-onboarding/onboarding";
import { HttpResponseError, isPlainRecord } from "../../../lib/apiResponseHandler";
import { SettingsApiError } from "../../../services/settingsApi";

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
		const completeTag =
			findButtonTags(html).find((tag) => tag.includes('data-testid="clinic-launch-complete-btn"')) ?? "";
		assert.ok(completeTag.length > 0, "Complete launch button tag must exist");
		assert.equal(
			hasDisabledAttrOnTag(completeTag),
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
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("3. completeOnboardingV2 sends integer basePriceKopecks and Idempotency-Key, and unwraps envelope", async () => {
		const originalFetch = globalThis.fetch;
		let capturedHeaders: Record<string, string> = {};
		let capturedBody: Record<string, unknown> | null = null;

		const mockFetch: typeof fetch = async (_input, init) => {
			const hdrs = new Headers(init?.headers);
			capturedHeaders = Object.fromEntries(hdrs.entries());
			if (typeof init?.body === "string") {
				const parsed: unknown = JSON.parse(init.body);
				capturedBody = isPlainRecord(parsed) ? parsed : null;
			} else {
				capturedBody = null;
			}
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
		};
		globalThis.fetch = mockFetch;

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
			const rawServices = capturedBody.selectedServices;
			assert.ok(Array.isArray(rawServices) && rawServices.length === 1);
			const firstService = rawServices[0];
			assert.ok(isPlainRecord(firstService));
			assert.equal(firstService.basePriceKopecks, 150000);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. completeOnboardingV2 throws honestly on HTTP 401/500 without faking success", async () => {
		const originalFetch = globalThis.fetch;
		const payload = {
			profile: { name: "Тест", phone: "", timezone: "Europe/Moscow" },
			mode: "solo_doctor" as const,
			chairs: [{ name: "Кресло 1" }],
			selectedServices: [],
			staff: [],
		};

		try {
			const unauthorizedFetch: typeof fetch = async () =>
				new Response(
					JSON.stringify({ success: false, error: "Требуется авторизация" }),
					{ status: 401, headers: { "Content-Type": "application/json" } },
				);
			globalThis.fetch = unauthorizedFetch;

			await assert.rejects(
				() => completeOnboardingV2(payload),
				(err: unknown) => {
					assert.ok(err instanceof SettingsApiError, "Expected SettingsApiError on HTTP 401");
					assert.ok(err instanceof HttpResponseError, "Expected HttpResponseError base class");
					assert.equal(err.status, 401);
					assert.equal(err.message, "Требуется авторизация");
					assert.equal(/\b(?:HTTP|401)\b/.test(err.message), false, "UI error text must stay human-readable Russian");
					return true;
				},
			);

			const serverErrorFetch: typeof fetch = async () =>
				new Response(
					JSON.stringify({ success: false, error: "Сервер временно недоступен" }),
					{ status: 500, headers: { "Content-Type": "application/json" } },
				);
			globalThis.fetch = serverErrorFetch;

			await assert.rejects(
				() => completeOnboardingV2(payload),
				(err: unknown) => {
					assert.ok(err instanceof SettingsApiError, "Expected SettingsApiError on HTTP 500");
					assert.equal(err.status, 500);
					assert.equal(err.message, "Сервер временно недоступен");
					return true;
				},
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
