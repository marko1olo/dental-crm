import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DESKTOP_DOWNLOAD_OPTIONS,
	DOWNLOAD_FAQ_ITEMS,
} from "../data/downloadConfig";
import {
	LEGAL_OPERATOR_CONFIG,
	type LegalOperatorConfig,
	hasPublishedLegalRequisites,
} from "../data/legalDocuments";
import { TARIFF_PLANS } from "../data/tariffsConfig";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";

describe("Batch546 Audit40-RO Website legal gate, .dentalbackup, and 08U copy", () => {
	it("1. hasPublishedLegalRequisites blocks checkout until every operator requisite is non-empty", () => {
		assert.equal(hasPublishedLegalRequisites(LEGAL_OPERATOR_CONFIG), false);

		const complete: LegalOperatorConfig = {
			fullName: "ООО Тест Клиника",
			inn: "7700000000",
			ogrn: "1027700000000",
			legalAddress: "123456, г. Тест, ул. Примерная, 1",
			privacyEmail: "privacy@example.test",
			rknRegistryNumber: "00-00-000000",
			publishedDate: "2027-01-02",
		};
		assert.equal(hasPublishedLegalRequisites(complete), true);

		for (const key of Object.keys(complete) as (keyof LegalOperatorConfig)[]) {
			assert.equal(
				hasPublishedLegalRequisites({ ...complete, [key]: "   " }),
				false,
				`Expected false when ${key} is whitespace`,
			);
			assert.equal(
				hasPublishedLegalRequisites({ ...complete, [key]: null }),
				false,
				`Expected false when ${key} is null`,
			);
		}

		const html = renderToStaticMarkup(
			React.createElement(SelfServiceCheckoutIsland, { initialTariff: "clinic_pro" }),
		);
		assert.ok(html.includes('data-testid="checkout-prelaunch-notice"'));
	});

	it("2. downloadConfig uses .dentalbackup instead of legacy .dente archive extension", () => {
		const setupOption = DESKTOP_DOWNLOAD_OPTIONS.find((o) => o.id === "setup");
		assert.ok(setupOption);
		const joinedHighlights = setupOption.highlights.join(" ");
		assert.ok(joinedHighlights.includes(".dentalbackup"));
		assert.equal(/\.dente\b/.test(joinedHighlights), false);

		const faqText = DOWNLOAD_FAQ_ITEMS.map((item) => `${item.q} ${item.a}`).join(" ");
		assert.ok(faqText.includes(".dentalbackup"));
		assert.equal(/\.dente\b/.test(faqText), false);
	});

	it("3. tariffsConfig aligns visible scale names with 08U while keeping chair limits intact", () => {
		const solo = TARIFF_PLANS.find((p) => p.code === "solo_1_3");
		assert.ok(solo);
		assert.equal(solo.name, "Личная практика");
		assert.equal(solo.minChairs, 1);
		assert.equal(solo.maxChairs, 3);

		const net = TARIFF_PLANS.find((p) => p.code === "network_enterprise");
		assert.ok(net);
		assert.equal(net.name, "Клиника или сеть");
	});
});
