/**
 * batch173RadUtilsNoPhantom6G.test.ts
 *
 * Batch173 6G behavioral tests (zero any / ! / as unknown as / source-grep):
 * 1. Missing or invalid studyDate & capturedAt produce "" / "Дата не указана" / "visit-unknown-date"
 *    (never hardcoded "2026-10-03" / "2026-10-02").
 * 2. Missing doctorName & prescribedByName produce "Не указан" regardless of patientFullName
 *    (never phantom "Лечащий врач" or "Врач-рентгенолог").
 * 3. Present doctorName / prescribedByName are trimmed and doctorName takes precedence.
 * 4. Timezone-aware midnight boundary across Europe/Moscow, Europe/Samara, Asia/Vladivostok
 *    (never UTC .slice(0, 10)).
 * 5. Historical dates 2026-10-03 / 2026-10-02 resolve honestly as "Архивный визит" when referenceDate is later.
 * 6. DD.MM.YYYY studyDate normalizes cleanly, unparseable studyDate falls back to valid capturedAt,
 *    and undated visits sort last.
 * 7. Empty studies list returns [] in production Day-1 mode.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { ImagingStudy } from "@dental/shared";
import { buildVisiographyVisitsList } from "../components/radiology/radiologyPatientSearch/utils";
import { setRuntimeDemoMode } from "../lib/demoMode";

function makeStudy(overrides: Partial<ImagingStudy> = {}): ImagingStudy {
	return {
		id: "01950000-0000-7000-8000-000000000010",
		organizationId: "01950000-0000-7000-8000-000000000001",
		patientId: "01950000-0000-7000-8000-000000000002",
		visitId: null,
		kind: "periapical",
		title: "Прицельный снимок зуба 16",
		toothCode: "16",
		region: "maxilla",
		capturedAt: "",
		studyDate: null,
		sourceKind: "folder_watch",
		sourceName: "RVG",
		status: "available",
		aiSummary: null,
		previewUrl: "/radiology/test.jpg",
		viewerUrl: null,
		...overrides,
	};
}

interface StudyWithOptionalActors extends ImagingStudy {
	readonly doctorName?: string | null | undefined;
	readonly prescribedByName?: string | null | undefined;
}

afterEach(() => {
	setRuntimeDemoMode(false);
});

describe("Batch173 — buildVisiographyVisitsList no phantom dates/actors & clinic timezone (6G)", () => {
	it("1. Returns empty dateStr/displayDate and honest 'Дата не указана' / 'Не указан' when date and doctor are missing", () => {
		setRuntimeDemoMode(false);
		const withPatientName = makeStudy({
			patientFullName: "Пациент Тестовый",
			studyDate: null,
			capturedAt: "",
		});
		const withoutPatientName = makeStudy({
			id: "01950000-0000-7000-8000-000000000011",
			patientFullName: null,
			studyDate: "",
			capturedAt: "not-a-timestamp",
			toothCode: "26",
		});

		const visits = buildVisiographyVisitsList([withPatientName, withoutPatientName], {
			clinicTimezone: "Europe/Moscow",
			referenceDate: new Date("2026-12-30T12:00:00.000Z"),
		});

		assert.equal(visits.length, 1);
		const visit = visits[0];
		assert.ok(visit !== undefined);
		assert.equal(visit.id, "visit-unknown-date");
		assert.equal(visit.dateStr, "");
		assert.equal(visit.displayDate, "");
		assert.equal(visit.relativeLabel, "Дата не указана");
		assert.equal(visit.doctorName, "Не указан");
		assert.equal(visit.doctorName.includes("Лечащий врач"), false);
		assert.equal(visit.doctorName.includes("Врач-рентгенолог"), false);
		assert.deepEqual(visit.teeth, ["16", "26"]);
		assert.equal(visit.shotCount, 2);

		// Also verify patientFullName absent produces "Не указан" (not "Врач-рентгенолог")
		const singleWithoutPatient = buildVisiographyVisitsList([withoutPatientName], {
			clinicTimezone: "Europe/Moscow",
			referenceDate: new Date("2026-12-30T12:00:00.000Z"),
		});
		assert.equal(singleWithoutPatient[0]?.doctorName, "Не указан");
	});

	it("2. Uses trimmed doctorName over prescribedByName when provided", () => {
		const studyBoth: StudyWithOptionalActors = {
			...makeStudy({ studyDate: "2026-12-20" }),
			doctorName: "  Врач Первый  ",
			prescribedByName: "Врач Второй",
		};
		const studyPrescribedOnly: StudyWithOptionalActors = {
			...makeStudy({ id: "01950000-0000-7000-8000-000000000012", studyDate: "2026-12-19" }),
			doctorName: "   ",
			prescribedByName: "  Врач Направивший  ",
		};

		const visits = buildVisiographyVisitsList([studyBoth, studyPrescribedOnly], {
			clinicTimezone: "Europe/Moscow",
			referenceDate: new Date("2026-12-30T12:00:00.000Z"),
		});
		assert.equal(visits.length, 2);
		assert.equal(visits[0]?.doctorName, "Врач Первый");
		assert.equal(visits[1]?.doctorName, "Врач Направивший");
	});

	it("3. Resolves capturedAt & relative labels strictly in clinicTimezone across midnight (Moscow, Samara, Vladivostok)", () => {
		// 2026-12-30T20:30Z -> Moscow 23:30 (30.12), Samara 00:30 (31.12), Vladivostok 06:30 (31.12)
		// ref 2026-12-30T21:00Z -> Moscow 00:00 (31.12), Samara 01:00 (31.12), Vladivostok 07:00 (31.12)
		const study = makeStudy({
			studyDate: null,
			capturedAt: "2026-12-30T20:30:00.000Z",
		});
		const ref = new Date("2026-12-30T21:00:00.000Z");

		const moscow = buildVisiographyVisitsList([study], {
			clinicTimezone: "Europe/Moscow",
			referenceDate: ref,
		});
		assert.equal(moscow[0]?.dateStr, "2026-12-30");
		assert.equal(moscow[0]?.displayDate, "30.12.2026");
		assert.equal(moscow[0]?.relativeLabel, "Вчера");

		const samara = buildVisiographyVisitsList([study], {
			clinicTimezone: "Europe/Samara",
			referenceDate: ref,
		});
		assert.equal(samara[0]?.dateStr, "2026-12-31");
		assert.equal(samara[0]?.displayDate, "31.12.2026");
		assert.equal(samara[0]?.relativeLabel, "Сегодня (Текущий приём)");

		const vladivostok = buildVisiographyVisitsList([study], {
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: ref,
		});
		assert.equal(vladivostok[0]?.dateStr, "2026-12-31");
		assert.equal(vladivostok[0]?.displayDate, "31.12.2026");
		assert.equal(vladivostok[0]?.relativeLabel, "Сегодня (Текущий приём)");
	});

	it("4. Treats 2026-10-03 and 2026-10-02 as archival visits on a later referenceDate", () => {
		const visits = buildVisiographyVisitsList(
			[
				makeStudy({ id: "01950000-0000-7000-8000-000000000021", studyDate: "2026-10-03" }),
				makeStudy({ id: "01950000-0000-7000-8000-000000000022", studyDate: "2026-10-02" }),
			],
			{
				clinicTimezone: "Europe/Moscow",
				referenceDate: new Date("2026-12-30T12:00:00.000Z"),
			},
		);
		assert.equal(visits.length, 2);
		assert.equal(visits[0]?.dateStr, "2026-10-03");
		assert.equal(visits[0]?.relativeLabel, "Архивный визит");
		assert.equal(visits[1]?.dateStr, "2026-10-02");
		assert.equal(visits[1]?.relativeLabel, "Архивный визит");
	});

	it("5. Normalizes DD.MM.YYYY studyDate, falls back from invalid studyDate to valid capturedAt, and sorts undated last", () => {
		const visits = buildVisiographyVisitsList(
			[
				makeStudy({
					id: "01950000-0000-7000-8000-000000000031",
					studyDate: null,
					capturedAt: "",
					title: "Без даты",
				}),
				makeStudy({
					id: "01950000-0000-7000-8000-000000000032",
					studyDate: "20.11.2026",
					capturedAt: "",
					title: "Русская дата",
				}),
				makeStudy({
					id: "01950000-0000-7000-8000-000000000033",
					studyDate: "invalid-date",
					capturedAt: "2026-12-15T10:00:00.000Z",
					title: "Фолбэк на время съёмки",
				}),
			],
			{
				clinicTimezone: "Europe/Moscow",
				referenceDate: new Date("2026-12-30T12:00:00.000Z"),
			},
		);
		assert.equal(visits.length, 3);
		assert.equal(visits[0]?.dateStr, "2026-12-15");
		assert.equal(visits[0]?.displayDate, "15.12.2026");
		assert.equal(visits[1]?.dateStr, "2026-11-20");
		assert.equal(visits[1]?.displayDate, "20.11.2026");
		assert.equal(visits[2]?.dateStr, "");
		assert.equal(visits[2]?.id, "visit-unknown-date");
	});

	it("6. Empty studies list returns [] when demo mode is off", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(buildVisiographyVisitsList([]), []);
		assert.deepEqual(buildVisiographyVisitsList(undefined), []);
	});
});
