/**
 * batch354TimelineTzRelShotAngle6G.test.ts
 *
 * 6G behavioral, boundary, and 3-TZ verification for Batch354 (@dental/shared):
 * 1. formatTimelineA4Summary uses clinicTimezone SSOT (formatInClinicTz) instead of host OS TZ,
 *    handles midnight/year-boundary across Europe/Moscow, Europe/Samara, Asia/Vladivostok,
 *    falls back cleanly to Europe/Moscow on empty/invalid zones, and preserves invalid dates.
 * 2. formatKinshipSummaryA4 removes hardcoded "DENTE Dental CRM" branding and supports optional
 *    clinicName (matching formatTimelineA4Summary from Batch343).
 * 3. SMILE_ARC_LABELS_RU.flat uses proper Russian ё spelling ("Уплощённая", "краёв").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	formatPatientTimelineChronology,
	formatTimelineA4Summary,
	type PatientTimelineEvent,
} from "../clinical/patientTimelineEngine.js";
import { SMILE_ARC_LABELS_RU } from "../diagnostics/photoProtocol/shotAngleClassifier.js";
import {
	formatKinshipSummaryA4,
	type PatientRelationship,
} from "../patients/patientRelationshipsSchema.js";
import { formatInClinicTz } from "../time/clinicTime.js";

const YEAR_BOUNDARY_EVENT: PatientTimelineEvent = {
	id: "b354-evt-tz-1",
	patientId: "b354-pat-1",
	category: "clinical",
	eventType: "treatment.performed",
	title: "Ночной осмотр по острой боли",
	occurredAt: "2026-12-31T20:30:00.000Z",
	sourceTable: "visits",
	sourceId: "b354-visit-1",
};

const SAMPLE_RELATIONSHIP: PatientRelationship = {
	id: "50000000-0000-4000-8000-000000000001",
	patientId: "50000000-0000-4000-8000-000000000002",
	relatedPatientId: "50000000-0000-4000-8000-000000000003",
	relatedPatientName: "Соколова Анна Петровна",
	relationshipType: "parent",
	inverseType: "child",
	canSignConsent: true,
	isFinancialPayer: true,
	isEmergencyContact: true,
	notes: null,
	createdAt: "2026-12-30T10:00:00.000Z",
};

function extractGeneratedHeader(summary: string): string {
	const match = /Дата формирования реестра: (\d{2}\.\d{2}\.\d{4} \d{2}:\d{2})/.exec(summary);
	assert.ok(match?.[1], "Header must contain formatted generation timestamp");
	return match[1];
}

describe("Batch354 — Timeline 3-TZ SSOT, Kinship debranding, ShotAngle yo spelling (6G)", () => {
	it("1. formatTimelineA4Summary formats event & header timestamps strictly in clinicTimezone across 3 timezones", () => {
		const moscow = formatTimelineA4Summary(
			[YEAR_BOUNDARY_EVENT],
			"Иванов Иван",
			"10.05.1991",
			"ООО «Здоровье»",
			"Europe/Moscow",
		);
		const samara = formatTimelineA4Summary(
			[YEAR_BOUNDARY_EVENT],
			"Иванов Иван",
			"10.05.1991",
			"ООО «Здоровье»",
			"Europe/Samara",
		);
		const vladivostok = formatTimelineA4Summary(
			[YEAR_BOUNDARY_EVENT],
			"Иванов Иван",
			"10.05.1991",
			"ООО «Здоровье»",
			"Asia/Vladivostok",
		);

		assert.ok(moscow.includes("[001] 31.12.2026 23:30 | [КЛИНИКА]"), `Expected MSK 31.12.2026 23:30, got:\n${moscow}`);
		assert.ok(samara.includes("[001] 01.01.2027 00:30 | [КЛИНИКА]"), `Expected SAM 01.01.2027 00:30, got:\n${samara}`);
		assert.ok(vladivostok.includes("[001] 01.01.2027 06:30 | [КЛИНИКА]"), `Expected VVO 01.01.2027 06:30, got:\n${vladivostok}`);

		const nowBefore = new Date();
		const mskHeader = extractGeneratedHeader(
			formatTimelineA4Summary([], "Тест", undefined, undefined, "Europe/Moscow"),
		);
		const vvoHeader = extractGeneratedHeader(
			formatTimelineA4Summary([], "Тест", undefined, undefined, "Asia/Vladivostok"),
		);
		const nowAfter = new Date();
		const allowedMsk = new Set([
			formatInClinicTz(nowBefore, "Europe/Moscow", "DD.MM.YYYY HH:mm"),
			formatInClinicTz(nowAfter, "Europe/Moscow", "DD.MM.YYYY HH:mm"),
		]);
		const allowedVvo = new Set([
			formatInClinicTz(nowBefore, "Asia/Vladivostok", "DD.MM.YYYY HH:mm"),
			formatInClinicTz(nowAfter, "Asia/Vladivostok", "DD.MM.YYYY HH:mm"),
		]);
		assert.ok(allowedMsk.has(mskHeader), `Header MSK mismatch: ${mskHeader}`);
		assert.ok(allowedVvo.has(vvoHeader), `Header VVO mismatch: ${vvoHeader}`);
		assert.notEqual(mskHeader, vvoHeader);

		// Alias parity check
		assert.equal(
			formatPatientTimelineChronology(
				[YEAR_BOUNDARY_EVENT],
				"Иванов Иван",
				"10.05.1991",
				undefined,
				"Asia/Vladivostok",
			).includes("01.01.2027 06:30"),
			true,
		);
	});

	it("2. formatTimelineA4Summary falls back to Europe/Moscow on missing/blank/invalid TZ and preserves invalid event dates", () => {
		const fallbackDefault = formatTimelineA4Summary([YEAR_BOUNDARY_EVENT], "Петров Пётр");
		const fallbackBlank = formatTimelineA4Summary([YEAR_BOUNDARY_EVENT], "Петров Пётр", undefined, undefined, "   ");
		const fallbackInvalid = formatTimelineA4Summary([YEAR_BOUNDARY_EVENT], "Петров Пётр", undefined, undefined, "+04:00");

		assert.ok(fallbackDefault.includes("31.12.2026 23:30"));
		assert.ok(fallbackBlank.includes("31.12.2026 23:30"));
		assert.ok(fallbackInvalid.includes("31.12.2026 23:30"));

		const invalidDateEvent: PatientTimelineEvent = {
			...YEAR_BOUNDARY_EVENT,
			id: "b354-evt-bad-date",
			occurredAt: "not-a-timestamp",
		};
		const withBadDate = formatTimelineA4Summary([invalidDateEvent], "Петров Пётр", undefined, undefined, "Europe/Samara");
		assert.ok(withBadDate.includes("[001] not-a-timestamp | [КЛИНИКА]"));

		const withEmptyDate = formatTimelineA4Summary(
			[{ ...invalidDateEvent, occurredAt: "" }],
			"Петров Пётр",
			undefined,
			undefined,
			"Europe/Samara",
		);
		assert.ok(withEmptyDate.includes("[001] Не указано | [КЛИНИКА]"));
	});

	it("3. formatKinshipSummaryA4 drops DENTE Dental CRM footer and supports optional clinicName cleanly", () => {
		const withoutClinic = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь");
		assert.ok(withoutClinic.includes("Документ сформирован в медицинской информационной системе."));
		assert.equal(withoutClinic.includes("DENTE Dental CRM"), false);
		assert.equal(withoutClinic.includes("DENTE"), false);
		assert.equal(withoutClinic.includes("()"), false);
		assert.equal(/\p{Extended_Pictographic}/u.test(withoutClinic), false);

		const withWhitespaceClinic = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", "   ");
		assert.ok(withWhitespaceClinic.includes("Документ сформирован в медицинской информационной системе."));
		assert.equal(withWhitespaceClinic.includes("()"), false);

		const withClinic = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", "  ООО «Улыбка»  ");
		assert.ok(withClinic.includes("Документ сформирован в медицинской информационной системе (ООО «Улыбка»)."));
		assert.equal(withClinic.includes("DENTE"), false);
	});

	it("4. SMILE_ARC_LABELS_RU.flat uses proper Russian ё spelling", () => {
		assert.equal(SMILE_ARC_LABELS_RU.flat, "Уплощённая (Прямая линия режущих краёв)");
		assert.equal(SMILE_ARC_LABELS_RU.flat.includes("Уплощенная"), false);
		assert.equal(SMILE_ARC_LABELS_RU.flat.includes("краев"), false);
	});
});
