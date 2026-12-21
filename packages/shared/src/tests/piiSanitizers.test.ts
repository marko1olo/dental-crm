/**
 * S16-F01/F02 — 152-ФЗ PII sanitizers regression tests.
 *
 * Path A (audit events): sanitizeAuditPayload (auditJournal.ts) — journal
 * entries persisted to clinical_audit_logs.meta.
 * Path B (error logs): sanitizePayload/sanitizeString (sanitizer.ts) — what
 * requestLoggingPlugin onError feeds request body/query/error through.
 *
 * Acceptance: all 5 PII fields (phone/snils/fullName/birthDate/fio) are
 * masked on both paths, RF and E.164 phone formats are masked in freeform
 * strings, and invalid numbers / FIO strings are NOT masked.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeAuditPayload } from "../logging/auditJournal.js";
import { sanitizePayload, sanitizeString } from "../logging/sanitizer.js";

const RF_PHONE = "+7 999 123-45-67";
const E164_PHONE = "+442079460958";

function hasLeak(value: unknown, needle: string): boolean {
	return JSON.stringify(value).includes(needle);
}

describe("S16-F01: audit event sanitizers mask PII (152-ФЗ)", () => {
	it("masks all 5 PII keys on audit journal events", () => {
		const out = sanitizeAuditPayload({
			phone: RF_PHONE,
			phoneNumber: "+79991234567",
			snils: "112-234-567 89",
			fullName: "Иванов Иван Иванович",
			fio: "Петров Пётр Петрович",
			birthDate: "1990-05-14",
			eventType: "patient.updated", // не-ПДн ключ должен выжить
		});
		for (const key of ["phone", "phoneNumber", "snils", "fullName", "fio", "birthDate"]) {
			assert.equal(out[key], "[REDACTED]", `key ${key} must be redacted`);
		}
		assert.equal(out.eventType, "patient.updated", "non-PII keys must survive");
	});

	it("masks PII keys nested inside payload objects and arrays", () => {
		const out = sanitizeAuditPayload({
			newState: {
				contacts: [{ phone: RF_PHONE }],
				patient: { fio: "Сидоров С.С.", birthDate: "1985-01-01" },
			},
			tags: [{ fullName: "Иванова Анна" }],
		});
		assert.equal(hasLeak(out, RF_PHONE), false, "nested phone must be redacted");
		assert.equal(hasLeak(out, "Сидоров"), false);
		assert.equal(hasLeak(out, "1985-01-01"), false);
		assert.equal(hasLeak(out, "Иванова"), false);
	});

	it("masks RF and E.164 phone numbers inside freeform audit strings", () => {
		const out = sanitizeAuditPayload({
			note: `Пациент звонил: ${RF_PHONE}, повторно: ${E164_PHONE}`,
			tags: ["звонок с 8 (912) 000-11-22 подтверждён"],
		});
		assert.equal(hasLeak(out, "999 123"), false, "RF phone must be masked");
		assert.equal(hasLeak(out, "442079460958"), false, "E.164 must be masked");
		assert.equal(hasLeak(out, "912) 000-11-22"), false, "spaced RF phone must be masked");
		assert.equal(
			hasLeak(out, "[ТЕЛЕФОН_СКРЫТ]") || hasLeak(out, "[REDACTED_PHONE]"),
			true,
			"mask marker expected",
		);
	});
});

describe("S16-F02: error-log sanitizers mask PII (152-ФЗ)", () => {
	it("masks all 5 PII keys on Fastify error-log body/query payload", () => {
		const body = {
			phone: "+7 999 000-11-22",
			snils: "123-456-789 00",
			fullName: "Иванов Иван Иванович",
			birthDate: "1990-05-14",
			fio: "Петров Пётр Петрович",
			harmless: "окей",
		};
		const out = sanitizePayload({ ...body }) as Record<string, unknown>;
		for (const key of ["phone", "snils", "fullName", "birthDate", "fio"]) {
			assert.notEqual(out[key], body[key as keyof typeof body], `${key} must be masked`);
		}
		assert.equal(out.harmless, "окей", "non-PII keys must survive");
	});

	it("masks phone numbers inside freeform error messages and stacks", () => {
		const masked = sanitizeString(
			`ValidationError у пациента ${RF_PHONE} (alt ${E164_PHONE})`,
		);
		assert.equal(hasLeak(masked, "999 123"), false);
		assert.equal(hasLeak(masked, "442079460958"), false);
	});

	it("masks E.164 and compact RF phones without separators", () => {
		assert.equal(hasLeak(sanitizeString("+79991234567"), "79991234567"), false);
		assert.equal(hasLeak(sanitizeString("8 (999) 123-45-67"), "9991234567"), false);
	});
});

describe("S16 negative: phone regex must not over-mask", () => {
	it("does not mask invalid / short number-like sequences", () => {
		const samples = [
			"+123456", // слишком коротко для E.164
			"1234567", // 7 цифр без префикса +7/8 — не телефон и не паспорт/СНИЛС
			"+7 123", // обрывок
			"ticket +7123456", // 7 цифр после + — короче минимального E.164 (9+)
		];
		for (const s of samples) {
			const masked = sanitizeString(s);
			assert.equal(masked, s, `"${s}" must stay untouched, got "${masked}"`);
		}
	});

	it("does not treat FIO strings as phone numbers and vice versa", () => {
		const fio = "Иванов Иван Иванович";
		assert.equal(sanitizeString(fio), fio, "FIO must not be masked");
		const out = sanitizePayload({ fio: "+7 999 123-45-67" }) as Record<string, unknown>;
		assert.equal(
			out.fio !== "+7 999 123-45-67",
			true,
			"phone value under fio key must not leak raw",
		);
	});

	it("does not corrupt SNILS / passport sequences with the phone mask", () => {
		const snils = sanitizeString("СНИЛС 123-456-789 00");
		assert.equal(hasLeak(snils, "123-456"), false, "SNILS still masked by its own pattern");
		assert.equal(hasLeak(snils, "***-***-*** 00"), true, "SNILS mask shape preserved");

		const passport = sanitizeString("Паспорт 45 08 123456");
		assert.equal(hasLeak(passport, "4508"), false, "passport masked by its own pattern");
	});
});

describe("152-ФЗ email & local filesystem path masking (oxreport parity)", () => {
	it("masks emails with dots, plus tags, Cyrillic local parts and Cyrillic domains", () => {
		assert.equal(
			sanitizeString("Связь: ivan.petrov+ct@clinic.ru"),
			"Связь: [ПОЧТА_СКРЫТА]",
		);
		assert.equal(
			sanitizeString("Почта врача: dr-smirnov@клиника.рф и иван.петров+1@почта.рф"),
			"Почта врача: [ПОЧТА_СКРЫТА] и [ПОЧТА_СКРЫТА]",
		);
		assert.equal(hasLeak(sanitizeString("user.name+tag@example.org"), "example.org"), false);
	});

	it("masks Windows and POSIX local paths while preserving file extensions and hiding FIO", () => {
		assert.equal(
			sanitizeString("Ошибка: C:\\Users\\Иванов Иван\\KT\\scan.dcm не найден"),
			"Ошибка: [ПУТЬ_СКРЫТ].dcm не найден",
		);
		assert.equal(
			sanitizeString('Файл "C:\\Users\\Иванов Иван\\Мои снимки\\КТ Петров.dcm" повреждён'),
			'Файл "[ПУТЬ_СКРЫТ].dcm" повреждён',
		);
		assert.equal(
			sanitizeString("Открыт C:\\temp\\a.png и C:\\Users\\Иванов\\b.dcm"),
			"Открыт [ПУТЬ_СКРЫТ].png и [ПУТЬ_СКРЫТ].dcm",
		);
		assert.equal(
			sanitizeString("Архив /home/ivanov/scan.zip повреждён."),
			"Архив [ПУТЬ_СКРЫТ].zip повреждён.",
		);
		assert.equal(
			sanitizeString("Снимок /Users/Иванов Иван/Downloads/photo.png."),
			"Снимок [ПУТЬ_СКРЫТ].png.",
		);
		assert.equal(
			sanitizeString("Путь file:///C:/Users/Ivanov/ct.dcm"),
			"Путь [ПУТЬ_СКРЫТ].dcm",
		);
		assert.equal(
			sanitizeString("Каталог C:\\Users\\i.ivanov\\KT\\series"),
			"Каталог [ПУТЬ_СКРЫТ]",
		);
		assert.equal(
			sanitizeString("Сетевой путь \\\\nas-clinic\\scans\\Иванов Иван\\ct_01.dcm"),
			"Сетевой путь [ПУТЬ_СКРЫТ].dcm",
		);
		assert.equal(
			sanitizeString('Файл "\\\\nas-clinic\\share\\Петров Пётр\\архив.zip" не открывается'),
			'Файл "[ПУТЬ_СКРЫТ].zip" не открывается',
		);
	});

	it("does not trigger false positives on API paths, web URLs, or normal error strings", () => {
		const samples = [
			"/api/patients/create?token=[СКРЫТО]",
			"https://crm.dente.ru/home/dashboard",
			"https://api.dente.ru/integrations/egisz?clinic_id=org-01",
			"TypeError: Cannot read properties of undefined",
			"Invalid host foo@localhost",
			"Check @mention in comment",
		];
		for (const sample of samples) {
			assert.equal(sanitizeString(sample), sample, `"${sample}" must stay untouched`);
		}
	});

	it("processes a 20 KB log line without email or paths in linear time (< 5 ms)", () => {
		const longLine = "ok=true status=200 latency_ms=12 msg=heartbeat ".repeat(440);
		assert.ok(longLine.length >= 20_000, `expected >= 20 KB, got ${longLine.length}`);
		// Warm up regex engine once
		sanitizeString("warmup=true");
		const start = performance.now();
		const out = sanitizeString(longLine);
		const elapsedMs = performance.now() - start;
		assert.equal(out, longLine);
		assert.ok(elapsedMs < 5, `expected < 5 ms for 20 KB clean log, took ${elapsedMs.toFixed(2)} ms`);
	});
});

function readProp(obj: unknown, key: string): unknown {
	if (typeof obj !== "object" || obj === null) return undefined;
	return Reflect.get(obj, key);
}
