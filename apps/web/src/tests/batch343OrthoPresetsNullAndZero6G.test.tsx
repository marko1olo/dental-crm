/**
 * batch343OrthoPresetsNullAndZero6G.test.tsx
 *
 * 6G behavioral & boundary verification for Batch343 (apps/web):
 * - generateOrthodonticDiaryNote distinguishes null/undefined/NaN/Infinity ("не измерено")
 *   from explicit 0 ("0 мм"), negative reverse overjet/overbite ("-2 мм"), and 2.5 ("2.5 мм").
 * - Uses clinicTimezone SSOT instead of raw host local Date.toLocaleDateString across 3 timezones
 *   at the UTC year-boundary midnight rollover.
 * - Omits inaccurate Order 834n statutory leak from the 8-view photo protocol line.
 * - Preserves Russian ё spelling in presets alongside clinical concentrations (37% acid).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OrthodonticPhotoSession } from "@dental/shared";
import {
	ORTHODONTIC_CLINICAL_PRESETS,
	generateOrthodonticDiaryNote,
} from "../components/diagnostics/orthodonticPresets";

function makeSession(
	overjetMm: number | null,
	overbiteMm: number | null,
): OrthodonticPhotoSession {
	return {
		id: "b343-ortho-session-1",
		patientId: "b343-patient-1",
		patientName: "Тестов Алексей",
		doctorName: "Ортодонтов Пётр",
		stage: "pre_treatment",
		sessionDate: "2026-12-31",
		photos: [],
		findings: {
			angleClassMolarRight: "class_1",
			angleClassMolarLeft: "class_1",
			angleClassCanineRight: "class_1",
			angleClassCanineLeft: "class_1",
			overjetMm,
			overbiteMm,
			overbitePercentage: null,
			midlineShiftUpperMm: 0,
			midlineShiftUpperDirection: "none",
			midlineShiftLowerMm: 0,
			midlineShiftLowerDirection: "none",
			smileArc: "consonant",
			crowdingUpper: false,
			crowdingLower: false,
			crossbitePresent: false,
			openBitePresent: false,
			deepBitePresent: false,
			clinicalDiagnosisRu: "",
			recommendationsRu: "",
		},
	};
}

describe("Batch343 — generateOrthodonticDiaryNote null vs 0, clinicTimezone, 834n, and ё (6G)", () => {
	const preset = ORTHODONTIC_CLINICAL_PRESETS[0];

	it("1. renders 'не измерено' for null/NaN/Infinity (never 'норма') and preserves 0 / -2 / 2.5 мм", () => {
		assert.ok(preset);

		const nullNote = generateOrthodonticDiaryNote(preset, makeSession(null, null), "24.12.2026");
		assert.ok(
			nullNote.includes("Сагиттальная щель: не измерено, резцовое перекрытие: не измерено."),
			`Expected 'не измерено' for null findings, got:\n${nullNote}`,
		);
		assert.equal(nullNote.includes("Сагиттальная щель: норма"), false);
		assert.equal(nullNote.includes("резцовое перекрытие: норма"), false);

		const nonFiniteNote = generateOrthodonticDiaryNote(
			preset,
			makeSession(Number.NaN, Number.POSITIVE_INFINITY),
			"24.12.2026",
		);
		assert.ok(
			nonFiniteNote.includes("Сагиттальная щель: не измерено, резцовое перекрытие: не измерено."),
		);

		const zeroNote = generateOrthodonticDiaryNote(preset, makeSession(0, 0), "24.12.2026");
		assert.ok(
			zeroNote.includes("Сагиттальная щель: 0 мм, резцовое перекрытие: 0 мм."),
			`Expected '0 мм' for explicit zero bite, got:\n${zeroNote}`,
		);
		assert.equal(zeroNote.includes("норма"), false);
		assert.equal(zeroNote.includes("не измерено"), false);

		const decimalNote = generateOrthodonticDiaryNote(preset, makeSession(2.5, 3.5), "24.12.2026");
		assert.ok(
			decimalNote.includes("Сагиттальная щель: 2.5 мм, резцовое перекрытие: 3.5 мм."),
		);

		const negativeNote = generateOrthodonticDiaryNote(preset, makeSession(-2, -1), "24.12.2026");
		assert.ok(
			negativeNote.includes("Сагиттальная щель: -2 мм, резцовое перекрытие: -1 мм."),
		);

		const mixedNote = generateOrthodonticDiaryNote(preset, makeSession(0, null), "24.12.2026");
		assert.ok(
			mixedNote.includes("Сагиттальная щель: 0 мм, резцовое перекрытие: не измерено."),
		);
	});

	it("2. formats effective date via clinicTimezone SSOT across 3 timezones at UTC year boundary", () => {
		assert.ok(preset);
		const session = makeSession(null, null);

		// 2026-12-31T20:30:00Z -> Moscow (UTC+3): 31.12.2026; Samara (UTC+4): 01.01.2027; Vladivostok (UTC+10): 01.01.2027
		const mskVsSamaraInstant = new Date("2026-12-31T20:30:00.000Z");
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, undefined, "Europe/Moscow", mskVsSamaraInstant).includes(
				"Дата приёма: 31.12.2026",
			),
		);
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, "   ", "Europe/Samara", mskVsSamaraInstant).includes(
				"Дата приёма: 01.01.2027",
			),
		);
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, undefined, "Asia/Vladivostok", mskVsSamaraInstant).includes(
				"Дата приёма: 01.01.2027",
			),
		);

		// 2026-12-31T14:30:00Z -> Samara (UTC+4): 31.12.2026; Vladivostok (UTC+10): 01.01.2027
		const samaraVsVlatInstant = new Date("2026-12-31T14:30:00.000Z");
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, undefined, "Europe/Samara", samaraVsVlatInstant).includes(
				"Дата приёма: 31.12.2026",
			),
		);
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, undefined, "Asia/Vladivostok", samaraVsVlatInstant).includes(
				"Дата приёма: 01.01.2027",
			),
		);

		// Invalid timezone falls back safely to Europe/Moscow
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, undefined, "Not/A_Zone", mskVsSamaraInstant).includes(
				"Дата приёма: 31.12.2026",
			),
		);

		// Explicit dateStr takes precedence
		assert.ok(
			generateOrthodonticDiaryNote(preset, session, "15.05.2026", "Asia/Vladivostok", mskVsSamaraInstant).includes(
				"Дата приёма: 15.05.2026",
			),
		);
	});

	it("3. removes Order 834n from 8-view photo protocol line and keeps ё spelling + 37% acid concentration", () => {
		assert.ok(preset);
		const note = generateOrthodonticDiaryNote(preset, makeSession(null, null), "24.12.2026");

		assert.ok(note.includes("• Фотопротокол: зафиксирован в 8 стандартных проекциях."));
		assert.equal(note.includes("834н"), false);
		assert.equal(note.includes("043/у"), false);
		assert.ok(note.includes("37% ортофосфорной кислотой"));
		assert.ok(note.includes("твёрдых"));
		assert.ok(note.includes("утверждённому"));
		assert.ok(note.includes("надёжная"));
		assert.ok(note.includes("щёткой"));

		const combined = ORTHODONTIC_CLINICAL_PRESETS.map(
			(p) => `${p.objective} ${p.treatment} ${p.recommendations}`,
		).join("\n");
		assert.ok(combined.includes("разрешён"));
		assert.ok(combined.includes("несъёмная"));
		assert.ok(combined.includes("щётка"));
		assert.ok(combined.includes("ёршики"));
		assert.ok(combined.includes("натёртостей"));
		assert.ok(combined.includes("твёрдую"));
		for (const stale of ["твердых", "утвержденному", "надежная", "щеткой", "разрешен", "несъемная", "твердую", "натертостей", "ершики"]) {
			assert.equal(combined.includes(stale), false, `Found stale non-yo word: ${stale}`);
		}
	});
});
