import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveImplantPdfStudyDate } from "../implantBridge/implantPdfReportBuilder";
import { resolveCbctStudyDateLabel } from "../mpr/exports/cbctReportGenerator";
import { formatCbctClipboardTimestamp } from "../mpr/useCbctClipboardSnapshot";

describe("CBCT exports & clipboard snapshot clinicTimezone SSOT (6G)", () => {
	// 2026-06-15 22:30 UTC:
	// - In UTC:              15.06.2026 22:30
	// - In Europe/Moscow:    16.06.2026 01:30 (+03:00)
	// - In Asia/Vladivostok: 16.06.2026 08:30 (+10:00)
	const midnightCrossUtc = new Date("2026-06-15T22:30:00.000Z");
	// 2026-06-15 15:30 UTC:
	// - In UTC:              15.06.2026 15:30
	// - In Europe/Moscow:    15.06.2026 18:30 (+03:00)
	// - In Asia/Vladivostok: 16.06.2026 01:30 (+10:00 — next calendar day ONLY in Vladivostok!)
	const vladivostokOnlyRolloverUtc = new Date("2026-06-15T15:30:00.000Z");

	it("formatCbctClipboardTimestamp formats midnight rollover strictly in clinic IANA timezone", () => {
		const vlad = formatCbctClipboardTimestamp(
			midnightCrossUtc,
			"Asia/Vladivostok",
		);
		assert.ok(
			vlad.includes("16.06.2026") && vlad.includes("08:30"),
			`Expected 16.06.2026 08:30 in Asia/Vladivostok, got: ${vlad}`,
		);

		const vladOnly = formatCbctClipboardTimestamp(
			vladivostokOnlyRolloverUtc,
			"Asia/Vladivostok",
		);
		assert.ok(
			vladOnly.includes("16.06.2026") && vladOnly.includes("01:30"),
			`Expected 16.06.2026 01:30 in Asia/Vladivostok, got: ${vladOnly}`,
		);

		const msk = formatCbctClipboardTimestamp(
			vladivostokOnlyRolloverUtc,
			"Europe/Moscow",
		);
		assert.ok(
			msk.includes("15.06.2026") && msk.includes("18:30"),
			`Expected 15.06.2026 18:30 in Europe/Moscow, got: ${msk}`,
		);
	});

	it("resolveCbctStudyDateLabel respects Asia/Vladivostok midnight boundary and preserves explicit studyDate", () => {
		assert.equal(
			resolveCbctStudyDateLabel(
				undefined,
				"Asia/Vladivostok",
				vladivostokOnlyRolloverUtc,
			),
			"16.06.2026",
		);
		assert.equal(
			resolveCbctStudyDateLabel(
				undefined,
				"Europe/Moscow",
				vladivostokOnlyRolloverUtc,
			),
			"15.06.2026",
		);
		assert.equal(
			resolveCbctStudyDateLabel(
				"12.05.2026",
				"Asia/Vladivostok",
				vladivostokOnlyRolloverUtc,
			),
			"12.05.2026",
		);
	});

	it("resolveImplantPdfStudyDate respects Asia/Vladivostok midnight boundary and falls back to Europe/Moscow on invalid timezone", () => {
		assert.equal(
			resolveImplantPdfStudyDate(
				undefined,
				"Asia/Vladivostok",
				vladivostokOnlyRolloverUtc,
			),
			"16.06.2026",
		);
		assert.equal(
			resolveImplantPdfStudyDate(
				undefined,
				"Invalid/Timezone",
				vladivostokOnlyRolloverUtc,
			),
			"15.06.2026",
		);
		assert.equal(
			resolveImplantPdfStudyDate(
				"03.04.2026",
				"Asia/Vladivostok",
				vladivostokOnlyRolloverUtc,
			),
			"03.04.2026",
		);
	});
});
