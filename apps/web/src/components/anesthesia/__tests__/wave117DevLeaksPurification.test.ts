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
import { CHAIRSIDE_LEGAL_STAMP_REGULATORY } from "../../chairside/chairsideConsentEngine";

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

	it("2. chairsideConsentEngine: absence of «Мандат 8e» in legalStampText and pure clinical citation", () => {
		assert.equal(
			CHAIRSIDE_LEGAL_STAMP_REGULATORY.includes("Мандат 8e"),
			false,
			"chairsideConsentEngine must NOT contain prompt text 'Мандат 8e'",
		);
		assert.equal(
			CHAIRSIDE_LEGAL_STAMP_REGULATORY,
			"ЛИЧНОЕ СОГЛАСИЕ ПАЦИЕНТА У КРЕСЛА",
			"legalStampText must strictly follow official clinical terminology",
		);
	});

	it("3. DoctorShiftCashSection: uses neutral fallback «Лечащий врач» without synthetic doctor mocks", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftCashSection, {
				totalRevenueRub: 0,
				doctorCommissionPct: 30,
				estimatedDoctorPayoutRub: 0,
			}),
		);

		assert.equal(html.includes("Смирнов Олег Игоревич"), false, "Must not contain 'Смирнов Олег Игоревич'");
		assert.equal(html.includes("Смирнов Алексей Петрович"), false, "Must not contain 'Смирнов Алексей Петрович'");
		assert.equal(html.includes("Лечащий врач"), true, "Must render neutral fallback 'Лечащий врач'");
	});
});
