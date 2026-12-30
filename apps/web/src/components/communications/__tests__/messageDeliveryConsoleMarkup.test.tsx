import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { MessageDeliveryConsole } from "../MessageDeliveryConsole";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import { mockAppContext } from "./messageDeliveryTestFixtures";

describe("MessageDeliveryConsole Markup Autonomy (Mandates 8e & 8n)", () => {
	it("1. textarea #enqueue-body is NOT disabled when enqueueChannel === 'sms' and uisQuota.remaining <= 0", () => {
		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="sms" initialUisQuota={{ remaining: 0, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		assert.ok(html.includes('id="enqueue-body"'));
		assert.ok(html.includes('data-testid="outbox-enqueue-body"'));
		assert.doesNotMatch(html, /<textarea[^>]*id="enqueue-body"[^>]*\sdisabled(?=[\s=>])/);
		assert.doesNotMatch(html, /<textarea[^>]*\sdisabled(?=[\s=>])[^>]*id="enqueue-body"/);
	});

	it("2. displays helpful warning banner suggesting WhatsApp/Telegram when SMS quota is exhausted", () => {
		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="sms" initialUisQuota={{ remaining: 0, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		const expectedBannerText = "Лимит SMS исчерпан. Переключите канал на WhatsApp или Telegram для бесплатной отправки сообщения.";
		assert.ok(html.includes(expectedBannerText));
		assert.ok(html.includes('data-testid="sms-quota-warning-banner"'));
		assert.ok(html.includes('role="alert"'));
		assert.ok(html.includes("ops-notice--warn"));
	});

	it("3. does NOT display SMS quota warning banner when remaining quota > 0", () => {
		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="sms" initialUisQuota={{ remaining: 45, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		assert.ok(html.includes('id="enqueue-body"'));
		assert.doesNotMatch(html, /<textarea[^>]*id="enqueue-body"[^>]*\sdisabled(?=[\s=>])/);
		assert.equal(html.includes("Лимит SMS исчерпан"), false);
		assert.equal(html.includes('data-testid="sms-quota-warning-banner"'), false);
	});

	it("4. does NOT display SMS quota warning banner when channel is WhatsApp or Telegram", () => {
		const htmlWA = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="whatsapp" initialUisQuota={{ remaining: 0, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		assert.ok(htmlWA.includes('id="enqueue-body"'));
		assert.equal(htmlWA.includes("Лимит SMS исчерпан"), false);

		const htmlTG = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="telegram" initialUisQuota={{ remaining: 0, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		assert.ok(htmlTG.includes('id="enqueue-body"'));
		assert.equal(htmlTG.includes("Лимит SMS исчерпан"), false);
	});

	it("7. rendered markup: outbox enqueue button is clickable without being disabled by default", () => {
		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockAppContext}>
				<MessageDeliveryConsole initialEnqueueChannel="whatsapp" initialUisQuota={{ remaining: 10, smsQuotaLimit: 100 }} />
			</AppLogicProvider>,
		);
		const submitTags = findButtonTags(html).filter((tag) => tag.includes('data-testid="outbox-enqueue-submit"'));
		assert.equal(submitTags.length, 1);
		assert.equal(hasDisabledAttrOnTag(submitTags[0] ?? ""), false);
	});
});
