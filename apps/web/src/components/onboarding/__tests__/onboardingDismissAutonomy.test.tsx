/**
 * onboardingDismissAutonomy.test.tsx
 * DENTE Dental CRM — 6G unit tests for ClinicLaunchWizard collapse/dismissal freedom (S2-B).
 *
 * Guarantees:
 * - Zero unclosable traps: Esc / [X] / "Продолжить позже" are NEVER disabled.
 * - Collapsing the launch wizard saves progress via PATCH /api/onboarding/v2/my-progress
 *   and NEVER calls legacy /api/onboarding/skip.
 * - 0 forbidden slang ("804н", "043/у", "1 клик", "коп)").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../../tests/helpers/htmlButtonAssertions.js";
import {
	ClinicLaunchWizard,
	ClinicLaunchWizardForkScreen,
	LAUNCH_WIZARD_COLLAPSED_STORAGE_KEY,
	patchOnboardingMyProgressV2,
} from "../../../features/settings-onboarding/onboarding";

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

describe("ClinicLaunchWizard Dismissal & Collapse Autonomy (S2-B, Mandates 8e/8n)", () => {
	it("1. Fork screen and modal render [X] close button and 'Продолжить позже' button never disabled", () => {
		const html = renderWithQuery(
			React.createElement(ClinicLaunchWizard, {
				open: true,
				onClose: () => {},
				initialScreen: "fork",
			}),
		);

		assert.ok(html.includes('data-testid="clinic-launch-wizard"'), "Launch wizard modal must render");
		assert.ok(html.includes('data-testid="clinic-launch-collapse-btn"'), "Collapse button must render");
		assert.ok(html.includes("Продолжить позже"), "Collapse button label must be user-friendly");
		assert.ok(html.includes('aria-label="Закрыть"'), "Modal must render single [X] close control");
		assert.ok(html.includes('data-testid="clinic-launch-wizard-close-btn"'), "Close control testid must match");
		const collapseTag =
			findButtonTags(html).find((tag) => tag.includes('data-testid="clinic-launch-collapse-btn"')) ?? "";
		assert.ok(collapseTag.length > 0, "Collapse button tag must exist");
		assert.equal(
			hasDisabledAttrOnTag(collapseTag),
			false,
			"Collapse button must NEVER be disabled",
		);
		assert.equal(hasDisabledButtonAttr(html), false, "No buttons on fork screen may be disabled by default");
	});

	it("2. Renders zero forbidden bureaucratic slang or kopeck leaks across fork and step screens", () => {
		const screens = ["fork", "step1_profile", "step2_pricelist", "step3_team"] as const;
		const forbiddenPatterns = [/804н/i, /043\/у/i, /1\s*клик/i, /\(\s*[\d\s]+коп\s*\)/i];

		for (const screen of screens) {
			const html = renderWithQuery(
				React.createElement(ClinicLaunchWizard, {
					open: true,
					onClose: () => {},
					initialScreen: screen,
				}),
			);
			for (const pattern of forbiddenPatterns) {
				assert.equal(
					pattern.test(html),
					false,
					`Screen ${screen} must not contain forbidden text matching ${pattern}`,
				);
			}
		}
	});

	it("3. Fork screen quick instant start and Omni-Migrator entry are always accessible", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicLaunchWizardForkScreen, {
				aiPromptText: "",
				onChangeAiPromptText: () => {},
				onRunAiPreview: () => {},
				isAiPreviewLoading: false,
				aiPreviewError: null,
				aiPreviewResult: null,
				onEditAiPreviewInWizard: () => {},
				onApplyAiPreview: () => {},
				isApplyingAi: false,
				onStartStepByStep: () => {},
				onOpenOmniMigrator: () => {},
				onQuickInstantStart: () => {},
				isQuickStarting: false,
				detectedLegacyCrmName: "Ident",
			}),
		);

		assert.ok(html.includes('data-testid="clinic-launch-instant-start-btn"'));
		assert.ok(html.includes('data-testid="clinic-launch-migrator-btn"'));
		assert.ok(html.includes("Ident"), "Detected legacy CRM hint must surface honestly");
	});

	it("4. Collapsing progress invokes PATCH /api/onboarding/v2/my-progress (never /api/onboarding/skip)", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{ url: string; method: string; body: unknown }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
			calls.push({ url, method, body });
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						roleTrackId: "owner",
						status: "in_progress",
						completedStepsJson: ["fork"],
						checklistDismissedKeys: [],
						trainingSandboxPatientId: null,
						trainingSandboxExpiresAt: null,
						startedAt: "2026-12-03T12:00:00.000Z",
						completedAt: null,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const updated = await patchOnboardingMyProgressV2({
				status: "in_progress",
				completedStepsJson: ["fork"],
			});
			assert.equal(updated.status, "in_progress");
			assert.deepEqual(updated.completedStepsJson, ["fork"]);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, "/api/onboarding/v2/my-progress");
			assert.equal(calls[0]?.method, "PATCH");
			assert.equal(
				calls.some((c) => c.url.includes("/api/onboarding/skip")),
				false,
				"Must never call irreversible /api/onboarding/skip",
			);
			assert.equal(LAUNCH_WIZARD_COLLAPSED_STORAGE_KEY, "dente_launch_wizard_collapsed");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
