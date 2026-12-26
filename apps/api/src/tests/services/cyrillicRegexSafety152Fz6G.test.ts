import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scrubPublicReviewResponse } from "@dental/shared";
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
			"Приём B01.065.001",
			"Услуга b01.065.001",
			"Услуга в01.065.001",
			"Процедура A16.07.002.001",
			"Работа с зубом 36",
			"Швы сняты, зуб удалён",
			"Удалили зуб 36",
			"Удалить корень завтра",
			"Обнаружена киста",
			"Плановая резекция",
			"Абсцесс десны",
			"Примерка протеза",
			"Виниры готовы",
			"Элайнеры пришли",
			"Потребуется анестезия",
			"Операция перенесена",
			"Напоминаем про профгигиену",
		]) {
			const rules = detectPushPhiViolations(sample);
			assert.ok(rules.length > 0, `Expected PHI leak match for "${sample}"`);
		}

		for (const code804n of [
			"Приём B01.065.001",
			"Услуга b01.065.001",
			"Услуга в01.065.001",
			"Процедура A16.07.002.001",
			"Процедура a16.07.002.001",
		]) {
			assert.ok(
				detectPushPhiViolations(code804n).includes("ORDER_804N_CODE"),
				`Expected ORDER_804N_CODE for "${code804n}"`,
			);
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
			"Запись удалена администратором",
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
		assert.equal(sanitizeClinicalTextForPatient("Приём врача (B01.065.001)"), "Приём врача");
		assert.equal(sanitizeClinicalTextForPatient("Приём (В01.065.001)"), "Приём");
		assert.equal(sanitizeClinicalTextForPatient("Услуга-b01.065.001."), "Услуга-.");
		assert.equal(sanitizeClinicalTextForPatient("Операция A16.07.002.001"), "Операция");
		assert.equal(sanitizeClinicalTextForPatient("Операция А16.07.002.001"), "Операция");
		assert.equal(sanitizeClinicalTextForPatient("Осмотр B99.123.456"), "Осмотр");

		// Negatives: longer tokens, glued Cyrillic prefix, phones, dates, and ordinary Russian phrases stay intact
		assert.equal(sanitizeClinicalTextForPatient("АК02.1"), "АК02.1");
		assert.equal(sanitizeClinicalTextForPatient("SKU123"), "SKU123");
		assert.equal(sanitizeClinicalTextForPatient("K02.100"), "K02.100");
		assert.equal(sanitizeClinicalTextForPatient("ЗА16.07.001"), "ЗА16.07.001");
		assert.equal(sanitizeClinicalTextForPatient("ЗB01.065.001"), "ЗB01.065.001");
		assert.equal(sanitizeClinicalTextForPatient("B01.065.001.1"), "B01.065.001.1");
		assert.equal(sanitizeClinicalTextForPatient("A16.07.002.001.2"), "A16.07.002.001.2");
		assert.equal(
			sanitizeClinicalTextForPatient("Визит 26.12.2026, сумма 4500.00, тел. +7 999 123-45-67, боли нет"),
			"Визит 26.12.2026, сумма 4500.00, тел. +7 999 123-45-67, боли нет",
		);
		assert.equal(sanitizeClinicalTextForPatient("Приём A01.01.001 и A30.01.001"), "Приём и");
		assert.equal(sanitizeClinicalTextForPatient("Приём B01.065.001 и B99.001.001"), "Приём и");
		assert.equal(
			sanitizeClinicalTextForPatient("11111111-1111-7111-8111-111111111111"),
			null,
		);
	});

	it("reclamationMedLegalHelpers: masks 804n class A/B and full ICD-10 letters in public review responses without corrupting benign text", () => {
		for (const sample804n of [
			"Код услуги B01.065.001",
			"Код услуги В01.065.001",
			"Код услуги b01.065.001",
			"Код услуги A16.07.002.001",
			"Код услуги А16.07.002.001",
		]) {
			const res = scrubPublicReviewResponse(sample804n);
			assert.equal(res.isCompliant, false, `Expected 804n violation for "${sample804n}"`);
			assert.equal(res.scrubbedText.includes("065.001"), false);
			assert.equal(res.scrubbedText.includes("002.001"), false);
			assert.ok(
				res.violations.some((v) => v.category === "procedure"),
				`Expected procedure category for "${sample804n}"`,
			);
		}

		for (const sampleIcd of [
			"Указан код F41.1",
			"Указан код S02.5",
			"Указан код T88.4",
			"Указан код J01.0",
			"Указан код B20",
			"Указан код G50.0",
			"Указан код k02.1",
			"Указан код К04.0",
		]) {
			const res = scrubPublicReviewResponse(sampleIcd);
			assert.equal(res.isCompliant, false, `Expected ICD-10 violation for "${sampleIcd}"`);
			assert.ok(
				res.violations.some((v) => v.category === "diagnosis"),
				`Expected diagnosis category for "${sampleIcd}"`,
			);
		}

		const benign =
			"Благодарим за отзыв! Договор № 12345, сумма без знака 4500.00, артикул SKU123, оттенок A2, модель A1234, код K02.100, АК04.0, S02.500, ЗА16.07.001, B01.065.001.1";
		const benignRes = scrubPublicReviewResponse(benign);
		assert.equal(
			benignRes.isCompliant,
			true,
			`Unexpected violations on benign text: ${JSON.stringify(benignRes.violations)}`,
		);
		assert.equal(benignRes.scrubbedText, benign);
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
