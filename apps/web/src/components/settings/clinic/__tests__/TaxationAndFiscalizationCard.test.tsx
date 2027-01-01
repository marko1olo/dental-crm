/**
 * apps/web/src/components/settings/clinic/__tests__/TaxationAndFiscalizationCard.test.tsx
 *
 * Test suite for Clinic Taxation (СНО) & KKT Fiscalization Card.
 * Compliant with 54-FZ, FFD 1.2 (Tags 1055, 1057, 1222), Mandates 8b, 8d, 8e, 8s.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { denteQueryClient } from "../../../../lib/queryClient";
import {
	FFD12_TAG_1055_TAXATION_CODES,
	FFD12_TAG_1057_AGENT_CODES,
} from "@dental/shared";
import {
	BRANCH_OPTIONS,
	FISCAL_AGENT_OPTIONS,
	KKM_MODEL_OPTIONS,
	normalizeTaxationId,
	OFD_PROVIDER_OPTIONS,
	TAXATION_SYSTEMS,
} from "../taxationModules/TaxationCardTypes";
import { FiscalAgentSettings } from "../taxationModules/FiscalAgentSettings";
import { KktConnectionCard } from "../taxationModules/KktConnectionCard";
import { TaxSystemSelector } from "../taxationModules/TaxSystemSelector";
import { TaxationAndFiscalizationCard } from "../TaxationAndFiscalizationCard";

describe("TaxationAndFiscalizationCard — Statutory 54-FZ & FFD 1.2 Suite", () => {
	it("1. Statutory СНО regimes: exactly 4 canonical Russian dental tax systems", () => {
		assert.equal(TAXATION_SYSTEMS.length, 4);

		const ids = TAXATION_SYSTEMS.map((s) => s.id);
		assert.equal(ids.includes("usn_income"), true);
		assert.equal(ids.includes("usn_income_expense"), true);
		assert.equal(ids.includes("psn"), true);
		assert.equal(ids.includes("osn"), true);

		// Validate FFD 1.2 Tag 1055 values against statutory constants
		const usnIncome = TAXATION_SYSTEMS.find((s) => s.id === "usn_income");
		assert.equal(usnIncome?.ffdTagCode, FFD12_TAG_1055_TAXATION_CODES.usn_income);

		const psn = TAXATION_SYSTEMS.find((s) => s.id === "psn");
		assert.equal(psn?.ffdTagCode, FFD12_TAG_1055_TAXATION_CODES.psn);

		const osn = TAXATION_SYSTEMS.find((s) => s.id === "osn");
		assert.equal(osn?.ffdTagCode, FFD12_TAG_1055_TAXATION_CODES.osn);
	});

	it("2. Normalization: handles legacy and alternative tax identifiers safely", () => {
		assert.equal(normalizeTaxationId("usn_income"), "usn_income");
		assert.equal(normalizeTaxationId("usn_income_expense"), "usn_income_expense");
		assert.equal(normalizeTaxationId("patent"), "psn");
		assert.equal(normalizeTaxationId("psn"), "psn");
		assert.equal(normalizeTaxationId("osno"), "osn");
		assert.equal(normalizeTaxationId("osn"), "osn");
		assert.equal(normalizeTaxationId(""), "usn_income");
		assert.equal(normalizeTaxationId(null), "usn_income");
		assert.equal(normalizeTaxationId(undefined), "usn_income");
	});

	it("3. Fiscal hardware and OFD provider presets are populated", () => {
		assert.equal(KKM_MODEL_OPTIONS.some((m) => m.value.includes("АТОЛ")), true);
		assert.equal(KKM_MODEL_OPTIONS.some((m) => m.value.includes("Штрих-М")), true);
		assert.equal(KKM_MODEL_OPTIONS.some((m) => m.value.includes("Эвотор")), true);
		assert.equal(KKM_MODEL_OPTIONS.some((m) => m.value.includes("Симулятор")), false);

		assert.equal(BRANCH_OPTIONS.some((b) => b.value === "main"), true);
		assert.equal(BRANCH_OPTIONS.length, 1);

		assert.equal(OFD_PROVIDER_OPTIONS.some((o) => o.value === "platforma_ofd"), true);
		assert.equal(OFD_PROVIDER_OPTIONS.some((o) => o.value === "taxcom"), true);
	});

	it("4. Fiscal Agent (FFD 1.2 Tag 1057 / 1222) presets support chair rental & labs", () => {
		assert.equal(FISCAL_AGENT_OPTIONS.length >= 4, true);

		const payingAgent = FISCAL_AGENT_OPTIONS.find((a) => a.value === "paying_agent");
		assert.equal(payingAgent?.tag1057Code, FFD12_TAG_1057_AGENT_CODES.paying_agent);

		const commissionAgent = FISCAL_AGENT_OPTIONS.find((a) => a.value === "commission_agent");
		assert.equal(commissionAgent?.tag1057Code, FFD12_TAG_1057_AGENT_CODES.commission_agent);

		const agent = FISCAL_AGENT_OPTIONS.find((a) => a.value === "agent");
		assert.equal(agent?.tag1057Code, FFD12_TAG_1057_AGENT_CODES.agent);
	});

	it("5. TaxSystemSelector: renders with test-ids and accessibility attributes", () => {
		const html = renderToStaticMarkup(
			<TaxSystemSelector
				activeTaxation="usn_income"
				onSelectTaxation={() => {}}
			/>,
		);

		assert.equal(html.includes('data-testid="tax-system-selector-section"'), true);
		assert.equal(html.includes('data-testid="btn-taxation-usn_income"'), true);
		assert.equal(html.includes('aria-pressed="true"'), true);
		assert.equal(html.includes('data-testid="btn-taxation-psn"'), true);
		assert.equal(html.includes('aria-pressed="false"'), true);
		assert.equal(html.includes("УСН «Доходы» (6%)"), true);
	});

	it("6. KktConnectionCard: renders hardware inputs, serial and active state", () => {
		const html = renderToStaticMarkup(
			<KktConnectionCard
				kkmActive={true}
				kkmModel="АТОЛ-55Ф"
				kkmSerialNumber="00108204958112"
				branchId="main"
				cashBoxName="Основная касса"
				onToggleKkmActive={() => {}}
				onChangeKkmModel={() => {}}
				onChangeSerialNumber={() => {}}
				onChangeBranch={() => {}}
				onChangeCashBoxName={() => {}}
			/>,
		);

		assert.equal(html.includes('data-testid="kkt-connection-card-section"'), true);
		assert.equal(html.includes('data-testid="checkbox-kkm-active"'), true);
		assert.equal(html.includes('data-testid="select-kkm-model"'), true);
		assert.equal(html.includes('data-testid="input-kkm-serial"'), true);
		assert.equal(html.includes('value="00108204958112"'), true);
		assert.equal(html.includes('data-testid="input-cashbox-name"'), true);
	});

	it("7. FiscalAgentSettings: renders OFD, FFD version and non-blocking autonomy text", () => {
		const html = renderToStaticMarkup(
			<FiscalAgentSettings
				ofdProvider="platforma_ofd"
				ffdVersion="1.2"
				autoSendReceipt={true}
				allowAutonomousBuffer={true}
				agentSign="agent"
				onChangeOfdProvider={() => {}}
				onChangeFfdVersion={() => {}}
				onToggleAutoSendReceipt={() => {}}
				onToggleAutonomousBuffer={() => {}}
				onChangeAgentSign={() => {}}
			/>,
		);

		assert.equal(html.includes('data-testid="fiscal-agent-settings-section"'), true);
		assert.equal(html.includes('data-testid="select-ofd-provider"'), true);
		assert.equal(html.includes('data-testid="select-ffd-version"'), true);
		assert.equal(html.includes('data-testid="checkbox-auto-send-receipt"'), true);
		assert.equal(html.includes('data-testid="checkbox-autonomous-buffer"'), true);
		assert.equal(html.includes('data-testid="select-agent-sign"'), true);
		// Mandate 8e: Doctor & Cashier Autonomy: zero mandatory INN for individuals
		assert.equal(html.includes("Оплата физлиц принимается без обязательного ИНН"), true);

		const unconfiguredHtml = renderToStaticMarkup(
			<FiscalAgentSettings
				ofdProvider=""
				ffdVersion="1.2"
				autoSendReceipt={true}
				allowAutonomousBuffer={true}
				onChangeOfdProvider={() => {}}
				onChangeFfdVersion={() => {}}
				onToggleAutoSendReceipt={() => {}}
				onToggleAutonomousBuffer={() => {}}
			/>,
		);
		assert.equal(unconfiguredHtml.includes("ОФД не настроен"), true);
	});

	it("8. TaxationAndFiscalizationCard: root container renders without crash", () => {
		const html = renderToStaticMarkup(
			<QueryClientProvider client={denteQueryClient}>
				<TaxationAndFiscalizationCard />
			</QueryClientProvider>,
		);

		assert.equal(html.includes('data-testid="taxation-and-fiscalization-card"'), true);
		assert.equal(html.includes('data-testid="btn-save-fiscal-settings"'), true);
		assert.equal(html.includes("Налоги и касса"), true);
		// Mandate 8d: Zero cartoon emojis
		assert.equal(html.includes("⚡"), false);
		assert.equal(html.includes("⭐"), false);
		assert.equal(html.includes("✨"), false);
	});
});
