import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDeterministicGostCmsTestSignature } from "../crypto/cadespluginFacade.js";
import {
	calculateDoctorShiftEarnings,
	calculateDoctorShiftWorklog,
	initiateBatchEmrSigning,
} from "../doctor-portal/shiftEngine/doctorShiftCore.js";
import {
	detectChairShiftConflicts,
	detectDoctorShiftCollisions,
	filterDoctorShiftAppointments,
} from "../doctor-portal/shiftEngine/shiftConflictDetector.js";
import {
	generateBatchEmrProtocolHash,
	shiftDateFromIso,
} from "../doctor-portal/shiftEngine/shiftTimeMath.js";
import type {
	DoctorShiftAppointment,
	DoctorShiftRecord,
} from "../doctor-portal/shiftEngine/types.js";
import { enrichDiaryFrom804nServices } from "../emr/emrOrder804nProtocols.js";
import {
	synthesizeClinicalDiary,
	synthesizeDiariesFromOdontogram,
} from "../emr/emrProtocolDiary.js";
import {
	buildSupplierRatingSummary,
	formatSupplierRatingAuditA4Report,
	formatSupplierReliabilityA4,
	type SupplierMetrics,
	type SupplierRatingMetrics,
} from "../inventory/supplierRatingsEngine.js";
import { formatAnnotationReportForm043A4 } from "../radiology/cbctAnnotationEngine.js";
import {
	createVolume3DStyleConfig,
	formatVolume3DVisualizationA4Report,
} from "../radiology/volume3DPresetEngine.js";

const LATE_UTC = "2026-12-24T21:30:00.000Z"; // MSK 2026-12-25 00:30 | YEKT 2026-12-25 02:30 | VLAT 2026-12-25 07:30
const AFTERNOON_UTC = "2026-12-24T14:30:00.000Z"; // MSK 2026-12-24 17:30 | YEKT 2026-12-24 19:30 | VLAT 2026-12-25 00:30
const NEW_YEAR_EVE_UTC = "2026-12-31T21:30:00.000Z"; // MSK/YEKT/VLAT 2027-01-01 | UTC 2026-12-31

const TZ_MATRIX = [
	{
		tz: "Europe/Moscow",
		lateDate: "2026-12-25",
		lateTime: "00:30",
		afternoonDate: "2026-12-24",
		afternoonTime: "17:30",
	},
	{
		tz: "Asia/Yekaterinburg",
		lateDate: "2026-12-25",
		lateTime: "02:30",
		afternoonDate: "2026-12-24",
		afternoonTime: "19:30",
	},
	{
		tz: "Asia/Vladivostok",
		lateDate: "2026-12-25",
		lateTime: "07:30",
		afternoonDate: "2026-12-25",
		afternoonTime: "00:30",
	},
] as const;

const FORBIDDEN_PHANTOM_DATES = ["2026-08-25", "2026-08-22", "1970-01-01"] as const;

function assertNoPhantomDates(text: string, label: string): void {
	for (const phantom of FORBIDDEN_PHANTOM_DATES) {
		assert.equal(
			text.includes(phantom),
			false,
			`${label} must not leak phantom date ${phantom}`,
		);
	}
}

function makeAppointment(id: string, startsAtIso: string, endsAtIso: string): DoctorShiftAppointment {
	return {
		id,
		patientId: `pat-${id}`,
		patientFullName: "Тестов Пациент Игоревич",
		cardNumber: `К-${id}`,
		doctorId: "doc-w74",
		doctorFullName: "Орлова Марина Сергеевна",
		chairName: "Кресло 1",
		startsAtIso,
		endsAtIso,
		status: "completed",
		emrCard043uStatus: "pending_signature",
		services: [],
	};
}

function makeShift(
	id: string,
	doctorId: string,
	chairId: string,
	plannedStartsAtIso: string,
	plannedEndsAtIso: string,
): DoctorShiftRecord {
	return {
		id,
		shiftNumber: `СМ-${id}`,
		doctorId,
		doctorFullName: `Врач ${doctorId}`,
		shiftDateIso: "",
		chairId,
		chairName: "Кресло 1",
		plannedStartsAtIso,
		plannedEndsAtIso,
		status: "in_progress",
		breaks: [],
	};
}

