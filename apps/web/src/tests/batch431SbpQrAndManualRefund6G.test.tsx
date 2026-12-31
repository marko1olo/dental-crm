/**
 * Batch431 — Web SBP walk-in patientId forwarding, strict positive amount guards,
 * CashRegisterTapeSection manual refund DTO/501 UX, and QuickClinicalInsertBar SSR (6G).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MAX_SAFE_RUB_ABS } from "@dental/shared";
import { fetchSbpDynamicQr } from "../components/billing/sbpQrEngine.js";
import { SbpDynamicQrCard } from "../components/billing/SbpDynamicQrCard.js";
import {
	buildSbpRefundRequestPayload,
	CashRegisterTapeSection,
	isSbpNotConfiguredError,
} from "../components/cashbox/studioModules/CashRegisterTapeSection.js";
import { QuickClinicalInsertBar } from "../components/chat/operatorDesk/QuickClinicalInsertBar.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";

const VALID_PATIENT_ID = "0194f000-0000-7000-8000-000000000431";
const VALID_INVOICE_ID = "0194f000-0000-7000-8000-000000000432";
const VALID_OP_ID = "0194f000-0000-7000-8000-000000000433";

function readJsonRecord(raw: unknown): Record<string, unknown> {
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(raw)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

describe("Batch431 — SBP Walk-In patientId, Strict Amounts & Manual Bank Refund UX (6G)", () => {
	it("1. fetchSbpDynamicQr rejects zero, negative, sub-kopeck, NaN, Infinity, and overflow amounts without hitting fetch", async () => {
		const origFetch = globalThis.fetch;
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 500 });
		}) as typeof fetch;

		try {
			for (const badSum of [0, -100, 0.001, Number.NaN, Number.POSITIVE_INFINITY, MAX_SAFE_RUB_ABS + 1]) {
				const res = await fetchSbpDynamicQr({
					sumRub: badSum,
					operationId: VALID_OP_ID,
					patientId: VALID_PATIENT_ID,
				});
				assert.equal(res.qr, null, `sumRub=${String(badSum)} must fail`);
				assert.match(res.errorRu ?? "", /больше 0/);
			}
			const anonymousRes = await fetchSbpDynamicQr({
				sumRub: 1500,
				operationId: VALID_OP_ID,
			});
			assert.equal(anonymousRes.qr, null);
			assert.equal(anonymousRes.errorRu, "Выберите пациента или счёт для оплаты по СБП.");
			assert.equal(fetchCalls, 0, "Invalid sums or anonymous calls must NEVER send HTTP request for SBP QR");
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("2. fetchSbpDynamicQr forwards patientId for walk-in advance QR, omits non-UUID placeholders, and returns clean Russian error text", async () => {
		const origFetch = globalThis.fetch;
		const sentBodies: Array<Record<string, unknown>> = [];

		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			const bodyText = typeof init?.body === "string" ? init.body : "{}";
			sentBodies.push(readJsonRecord(JSON.parse(bodyText)));
			return new Response(
				JSON.stringify({
					success: true,
					operationId: VALID_OP_ID,
					payloadUrl: "https://qr.nspk.ru/AS1000B431",
					qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160"/></svg>',
					ttlSeconds: 300,
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			// Walk-in advance QR: valid patientId UUID, no invoiceId, non-UUID orderId code
			const walkIn = await fetchSbpDynamicQr({
				sumRub: 3500.5,
				operationId: VALID_OP_ID,
				patientId: VALID_PATIENT_ID,
				orderId: "ADV-2026-01",
			});
			assert.ok(walkIn.qr);
			assert.equal(sentBodies[0]?.patientId, VALID_PATIENT_ID);
			assert.equal(sentBodies[0]?.invoiceId, null, "Non-UUID orderId must not poison invoiceId");
			assert.equal(sentBodies[0]?.amountKopecks, 350_050);

			// Valid invoiceId + non-UUID placeholder "pat-walkin" -> patientId omitted
			await fetchSbpDynamicQr({
				sumRub: 1200,
				operationId: VALID_OP_ID,
				invoiceId: VALID_INVOICE_ID,
				patientId: "pat-walkin",
			});
			assert.equal(sentBodies[1]?.invoiceId, VALID_INVOICE_ID);
			assert.equal("patientId" in (sentBodies[1] ?? {}), false);

			// HTTP 502 without server message -> clean Russian text (no "Пополните" typo, no raw status code)
			globalThis.fetch = (async () => new Response("<html>Bad Gateway</html>", { status: 502 })) as typeof fetch;
			const errRes = await fetchSbpDynamicQr({
				sumRub: 1200,
				operationId: VALID_OP_ID,
				patientId: VALID_PATIENT_ID,
			});
			assert.equal(errRes.qr, null);
			assert.ok(errRes.errorRu);
			assert.equal(errRes.errorRu.includes("Пополните"), false);
			assert.equal(errRes.errorRu.includes("502"), false);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. buildSbpRefundRequestPayload rejects scientific notation '1e5', >2 decimals, <=0, and manualConfirmation without document number", () => {
		for (const badAmount of ["1e5", "1E3", "abc", "12.345", "0", "-100", "0,00"]) {
			const res = buildSbpRefundRequestPayload({
				amountRub: badAmount,
				reason: "Возврат",
				manualConfirmation: false,
				manualBankDocumentNumber: "",
			});
			assert.equal(res.ok, false, `Amount '${badAmount}' must be rejected`);
		}

		// Empty / whitespace = full refund
		const fullRes = buildSbpRefundRequestPayload({
			amountRub: "   ",
			reason: "  Полный возврат  ",
			manualConfirmation: false,
			manualBankDocumentNumber: "",
		});
		assert.equal(fullRes.ok, true);
		if (fullRes.ok) {
			assert.equal(fullRes.refundAmountKopecks, undefined);
			assert.deepEqual(fullRes.payload, { reason: "Полный возврат" });
		}

		// Russian space + comma decimal exact kopecks
		const partialRes = buildSbpRefundRequestPayload({
			amountRub: "1 500,50",
			reason: "Частичный возврат",
			manualConfirmation: false,
			manualBankDocumentNumber: "",
		});
		assert.equal(partialRes.ok, true);
		if (partialRes.ok) {
			assert.equal(partialRes.refundAmountKopecks, 150_050);
			assert.equal(partialRes.payload.refundAmountKopecks, 150_050);
		}

		// Manual confirmation requires non-blank document number
		const missingDoc = buildSbpRefundRequestPayload({
			amountRub: "500",
			reason: "Возврат",
			manualConfirmation: true,
			manualBankDocumentNumber: "   ",
		});
		assert.equal(missingDoc.ok, false);

		const okManual = buildSbpRefundRequestPayload({
			amountRub: "500,25",
			reason: "Возврат по выписке",
			manualConfirmation: true,
			manualBankDocumentNumber: "  ПП-2026-8841  ",
		});
		assert.equal(okManual.ok, true);
		if (okManual.ok) {
			assert.deepEqual(okManual.payload, {
				refundAmountKopecks: 50_025,
				reason: "Возврат по выписке",
				manualConfirmation: true,
				manualBankDocumentNumber: "ПП-2026-8841",
			});
		}

		// isSbpNotConfiguredError recognises HTTP 501 thrown by readAndValidateJsonResponse
		assert.equal(isSbpNotConfiguredError(new HttpResponseError("Шлюз не настроен", 501)), true);
		assert.equal(
			isSbpNotConfiguredError(new HttpResponseError("Шлюз не настроен", 500, { code: "SbpNotConfiguredError" })),
			true,
		);
		assert.equal(isSbpNotConfiguredError(new HttpResponseError("Ошибка запроса", 400)), false);
		assert.equal(isSbpNotConfiguredError(new Error("Network down")), false);
	});

	it("4. SSR renders SbpDynamicQrCard (with patientId), CashRegisterTapeSection (collapsed noise-free), and QuickClinicalInsertBar cleanly", () => {
		const qrHtml = renderToString(
			React.createElement(SbpDynamicQrCard, {
				sumRub: 4500,
				patientId: VALID_PATIENT_ID,
				patientName: "Тест Пациент",
			}),
		);
		assert.ok(qrHtml.includes('data-testid="sbp-dynamic-qr-card"'));

		const tapeHtml = renderToString(
			React.createElement(CashRegisterTapeSection, {
				tapeText: "Смена №1",
				isCopied: false,
				onCopyTape: () => {},
			}),
		);
		assert.ok(tapeHtml.includes('data-testid="btn-toggle-sbp-refund-panel"'));
		assert.equal(tapeHtml.includes('data-testid="sbp-manual-refund-section"'), false);

		const barHtml = renderToString(
			React.createElement(QuickClinicalInsertBar, {
				patientId: VALID_PATIENT_ID,
				patientName: "Тест Пациент",
				onInsertText: () => {},
			}),
		);
		assert.ok(barHtml.includes('data-testid="quick-insert-sbp-btn"'));
	});
});
