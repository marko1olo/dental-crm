import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import type { ServiceCatalogItem } from "@dental/shared";
import { AppLogicProvider } from "../../../../contexts/AppLogicContext";
import { EmkServicesSection } from "../EmkServicesSection";

function makeServiceItem(overrides: Partial<ServiceCatalogItem> & { code: string; title: string; basePriceRub: number }): ServiceCatalogItem {
	return {
		id: `svc-${overrides.code}`,
		category: "therapy",
		durationMinutes: 30,
		active: true,
		...overrides,
	};
}

function renderCarieChip(catalog: ServiceCatalogItem[], isDemoMode?: boolean): string {
	const html = renderToStaticMarkup(
		React.createElement(
			AppLogicProvider,
			{
				value: {
					dashboard: {
						serviceCatalog: catalog,
					},
				} as never,
			},
			React.createElement(EmkServicesSection, {
				visitNoteForm: { treatmentPlan: "" },
				updateVisitNoteField: () => {},
				...(isDemoMode !== undefined ? { isDemoMode } : {}),
			}),
		),
	);
	const marker = 'data-testid="fast-price-chip-srv-caries"';
	const idx = html.indexOf(marker);
	if (idx < 0) {
		const fallbackMatch = html.match(/<button[^>]*data-testid="fast-price-chip-[^"]*"[^>]*>[\s\S]*?Кариес \(пломба\)[\s\S]*?<\/button>/);
		return fallbackMatch?.[0] ?? "";
	}
	const start = html.lastIndexOf("<button", idx);
	const end = html.indexOf("</button>", idx);
	return html.slice(start, end + "</button>".length);
}

describe("EmkServicesSection srv-caries 804n matching", () => {
	it("does NOT match A16.07.002.001 (cement filling) for srv-caries and hides fallback price in prod", () => {
		const catalog = [
			makeServiceItem({
				id: "cement-001",
				code: "A16.07.002.001",
				title: "Пломба цементная",
				basePriceRub: 900,
			}),
		];
		const prodChip = renderCarieChip(catalog, false);
		assert.ok(prodChip.includes("Кариес (пломба)"), `Missing caries chip: ${prodChip}`);
		assert.equal(prodChip.includes("900"), false, `srv-caries must NOT match A16.07.002.001: ${prodChip}`);
		assert.equal(prodChip.replace(/\u00a0/g, " ").includes("4 500 ₽"), false, `Prod must not leak 4 500 ₽ fallback: ${prodChip}`);
		assert.ok(prodChip.includes('aria-label="Цена не задана"'), `Expected unpriced dash aria-label: ${prodChip}`);
		assert.ok(prodChip.includes(">—<"), `Expected '—' placeholder in prod: ${prodChip}`);

		const demoChip = renderCarieChip(catalog, true);
		assert.equal(demoChip.includes("900"), false, `Demo srv-caries must NOT match A16.07.002.001: ${demoChip}`);
		assert.ok(demoChip.replace(/\u00a0/g, " ").includes("4 500 ₽"), `Expected demo fallback 4 500 ₽: ${demoChip}`);
	});

	it("matches A16.07.002.010 and skips A16.07.002.001 when both exist", () => {
		const chipHtml = renderCarieChip([
			makeServiceItem({
				id: "cement-001",
				code: "A16.07.002.001",
				title: "Пломба цементная",
				basePriceRub: 900,
			}),
			makeServiceItem({
				id: "photo-010",
				code: "A16.07.002.010",
				title: "Восстановление зуба пломбой I, V, VI класс",
				basePriceRub: 5200,
			}),
		]);
		assert.ok(chipHtml.includes('data-testid="fast-price-chip-photo-010"'), `Expected photo-010 chip: ${chipHtml}`);
		assert.ok(chipHtml.replace(/\u00a0/g, " ").includes("5 200 ₽"), `Expected 5 200 ₽: ${chipHtml}`);
		assert.equal(chipHtml.includes("900"), false);
	});

	it("matches A16.07.002.011 and skips inactive A16.07.002.010", () => {
		const chipHtml = renderCarieChip([
			makeServiceItem({
				id: "photo-010-inactive",
				code: "A16.07.002.010",
				title: "Отключённая пломба",
				basePriceRub: 3100,
				active: false,
			}),
			makeServiceItem({
				id: "photo-011",
				code: "A16.07.002.011",
				title: "Восстановление зуба пломбой II, III класс",
				basePriceRub: 6100,
			}),
		]);
		assert.ok(chipHtml.includes('data-testid="fast-price-chip-photo-011"'), `Expected photo-011 chip: ${chipHtml}`);
		assert.ok(chipHtml.replace(/\u00a0/g, " ").includes("6 100 ₽"), `Expected 6 100 ₽: ${chipHtml}`);
		assert.equal(chipHtml.includes("3 100"), false);
	});

	it("matches exact A16.07.002 when present", () => {
		const chipHtml = renderCarieChip([
			makeServiceItem({
				id: "exact-002",
				code: "A16.07.002",
				title: "Лечение кариеса прямое",
				basePriceRub: 4800,
			}),
		]);
		assert.ok(chipHtml.includes('data-testid="fast-price-chip-exact-002"'), `Expected exact-002 chip: ${chipHtml}`);
		assert.ok(chipHtml.replace(/\u00a0/g, " ").includes("4 800 ₽"), `Expected 4 800 ₽: ${chipHtml}`);
	});
});
