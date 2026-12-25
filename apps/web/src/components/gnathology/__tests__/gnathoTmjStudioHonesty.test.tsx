import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GnathoTmjStudioModal } from "../GnathoTmjStudioModal";
import { setRuntimeDemoMode } from "../../../utils/demoModeModules/predicates";

describe("GnathoTmjStudioModal honesty & accessibility (08Y-3)", () => {
	it("renders calm defaults with zero fabricated pain score, splint selection, lab order, tooth 26, or phantom patient label", () => {
		const html = renderToStaticMarkup(
			React.createElement(GnathoTmjStudioModal, {
				isOpen: true,
				onClose: () => undefined,
				patientId: "11111111-1111-4111-8111-111111111111",
				clinicMode: "small_clinic",
				staffRole: "head_doctor",
			}),
		);

		assert.ok(html.includes("Гнатология и сустав ВНЧС"));
		assert.ok(html.includes("Сейчас: 0 из 10"), "Default pain score must be physiological norm 0, not fabricated 3");
		assert.ok(html.includes("Добавить контакт"));
		assert.equal(html.includes("+ Контакт"), false);
		assert.equal(html.includes("Пациент · Сустав"), false, "Must not render phantom 'Пациент' fallback when name is omitted");
		assert.equal(html.includes("Зуб 26"), false, "Must not preselect hardcoded tooth 26 in visible select value");
		assert.equal(html.includes('aria-pressed="true"'), false, "No splint or noise toggle should be preselected on a fresh form");
		assert.equal(html.includes("✓"), false, "Must use vector Check icon instead of raw Unicode checkmark");
		assert.equal(html.includes("#0d9488"), false, "SVG chart must use CSS token var(--primary) instead of hardcoded hex");
	});

	it("renders remove-contact button without Tailwind !important overrides", () => {
		setRuntimeDemoMode(true);
		try {
			const html = renderToStaticMarkup(
				React.createElement(GnathoTmjStudioModal, {
					isOpen: true,
					onClose: () => undefined,
					patientId: "demo-patient",
					clinicMode: "small_clinic",
					staffRole: "head_doctor",
				}),
			);
			const btnMatch = /<button[^>]*aria-label="Удалить контакт зуба 16"[^>]*>/.exec(html);
			assert.ok(btnMatch, "Expected remove-contact button in demo mode");
			const btnTag = btnMatch[0];
			assert.equal(btnTag.includes("!h-7"), false);
			assert.equal(btnTag.includes("!min-h-0"), false);
			assert.equal(btnTag.includes("!px-1.5"), false);
			assert.ok(btnTag.includes("max-md:min-h-[44px]"));
			assert.ok(btnTag.includes("max-md:min-w-[44px]"));
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
