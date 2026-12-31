/**
 * batch440Audit16SbpCheckout6G.test.tsx
 * Web unit + SSR suite for Batch440 (Audit16):
 *  - emrApi.buildCleanReadHttpError preserves PascalCase `code` (e.g. `SbpNotConfiguredError`)
 *  - cashboxApi.refundSbpQrPaymentApi uses clean Russian infinitive fallback (no "загрузить возврата")
 *  - sbpQrEngine does NOT copy UUID `orderId` into `invoiceId`
 *  - CashRegisterTapeSection renders chip using `sbpOperationId` (never `op.id`)
 *  - AcquiringGatewayControlPanel maps all statuses to RU with zero raw EN leak
 *  - SbpDynamicQrCard & QuickClinicalInsertBar SSR render cleanly without hardcoded 2500 / ...
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { formatAcquiringStatusRu } from "../components/billing/AcquiringGatewayControlPanel.js";
import { fetchSbpDynamicQr } from "../components/billing/sbpQrEngine.js";
import { SbpDynamicQrCard } from "../components/billing/SbpDynamicQrCard.js";
import { SbpQrControls } from "../components/billing/sbp/SbpQrControls.js";
import { QuickClinicalInsertBar } from "../components/chat/operatorDesk/QuickClinicalInsertBar.js";
import { CashRegisterTapeSection } from "../components/cashbox/studioModules/CashRegisterTapeSection.js";
import { useCashRegisterStudioState } from "../components/cashbox/studioModules/useCashRegisterStudioState.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { refundSbpQrPaymentApi } from "../services/cashboxApi.js";
import { buildCleanReadHttpError } from "../services/emrApi.js";

const PAT_ID = "0194f000-0000-7000-8000-000000000440";
const ORDER_UUID = "0194f000-0000-7000-8000-000000000441";
const OP_ID = "0194f000-0000-7000-8000-000000000442";

describe("Batch440 — Audit16 Web SBP, Error Code, Copy & Acquiring UI (6G)", () => {
	it("1. emrApi.buildCleanReadHttpError preserves PascalCase server error code SbpNotConfiguredError", async () => {
		const res = new Response(
			JSON.stringify({
				success: false,
				error: "SbpNotConfiguredError",
				message: "Шлюз возвратов СБП не настроен.",
			}),
			{ status: 501, headers: { "Content-Type": "application/json" } },
		);
		const err = await buildCleanReadHttpError(res, () => "fallback");
		assert.ok(err instanceof HttpResponseError);
		assert.equal(err.status, 501);
		assert.equal(err.code, "SbpNotConfiguredError");
	});

	it("2. refundSbpQrPaymentApi returns grammatical Russian text on empty HTML 500/501 proxy errors", async () => {
		const origFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () => new Response("<html>Bad Gateway</html>", { status: 502 })) as typeof fetch;
			await assert.rejects(
				() => refundSbpQrPaymentApi("OP-440", { refundAmountKopecks: 10_000 }),
				(err: unknown) => {
					assert.ok(err instanceof Error);
					assert.ok(!err.message.includes("загрузить возврата"), `Bad case leak: ${err.message}`);
					assert.match(err.message, /оформить возврат оплаты СБП/);
					return true;
				},
			);

			globalThis.fetch = (async () => new Response("", { status: 501 })) as typeof fetch;
			await assert.rejects(
				() => refundSbpQrPaymentApi("OP-440", { refundAmountKopecks: 10_000 }),
				(err: unknown) => {
					assert.ok(err instanceof HttpResponseError);
					assert.equal(err.status, 501);
					assert.match(err.message, /Шлюз возвратов СБП не настроен/);
					return true;
				},
			);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. fetchSbpDynamicQr never copies UUID orderId into invoiceId", async () => {
		const origFetch = globalThis.fetch;
		let sentBody: Record<string, unknown> = {};
		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			sentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			return new Response(
				JSON.stringify({
					success: true,
					operationId: OP_ID,
					payloadUrl: "https://qr.nspk.ru/AS1000B440",
					ttlSeconds: 300,
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		try {
			const res = await fetchSbpDynamicQr({
				sumRub: 1200,
				operationId: OP_ID,
				orderId: ORDER_UUID,
				patientId: PAT_ID,
			});
			assert.ok(res.qr);
			assert.equal(sentBody.invoiceId, null, "UUID orderId must NEVER leak into invoiceId");
			assert.equal(sentBody.patientId, PAT_ID);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("4. formatAcquiringStatusRu translates refund_pending/expired/rejected/unknown cleanly with zero EN leak", () => {
		assert.equal(formatAcquiringStatusRu("refund_pending"), "Возврат обрабатывается");
		assert.equal(formatAcquiringStatusRu("expired"), "Истёк срок оплаты");
		assert.equal(formatAcquiringStatusRu("rejected"), "Отклонено банком");
		assert.equal(formatAcquiringStatusRu("NEEDS_MANUAL_RECONCILIATION"), "Требуется сверка");
		assert.equal(formatAcquiringStatusRu("SOME_FUTURE_BANK_STATE"), "Неизвестный статус");
	});

	it("5. SbpQrControls, SbpDynamicQrCard, CashRegisterTapeSection & QuickClinicalInsertBar render cleanly without truncate/ellipsis", () => {
		const controlsHtml = renderToString(
			<SbpQrControls
				sumRub={2500}
				sbpCheckMessage={null}
				isCheckingSbp={false}
				isCopied={false}
				hideManualConfirm={false}
				onManualConfirm={() => undefined}
				onPollStatus={() => undefined}
				onCopyLink={() => undefined}
			/>,
		);
		assert.match(controlsHtml, /Проверить оплату/);
		assert.match(controlsHtml, /Подтвердить вручную/);
		assert.ok(!controlsHtml.includes("Проверить и подтвердить оплату"), "Old combined CTA label must be split");
		assert.ok(!controlsHtml.includes("..."), "SbpQrControls must not contain ellipsis");

		const cardHtml = renderToString(<SbpDynamicQrCard sumRub={1500} patientId={PAT_ID} />);
		assert.match(cardHtml, /QR-код СБП/);

		const tapeHtml = renderToString(
			<CashRegisterTapeSection
				tapeText="Лента"
				isCopied={false}
				onCopyTape={() => undefined}
				recentOperations={[
					{
						id: "cash-op-uuid-1",
						sbpOperationId: "sbp-real-op-440",
						operationType: "income",
						amountKopecks: 250_000n,
						reasonText: "Оплата по СБП",
						createdAt: "2026-12-31T10:15:00.000Z",
					},
				]}
			/>,
		);
		assert.match(tapeHtml, /Возврат СБП/);

		const barHtml = renderToString(
			<QuickClinicalInsertBar patientId={PAT_ID} patientName="Тест" onInsertText={() => undefined} />,
		);
		assert.match(barHtml, /Оплата по СБП/);
		assert.ok(!barHtml.includes('value="2500"'), "QuickClinicalInsertBar must not prefill 2500");
	});

	it("6. useCashRegisterStudioState.handleExecutePayment skips duplicate POST when sbpResult.alreadyRecorded is true", async () => {
		let capturedExecute: ((res?: { readonly operationId: string; readonly paymentId?: string | null | undefined; readonly method: "sbp"; readonly alreadyRecorded?: boolean | undefined }) => Promise<void>) | null = null;
		const confirmedPayloads: Array<{
			readonly alreadyRecorded?: boolean | undefined;
			readonly clientMutationId?: string | undefined;
			readonly paymentId?: string | null | undefined;
		}> = [];
		let closedCount = 0;

		function HookProbe() {
			const state = useCashRegisterStudioState({
				isOpen: true,
				onClose: () => {
					closedCount += 1;
				},
				patientId: PAT_ID,
				amountKopecks: 150_000,
				onConfirmPayment: (payload) => {
					if (payload && typeof payload === "object") {
						confirmedPayloads.push({
							alreadyRecorded:
								"alreadyRecorded" in payload && typeof payload.alreadyRecorded === "boolean"
									? payload.alreadyRecorded
									: undefined,
							clientMutationId:
								"clientMutationId" in payload && typeof payload.clientMutationId === "string"
									? payload.clientMutationId
									: undefined,
							paymentId:
								"paymentId" in payload && (typeof payload.paymentId === "string" || payload.paymentId === null)
									? payload.paymentId
									: undefined,
						});
					}
				},
			});
			capturedExecute = state.handleExecutePayment;
			return null;
		}

		renderToString(<HookProbe />);
		assert.ok(capturedExecute, "Expected handleExecutePayment from useCashRegisterStudioState");

		const origFetch = globalThis.fetch;
		const cashboxPostUrls: string[] = [];
		globalThis.fetch = (async (url: RequestInfo | URL) => {
			const u = String(url);
			if (u.includes("/api/cashbox/payments")) {
				cashboxPostUrls.push(u);
			}
			return new Response(JSON.stringify({ success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			await capturedExecute({
				operationId: OP_ID,
				paymentId: "pay-sbp-440",
				method: "sbp",
				alreadyRecorded: true,
			});
		} finally {
			globalThis.fetch = origFetch;
		}

		assert.equal(cashboxPostUrls.length, 0, "alreadyRecorded SBP result MUST NOT fire a second POST /api/cashbox/payments");
		assert.equal(closedCount, 1, "Cash register studio must close cleanly after settled SBP payment");
		assert.equal(confirmedPayloads.length, 1);
		assert.equal(confirmedPayloads[0]?.alreadyRecorded, true);
		assert.equal(confirmedPayloads[0]?.clientMutationId, `sbp:${OP_ID}`);
		assert.equal(confirmedPayloads[0]?.paymentId, "pay-sbp-440");
	});
});
