import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_CLINIC_TIMEZONE } from "../../time/clinicTime.js";
import {
	formatDateRu,
	formatDateTimeRu,
	formatIsoDate,
	resolveValidIanaTimeZone,
} from "../index.js";

describe("resolveValidIanaTimeZone & datetime SSOT (Europe/Moscow)", () => {
	test("defaults empty, whitespace, invalid, and raw offset zones to DEFAULT_CLINIC_TIMEZONE (Europe/Moscow)", () => {
		assert.equal(DEFAULT_CLINIC_TIMEZONE, "Europe/Moscow");
		for (const input of [
			undefined,
			null,
			"",
			"   ",
			"Invalid/Zone",
			"+03:00",
			"+04:00",
			"MSK+1",
			"Moscow",
		]) {
			assert.equal(
				resolveValidIanaTimeZone(input),
				"Europe/Moscow",
				`Expected ${JSON.stringify(input)} to fall back to Europe/Moscow`,
			);
		}
	});

	test("preserves valid saved clinic timezones including Europe/Samara and trims whitespace", () => {
		assert.equal(resolveValidIanaTimeZone("Europe/Samara"), "Europe/Samara");
		assert.equal(resolveValidIanaTimeZone("  Europe/Samara  "), "Europe/Samara");
		assert.equal(resolveValidIanaTimeZone("Asia/Vladivostok"), "Asia/Vladivostok");
		assert.equal(resolveValidIanaTimeZone("UTC"), "UTC");
	});

	test("honors an explicit caller fallback timezone when input is invalid", () => {
		assert.equal(resolveValidIanaTimeZone("Invalid/Zone", "Europe/Samara"), "Europe/Samara");
		assert.equal(resolveValidIanaTimeZone(undefined, "UTC"), "UTC");
	});

	test("formats midnight crossings (20:30Z, 21:30Z, 22:30Z, 13:30Z, 14:30Z) across MSK, Samara, and Vladivostok", () => {
		// 20:30Z: MSK 23:30 (same day), Samara 00:30 (next day), Vladivostok 06:30 (next day)
		const t2030 = "2026-05-10T20:30:00.000Z";
		assert.equal(formatDateTimeRu(t2030), "10.05.2026 23:30");
		assert.equal(formatDateRu(t2030), "10.05.2026");
		assert.equal(formatIsoDate(t2030), "2026-05-10");
		assert.equal(formatDateTimeRu(t2030, "Europe/Samara"), "11.05.2026 00:30");
		assert.equal(formatDateTimeRu(t2030, "Asia/Vladivostok"), "11.05.2026 06:30");

		// 21:30Z: MSK 00:30 (next day), Samara 01:30 (next day), Vladivostok 07:30 (next day)
		const t2130 = "2026-05-10T21:30:00.000Z";
		assert.equal(formatDateTimeRu(t2130), "11.05.2026 00:30");
		assert.equal(formatDateRu(t2130), "11.05.2026");
		assert.equal(formatIsoDate(t2130), "2026-05-11");
		assert.equal(formatDateTimeRu(t2130, "Europe/Samara"), "11.05.2026 01:30");
		assert.equal(formatDateTimeRu(t2130, "Asia/Vladivostok"), "11.05.2026 07:30");

		// 22:30Z: MSK 01:30 (next day), Samara 02:30 (next day), Vladivostok 08:30 (next day)
		const t2230 = "2026-05-10T22:30:00.000Z";
		assert.equal(formatDateTimeRu(t2230), "11.05.2026 01:30");
		assert.equal(formatDateTimeRu(t2230, "Europe/Samara"), "11.05.2026 02:30");
		assert.equal(formatDateTimeRu(t2230, "Asia/Vladivostok"), "11.05.2026 08:30");

		// 13:30Z vs 14:30Z: Vladivostok (+10) midnight boundary
		assert.equal(formatIsoDate("2026-05-10T13:30:00.000Z", "Asia/Vladivostok"), "2026-05-10");
		assert.equal(formatIsoDate("2026-05-10T14:30:00.000Z", "Asia/Vladivostok"), "2026-05-11");
	});
});