describe("W74 Final Zero UTC Date Slice — 3 Russian Timezones (+03/+05/+10) 6G Suite", () => {
	it("1. shiftTimeMath resolves clinic calendar dates across midnight and rejects phantom 1970-01-01", () => {
		for (const row of TZ_MATRIX) {
			assert.equal(shiftDateFromIso(LATE_UTC, row.tz), row.lateDate);
			assert.equal(shiftDateFromIso(AFTERNOON_UTC, row.tz), row.afternoonDate);
			assert.equal(shiftDateFromIso(null, row.tz, LATE_UTC), row.lateDate);
			assert.equal(shiftDateFromIso(undefined, row.tz, AFTERNOON_UTC), row.afternoonDate);
			assert.equal(shiftDateFromIso("not-a-valid-date", row.tz, LATE_UTC), row.lateDate);
			assertNoPhantomDates(shiftDateFromIso(null, row.tz, LATE_UTC), `shiftDateFromIso(${row.tz})`);
		}

		// Pure calendar date stays untouched regardless of timezone
		assert.equal(shiftDateFromIso("2026-12-24", "Asia/Vladivostok"), "2026-12-24");

		// UTC differs from Moscow at 21:30Z (proves timezone is actually applied, not raw UTC slice)
		assert.equal(shiftDateFromIso(LATE_UTC, "UTC"), "2026-12-24");
		assert.notEqual(
			shiftDateFromIso(LATE_UTC, "Europe/Moscow"),
			shiftDateFromIso(LATE_UTC, "UTC"),
		);

		// Invalid IANA timezone falls back safely to Europe/Moscow
		assert.equal(shiftDateFromIso(LATE_UTC, "MSK+99"), "2026-12-25");

		// Protocol hash incorporates clinic-timezone shift date
		const mskHash = generateBatchEmrProtocolHash(["a1"], "doc-w74", AFTERNOON_UTC, "Europe/Moscow");
		const vlatHash = generateBatchEmrProtocolHash(["a1"], "doc-w74", AFTERNOON_UTC, "Asia/Vladivostok");
		assert.notEqual(mskHash, vlatHash);
	});

	it("2. doctorShiftCore uses clinicTimezone for earnings, worklog, and batch EMR signing", () => {
		const lateApt = makeAppointment("late", LATE_UTC, "2026-12-24T22:00:00.000Z");
		const afternoonApt = makeAppointment("aft", AFTERNOON_UTC, "2026-12-24T15:00:00.000Z");

		for (const row of TZ_MATRIX) {
			const earnings = calculateDoctorShiftEarnings(
				[lateApt],
				"doc-w74",
				undefined,
				25,
				row.tz,
				LATE_UTC,
			);
			assert.equal(earnings.shiftDateIso, row.lateDate);
			assertNoPhantomDates(earnings.shiftDateIso, `calculateDoctorShiftEarnings(${row.tz})`);

			const worklog = calculateDoctorShiftWorklog({
				doctorId: "doc-w74",
				appointments: [afternoonApt, lateApt],
				clinicTimezone: row.tz,
				referenceNow: LATE_UTC,
			});
			assert.equal(worklog.shiftDateIso, row.lateDate);
			assert.equal(
				worklog.totalAppointmentsCount,
				row.tz === "Asia/Vladivostok" ? 2 : 1,
				`Worklog appointment count mismatch for ${row.tz} on ${row.lateDate}`,
			);
			assertNoPhantomDates(worklog.shiftDateIso, `calculateDoctorShiftWorklog(${row.tz})`);

			const session = initiateBatchEmrSigning({
				doctorId: "doc-w74",
				doctorName: "Орлова М.С.",
				doctorPhone: "+79001112233",
				appointmentIds: ["late"],
				fixedSecretCode: "654321",
				currentTimeIso: AFTERNOON_UTC,
				clinicTimezone: row.tz,
			});
			assert.equal(session.shiftDateIso, row.afternoonDate);
			assertNoPhantomDates(session.shiftDateIso, `initiateBatchEmrSigning(${row.tz})`);
		}
	});

	it("3. shiftConflictDetector filters appointments and detects chair/doctor collisions on clinic day", () => {
		const lateApt = makeAppointment("late", LATE_UTC, "2026-12-24T22:00:00.000Z");
		const afternoonApt = makeAppointment("aft", AFTERNOON_UTC, "2026-12-24T15:00:00.000Z");

		// MSK & YEKT keep 14:30Z on 2026-12-24 and move 21:30Z to 2026-12-25
		assert.deepEqual(
			filterDoctorShiftAppointments([afternoonApt, lateApt], "doc-w74", "2026-12-24", "Europe/Moscow").map((a) => a.id),
			["aft"],
		);
		assert.deepEqual(
			filterDoctorShiftAppointments([afternoonApt, lateApt], "doc-w74", "2026-12-25", "Asia/Yekaterinburg").map((a) => a.id),
			["late"],
		);
		// VLAT (+10) puts both 14:30Z (00:30) and 21:30Z (07:30) on 2026-12-25
		assert.deepEqual(
			filterDoctorShiftAppointments([afternoonApt, lateApt], "doc-w74", "2026-12-25", "Asia/Vladivostok").map((a) => a.id),
			["aft", "late"],
		);

		const chairConflicts = detectChairShiftConflicts({
			shifts: [
				makeShift("s1", "doc-a", "chair-1", AFTERNOON_UTC, "2026-12-24T16:00:00.000Z"),
				makeShift("s2", "doc-b", "chair-1", "2026-12-24T15:00:00.000Z", "2026-12-24T17:00:00.000Z"),
			],
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(chairConflicts.length, 1);
		assert.equal(chairConflicts[0]?.dateIso, "2026-12-25");

		const doctorCollisions = detectDoctorShiftCollisions(
			[
				makeShift("d1", "doc-w74", "chair-1", LATE_UTC, "2026-12-24T23:00:00.000Z"),
				makeShift("d2", "doc-w74", "chair-2", "2026-12-24T22:00:00.000Z", "2026-12-24T23:30:00.000Z"),
			],
			"Europe/Moscow",
		);
		assert.equal(doctorCollisions.length, 1);
		assert.equal(doctorCollisions[0]?.dateIso, "2026-12-25");
	});

	it("4. EMR protocols & diaries stamp clinic date/time with zero phantom 2026-08-25 / 2026-08-22", () => {
		for (const row of TZ_MATRIX) {
			const enriched = enrichDiaryFrom804nServices(
				{ subjectiveComplaints: "Боль от холодного" },
				["A16.07.002.001"],
				{
					toothNumber: 16,
					doctorFullName: "Соколова Е.А.",
					clinicTimezone: row.tz,
					referenceDate: AFTERNOON_UTC,
				},
			);
			assert.equal(enriched.entryDate, row.afternoonDate);
			assertNoPhantomDates(enriched.entryDate, `enrichDiaryFrom804nServices(${row.tz})`);

			const diaryLate = synthesizeClinicalDiary({
				toothNumber: 26,
				icd10Code: "K02.1",
				doctorFullName: "Соколова Е.А.",
				clinicTimezone: row.tz,
				referenceDate: LATE_UTC,
			});
			assert.equal(diaryLate.entryDate, row.lateDate);
			assert.equal(diaryLate.entryTime, row.lateTime);
			assertNoPhantomDates(diaryLate.entryDate, `synthesizeClinicalDiary(${row.tz})`);

			const batchDiaries = synthesizeDiariesFromOdontogram(
				[{ toothNumber: 36, statusCode: "caries_media", surfaces: ["occlusal"], mobility: "none", furcationInvolvement: "none" }],
				{ fullName: "Соколова Е.А." },
				undefined,
				row.tz,
				AFTERNOON_UTC,
			);
			assert.equal(batchDiaries[0]?.entryDate, row.afternoonDate);
			assert.equal(batchDiaries[0]?.entryTime, row.afternoonTime);
		}
	});

	it("5. supplierRatingsEngine A4 reports format audit dates in clinicTimezone", () => {
		const ratingMetrics: SupplierRatingMetrics = {
			poCount: 4,
			receivedCount: 4,
			receivedWithDueDate: 4,
			onTimeDeliveries: 4,
			onTimeRatePct: 100,
			receivedQuantity: 100,
			rejectedQuantity: 0,
			rejectRatePct: 0,
		};
		const summary = buildSupplierRatingSummary({
			supplierId: "sup-test",
			supplierName: "Тестовый поставщик",
			metrics: ratingMetrics,
			manualScore: 5,
			evaluatedAt: LATE_UTC,
		});
		const auditMetrics: SupplierMetrics = {
			poCount: 4,
			receivedCount: 4,
			onTimeCount: 4,
			onTimeRate: 1,
			totalUnitsReceived: 100,
			defectiveUnitsCount: 0,
			defectRate: 0,
			averageReviewScore: 5,
			compositeScore: 100,
			tier: "tier_1_preferred",
		};

		for (const row of TZ_MATRIX) {
			const reliability = formatSupplierReliabilityA4(summary, "Клиника Тест", {
				clinicTimezone: row.tz,
				referenceDate: AFTERNOON_UTC,
			});
			assert.ok(reliability.includes(`Дата формирования отчета: ${row.afternoonDate}`));
			assertNoPhantomDates(reliability, `formatSupplierReliabilityA4(${row.tz})`);

			const audit = formatSupplierRatingAuditA4Report(
				{ id: "sup-test", name: "Тестовый поставщик" },
				auditMetrics,
				"Клиника Тест",
				{ clinicTimezone: row.tz, referenceDate: LATE_UTC },
			);
			assert.ok(audit.includes(`Дата проведения аудита: ${row.lateDate}`));
			assertNoPhantomDates(audit, `formatSupplierRatingAuditA4Report(${row.tz})`);
		}
	});

	it("6. Radiology A4 reports and cadespluginFacade test cert validity honor clinicTimezone", () => {
		const volumeConfig = createVolume3DStyleConfig("ct-bone", "medium");
		for (const row of TZ_MATRIX) {
			const cbctReport = formatAnnotationReportForm043A4({
				annotations: [],
				clinicTimezone: row.tz,
				referenceDate: AFTERNOON_UTC,
			});
			assert.ok(cbctReport.includes(`Дата исследования       : ${row.afternoonDate}`));
			assertNoPhantomDates(cbctReport, `formatAnnotationReportForm043A4(${row.tz})`);

			const volumeReport = formatVolume3DVisualizationA4Report(volumeConfig, undefined, {
				clinicTimezone: row.tz,
				referenceDate: LATE_UTC,
			});
			assert.ok(volumeReport.includes(`Дата исследования:      ${row.lateDate}`));
			assertNoPhantomDates(volumeReport, `formatVolume3DVisualizationA4Report(${row.tz})`);
		}

		const docHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
		const mskCert = createDeterministicGostCmsTestSignature({
			documentId: "doc-ny",
			documentKind: "dental_medical_card_043u",
			documentHashHex: docHash,
			doctorFullName: "Орлова М.С.",
			signedAtIso: NEW_YEAR_EVE_UTC,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(mskCert.validFrom, "2026-01-01");
		assert.equal(mskCert.validTo, "2028-12-31");

		const utcCert = createDeterministicGostCmsTestSignature({
			documentId: "doc-ny",
			documentKind: "dental_medical_card_043u",
			documentHashHex: docHash,
			doctorFullName: "Орлова М.С.",
			signedAtIso: NEW_YEAR_EVE_UTC,
			clinicTimezone: "UTC",
		});
		assert.equal(utcCert.validFrom, "2025-01-01");
		assert.equal(utcCert.validTo, "2027-12-31");
	});

	it("7. Cross-day boundary ticks (22:30Z & 04:00Z) honor MSK, VLAT, UTC, and Pacific/Honolulu", () => {
		const crossLateUtc = "2026-12-24T22:30:00.000Z";
		const crossEarlyUtc = "2026-12-24T04:00:00.000Z";
		const boundaryMatrix = [
			{
				tz: "Europe/Moscow",
				lateDate: "2026-12-25",
				lateTime: "01:30",
				earlyDate: "2026-12-24",
				earlyTime: "07:00",
			},
			{
				tz: "Asia/Vladivostok",
				lateDate: "2026-12-25",
				lateTime: "08:30",
				earlyDate: "2026-12-24",
				earlyTime: "14:00",
			},
			{
				tz: "UTC",
				lateDate: "2026-12-24",
				lateTime: "22:30",
				earlyDate: "2026-12-24",
				earlyTime: "04:00",
			},
			{
				tz: "Pacific/Honolulu",
				lateDate: "2026-12-24",
				lateTime: "12:30",
				earlyDate: "2026-12-23",
				earlyTime: "18:00",
			},
		] as const;

		const lateApt = makeAppointment("b-late", crossLateUtc, "2026-12-24T23:00:00.000Z");
		const earlyApt = makeAppointment("b-early", crossEarlyUtc, "2026-12-24T04:30:00.000Z");
		const volumeConfig = createVolume3DStyleConfig("ct-bone", "medium");
		const ratingSummary = buildSupplierRatingSummary({
			supplierId: "sup-boundary",
			supplierName: "Тестовый поставщик",
			metrics: {
				poCount: 2,
				receivedCount: 2,
				receivedWithDueDate: 2,
				onTimeDeliveries: 2,
				onTimeRatePct: 100,
				receivedQuantity: 10,
				rejectedQuantity: 0,
				rejectRatePct: 0,
			},
			manualScore: 5,
			evaluatedAt: crossLateUtc,
		});

		for (const row of boundaryMatrix) {
			assert.equal(shiftDateFromIso(crossLateUtc, row.tz), row.lateDate);
			assert.equal(shiftDateFromIso(crossEarlyUtc, row.tz), row.earlyDate);

			const expectedLateIds = row.lateDate === row.earlyDate ? ["b-early", "b-late"] : ["b-late"];
			const expectedEarlyIds = row.lateDate === row.earlyDate ? ["b-early", "b-late"] : ["b-early"];
			assert.deepEqual(
				filterDoctorShiftAppointments([earlyApt, lateApt], "doc-w74", row.lateDate, row.tz).map((a) => a.id),
				expectedLateIds,
			);
			assert.deepEqual(
				filterDoctorShiftAppointments([earlyApt, lateApt], "doc-w74", row.earlyDate, row.tz).map((a) => a.id),
				expectedEarlyIds,
			);

			const diaryLate = synthesizeClinicalDiary({
				toothNumber: 16,
				icd10Code: "K02.1",
				doctorFullName: "Соколова Е.А.",
				clinicTimezone: row.tz,
				referenceDate: crossLateUtc,
			});
			assert.equal(diaryLate.entryDate, row.lateDate);
			assert.equal(diaryLate.entryTime, row.lateTime);

			const diaryEarly = synthesizeClinicalDiary({
				toothNumber: 16,
				icd10Code: "K02.1",
				doctorFullName: "Соколова Е.А.",
				clinicTimezone: row.tz,
				referenceDate: crossEarlyUtc,
			});
			assert.equal(diaryEarly.entryDate, row.earlyDate);
			assert.equal(diaryEarly.entryTime, row.earlyTime);

			const enrichedEarly = enrichDiaryFrom804nServices(
				{ subjectiveComplaints: "Осмотр" },
				["A16.07.002.001"],
				{
					toothNumber: 16,
					doctorFullName: "Соколова Е.А.",
					clinicTimezone: row.tz,
					referenceDate: crossEarlyUtc,
				},
			);
			assert.equal(enrichedEarly.entryDate, row.earlyDate);

			const reliability = formatSupplierReliabilityA4(ratingSummary, "Клиника Тест", {
				clinicTimezone: row.tz,
				referenceDate: crossEarlyUtc,
			});
			assert.ok(reliability.includes(`Дата формирования отчета: ${row.earlyDate}`));

			const cbctReport = formatAnnotationReportForm043A4({
				annotations: [],
				clinicTimezone: row.tz,
				referenceDate: crossLateUtc,
			});
			assert.ok(cbctReport.includes(`Дата исследования       : ${row.lateDate}`));

			const volumeReport = formatVolume3DVisualizationA4Report(volumeConfig, undefined, {
				clinicTimezone: row.tz,
				referenceDate: crossEarlyUtc,
			});
			assert.ok(volumeReport.includes(`Дата исследования:      ${row.earlyDate}`));
		}
	});
});
