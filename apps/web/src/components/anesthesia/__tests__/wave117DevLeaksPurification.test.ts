/**
 * wave117DevLeaksPurification.test.ts
 * Tests for Wave 117 Dev Leaks Purification (Mandates 8a–8q, 8b <= 120 lines).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DoctorShiftCashSection } from "../../shift/DoctorShiftCashSection";

describe("Wave 117: Dev Leaks Purification (Mandates 8a–8q)", () => {
	const __filename = fileURLToPath(import.meta.url);
	const __dirname = path.dirname(__filename);
	const repoRoot = path.resolve(__dirname, "../../../../../..");

	it("1. NurseCarpuleDisposalModal: eradicated from clinical UI", () => {
		const filePath = path.join(
			repoRoot,
			"apps/web/src/components/inventory/NurseCarpuleDisposalModal.tsx",
		);
		assert.equal(fs.existsSync(filePath), false, "NurseCarpuleDisposalModal must remain eradicated");
	});

	it("2. DoctorShiftCashSection: renders no synthetic doctor mocks or phantom «Лечащий врач» fallback", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftCashSection, {
				totalRevenueRub: 0,
				doctorCommissionPct: 30,
				estimatedDoctorPayoutRub: 0,
			}),
		);

		assert.equal(html.includes("Смирнов Олег Игоревич"), false, "Must not contain 'Смирнов Олег Игоревич'");
		assert.equal(html.includes("Смирнов Алексей Петрович"), false, "Must not contain 'Смирнов Алексей Петрович'");
		assert.equal(html.includes("Лечащий врач"), false, "Must not render purged phantom fallback 'Лечащий врач'");

		const withDoctorHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftCashSection, {
				totalRevenueRub: 0,
				doctorCommissionPct: 30,
				estimatedDoctorPayoutRub: 0,
				doctorFullName: "Орлова Е.В.",
			}),
		);
		assert.equal(withDoctorHtml.includes("Орлова Е.В."), true, "Must render explicit doctorFullName");
	});
});
