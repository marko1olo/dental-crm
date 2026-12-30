/**
 * batch329BeforeAfterAndSharePercentBigInt6G.test.ts
 *
 * 6G behavioral, boundary, and security tests for Batch329:
 * 1. createEmptyOrthodonticSession returns "" (no "ООО «Денте Стоматология»" phantom)
 *    when clinicName is omitted, empty, or whitespace, trims explicit clinicName, and
 *    passes orthodonticPhotoSessionSchema validation cleanly.
 * 2. renderOrthodonticPresentationHtml omits empty <div class="clinic-title"></div>
 *    for blank clinicName, escapes XSS payloads in clinicName, sanitizes/escapes image URLs
 *    (blocking javascript: / quote-breakout / data:image/svg+xml while keeping https:// and
 *    raster data:image/jpeg;base64,... intact).
 * 3. calculateKopecksSharePercent & calculateMarginPercentFromKopecks use exact BigInt
 *    arithmetic (no Number(bigint) drift beyond MAX_SAFE_INTEGER, exact half-up rounding,
 *    odd/even denominators, part > total, negatives, zero, -0 prevention, decimals bounds,
 *    non-finite & non-positive denominators, mixed bigint/float inputs).
 * 4. CLINIC_DOCUMENT_TEMPLATE_VARIABLES contains no "ООО Денте" phantom exampleValue.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateKopecksSharePercent,
	calculateMarginPercentFromKopecks,
	CLINIC_DOCUMENT_TEMPLATE_VARIABLES,
	createEmptyOrthodonticSession,
	orthodonticPhotoSessionSchema,
	renderOrthodonticPresentationHtml,
	updateSlotPhoto,
} from "../index.js";

describe("Batch329 — beforeAfterComparator zero-phantom, HTML safety & share-percent BigInt (6G)", () => {
	it("1. createEmptyOrthodonticSession emits '' for omitted/empty/whitespace clinicName and validates against schema", () => {
		for (const rawClinic of [undefined, "", "   \t\n  "]) {
			const session = createEmptyOrthodonticSession({
				patientId: "pat-b329-1",
				patientName: "Тестовый Пациент",
				doctorName: "Тестовый Врач",
				...(rawClinic !== undefined ? { clinicName: rawClinic } : {}),
			});
			assert.equal(session.clinicName, "");
			assert.equal(session.clinicName.includes("Денте"), false);
			assert.equal(session.clinicName.includes("ООО"), false);
			const parsed = orthodonticPhotoSessionSchema.parse(session);
			assert.equal(parsed.clinicName, "");
		}

		const explicit = createEmptyOrthodonticSession({
			patientId: "pat-b329-2",
			patientName: "Тестовый Пациент",
			doctorName: "Тестовый Врач",
			clinicName: "  Клиника Восток  ",
		});
		assert.equal(explicit.clinicName, "Клиника Восток");
		assert.equal(orthodonticPhotoSessionSchema.parse(explicit).clinicName, "Клиника Восток");
	});

	it("2. renderOrthodonticPresentationHtml omits empty clinic-title div, escapes XSS, and sanitizes image URLs", () => {
		const blankSession = createEmptyOrthodonticSession({
			patientId: "pat-b329-3",
			patientName: "Тестовый Пациент",
			doctorName: "Тестовый Врач",
			clinicName: "   ",
		});
		const blankHtml = renderOrthodonticPresentationHtml(blankSession);
		assert.equal(blankHtml.includes('class="clinic-title"'), false);
		assert.equal(blankHtml.includes("Денте Стоматология"), false);
		assert.equal(blankHtml.includes("ООО «Денте"), false);
		assert.ok(blankHtml.includes("Ортодонтический диагностический фотопротокол (8 ракурсов)"));

		let xssSession = createEmptyOrthodonticSession({
			patientId: "pat-b329-4",
			patientName: "Пациент",
			doctorName: "Врач",
			clinicName: '<script>alert("xss")</script> Клиника',
		});
		xssSession = updateSlotPhoto(xssSession, "extraoral_face_rest", {
			imageUrl: "javascript:alert(1)",
		});
		xssSession = updateSlotPhoto(xssSession, "extraoral_face_smile", {
			imageUrl: 'https://example.org/a.jpg" onerror="alert(2)',
		});
		xssSession = updateSlotPhoto(xssSession, "extraoral_profile", {
			imageUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
		});
		xssSession = updateSlotPhoto(xssSession, "intraoral_frontal_occlusion", {
			imageUrl: "https://example.org/front.jpg?a=1&b=2",
		});
		xssSession = updateSlotPhoto(xssSession, "intraoral_upper_arch", {
			imageUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
		});

		const compareBefore = updateSlotPhoto(
			createEmptyOrthodonticSession({
				patientId: "pat-b329-4",
				patientName: "Пациент",
				doctorName: "Врач",
				clinicName: "",
				stage: "pre_treatment",
			}),
			"extraoral_face_rest",
			{ imageUrl: "javascript:alert(3)" },
		);

		const xssHtml = renderOrthodonticPresentationHtml(xssSession, compareBefore);
		assert.equal(xssHtml.includes("<script>"), false);
		assert.ok(xssHtml.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; Клиника"));
		assert.equal(xssHtml.includes("javascript:alert"), false);
		assert.equal(xssHtml.includes("onerror="), false);
		assert.equal(xssHtml.includes("data:image/svg+xml"), false);
		assert.equal(xssHtml.includes("?a=1&b=2"), false);
		assert.ok(
			xssHtml.includes('src="https://example.org/front.jpg?a=1&amp;b=2" alt="Фронт в окклюзии" class="photo-img"'),
		);
		assert.ok(
			xssHtml.includes('src="https://example.org/front.jpg?a=1&amp;b=2" alt="После: Фронт в окклюзии" class="comp-img"'),
		);
		assert.ok(xssHtml.includes('src="data:image/jpeg;base64,/9j/4AAQSkZJRg=="'));
	});

	it("3. calculateKopecksSharePercent & alias compute exact BigInt half-up shares across boundaries", () => {
		// Exact half-up boundary where Number(bigint) silently rounds 15_004_999_999_999_999n up to ...000 -> 15.01
		const total17 = 100_000_000_000_000_000n;
		const belowHalfBp = 15_004_999_999_999_999n;
		const exactHalfBp = 15_005_000_000_000_000n;
		assert.equal(calculateKopecksSharePercent(belowHalfBp, total17, 2), 15);
		assert.equal(calculateKopecksSharePercent(exactHalfBp, total17, 2), 15.01);
		assert.equal(
			Math.round((Number(belowHalfBp) * 10_000) / Number(total17)) / 100,
			15.01,
		);

		// Safe integer number whose product with basisMultiplier overflows MAX_SAFE_INTEGER in float math
		const unsafeOdd = 9_007_199_254_740_993n;
		assert.equal(calculateKopecksSharePercent(unsafeOdd, unsafeOdd, 4), 100);
		assert.equal(calculateKopecksSharePercent(unsafeOdd, unsafeOdd * 2n, 2), 50);
		assert.equal(calculateKopecksSharePercent(unsafeOdd * 3n, unsafeOdd * 2n, 1), 150);
		assert.equal(calculateKopecksSharePercent(unsafeOdd, 0n, 1), 0);
		assert.equal(calculateKopecksSharePercent(unsafeOdd, -5n, 1), 0);

		// Exact remainder * 2n >= totalBig on odd and even denominators
		assert.equal(calculateKopecksSharePercent(1n, 2000n, 1), 0.1);
		assert.equal(calculateKopecksSharePercent(1n, 2001n, 1), 0);
		assert.equal(calculateKopecksSharePercent(-1n, 2000n, 1), -0.1);
		assert.equal(Object.is(calculateKopecksSharePercent(-1n, 2001n, 1), 0), true);
		assert.equal(calculateKopecksSharePercent(-5n, 10n, 0), -50);
		assert.equal(calculateMarginPercentFromKopecks(-15_050n, 100_000n, 1), -15.1);
		assert.equal(calculateKopecksSharePercent(15_000n, 10_000n, 1), 150);
		assert.equal(calculateKopecksSharePercent(0n, 100_000n, 2), 0);

		// Safe integer number path with large decimals=4
		assert.equal(calculateKopecksSharePercent(1, 3, 4), 33.3333);
		assert.equal(calculateKopecksSharePercent(2, 3, 4), 66.6667);
		assert.equal(calculateKopecksSharePercent(9_007_199_254_740_991, 9_007_199_254_740_991, 4), 100);

		// Invalid decimals default to 1; non-finite inputs return 0; mixed bigint+float falls back cleanly
		assert.equal(calculateKopecksSharePercent(1, 3, -1), 33.3);
		assert.equal(calculateKopecksSharePercent(1, 3, 5), 33.3);
		assert.equal(calculateKopecksSharePercent(1, 3, 1.5), 33.3);
		assert.equal(calculateKopecksSharePercent(1, 3, Number.NaN), 33.3);
		assert.equal(calculateKopecksSharePercent(Number.NaN, 100, 1), 0);
		assert.equal(calculateKopecksSharePercent(100, Number.POSITIVE_INFINITY, 1), 0);
		assert.equal(calculateKopecksSharePercent(50n, 100.5, 1), 49.8);
	});

	it("4. CLINIC_DOCUMENT_TEMPLATE_VARIABLES carries no phantom brand or generic 'Стоматологическая клиника' exampleValue", () => {
		const companyToken = CLINIC_DOCUMENT_TEMPLATE_VARIABLES.find(
			(v) => v.token === "КомпанияНазвание",
		);
		assert.ok(companyToken);
		assert.equal(companyToken.exampleValue.includes("Денте"), false);
		assert.equal(companyToken.exampleValue.includes("ООО"), false);
		assert.equal(companyToken.exampleValue.includes("Стоматологическая клиника"), false);
		assert.equal(companyToken.exampleValue, "Пример названия клиники");
	});
});
