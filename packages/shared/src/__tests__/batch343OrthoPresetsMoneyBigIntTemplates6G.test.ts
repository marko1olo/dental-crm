/**
 * batch343OrthoPresetsMoneyBigIntTemplates6G.test.ts
 *
 * 6G behavioral & boundary verification for Batch343 (@dental/shared):
 * 1. DIRECTOR_AI_REPORT_TEMPLATE omits vendor branding ("DENTE") and uses Russian labels / yo spelling.
 * 2. formatTimelineA4Summary omits hardcoded "DENTE Dental CRM" and supports optional clinicName.
 * 3. money.ts BigInt safety contracts:
 *    - assertIntegerKopecks throws RangeError outside ±Number.MAX_SAFE_INTEGER
 *    - kopecksToRubles throws RangeError on BOTH unsafe finite numbers AND unsafe bigints
 *      (9007199254740993n / -9007199254740993n, never silently rounding to .92)
 *    - formatKopecksToRubles remains exact beyond Number.MAX_SAFE_INTEGER
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	formatPatientTimelineChronology,
	formatTimelineA4Summary,
	type PatientTimelineEvent,
} from "../clinical/patientTimelineEngine.js";
import {
	DIRECTOR_AI_REPORT_TEMPLATE,
	GENERAL_TEMPLATES_HTML,
} from "../documents/templates/generalContracts/templateGenerators.js";
import {
	assertIntegerKopecks,
	formatKopecksToRubles,
	kopecksToRubles,
} from "../money.js";

const SAMPLE_EVENT: PatientTimelineEvent = {
	id: "b343-evt-1",
	patientId: "b343-pat-1",
	category: "clinical",
	eventType: "treatment.performed",
	title: "Осмотр полости рта",
	occurredAt: "2026-12-30T10:00:00.000Z",
	sourceTable: "visits",
	sourceId: "b343-visit-1",
};

describe("Batch343 — Shared templates debranding, timeline footer, and BigInt money contracts (6G)", () => {
	it("1. DIRECTOR_AI_REPORT_TEMPLATE removes vendor DENTE branding and uses ИИ-ассистент клиники / ПРИЁМА", () => {
		assert.equal(GENERAL_TEMPLATES_HTML["director-ai-report"], DIRECTOR_AI_REPORT_TEMPLATE);
		assert.ok(DIRECTOR_AI_REPORT_TEMPLATE.includes("Аналитика клиники"));
		assert.ok(DIRECTOR_AI_REPORT_TEMPLATE.includes("ИИ-ассистент клиники"));
		assert.ok(DIRECTOR_AI_REPORT_TEMPLATE.includes("СВОДНЫЕ ПОКАЗАТЕЛИ ПРИЁМА"));
		assert.ok(DIRECTOR_AI_REPORT_TEMPLATE.includes("Генеральный директор"));

		assert.equal(DIRECTOR_AI_REPORT_TEMPLATE.includes("Аналитика DENTE"), false);
		assert.equal(DIRECTOR_AI_REPORT_TEMPLATE.includes("AI Ассистент DENTE"), false);
		assert.equal(DIRECTOR_AI_REPORT_TEMPLATE.includes("DENTE"), false);
		assert.equal(DIRECTOR_AI_REPORT_TEMPLATE.includes("ПРИЕМА"), false);
	});

	it("2. formatTimelineA4Summary drops DENTE Dental CRM vendor footer and appends optional clinicName cleanly", () => {
		const withoutClinic = formatTimelineA4Summary([SAMPLE_EVENT], "Иванов Иван", "01.02.1990");
		assert.ok(
			withoutClinic.includes("Документ сформирован в медицинской информационной системе."),
		);
		assert.equal(withoutClinic.includes("DENTE Dental CRM"), false);
		assert.equal(withoutClinic.includes("DENTE"), false);
		assert.equal(withoutClinic.includes("()"), false);
		assert.equal(/\p{Extended_Pictographic}/u.test(withoutClinic), false);

		const whitespaceClinic = formatTimelineA4Summary([SAMPLE_EVENT], "Иванов Иван", "01.02.1990", "   ");
		assert.ok(
			whitespaceClinic.includes("Документ сформирован в медицинской информационной системе."),
		);
		assert.equal(whitespaceClinic.includes("()"), false);

		const withClinic = formatPatientTimelineChronology(
			[SAMPLE_EVENT],
			"Иванов Иван",
			"01.02.1990",
			"  ООО «Здоровье»  ",
		);
		assert.ok(
			withClinic.includes(
				"Документ сформирован в медицинской информационной системе (ООО «Здоровье»).",
			),
		);
		assert.equal(withClinic.includes("DENTE"), false);
	});

	it("3. money.ts enforces RangeError in assertIntegerKopecks and kopecksToRubles for both unsafe numbers and unsafe bigints", () => {
		const maxSafe = BigInt(Number.MAX_SAFE_INTEGER); // 9_007_199_254_740_991n
		const minSafe = BigInt(Number.MIN_SAFE_INTEGER); // -9_007_199_254_740_991n
		const overOne = maxSafe + 1n; // 9_007_199_254_740_992n
		const overOdd = 9_007_199_254_740_993n; // MAX_SAFE_INTEGER + 2n
		const underOne = minSafe - 1n; // -9_007_199_254_740_992n
		const underOdd = -9_007_199_254_740_993n; // -MAX_SAFE_INTEGER - 2n

		// Exact safe boundaries allowed by assertIntegerKopecks & kopecksToRubles
		assert.doesNotThrow(() => assertIntegerKopecks(maxSafe));
		assert.doesNotThrow(() => assertIntegerKopecks(minSafe));
		assert.equal(kopecksToRubles(maxSafe), 90_071_992_547_409.91);
		assert.equal(kopecksToRubles(minSafe), -90_071_992_547_409.91);

		// Out-of-range bigints rejected loudly by both assertIntegerKopecks and kopecksToRubles
		for (const bad of [overOne, overOdd, underOne, underOdd, 10_000_000_000_000_003n]) {
			assert.throws(() => assertIntegerKopecks(bad), RangeError);
			assert.throws(() => kopecksToRubles(bad), RangeError);
		}

		// kopecksToRubles rejects unsafe finite numbers while preserving normal and NaN/Infinity contracts
		assert.throws(() => kopecksToRubles(Number.MAX_SAFE_INTEGER + 1), RangeError);
		assert.throws(() => kopecksToRubles(Number.MIN_SAFE_INTEGER - 1), RangeError);
		assert.equal(kopecksToRubles(Number.MAX_SAFE_INTEGER), 90_071_992_547_409.91);
		assert.equal(kopecksToRubles(15050), 150.5);
		assert.equal(kopecksToRubles(-4275n), -42.75);
		assert.equal(kopecksToRubles(0n), 0);
		assert.equal(kopecksToRubles(Number.NaN), 0);
		assert.equal(kopecksToRubles(Number.POSITIVE_INFINITY), 0);

		// Lossless string formatting remains exact beyond Number.MAX_SAFE_INTEGER
		assert.equal(formatKopecksToRubles(overOdd), "90071992547409.93");
		assert.equal(formatKopecksToRubles(underOdd), "-90071992547409.93");
	});
});
