/**
 * batch372ConsentCityYoAndPlanUi6G.test.tsx
 *
 * 6G behavioral & SSR tests for Batch372 (apps/web):
 * 1. consentCatalogData.extractCityFromAddress delegates to @dental/shared while preserving "г. "
 *    prefix for cities, rejecting postal/street/placeholder strings, and avoiding "г. пгт ...".
 * 2. intraoralFrontal & intraoralOcclusalSlots use proper Russian ё spelling ("режущих краёв").
 * 3. StudioApprovalErrorBanner uses semantic --bad-bg/--bad-line/--bad-fg tokens (no raw red-500).
 * 4. TreatmentPlansTab renders portal-backed DenteDropdownMenu trigger (`btn-plan-more-actions`,
 *    aria-haspopup="menu") and buildPlanOptionsMenuItems covers mobile/tablet/desktop tiers cleanly.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractCityFromAddress } from "../components/consents/consentCatalogData.js";
import {
	buildPlanOptionsMenuItems,
	TreatmentPlansTab,
} from "../components/patients/tabs/TreatmentPlansTab.js";
import { intraoral_frontal_disclusion } from "../components/photography/presets/intraoralFrontal.js";
import { intraoral_overjet } from "../components/photography/presets/intraoralOcclusalSlots.js";
import { StudioApprovalErrorBanner } from "../components/treatment-plans/TreatmentPlanStudioModal.js";

describe("Batch372 — Web Consent City SSOT, Photo yo, Studio Error Token, Portal Plan Options (6G)", () => {
	it("1. consentCatalogData.extractCityFromAddress delegates to @dental/shared and preserves 'г. ' prefix", () => {
		assert.equal(extractCityFromAddress("420015, г. Казань, ул. Баумана, д. 10"), "г. Казань");
		assert.equal(extractCityFromAddress("Самара, ул. Ленина, 1"), "г. Самара");
		assert.equal(extractCityFromAddress("443001, Самара, ул. Ленина, 1"), "г. Самара");
		assert.equal(extractCityFromAddress("Москва"), "г. Москва");
		assert.equal(extractCityFromAddress("пгт Красный Яр, ул. Ленина, 1"), "пгт Красный Яр");
		assert.equal(extractCityFromAddress("с. Покровка, ул. Мира, 2"), "с. Покровка");
		assert.equal(extractCityFromAddress("ул. Ленина, д. 10"), "");
		assert.equal(extractCityFromAddress("443001, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("[Заполнить]"), "");
		assert.equal(extractCityFromAddress("Самарская область, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress(""), "");
		assert.equal(extractCityFromAddress(null), "");
		assert.equal(extractCityFromAddress(undefined), "");
	});

	it("2. intraoralFrontal & intraoralOcclusalSlots use proper Russian ё spelling ('режущих краёв')", () => {
		assert.ok(intraoral_frontal_disclusion.descriptionRu.includes("режущих краёв"));
		assert.equal(intraoral_frontal_disclusion.descriptionRu.includes("режущих краев"), false);
		assert.ok(
			intraoral_frontal_disclusion.clinicalCheckpointsRu.some((c) => c.includes("режущих краёв")),
		);
		assert.equal(
			intraoral_frontal_disclusion.clinicalCheckpointsRu.some((c) => c.includes("режущих краев")),
			false,
		);
		assert.ok(intraoral_overjet.descriptionRu.includes("режущих краёв"));
		assert.equal(intraoral_overjet.descriptionRu.includes("режущих краев"), false);
	});

	it("3. StudioApprovalErrorBanner uses semantic --bad-bg/--bad-line/--bad-fg tokens and text-current icon", () => {
		const html = renderToStaticMarkup(
			React.createElement(StudioApprovalErrorBanner, { message: "Не удалось сохранить план" }),
		);
		assert.ok(html.includes('role="alert"'));
		assert.ok(html.includes("bg-[var(--bad-bg)]"));
		assert.ok(html.includes("border-[var(--bad-line)]"));
		assert.ok(html.includes("text-[var(--bad-fg)]"));
		assert.ok(html.includes("text-current"));
		assert.ok(html.includes("shrink-0"));
		assert.equal(html.includes("red-500"), false);
		assert.equal(html.includes("red-600"), false);
		assert.equal(html.includes("red-400"), false);
		assert.ok(html.includes("Не удалось сохранить план"));
	});

	it("4. buildPlanOptionsMenuItems covers mobile/tablet/desktop tiers without duplicates and fires callbacks", () => {
		const calls: string[] = [];
		const base = {
			effectiveItemsCount: 3,
			isProceduresListExpanded: false,
			doctorDiscountPercent: 10,
			hasSendToCheckout: true,
			copiedFeedback: false,
			onToggleProceduresList: () => { calls.push("toggle"); },
			onOpenDiscounts: () => { calls.push("discount"); },
			onPrintPlan: (isDraft: boolean) => { calls.push(isDraft ? "draft" : "estimate"); },
			onSendToCheckout: () => { calls.push("checkout"); },
			onOpenActPrint: () => { calls.push("act"); },
			onCopySummary: () => { calls.push("copy"); },
		};

		const mobile = buildPlanOptionsMenuItems({ ...base, viewportTier: "mobile" });
		assert.deepEqual(
			mobile.map((i) => i.id),
			["toggle-procedures", "discount", "print-estimate", "checkout", "print-draft", "print-act", "copy-summary"],
		);
		assert.equal(mobile[0]?.label, "Позиции (3)");
		assert.equal(mobile[1]?.label, "Скидка 10%");
		for (const item of mobile) item.onSelect();
		assert.deepEqual(calls, ["toggle", "discount", "estimate", "checkout", "draft", "act", "copy"]);

		const mobileNoCheckout = buildPlanOptionsMenuItems({
			...base,
			viewportTier: "mobile",
			isProceduresListExpanded: true,
			doctorDiscountPercent: 0,
			hasSendToCheckout: false,
			copiedFeedback: true,
		});
		assert.equal(mobileNoCheckout.some((i) => i.id === "checkout"), false);
		assert.equal(mobileNoCheckout[0]?.label, "Скрыть позиции (3)");
		assert.equal(mobileNoCheckout[1]?.label, "Скидка врача");
		assert.equal(mobileNoCheckout.at(-1)?.label, "Скопировано!");

		const tablet = buildPlanOptionsMenuItems({ ...base, viewportTier: "tablet" });
		assert.deepEqual(tablet.map((i) => i.id), ["print-draft", "print-act", "copy-summary"]);

		const desktop = buildPlanOptionsMenuItems({ ...base, viewportTier: "desktop" });
		assert.deepEqual(desktop.map((i) => i.id), ["print-act", "copy-summary"]);

		const html = renderToStaticMarkup(
			React.createElement(TreatmentPlansTab, {
				tiers: [
					{ id: "economy", title: "Эконом", tagline: "База", totalRub: 10000, warrantyYears: 1, accentClass: "", badgeText: "База" },
					{ id: "optimum", title: "Оптимум", tagline: "Стандарт", totalRub: 20000, warrantyYears: 3, isRecommended: true, accentClass: "", badgeText: "Стандарт" },
				],
				onSendToCheckout: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="btn-plan-more-actions"'));
		assert.ok(html.includes('aria-haspopup="menu"'));
		assert.ok(html.includes("Опции плана"));
		assert.equal(html.includes("absolute right-0 top-full"), false, "Legacy non-portal dropdown must be gone");
	});
});
