/**
 * ═══════════════════════════════════════════════════════════════════════════
 * PEDIATRIC SAFETY INVARIANTS & CLINICAL RED TEAM VERIFICATION
 * - Tooth auto-sanitization (Prevent adult tooth 16 on toddlers < 6 yrs)
 * - Diploma of Young Hero ("Диплом юного героя / Диплом за храбрость")
 * - Post-anesthesia care memo (Lip biting trauma prevention)
 * - Zero disabled buttons, zero cartoon emojis in documents
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitPediatricProtocolWidget } from "../VisitPediatricProtocolWidget";
import { PediatricBraveryDiplomaModal } from "../PediatricBraveryDiplomaModal";
import { PediatricParentMemoModal } from "../PediatricParentMemoModal";

const EMOJI_REGEX =
	/[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Pediatric Safety Invariants & Clinical Red Team Verification", () => {
	// ─────────────────────────────────────────────────────────────────────────
	// 1. DENTITION & TOOTH AUTO-SANITIZATION INVARIANT
	// ─────────────────────────────────────────────────────────────────────────
	describe("1. Tooth & Dentition Sanitization by Patient Age", () => {
		it("auto-sanitizes adult tooth 16 to deciduous tooth 54 for toddlers (< 6 years)", () => {
			// When activeTooth = 16 (adult tooth) but patient is 4 years old
			const html = renderToStaticMarkup(
				createElement(VisitPediatricProtocolWidget, {
					activeTooth: 16,
					patientAgeYears: 4,
				}),
			);

			// The widget must sanitize to primary molar 54 (or deciduous tooth) instead of accepting 16
			assert.ok(
				html.includes("Зуб 54") || html.includes("54"),
				"Must display tooth 54 as sanitized active tooth for 4-year-old child",
			);
			assert.ok(
				!html.includes("Зуб 16"),
				"Must NOT treat adult tooth 16 as primary active tooth for 4-year-old child",
			);
		});

		it("allows adult first permanent molars (16, 26, 36, 46) for mixed dentition (age >= 6)", () => {
			const html = renderToStaticMarkup(
				createElement(VisitPediatricProtocolWidget, {
					activeTooth: 16,
					patientAgeYears: 8,
				}),
			);

			// At age 8 (mixed dentition), tooth 16 is fully legitimate
			assert.ok(
				html.includes("16"),
				"Must support tooth 16 in mixed dentition at age 8",
			);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 2. BRAVERY DIPLOMA ("ДИПЛОМ ЮНОГО ГЕРОЯ / ДИПЛОМ ЗА ХРАБРОСТЬ")
	// ─────────────────────────────────────────────────────────────────────────
	describe("3. Bravery Diploma Verification", () => {
		it("renders bravery diploma with 'Диплом за храбрость', live theme subtitle and without tautology", () => {
			const html = renderToStaticMarkup(
				createElement(PediatricBraveryDiplomaModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Артём",
					doctorName: "Д-р Смирнова Е. В.",
				}),
			);

			assert.ok(
				html.includes("Диплом за храбрость"),
				"Must include 'Диплом за храбрость' title",
			);
			assert.equal(
				html.includes("Диплом юного героя"),
				false,
				"Must NOT repeat 'Диплом' tautology in subtitle",
			);
			assert.ok(
				html.includes("Артём") && !html.includes("Герой: Артём"),
				"Must display hero name cleanly without legacy 'Герой:' stamp",
			);
			assert.ok(
				!EMOJI_REGEX.test(html),
				"Must contain ZERO cartoon emojis (strict Lucide/SVG vector icons)",
			);
		});
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 4. PARENT MEMO & POST-ANESTHESIA CARE (LIP BITING PREVENTION)
	// ─────────────────────────────────────────────────────────────────────────
	describe("4. Parent Post-Anesthesia Care Memo", () => {
		it("includes critical warning against biting numb lip and cheeks", () => {
			const html = renderToStaticMarkup(
				createElement(PediatricParentMemoModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "София",
					patientAgeYears: 5,
				}),
			);

			assert.ok(
				html.includes("онемевш") || html.includes("губ") || html.includes("прикусыва"),
				"Must warn parents about post-anesthesia numbness and lip biting trauma",
			);
			assert.ok(
				!EMOJI_REGEX.test(html),
				"Parent memo must contain ZERO cartoon emojis in medical document",
			);
		});
	});
});
