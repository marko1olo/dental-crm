/**
 * emergencyPrintAndMessenger.test.tsx
 * Interactive & Engine Testing for Wave 53: Print Act & Relative Notice Messenger Copy
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "../../../../testCssStub.mjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	EmergencyRescueModal,
	formatEmergencyRelativeNotice,
	triggerEmergencyActPrint,
} from "../EmergencyRescueModal";
import { generateSmpDispatchCheatSheet } from "../emergencyRescueEngine";

describe("Wave 53: Interactive Print & Messenger Notice", () => {
	it("renders emergency-print-act-btn, emergency-copy-relative-notice-btn, and omits markup when closed", () => {
		const closedHtml = renderToStaticMarkup(
			<EmergencyRescueModal isOpen={false} onClose={() => {}} />,
		);
		assert.strictEqual(closedHtml, "", "Closed EmergencyRescueModal must omit markup");

		const html = renderToStaticMarkup(
			<EmergencyRescueModal
				isOpen={true}
				onClose={() => {}}
				clinicName="Клиника DENTE"
				initialPatientName="Иванов Иван Иванович"
			/>,
		);

		assert.ok(html.includes('data-testid="emergency-print-act-btn"'), "emergency-print-act-btn must exist");
		assert.ok(
			html.includes('data-testid="emergency-copy-relative-notice-btn"'),
			"emergency-copy-relative-notice-btn must exist",
		);
		assert.ok(html.includes("Клиника DENTE"));
		assert.ok(html.includes("Иванов Иван Иванович"));
		assert.equal(
			/<button[^>]*data-testid="emergency-print-act-btn"[^>]*\sdisabled(?:=|[\s>])/.test(html),
			false,
			"Print act CTA must never be disabled",
		);
	});

	it("triggerEmergencyActPrint calls window print function and shows info toast safely even without printFn", () => {
		let printedCount = 0;
		const capturedToasts: Array<{ text: string; type: string }> = [];

		triggerEmergencyActPrint(
			() => {
				printedCount++;
			},
			(text, type) => {
				capturedToasts.push({ text, type });
			},
		);

		assert.strictEqual(printedCount, 1);
		assert.strictEqual(capturedToasts[0]?.text, "Отправлено на печать: акт для бригады скорой");
		assert.strictEqual(capturedToasts[0]?.type, "info");

		// Boundary: calling without browser print callback still shows user notification cleanly
		triggerEmergencyActPrint(undefined, (text, type) => {
			capturedToasts.push({ text, type });
		});
		assert.strictEqual(capturedToasts.length, 2);
	});

	it("formatEmergencyRelativeNotice formats full clinic & patient notice cleanly", () => {
		const noticeText = formatEmergencyRelativeNotice({
			clinicName: "Стоматология DENTE",
			clinicAddress: "ул. Ленина, д. 5",
			clinicPhone: "+7 (495) 987-65-43",
			cabinetNumber: "4",
			patientName: "Васильев Андрей Дмитриевич",
			scenarioTitleRu: "Анафилактический шок",
			doctorFullName: "Д-р Григорьев К. П.",
		});

		assert.ok(noticeText.includes("Стоматология DENTE"));
		assert.ok(noticeText.includes("Васильев Андрей Дмитриевич"));
		assert.ok(noticeText.includes("Анафилактический шок"));
		assert.ok(noticeText.includes("ул. Ленина, д. 5, кабинет 4"));
		assert.ok(noticeText.includes("+7 (495) 987-65-43"));
		assert.ok(noticeText.includes("Д-р Григорьев К. П."));
	});

	it("uses clean fallback when clinicPhone and clinicAddress are omitted in notice and 112 cheat sheet", () => {
		const notice = formatEmergencyRelativeNotice({
			clinicName: "",
			clinicAddress: "",
			clinicPhone: "",
			cabinetNumber: "",
			patientName: "Тестов Т. Т.",
			scenarioTitleRu: "Анафилактический шок",
			doctorFullName: "Лечащий врач-стоматолог",
		});

		assert.ok(!notice.includes("+7 (495) 123-45-67"));
		assert.ok(!notice.includes("ул. Клиническая"));
		assert.ok(notice.includes("[укажите адрес клиники]"));
		assert.ok(notice.includes("Контактный телефон клиники для связи: —"));
		assert.ok(!notice.includes("не указан"));

		const cheatSheet = generateSmpDispatchCheatSheet({
			clinicName: "",
			clinicAddress: "",
			cabinetNumber: "1",
			doctorFullName: "Лечащий врач-стоматолог",
			assistantFullName: "Ассистент врача",
			patientFullName: "Тестов Т. Т.",
			patientAgeYears: 38,
			patientWeightKg: 75,
			patientGender: "male",
			medCardNumber: "б/н",
			scenarioId: "anaphylactic_shock",
			incidentStartTime: new Date("2026-09-10T10:00:00.000Z"),
			initialVitals: { bpSystolic: 80, bpDiastolic: 50, hr: 115, spo2: 91, rr: 24, consciousnessRu: "Спутанное" },
			finalVitals: { bpSystolic: 110, bpDiastolic: 70, hr: 90, spo2: 98, rr: 18, consciousnessRu: "Ясное" },
			completedSteps: [],
			patientOutcomeRu: "Стабилизирован.",
		});

		assert.ok(!cheatSheet.includes("ул. Клиническая"));
		assert.ok(cheatSheet.includes("[укажите адрес клиники]"));
	});
});
