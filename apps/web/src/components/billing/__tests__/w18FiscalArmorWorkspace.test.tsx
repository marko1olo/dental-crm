import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { W18FiscalArmorWorkspace } from "../W18FiscalArmorWorkspace.js";

function renderWorkspace(): string {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToString(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(W18FiscalArmorWorkspace, {
				onBackToInvoices: () => undefined,
			}),
		),
	);
}

describe("W18FiscalArmorWorkspace UI & Mandate 8n / Zero-Dev-Jargon Guards", () => {
	it("renders calm Russian clinical controls with zero dev jargon and hides clearing tab for solo_doctor", () => {
		const prevMode = useSettingsStore.getState().clinicMode;
		useSettingsStore.setState({ clinicMode: "solo_doctor" });

		try {
			const html = renderWorkspace();
			assert.ok(html.includes("Фискальный контроль и сверка"));
			assert.ok(html.includes("Фискальные чеки"));
			assert.ok(html.includes("Сверка с банком"));
			// Mandate 8n: 0px multi-branch clearing for solo_doctor
			assert.equal(html.includes("Клиринг филиалов"), false);

			// Zero dev jargon allowed in UI
			for (const banned of ["Saga", "тег 10531", "UUID", "1 клик", "ReAct", "BiDi", "RRN"]) {
				assert.equal(html.includes(banned), false, `Forbidden dev jargon in UI: ${banned}`);
			}
		} finally {
			useSettingsStore.setState({ clinicMode: prevMode });
		}
	});
});
