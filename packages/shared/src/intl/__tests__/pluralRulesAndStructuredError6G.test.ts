import assert from "node:assert/strict";
import test from "node:test";
import {
	CANONICAL_API_ERROR_CODES,
	createStructuredApiErrorEnvelope,
	isStructuredApiErrorEnvelope,
	parseStructuredApiError,
	structuredApiErrorEnvelopeSchema,
} from "../../errors/structuredApiError.js";
import { formatPlural, selectPluralCategory } from "../pluralRules.js";

test("I18N-10 formatPlural supports all 6 CLDR Arabic plural forms (zero, one, two, few, many, other) with Western digits", () => {
	const arForms = {
		zero: "لا توجد أسنان ({count})",
		one: "سن واحد ({count})",
		two: "سنان ({count})",
		few: "{count} أسنان",
		many: "{count} سناً",
		other: "{count} سن",
	};

	assert.equal(selectPluralCategory("ar-AE", 0), "zero");
	assert.equal(selectPluralCategory("ar-AE", 1), "one");
	assert.equal(selectPluralCategory("ar-AE", 2), "two");
	assert.equal(selectPluralCategory("ar-AE", 5), "few");
	assert.equal(selectPluralCategory("ar-AE", 15), "many");
	assert.equal(selectPluralCategory("ar-AE", 100), "other");

	assert.equal(formatPlural("ar-AE", 0, arForms), "لا توجد أسنان (0)");
	assert.equal(formatPlural("ar-AE", 1, arForms), "سن واحد (1)");
	assert.equal(formatPlural("ar-AE", 2, arForms), "سنان (2)");
	assert.equal(formatPlural("ar-AE", 5, arForms), "5 أسنان");
	assert.equal(formatPlural("ar-AE", 15, arForms), "15 سناً");
	assert.equal(formatPlural("ar-AE", 100, arForms), "100 سن");
});

test("I18N-10 formatPlural handles Russian (1/2/5/11/21/22/25), English (0/1/2), and Kazakh (1/2/5)", () => {
	const ruForms = {
		one: "{count} согласие",
		few: "{count} согласия",
		many: "{count} согласий",
		other: "{count} согласий",
	};
	assert.equal(formatPlural("ru-RU", 1, ruForms), "1 согласие");
	assert.equal(formatPlural("ru-RU", 2, ruForms), "2 согласия");
	assert.equal(formatPlural("ru-RU", 3, ruForms), "3 согласия");
	assert.equal(formatPlural("ru-RU", 5, ruForms), "5 согласий");
	assert.equal(formatPlural("ru-RU", 11, ruForms), "11 согласий");
	assert.equal(formatPlural("ru-RU", 21, ruForms), "21 согласие");
	assert.equal(formatPlural("ru-RU", 22, ruForms), "22 согласия");
	assert.equal(formatPlural("ru-RU", 25, ruForms), "25 согласий");

	const enForms = {
		one: "{count} tooth",
		other: "{count} teeth",
	};
	assert.equal(formatPlural("en-US", 0, enForms), "0 teeth");
	assert.equal(formatPlural("en-US", 1, enForms), "1 tooth");
	assert.equal(formatPlural("en-US", 4, enForms), "4 teeth");

	const kkForms = {
		one: "{count} тіс",
		other: "{count} тіс",
	};
	assert.equal(formatPlural("kk-KZ", 1, kkForms), "1 тіс");
	assert.equal(formatPlural("kk-KZ", 5, kkForms), "5 тіс");

	// Graceful handling of malformed locale / non-finite numbers
	assert.equal(formatPlural("invalid_locale!!!", Number.NaN, enForms), "0 teeth");
});

test("I18N-03 StructuredApiError Zod contract validates envelopes and rejects malformed/legacy payloads", () => {
	const envelope = createStructuredApiErrorEnvelope({
		code: CANONICAL_API_ERROR_CODES.APPOINTMENT_CONFLICT,
		params: { time: "14:00", chair: 2 },
		retryable: false,
		recoveryAction: "refresh_entity",
		message: "Время 14:00 уже занято",
	});

	assert.equal(isStructuredApiErrorEnvelope(envelope), true);
	const parsed = structuredApiErrorEnvelopeSchema.safeParse(envelope);
	assert.equal(parsed.success, true);

	const extracted = parseStructuredApiError(envelope);
	assert.ok(extracted !== null);
	assert.equal(extracted.code, "APPOINTMENT_CONFLICT");
	assert.equal(extracted.params?.time, "14:00");
	assert.equal(extracted.retryable, false);
	assert.equal(extracted.recoveryAction, "refresh_entity");

	// Legacy string errors return null so apiResponseHandler preserves 100% fallback compatibility
	assert.equal(parseStructuredApiError({ error: "Старое сообщение" }), null);
	assert.equal(parseStructuredApiError({ message: "Ошибка" }), null);

	// Invalid lowercase code fails strict Zod schema
	assert.equal(
		structuredApiErrorEnvelopeSchema.safeParse({
			ok: false,
			error: { code: "bad-lowercase", message: "oops" },
		}).success,
		false,
	);
});
