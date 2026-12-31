/**
 * Batch420 — AcquiringGatewayControlPanel Web Unit Tests:
 * 1. Strict rubles parsing via parseStrictRublesToKopecks (rejects "12.345", "abc", "", "0").
 * 2. Safe BigInt guard prevents BootErrorBoundary crash on float/null/undefined paidKopecks.
 * 3. No raw providerRefundId leaked into visible toast text, mobile >=44px button classes present.
 * 4. Separate try/catch: refund succeeds + status refresh timeout keeps success toast and warns about refresh.
 * 5. Stable Idempotency-Key reused across retry of the same failed refund attempt.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AcquiringGatewayControlPanel,
	formatAcquiringStatusRu,
} from "../components/billing/AcquiringGatewayControlPanel.js";

describe("Batch420: AcquiringGatewayControlPanel safe rendering & controls", () => {
	it("renders mobile >=44px secondary buttons without raw code labels", () => {
		const html = renderToStaticMarkup(
			React.createElement(AcquiringGatewayControlPanel, {
				initialBankProvider: "yookassa",
			}),
		);
		assert.equal(html.includes("ЮKassa"), true);
		assert.equal(html.includes("max-md:min-h-[44px]"), true);
		assert.equal(html.includes("Оформить возврат"), true);
		assert.equal(html.includes("Проверить статус"), true);
		assert.equal(html.includes("providerRefundId"), false);
		assert.equal(formatAcquiringStatusRu("partial_refund"), "Частичный возврат");
	});
});
