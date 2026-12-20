/**
 * emergencyEmojiAndCssInquisition.test.ts
 * Cartoon Emoji Invariance (Mandate 8d pt 7) & Live Rendered Emergency Modal Contracts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../../testCssStub.mjs";
import {
	calculateAllEmergencyDosages,
	EmergencyRescueModal,
	formatEmergencyRelativeNotice,
} from "../EmergencyRescueModal";
import {
	type EmergencyIncidentInput,
	generateEmergencyIncidentAct,
	generateSmpDispatchCheatSheet,
	STATUTORY_EMERGENCY_KIT_MEMO,
} from "../emergencyRescueEngine";
import { EMERGENCY_SCENARIOS } from "../emergencyRescuePresets";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Red Team Inquisition: Emergency UI Render, Scenarios & Emoji Purity", () => {
	it("All 8 emergency scenarios and SMP dispatch cheat sheets contain ZERO cartoon emojis", () => {
		for (const scenario of Object.values(EMERGENCY_SCENARIOS)) {
			assert.equal(
				CARTOON_EMOJI_REGEX.test(JSON.stringify(scenario)),
				false,
				`Emoji in scenario ${scenario.id}`,
			);
			const cheatSheet = generateSmpDispatchCheatSheet({
				clinicName: "Стоматология Самара",
				clinicAddress: "г. Самара, ул. Лесная, д. 10",
				cabinetNumber: "1",
				doctorFullName: "Доктор Тестов",
				patientFullName: "Сидоров С.С.",
				patientAgeYears: 35,
				patientWeightKg: 70,
				patientGender: "male",
				medCardNumber: "043-1",
				scenarioId: scenario.id,
				incidentStartTime: new Date("2026-01-15T10:00:00Z"),
				initialVitals: {
					bpSystolic: 90,
					bpDiastolic: 60,
					hr: 105,
					spo2: 94,
					rr: 20,
					consciousnessRu: "Ясное",
				},
				completedSteps: [],
				patientOutcomeRu: "Стабилизирован",
			});
			assert.equal(CARTOON_EMOJI_REGEX.test(cheatSheet), false);
			assert.ok(cheatSheet.includes(scenario.nameRu));
		}
	});

	it("Statutory kit memo and calculated weight-adjusted dosages contain ZERO cartoon emojis", () => {
		assert.ok(STATUTORY_EMERGENCY_KIT_MEMO.length >= 5);
		for (const kitItem of STATUTORY_EMERGENCY_KIT_MEMO) {
			assert.equal(CARTOON_EMOJI_REGEX.test(JSON.stringify(kitItem)), false);
		}

		const dosages = calculateAllEmergencyDosages(70, 35);
		assert.ok(Object.keys(dosages).length > 0);
		assert.equal(CARTOON_EMOJI_REGEX.test(JSON.stringify(dosages)), false);
	});

	it("Generated notice and incident Act contain zero cartoon emojis and preserve clinical details", () => {
		const notice = formatEmergencyRelativeNotice({
			clinicName: "DENTE",
			clinicAddress: "Москва",
			clinicPhone: "+7 (495) 000-00-00",
			cabinetNumber: "1",
			patientName: "Сидоров С.С.",
			scenarioTitleRu: "Анафилактический шок",
			doctorFullName: "Доктор",
		});
		assert.equal(CARTOON_EMOJI_REGEX.test(notice), false);
		assert.ok(notice.includes("Сидоров С.С."));
		assert.ok(notice.includes("Анафилактический шок"));

		const incident: EmergencyIncidentInput = {
			clinicName: "DENTE",
			clinicAddress: "Москва",
			cabinetNumber: "1",
			doctorFullName: "Доктор",
			patientFullName: "Пациент",
			patientAgeYears: 40,
			patientWeightKg: 70,
			patientGender: "male",
			medCardNumber: "043-1",
			scenarioId: "anaphylactic_shock",
			incidentStartTime: new Date("2026-01-15T10:00:00Z"),
			initialVitals: {
				bpSystolic: 80,
				bpDiastolic: 50,
				hr: 110,
				spo2: 92,
				rr: 20,
				consciousnessRu: "Ясное",
			},
			completedSteps: [],
			patientOutcomeRu: "Стабилизирован",
		};
		const act = generateEmergencyIncidentAct(incident);
		assert.equal(CARTOON_EMOJI_REGEX.test(act), false);
		assert.ok(act.includes("Стабилизирован"));
	});

	it("EmergencyRescueModal renders zero cartoon emojis and zero inline hardcoded hex colors", () => {
		const html = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "Стоматология Самара",
				clinicAddress: "г. Самара, ул. Лесная, д. 10",
				clinicPhone: "+7 (846) 000-00-00",
				cabinetNumber: "2",
				doctorFullName: "Д-р Соколов А.В.",
				initialPatientName: "Иванова М.П.",
			}),
		);

		assert.equal(CARTOON_EMOJI_REGEX.test(html), false);
		assert.equal(/style="[^"]*#[0-9a-fA-F]{3,8}\b/.test(html), false);
	});

	it("EmergencyRescueModal emits canonical semantic CSS classes for header, buttons, and weight presets", () => {
		const html = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "Стоматология Самара",
				clinicAddress: "г. Самара, ул. Лесная, д. 10",
				clinicPhone: "+7 (846) 000-00-00",
				cabinetNumber: "2",
				doctorFullName: "Д-р Соколов А.В.",
				initialPatientName: "Иванова М.П.",
			}),
		);

		assert.ok(html.includes("emergency-modal-overlay"));
		assert.ok(html.includes("emergency-call-112-btn"));
		assert.ok(html.includes("emergency-copy-act-btn"));
		assert.ok(html.includes("emergency-weight-chip"));
		assert.ok(html.includes("Вызов скорой помощи (112)"));
		assert.ok(html.includes("Экстренная помощь у кресла"));
	});

	it("EmergencyRescueModal returns null when closed and never disables emergency CTA buttons", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, {
				isOpen: true,
				onClose: () => {},
				onApplyToDiary: () => {},
			}),
		);
		const openButtonTags = openHtml.match(/<button\b[^>]*>/gi) ?? [];
		assert.equal(openButtonTags.some((tag) => /\bdisabled\b/i.test(tag.replace(/\bclass="[^"]*"/gi, ""))), false);
	});
});
