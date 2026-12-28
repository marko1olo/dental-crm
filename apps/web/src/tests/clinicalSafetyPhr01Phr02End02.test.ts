/**
 * clinicalSafetyPhr01Phr02End02.test.ts
 *
 * Dedicated Red Team Inquisitor Test Suite for Endodontic Protocol Integrity:
 * - [END-02]: Anti-Falsification in Endodontic Protocols (Chronic Periodontitis vs Acute Pulpitis)
 *
 * Note: [PHR-01] & [PHR-02] dosage/allergy engines (`evaluateSomaticAndAllergyRisks`,
 * `calculateDeterministicAnesthesia`, `anesthesiaEngine`) were removed in commit `05ba906352`
 * per Mandate 8y.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	generateSoapEndoProtocol,
} from "../components/endo/ChairsideEndoQuickBar";

describe("Clinical Protocol Inquisition: [END-02]", () => {
	// ─────────────────────────────────────────────────────────────────────────
	// [END-02]: ENDODONTIC PROTOCOL INTEGRITY (CHRONIC PERIODONTITIS VS PULPITIS)
	// ─────────────────────────────────────────────────────────────────────────
	describe("[END-02] Endodontic Protocol Integrity (AH Plus Obturation)", () => {
		it("generates Chronic Periodontitis Stage 2 protocol without acute pulpitis falsification", () => {
			const protocol = generateSoapEndoProtocol({
				activeTooth: 46,
				toothAnatomicalName: "Нижний правый первый моляр",
				toothState: "Периодонтит",
			});

			// Must NOT generate acute pulpitis
			assert.ok(
				!protocol.includes("Острый пульпит (K04.0)"),
				"Must NEVER generate acute pulpitis diagnosis for periodontitis tooth",
			);
			assert.ok(
				!protocol.toLowerCase().includes("экстирпация пульпы"),
				"Must NEVER generate pulp extirpation for necrotic periodontitis tooth",
			);

			// Must generate periodontitis obturation
			assert.ok(
				protocol.includes("ПЕРИОДОНТИТ 2-Й ВИЗИТ") || protocol.includes("Хронический апикальный периодонтит"),
				"Must state periodontitis diagnosis in protocol",
			);
			assert.ok(
				protocol.includes("эпоксид") || protocol.includes("силер"),
				"Must specify epoxy sealer in protocol",
			);
			assert.ok(
				protocol.includes("обтурация корневых каналов") || protocol.includes("Обтурация"),
				"Must specify root canal obturation",
			);
		});

		it("generates Acute Pulpitis protocol correctly when diagnosis is pulpitis", () => {
			const protocol = generateSoapEndoProtocol({
				activeTooth: 16,
				toothAnatomicalName: "Верхний правый первый моляр",
				toothState: "Пульпит",
			});

			assert.ok(
				protocol.includes("ПУЛЬПИТ В 1 ВИЗИТ"),
				"Must specify acute pulpitis for pulpitis cases",
			);
			assert.ok(
				protocol.toLowerCase().includes("экстирпация пульпы"),
				"Must specify pulp extirpation for vital pulpitis cases",
			);
		});
	});
});
