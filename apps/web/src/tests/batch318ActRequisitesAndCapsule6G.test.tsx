/**
 * batch318ActRequisitesAndCapsule6G.test.tsx
 *
 * Batch318 6G Web SUT tests:
 * 1. ActRequisitesTable omits dangling `•`, `/`, `()`, and bare labels when
 *    clinic/doctor/patient/contract requisites are empty or partially populated.
 * 2. IncomingCallCapsuleBar renders calm acute-pain chip title without `"!"`.
 * 3. buildQuickBookingComment formats urgent booking comment calmly without `"Острая боль!"`.
 */

import assert from "node:assert/strict";
import { toExactKopecks } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { ActRequisitesTable } from "../components/treatment-plans/actHeader/ActRequisitesTable";
import { IncomingCallCapsuleBar } from "../components/telephony/incomingCallPopupModules/IncomingCallCapsuleBar";
import { buildQuickBookingComment } from "../components/telephony/incomingCallPopupModules/incomingCallUtils";
import { createMockIncomingCallController } from "../components/telephony/__tests__/telephonyTestFixtures";
import type { CompletedWorksActAndWriteOffData } from "../components/treatment-plans/types";

function makeBaseActData(
	overrides: Partial<CompletedWorksActAndWriteOffData> = {},
): CompletedWorksActAndWriteOffData {
	return {
		actNumber: "АКТ-1",
		actDate: "2026-12-30",
		contractNumber: "",
		patientId: "pat-1",
		patientName: "Пациент Тестовый",
		doctorFullName: "Врач Тестовый",
		clinicName: "Тест Клиника",
		stageNumber: 1,
		stageTitle: "Этап 1",
		completedProcedures: [],
		writtenOffMaterials: [],
		totalServiceRub: 0,
		totalServiceKopecks: toExactKopecks(0),
		totalMaterialCostRub: 0,
		totalMaterialCostKopecks: toExactKopecks(0),
		marginRub: 0,
		marginPercent: 0,
		status: "draft",
		createdAtIso: "2026-12-30T10:00:00.000Z",
		...overrides,
	};
}

describe("Batch318: ActRequisitesTable dangling separators & calm telephony acute-pain copy", () => {
	it("1. ActRequisitesTable hides dangling •, /, (), and empty labels when requisites are empty", () => {
		const html = renderToStaticMarkup(
			React.createElement(ActRequisitesTable, {
				actData: makeBaseActData({ contractNumber: "   " }),
				legalName: "ООО «Клиника»",
				inn: "   ",
				kpp: "",
				ogrn: "",
				license: "ЛО-1",
				patientDob: "   ",
				patientGenderText: "",
				patientPass: "",
				patientRegAddress: "",
				patientContactPhone: " ",
				patientSnilsVal: "",
				patientOmsVal: "",
				patientMedCard: "М-1",
				doctorSpec: "",
				doctorSnilsVal: " ",
			}),
		);

		assert.equal(html.includes("•"), false, "Must not render legacy bullet separator •");
		assert.equal(html.includes("ИНН:"), false);
		assert.equal(html.includes("КПП:"), false);
		assert.equal(html.includes("ОГРН:"), false);
		assert.equal(html.includes(" / КПП"), false);
		assert.equal(html.includes("КПП:\u00a0 /"), false);
		assert.equal(html.includes(" / ОГРН"), false);
		assert.equal(html.includes("СНИЛС:"), false);
		assert.equal(html.includes("Тел:"), false);
		assert.equal(html.includes("Дата рожд.:"), false);
		assert.equal(html.includes("()"), false);
		assert.equal(html.includes("Договор №"), false);
		assert.ok(html.includes("План лечения"));
	});

	it("2. ActRequisitesTable joins only non-empty requisites cleanly", () => {
		const html = renderToStaticMarkup(
			React.createElement(ActRequisitesTable, {
				actData: makeBaseActData({ contractNumber: "Д-42" }),
				legalName: "ООО «Клиника»",
				inn: "7700000000",
				kpp: "",
				ogrn: "1027700000000",
				license: "ЛО-1",
				patientDob: "01.02.1990",
				patientGenderText: "",
				patientPass: "",
				patientRegAddress: "г. Москва, ул. Тестовая, 1",
				patientContactPhone: "",
				patientSnilsVal: "112-233-445 95",
				patientOmsVal: "",
				patientMedCard: "М-1",
				doctorSpec: "Терапевт",
				doctorSnilsVal: "",
			}),
		);

		assert.ok(html.includes("ИНН:\u00a07700000000 · ОГРН:\u00a01027700000000"));
		assert.equal(html.includes("КПП:"), false);
		assert.equal(html.includes(" / КПП"), false);
		assert.equal(html.includes("КПП:\u00a0 /"), false);
		assert.equal(html.includes(" / ОГРН"), false);
		assert.ok(html.includes("Дата рожд.: 01.02.1990"));
		assert.equal(html.includes("()"), false);
		assert.ok(html.includes("<span>Терапевт</span>") || html.includes(">Терапевт</span>"));
		assert.equal(html.includes("Терапевт ·"), false);
		assert.ok(html.includes("<div>СНИЛС: 112-233-445 95</div>"));
		assert.equal(html.includes("· СНИЛС:"), false);
		assert.ok(html.includes("г. Москва, ул. Тестовая, 1"));
		assert.equal(html.includes("Тел:"), false);
		assert.ok(html.includes("Договор № <strong>Д-42</strong> · План лечения"));
	});

	it("3. IncomingCallCapsuleBar and buildQuickBookingComment use calm copy without exclamation marks", () => {
		const ctrl = createMockIncomingCallController({
			isCallAnswered: false,
			isCallEnded: false,
			elapsedSeconds: 5,
			callerName: "Пациент Тестовый",
			formattedPhone: "+7 900 111-22-33",
			acutePainAlerts: [
				{
					id: "pain-1",
					category: "pain",
					label: "Острая боль",
					severity: "high",
				},
			],
		});
		const capsuleHtml = renderToStaticMarkup(
			React.createElement(IncomingCallCapsuleBar, { ctrl }),
		);
		assert.ok(capsuleHtml.includes('data-testid="capsule-acute-pain-chip"'));
		assert.ok(capsuleHtml.includes('title="Острая боль"'));
		assert.equal(capsuleHtml.includes("Острая боль!"), false);

		const urgentComment = buildQuickBookingComment("today_urgent", "+7 900 111-22-33");
		assert.equal(urgentComment.includes("!"), false);
		assert.equal(urgentComment.includes("Острая боль!"), false);
		assert.ok(urgentComment.includes("Острая боль — внеочередная запись из звонка (+7 900 111-22-33)"));

		const tomorrowComment = buildQuickBookingComment("tomorrow", "+7 900 111-22-33");
		assert.equal(tomorrowComment.includes("!"), false);
		assert.ok(tomorrowComment.includes("Запись на завтра из звонка (+7 900 111-22-33)"));

		const standardComment = buildQuickBookingComment("today_standard", "+7 900 111-22-33");
		assert.equal(standardComment.includes("!"), false);
		assert.ok(standardComment.includes("Быстрая запись из звонка (+7 900 111-22-33)"));
	});
});
