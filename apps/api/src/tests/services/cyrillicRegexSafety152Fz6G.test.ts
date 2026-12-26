import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inferSpeakerRoleFromTranscript } from "../../ai/eval/suiteA_ambientScribe.js";
import { durationFromLine, extractPrice } from "../../pricelist/analyzer/priceScanner.js";
import { blankNotMoney } from "../../pricelist/analyzer/textNormalizers.js";
import { sanitizeClinicalTextForPatient } from "../../routes/portal/portalOdontogramRoutes.js";
import { sanitize8zgClinicalText } from "../../services/ai/threeTierPlanSynthesizer.js";
import { sanitizeStaffPushFor323FZ } from "../../services/telegram/staffCockpit/sanitizers.js";
import {
	detectPushPhiViolations,
	sanitizePushPayload,
} from "../../services/whitelabel/webPushService.js";

describe("Cyrillic Unicode /u regex safety (152-ФЗ, 323-ФЗ, pricelist, AI)", () => {
	it("webPushService: catches Cyrillic clinical wordforms & ICD-10 without over-masking ordinary booking reminders", () => {
		for (const sample of [
			"Снимок готов",
			"Результат снимка загружен",
			"Ваши снимки в кабинете",
			"Архив снимков доступен",
			"По удалению зуба",
			"Удаление выполнено",
			"После удаления прошло 2 дня",
			"Замена коронок",
			"Установка коронки",
			"Результаты анализов",
			"Ортопантомограммы готовы",
			"Результаты КТ",
			"Готова КЛКТ",
			"Код К04.0",
			"Код K04.0",
			"Работа с зубом 36",
		]) {
			const rules = detectPushPhiViolations(sample);
			assert.ok(rules.length > 0, `Expected PHI leak match for "${sample}"`);
		}

		// Strict mode rejects leaked Cyrillic wordforms
		assert.throws(
			() =>
				sanitizePushPayload(
					{ title: "Готово", body: "Результаты снимков доступны", url: "/" },
					{ strict: true },
				),
			/323-ФЗ/,
		);

		// Ordinary booking reminders must remain unmasked (no over-masking on "кто", "снимаем", "удалена", "АК04.0", "SKU123")
		for (const benign of [
			"Напоминаем о записи завтра в 10:00",
			"Кто-то изменил время приёма",
			"Откройте кабинет, чтобы подтвердить визит",
			"Снимем бронь по вашей просьбе",
			"Запись удалена по просьбе клиента",
			"Заказ АК04.0 принят",
			"Товар SKU123 готов",
		]) {
			assert.deepEqual(
				detectPushPhiViolations(benign),
				[],
				`Unexpected PHI false positive for "${benign}"`,
			);
		}
	});

	it("portalOdontogramRoutes: strips Cyrillic/Latin ICD-10 codes (incl. K02.10) & 804n codes without corrupting glued words or K02.100", () => {
		assert.equal(sanitizeClinicalTextForPatient("Лечение К02.1"), "Лечение");
		assert.equal(sanitizeClinicalTextForPatient("текст K02.1 конец"), "текст конец");
		assert.equal(sanitizeClinicalTextForPatient("Кариес (K02.1)"), "Кариес");
		assert.equal(sanitizeClinicalTextForPatient("Диагноз (К04.0)"), "Диагноз");
		assert.equal(sanitizeClinicalTextForPatient("Код K02.10"), "Код");
		assert.equal(sanitizeClinicalTextForPatient("Удаление (A16.07.001)"), "Удаление");
		assert.equal(sanitizeClinicalTextForPatient("Удаление (А16.07.001)"), "Удаление");

		// Negatives: longer tokens and glued Cyrillic prefix stay intact
		assert.equal(sanitizeClinicalTextForPatient("АК02.1"), "АК02.1");
		assert.equal(sanitizeClinicalTextForPatient("SKU123"), "SKU123");
		assert.equal(sanitizeClinicalTextForPatient("K02.100"), "K02.100");
		assert.equal(sanitizeClinicalTextForPatient("ЗА16.07.001"), "ЗА16.07.001");
	});

	it("staffCockpit/sanitizers: masks Russian passport prefixes & numbers while preserving phones, INN, dates, and longer digits", () => {
		for (const raw of [
			"паспорт 45 12 123456",
			"Паспорт:4512 123456",
			"Паспорт № 4512 123456",
			"4510 123456",
		]) {
			const res = sanitizeStaffPushFor323FZ(raw);
			assert.equal(res.isCompliant, false, `Expected passport mask for "${raw}"`);
			assert.equal(res.safeText, "[ПАСПОРТ СКРЫТ 152-ФЗ]");
		}

		for (const benign of [
			"Телефон +7 999 123 45 67",
			"ИНН 7707083893",
			"ИНН 770708389301",
			"Дата 26.12.2026",
			"Код 12345 123456",
			"Номер 4512 1234567",
		]) {
			const res = sanitizeStaffPushFor323FZ(benign);
			assert.equal(res.isCompliant, true, `Unexpected passport mask for "${benign}"`);
			assert.equal(res.safeText, benign);
		}
	});

	it("pricelist textNormalizers & priceScanner: blank Cyrillic time units & parse durations without losing prices", () => {
		const cal = { currentYear: 2026 };
		const blanked = blankNotMoney("Седация 5000 120 минут");
		assert.equal(blanked.length, "Седация 5000 120 минут".length);
		assert.equal(blanked.includes("120"), false);

		assert.equal(extractPrice("Консультация 1500 30 минут", cal).priceRub, 1500);
		assert.equal(extractPrice("Чистка 4500 2 недели", cal).priceRub, 4500);
		assert.equal(extractPrice("Коронка 15000 гарантия 6 месяцев", cal).priceRub, 15000);
		assert.equal(extractPrice("Каппа 12000 3 месяца", cal).priceRub, 12000);
		assert.equal(extractPrice("Седация 5000 120 минуты", cal).priceRub, 5000);
		assert.equal(extractPrice("Коронка 15000 гарантия 1000 дней", cal).priceRub, 15000);

		assert.equal(durationFromLine("Седация 5000 120 минут"), 120);
		assert.equal(durationFromLine("Консультация 1500 45 минуты"), 45);
		assert.equal(durationFromLine("15 минздрав"), null);
	});

	it("suiteA_ambientScribe: classifies Cyrillic 'чувствительность/чувствительный на холодное' as patient speech", () => {
		assert.equal(inferSpeakerRoleFromTranscript("У меня чувствительность на холодное"), "patient");
		assert.equal(inferSpeakerRoleFromTranscript("Зуб чувствительный на холодное"), "patient");
		assert.equal(
			inferSpeakerRoleFromTranscript("Жалобы пациента: чувствительность на холодное"),
			"doctor",
		);
		assert.equal(inferSpeakerRoleFromTranscript("чувствительн на холодное"), "doctor");
	});

	it("threeTierPlanSynthesizer: strips Cyrillic '1 клик' dev-jargon without damaging '11 кликов'", () => {
		assert.equal(sanitize8zgClinicalText("План за 1 клик готов"), "План за готов");
		assert.equal(sanitize8zgClinicalText("11 кликов"), "11 кликов");
		assert.equal(sanitize8zgClinicalText("План (Gemini API <50мс)"), "План ( )");
	});
});
