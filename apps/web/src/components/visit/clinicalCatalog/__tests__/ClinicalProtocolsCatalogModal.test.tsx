import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { ClinicalProtocolsCatalogModal } from "../ClinicalProtocolsCatalogModal.js";
import {
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
	loadClinicalProtocolsData,
} from "../clinicalProtocolsCatalog.js";

before(async () => {
	await loadClinicalProtocolsData();
});

describe("ClinicalProtocolsCatalogModal - SSR & markup integrity", () => {
	it("renders null when isOpen is false", () => {
		const html = renderToString(
			<ClinicalProtocolsCatalogModal
				isOpen={false}
				onClose={() => {}}
				onApplyPatch={() => {}}
			/>,
		);
		assert.equal(html, "");
	});

	it("renders full catalog modal with dynamic protocol badge and categories when isOpen is true", () => {
		const html = renderToString(
			<ClinicalProtocolsCatalogModal
				isOpen={true}
				onClose={() => {}}
				onApplyPatch={() => {}}
				activeTooth={16}
			/>,
		);
		const expectedBadge = formatClinicalProtocolsLabel(getClinicalProtocolsCount());

		// Must render the modal container
		assert.ok(html.includes("clinical-protocols-catalog-modal"));
		assert.ok(html.includes("Каталог клинических протоколов"));
		assert.ok(html.includes(expectedBadge), `Expected dynamic badge '${expectedBadge}'`);
		assert.ok(html.includes("Зуб 16"));

		// Must render specialty category tabs
		assert.ok(html.includes("Терапия"));
		assert.ok(html.includes("Хирургия"));
		assert.ok(html.includes("Ортопедия"));
		assert.ok(html.includes("Детство"));

		// Must have 0 cartoon emojis (Mandate 8d)
		assert.ok(!html.includes("🎉"));
		assert.ok(!html.includes("🚀"));
		assert.ok(!html.includes("🦷"));
		assert.ok(!html.includes("💡"));

		// Must have no 043/у text (Mandate 8y)
		assert.ok(!html.includes("043/у"));
		assert.ok(!html.includes("043у"));
	});
});
