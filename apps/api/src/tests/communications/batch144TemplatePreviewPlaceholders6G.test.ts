import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderTemplateAsync } from "../../services/communications/templateEngine/templateRenderer.js";

const SYNTH_ORG_ID = "01950000-0000-7000-8000-000000000144";

describe("Batch144: templateRenderer preview placeholders (zero phantom actors/phones/zero sums)", () => {
	test("replaces missing preview macros with transparent bracketed placeholders instead of fake values", async () => {
		const res = await renderTemplateAsync(SYNTH_ORG_ID, {
			templateText:
				"Врач: {doctor_name} | Клиника: {clinic_name} | Тел: {clinic_phone} | Каб: {chair_number} | Сумма: {total_amount_rub} | Оплата: {sbp_payment_link} | Портал: {portal_link}",
			channel: "sms",
			allowPreviewFallback: true,
		});

		assert.equal(res.ok, true);
		assert.equal(res.renderedText.includes("Лечащий врач"), false);
		assert.equal(res.renderedText.includes("Стоматологическая клиника"), false);
		assert.equal(res.renderedText.includes("+7 (000) 000-00-00"), false);
		assert.equal(res.renderedText.includes("Кабинет №1"), false);
		assert.equal(res.renderedText.includes("0 ₽"), false);
		assert.equal(res.renderedText.includes("https://sbp.nspk.ru/pay"), false);

		assert.ok(res.renderedText.includes("[врач не выбран]"));
		assert.ok(res.renderedText.includes("[название клиники]"));
		assert.ok(res.renderedText.includes("[телефон клиники]"));
		assert.ok(res.renderedText.includes("[кабинет]"));
		assert.ok(res.renderedText.includes("[сумма]"));
		assert.ok(res.renderedText.includes("[ссылка на оплату]"));
		assert.ok(res.renderedText.includes("[ссылка на портал]"));
	});

	test("preserves real provided values without replacing them with placeholders", async () => {
		const res = await renderTemplateAsync(SYNTH_ORG_ID, {
			templateText:
				"Врач: {doctor_name} | Клиника: {clinic_name} | Тел: {clinic_phone} | Каб: {chair_number} | Сумма: {total_amount_rub}",
			channel: "whatsapp",
			allowPreviewFallback: true,
			variables: {
				doctor_name: "Орлова Наталья Сергеевна",
				clinic_name: "Северная Стоматология",
				clinic_phone: "+7 (812) 400-10-20",
				chair_number: "Кабинет 4",
				total_amount_rub: "4 800 ₽",
			},
		});

		assert.equal(res.ok, true);
		assert.ok(res.renderedText.includes("Орлова Наталья Сергеевна"));
		assert.ok(res.renderedText.includes("Северная Стоматология"));
		assert.ok(res.renderedText.includes("+7 (812) 400-10-20"));
		assert.ok(res.renderedText.includes("Кабинет 4"));
		assert.ok(res.renderedText.includes("4 800 ₽"));
		assert.equal(res.renderedText.includes("["), false);
	});

	test("keeps strict mode (allowPreviewFallback=false) rejecting missing macros", async () => {
		const res = await renderTemplateAsync(SYNTH_ORG_ID, {
			templateText: "Врач: {doctor_name}, тел: {clinic_phone}",
			channel: "telegram",
			allowPreviewFallback: false,
		});

		assert.equal(res.ok, false);
		assert.deepEqual(res.missingMacros, ["doctor_name", "clinic_phone"]);
		assert.equal(res.renderedText.includes("[врач не выбран]"), false);
		assert.equal(res.renderedText.includes("[телефон клиники]"), false);
	});
});
