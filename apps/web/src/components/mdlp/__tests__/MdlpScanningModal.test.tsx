import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MdlpScanningModal } from "../MdlpScanningModal.js";

describe("MdlpScanningModal — Calm Back-Office Medication Marking (ROT-061 Wave 2)", () => {
	it("returns empty markup when isOpen is false", () => {
		const html = renderToStaticMarkup(
			createElement(MdlpScanningModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.strictEqual(html, "");
	});

	it("renders calm back-office modal with zero disabled buttons, zero fake presets, and zero chairside theater", () => {
		const html = renderToStaticMarkup(
			createElement(MdlpScanningModal, {
				isOpen: true,
				onClose: () => {},
				initialMode: "warehouse_acceptance",
			}),
		);

		assert.ok(html.includes("Маркировка препаратов"));
		assert.ok(html.includes('data-testid="mdlp-tab-acceptance"'));
		assert.ok(html.includes('data-testid="mdlp-tab-disposal"'));
		assert.ok(html.includes('data-testid="mdlp-tab-disposal-444"'));
		assert.ok(html.includes('data-testid="mdlp-confirm-disposal-primary-cta"'));
		assert.ok(html.includes("Вывести из оборота"));
		assert.ok(html.includes("Загрузить со склада"));

		// Zero fake presets, brands, or removed chairside theater
		assert.strictEqual(html.includes("УПД-2026-0891"), false);
		assert.strictEqual(html.includes("АКТ-СПИСАНИЕ-0042"), false);
		assert.strictEqual(html.includes("00000000123456"), false);
		assert.strictEqual(html.includes("Списать 10 карпул за смену"), false);
		assert.strictEqual(html.includes("Аварийная выдача"), false);
		assert.strictEqual(html.includes("Dentium"), false);
		assert.strictEqual(html.includes("Osstem"), false);
		assert.strictEqual(html.includes("Акт списания"), false);
		assert.strictEqual(/\sdisabled(?==|[\s>])/.test(html), false);
	});
});
