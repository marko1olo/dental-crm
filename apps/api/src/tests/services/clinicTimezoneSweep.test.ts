import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatDateRu, formatDateTimeRu } from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import { evaluateKraftPackShelfLife } from "../../services/daemons/sanpinDaemon/sanpinCycleRunner.js";

describe("Clinic Timezone Sweep — Day Boundaries & Multi-TZ Formatting", () => {
	const moscowRolloverUtc = new Date("2026-06-15T21:30:00.000Z"); // 16.06 00:30 MSK, 15.06 23:30 KGD, 15.06 21:30 UTC, 16.06 07:30 VVO
	const lateNightUtc = new Date("2026-06-15T22:30:00.000Z"); // 16.06 01:30 MSK, 16.06 00:30 KGD, 15.06 22:30 UTC, 16.06 08:30 VVO
	const vladivostokRolloverUtc = new Date("2026-01-05T15:30:00.000Z"); // 06.01 01:30 VVO, 05.01 18:30 MSK, 05.01 17:30 KGD, 05.01 15:30 UTC

	test("1. evaluateKraftPackShelfLife formats expired unpacked dates in clinic IANA timezone", () => {
		const record = {
			id: "pack-unpacked-1",
			organizationId: "00000000-0000-7000-8000-000000000001",
			barcode: "UNP-001",
			packagingType: "unpacked",
			timestamp: moscowRolloverUtc,
			status: "passed",
		};
		const checkNow = new Date("2026-06-17T10:00:00.000Z");

		const mskAlert = evaluateKraftPackShelfLife(record, checkNow, 3, "Europe/Moscow");
		const kgdAlert = evaluateKraftPackShelfLife(record, checkNow, 3, "Europe/Kaliningrad");
		const vvoAlert = evaluateKraftPackShelfLife(record, checkNow, 3, "Asia/Vladivostok");
		const utcAlert = evaluateKraftPackShelfLife(record, checkNow, 3, "UTC");

		assert.ok(mskAlert);
		assert.ok(kgdAlert);
		assert.ok(vvoAlert);
		assert.ok(utcAlert);

		assert.ok(mskAlert.message.includes("Стерилизован 16.06.2026"), mskAlert.message);
		assert.ok(kgdAlert.message.includes("Стерилизован 15.06.2026"), kgdAlert.message);
		assert.ok(vvoAlert.message.includes("Стерилизован 16.06.2026"), vvoAlert.message);
		assert.ok(utcAlert.message.includes("Стерилизован 15.06.2026"), utcAlert.message);
	});

	test("2. evaluateKraftPackShelfLife handles Far East rollover and invalid TZ fallback cleanly", () => {
		const record = {
			id: "pack-heat-1",
			organizationId: "00000000-0000-7000-8000-000000000001",
			barcode: "KP-001",
			packagingType: "kraft_heat_sealed",
			timestamp: vladivostokRolloverUtc,
			expiresAt: lateNightUtc,
			status: "passed",
		};

		// Expired path (both sterilization date and expiry date formatted in clinic TZ)
		const expiredNow = new Date("2026-06-20T12:00:00.000Z");
		const vvoExpired = evaluateKraftPackShelfLife(record, expiredNow, 3, "Asia/Vladivostok");
		const mskExpired = evaluateKraftPackShelfLife(record, expiredNow, 3, "Europe/Moscow");
		const utcExpired = evaluateKraftPackShelfLife(record, expiredNow, 3, "UTC");

		assert.ok(vvoExpired);
		assert.ok(mskExpired);
		assert.ok(utcExpired);

		assert.ok(vvoExpired.message.includes("Стерилизован 06.01.2026"), vvoExpired.message);
		assert.ok(vvoExpired.message.includes("Истек 16.06.2026"), vvoExpired.message);
		assert.ok(mskExpired.message.includes("Стерилизован 05.01.2026"), mskExpired.message);
		assert.ok(mskExpired.message.includes("Истек 16.06.2026"), mskExpired.message);
		assert.ok(utcExpired.message.includes("Стерилизован 05.01.2026"), utcExpired.message);
		assert.ok(utcExpired.message.includes("Истек 15.06.2026"), utcExpired.message);

		// Expiring soon path + invalid/empty/numeric offset fallback to Europe/Moscow
		const soonRecord = {
			...record,
			id: "pack-heat-soon",
			timestamp: new Date("2026-05-01T15:30:00.000Z"), // 02.05 in Vladivostok, 01.05 in Moscow (elapsed 44d <= 50d)
		};
		const soonNow = new Date("2026-06-14T12:00:00.000Z");
		const soonBadTz = evaluateKraftPackShelfLife(soonRecord, soonNow, 3, "+05:00");
		const soonEmptyTz = evaluateKraftPackShelfLife(soonRecord, soonNow, 3, "");
		const soonUnknownTz = evaluateKraftPackShelfLife(soonRecord, soonNow, 3, "Invalid/Zone");

		assert.ok(soonBadTz);
		assert.ok(soonEmptyTz);
		assert.ok(soonUnknownTz);

		for (const alert of [soonBadTz, soonEmptyTz, soonUnknownTz]) {
			assert.equal(alert.status, "EXPIRING_SOON");
			assert.ok(alert.message.includes("(16.06.2026)"), alert.message);
			assert.ok(alert.message.includes("Стерилизован 01.05.2026"), alert.message);
		}
	});

	test("5. Shared SSOT formatDateRu, formatDateTimeRu, formatInClinicTz and day bounds match clinic rollover", () => {
		assert.equal(formatDateRu(moscowRolloverUtc, "Europe/Moscow"), "16.06.2026");
		assert.equal(formatDateRu(moscowRolloverUtc, "Europe/Kaliningrad"), "15.06.2026");
		assert.equal(formatDateRu(moscowRolloverUtc, "UTC"), "15.06.2026");
		assert.equal(formatDateRu(vladivostokRolloverUtc, "Asia/Vladivostok"), "06.01.2026");
		assert.equal(formatDateRu(vladivostokRolloverUtc, "Europe/Moscow"), "05.01.2026");

		assert.equal(formatDateTimeRu(moscowRolloverUtc, "Europe/Moscow"), "16.06.2026 00:30");
		assert.equal(formatDateTimeRu(moscowRolloverUtc, "Europe/Kaliningrad"), "15.06.2026 23:30");
		assert.equal(formatDateTimeRu(moscowRolloverUtc, "Asia/Vladivostok"), "16.06.2026 07:30");
		assert.equal(formatDateTimeRu(moscowRolloverUtc, "UTC"), "15.06.2026 21:30");
		assert.equal(formatInClinicTz(vladivostokRolloverUtc, "Asia/Vladivostok", "HH:mm"), "01:30");

		// Half-open bounds [startUtc, endUtc) in Moscow & Vladivostok include 23:59:59.500 and exclude next 00:00:00.000
		const mskBounds = getClinicDayBoundsUtc(
			getClinicTodayYmd("Europe/Moscow", moscowRolloverUtc),
			"Europe/Moscow",
		);
		assert.equal(mskBounds.startUtc.toISOString(), "2026-06-15T21:00:00.000Z");
		assert.equal(mskBounds.endUtc.toISOString(), "2026-06-16T21:00:00.000Z");
		assert.ok(moscowRolloverUtc >= mskBounds.startUtc && moscowRolloverUtc < mskBounds.endUtc);

		const vvoBounds = getClinicDayBoundsUtc(
			getClinicTodayYmd("Asia/Vladivostok", vladivostokRolloverUtc),
			"Asia/Vladivostok",
		);
		assert.equal(vvoBounds.startUtc.toISOString(), "2026-01-05T14:00:00.000Z");
		assert.equal(vvoBounds.endUtc.toISOString(), "2026-01-06T14:00:00.000Z");
		assert.ok(
			vladivostokRolloverUtc >= vvoBounds.startUtc &&
				vladivostokRolloverUtc < vvoBounds.endUtc,
		);
	});
});
