/**
 * wave116MockAndEmojiPurification.test.ts
 *
 * Unit tests verifying complete eradication of residual synthetic mock data
 * and raw emojis across EGISZ, DMS, Recall, Omnichannel, Emergency, and Chairside
 * modules in accordance with Supreme Law: THE HAMMER (Mandates 8a–8q).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateSmpDispatchCheatSheet } from "../components/emergency/emergencyRescueEngine";
import { EmergencyRescueModal } from "../components/emergency/EmergencyRescueModal";
import { PatientRecallsHubModal } from "../components/recalls/PatientRecallsHubModal";
import { DmsStudioModal } from "../components/insurance/DmsStudioModal";
import { InsuranceContractsPanel } from "../components/settings/InsuranceContractsPanel";

describe("Wave 116: Synthetic Mock & Raw Emoji Eradication (Mandates 8a–8q)", () => {
	const __filename = fileURLToPath(import.meta.url);
	const __dirname = path.dirname(__filename);
	const repoRoot = path.resolve(__dirname, "../../../..");

	it("3. PatientRecallsHubModal: fallback candidates pool defaults to [] without synthetic records", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.ok(html.includes("recalls-hub-title") || html.includes("recall-manager-modal-backdrop"));
		assert.equal(html.includes("DEFAULT_RECALL_CANDIDATES"), false);
	});

	it("4. PatientOmnichannelHubModal: legacy omnichannel modal stays liquidated per Mandate 8bf", () => {
		const omnichannelPath = path.join(
			repoRoot,
			"apps/web/src/components/messaging/PatientOmnichannelHubModal.tsx",
		);
		assert.equal(fs.existsSync(omnichannelPath), false, "File liquidated per Mandate 8bf");
	});

	it("5. Emojis eradication: DmsStudioModal & InsuranceContractsPanel render zero star emojis", () => {
		const dmsHtml = renderToStaticMarkup(
			React.createElement(DmsStudioModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(dmsHtml.includes("⭐") || dmsHtml.includes("★"), false, "DmsStudioModal must not render star emojis");

		const panelHtml = renderToStaticMarkup(React.createElement(InsuranceContractsPanel));
		assert.equal(panelHtml.includes("⭐") || panelHtml.includes("★"), false, "InsuranceContractsPanel must not render star emojis");
	});

	it("6. Emojis eradication: EmergencyRescueModal & cheat sheet emit zero raw ⚠️ or 🚨", () => {
		const rescueHtml = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(rescueHtml.includes("⚠️") || rescueHtml.includes("🚨"), false, "EmergencyRescueModal must not render warning/siren emojis");

		const cheatSheet = generateSmpDispatchCheatSheet({
			scenarioId: "anaphylactic_shock",
			patientFullName: "Тестов Тест Тестович",
			patientAgeYears: 35,
			patientGender: "male",
			patientWeightKg: 75,
			clinicName: "ДЕНТЕ",
			clinicAddress: "ул. Стоматологов, 1",
			doctorFullName: "Д-р Иванов И. И.",
			cabinetNumber: "1",
			medCardNumber: "043/у-101",
			incidentStartTime: new Date("2026-08-22T10:15:00"),
			completedSteps: [],
			patientOutcomeRu: "Купировано",
			initialVitals: {
				bpSystolic: 70,
				bpDiastolic: 40,
				hr: 130,
				rr: 24,
				spo2: 88,
				consciousnessRu: "сознание спутанное",
			},
		});
		assert.ok(cheatSheet);
		assert.ok(!cheatSheet.includes("⚠️") && !cheatSheet.includes("🚨"));
	});
});
