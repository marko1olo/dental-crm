import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { OdontogramPrintHeader } from "../../odontogram/print/OdontogramPrintHeader.js";
import {
	generatePatientMemoText,
	generatePhotoProtocolAttachmentsStatement,
	renderPatientMemoPrintHtml,
} from "../../../lib/protocols/patientMemosAndPhoto.js";
import { PatientMemoPrintModal } from "../PatientMemoPrintModal.js";
import {
	createAuditEntry,
	generate152FzAuditActHtml,
	generate152FzAuditActText,
} from "../../security/auditTrailEngine.js";
import { buildOneCExportParams } from "../../finance/one-c/buildOneCExportParams.js";
import {
	buildActPrintHtml,
	buildInvoicePrintHtml,
} from "../../billing/invoicesPrintHelpers.js";
import { generateDoseSheetHtml } from "../../radiology/doseSheet/radiationDoseHtmlExport.js";
import { compileTomorrowReminders } from "../../schedule/tomorrowRemindersEngine/compiler.js";
import { createTestDashboard } from "../../schedule/__tests__/scheduleTestFixtures.js";
import {
	disableDemoShowcaseMode,
	setRuntimeDemoMode,
} from "../../../utils/demoModeModules/predicates.js";

const XSS_PAYLOAD = `<script>alert(1)</script>" onclick="x`;
const MIDNIGHT_UTC = "2026-12-21T22:30:00.000Z"; // 22.12.2026 01:30 Europe/Moscow

describe("P0 Print XSS, Honest Empty Clinic Profile, Timezone & 2FP Regression Suite", () => {
	it("1. OdontogramPrintHeader renders zero hardcoded DENTE/license/card fallback and uses clinicTimezone", () => {
		const html = renderToStaticMarkup(
			React.createElement(OdontogramPrintHeader, {
				isPediatricMode: false,
				activePatient: null,
				clinic: null,
				clinicTimezone: "Europe/Moscow",
				referenceDate: MIDNIGHT_UTC,
			}),
		);
		assert.equal(html.includes("ООО «ДЕНТЕ"), false);
		assert.equal(html.includes("ЛО41-01137"), false);
		assert.equal(html.includes("+7 (495)"), false);
		assert.equal(html.includes("СТ-2026-0843"), false);
		assert.equal(html.includes("dente-clinic.ru"), false);
		assert.ok(html.includes("22.12.2026"));

		const filledHtml = renderToStaticMarkup(
			React.createElement(OdontogramPrintHeader, {
				isPediatricMode: true,
				activePatient: { fullName: "Тестовый Пациент", cardNumber: "МК-42" },
				clinic: {
					clinicName: "Клиника Смайл",
					legalName: "ООО «Смайл»",
					medicalLicenseNumber: "Л041-999",
					address: "г. Казань, ул. Баумана, 5",
					phone: "+7 (843) 200-00-01",
					website: "smile.example",
					timezone: "UTC",
				},
				referenceDate: MIDNIGHT_UTC,
			}),
		);
		assert.ok(filledHtml.includes("Клиника Смайл"));
		assert.ok(filledHtml.includes("ООО «Смайл»"));
		assert.ok(filledHtml.includes("Л041-999"));
		assert.ok(filledHtml.includes("г. Казань, ул. Баумана, 5"));
		assert.ok(filledHtml.includes("+7 (843) 200-00-01"));
		assert.ok(filledHtml.includes("21.12.2026"));
	});

	it("2. patientMemosAndPhoto escapes XSS, omits hardcoded clinic identity, drops 043/у, and honors clinicTimezone", () => {
		const html = renderPatientMemoPrintHtml("surgery_extraction", {
			patientFullName: XSS_PAYLOAD,
			doctorFullName: XSS_PAYLOAD,
			doctorSpecialty: XSS_PAYLOAD,
			clinicName: XSS_PAYLOAD,
			clinicAddress: XSS_PAYLOAD,
			clinicPhone: XSS_PAYLOAD,
			clinicTimezone: "Europe/Moscow",
			referenceDate: MIDNIGHT_UTC,
		});
		assert.equal(html.includes("<script>"), false);
		assert.equal(html.includes('" onclick="'), false);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("&quot; onclick=&quot;x"));
		assert.ok(html.includes("22.12.2026"));

		const emptyHtml = renderPatientMemoPrintHtml("anesthesia_caries", {
			clinicTimezone: "Europe/Moscow",
			referenceDate: MIDNIGHT_UTC,
		});
		assert.equal(emptyHtml.includes("ООО «ДЕНТЕ"), false);
		assert.equal(emptyHtml.includes("+7 (495)"), false);
		assert.equal(emptyHtml.includes("Стоматологическая, д. 24"), false);

		const emptyText = generatePatientMemoText("endodontics", {
			clinicTimezone: "Europe/Moscow",
			referenceDate: MIDNIGHT_UTC,
		});
		assert.equal(emptyText.includes("DENTE"), false);
		assert.equal(emptyText.includes("+7 (495)"), false);
		assert.ok(emptyText.includes("22.12.2026"));

		const statement = generatePhotoProtocolAttachmentsStatement(
			[
				{
					id: "p1",
					toothNumber: 16,
					photoType: "before",
					photoUrl: "https://example.test/1.jpg",
					capturedAtIso: MIDNIGHT_UTC,
				},
			],
			"Europe/Moscow",
		);
		assert.equal(statement.includes("043/у"), false);
		assert.ok(statement.includes("ВЕДОМОСТЬ ФОТОПРОТОКОЛА И ПРИЛОЖЕНИЙ:"));
		assert.ok(statement.includes("[22.12.2026]"));
	});

	it("3. PatientMemoPrintModal renders passed clinicName, clinicAddress, clinicPhone without DENTE hardcode", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientMemoPrintModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "Моя Клиника",
				clinicAddress: "ул. Мира, 7",
				clinicPhone: "+7 (812) 300-10-20",
				clinicTimezone: "Europe/Moscow",
				referenceDate: MIDNIGHT_UTC,
			}),
		);
		assert.ok(html.includes("Моя Клиника"));
		assert.ok(html.includes("ул. Мира, 7"));
		assert.ok(html.includes("+7 (812) 300-10-20"));
		assert.ok(html.includes("22.12.2026"));
		assert.equal(html.includes("Стоматологическая клиника ДЕНТЕ"), false);
		assert.equal(html.includes("+7 (495)"), false);

		const emptyModalHtml = renderToStaticMarkup(
			React.createElement(PatientMemoPrintModal, {
				isOpen: true,
				onClose: () => {},
				clinicTimezone: "UTC",
				referenceDate: MIDNIGHT_UTC,
			}),
		);
		assert.equal(emptyModalHtml.includes("ДЕНТЕ"), false);
		assert.equal(emptyModalHtml.includes("+7 (495)"), false);
		assert.ok(emptyModalHtml.includes("21.12.2026"));

		const emptyDoctorHtml = renderPatientMemoPrintHtml("anesthesia_caries", {
			doctorFullName: "",
			doctorSpecialty: "",
			clinicTimezone: "UTC",
			referenceDate: MIDNIGHT_UTC,
		});
		assert.equal(emptyDoctorHtml.includes("Врач-стоматолог ("), false);
		assert.equal(emptyDoctorHtml.includes("Стоматолог-терапевт / хирург"), false);
		assert.equal(emptyDoctorHtml.includes("()"), false);
		assert.match(
			emptyDoctorHtml,
			/Врач-стоматолог:<\/div>\s*<div[^>]*>_________________________ \/ _{20,}<\/div>/,
		);
		assert.match(
			emptyDoctorHtml,
			/Лечащий врач:<\/td>\s*<td[^>]*>_{20,}<\/td>/,
		);

		const xssDoctorMemo = renderPatientMemoPrintHtml("endodontics", {
			doctorFullName: XSS_PAYLOAD,
			doctorSpecialty: "",
			clinicTimezone: "UTC",
			referenceDate: MIDNIGHT_UTC,
		});
		assert.equal(xssDoctorMemo.includes("<script>"), false);
		assert.ok(xssDoctorMemo.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.equal(xssDoctorMemo.includes("()"), false);
		assert.equal(xssDoctorMemo.includes("Стоматолог-терапевт / хирург"), false);
	});

	it("4. auditComplianceExporter isolates demo preset, escapes XSS in HTML, and honors clinicTimezone", () => {
		disableDemoShowcaseMode();
		try {
			const entry = createAuditEntry({
				timestamp: MIDNIGHT_UTC,
				eventType: "export_patients_csv",
				actor: {
					userId: "u-1",
					fullName: XSS_PAYLOAD,
					role: "admin",
					ipAddress: "127.0.0.1",
				},
				entity: { entityType: "patient", entityId: "p-1" },
				payload: { actionDescriptionRu: XSS_PAYLOAD, exportRecordCount: 80 },
			});

			const emptyText = generate152FzAuditActText([entry], undefined, {
				clinicTimezone: "Europe/Moscow",
				referenceDate: MIDNIGHT_UTC,
			});
			assert.equal(emptyText.includes("ООО «ДЕНТЕ"), false);
			assert.equal(emptyText.includes("1227700456789"), false);
			assert.equal(emptyText.includes("7704812345"), false);
			assert.equal(emptyText.includes("Калашников"), false);
			assert.ok(emptyText.includes("22 декабря 2026"));

			const xssHtml = generate152FzAuditActHtml(
				[entry],
				{
					clinicName: XSS_PAYLOAD,
					ogrn: XSS_PAYLOAD,
					inn: XSS_PAYLOAD,
					operatorRegistrationNumberRoskomnadzor: XSS_PAYLOAD,
					responsiblePersonFullName: XSS_PAYLOAD,
					headDoctorFullName: XSS_PAYLOAD,
					securityAdminFullName: XSS_PAYLOAD,
				},
				{ clinicTimezone: "Europe/Moscow", referenceDate: MIDNIGHT_UTC },
			);
			assert.equal(xssHtml.includes("<script>"), false);
			assert.equal(xssHtml.includes('" onclick="'), false);
			assert.ok(xssHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
			assert.ok(xssHtml.includes("&quot; onclick=&quot;x"));
			assert.ok(xssHtml.includes("22 декабря 2026"));
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("5. buildOneCExportParams, invoicesPrintHelpers, and radiationDoseHtmlExport omit synthetic defaults and escape XSS", () => {
		const params = buildOneCExportParams({
			actNumber: "АКТ-1",
			docDate: "2026-12-22",
			docType: "act",
			clinicName: "",
			clinicInn: "",
			clinicKpp: "",
			patientId: "pat-1",
			patientName: "Тест Пациент",
			items: [{ name: "Консультация", priceRub: 1000, quantity: 1 }],
			calculatedTotalRub: 1000,
			customDoctorName: "Врач",
		});
		assert.equal(params.clinic.id, "clinic");
		assert.notEqual(params.clinic.id, "clinic-dente");
		assert.equal(params.clinic.address, undefined);
		assert.equal(params.clinic.name.includes("ДЕНТЕ"), false);

		const sampleInv = {
			id: "inv-1",
			number: "СЧ-1",
			patientId: "pat-1",
			patientName: "Тест Пациент",
			doctorName: "Врач",
			date: "2026-12-22",
			totalAmountRub: 1000,
			paidAmountRub: 0,
			status: "issued" as const,
			createdAt: MIDNIGHT_UTC,
			items: [{ id: "i-1", name: "Осмотр", quantity: 1, priceRub: 1000 }],
		};
		const invoiceHtml = buildInvoicePrintHtml(sampleInv);
		const actHtml = buildActPrintHtml(sampleInv).html;
		assert.equal(invoiceHtml.includes("ООО «ДЕНТЕ"), false);
		assert.equal(actHtml.includes("ООО «ДЕНТЕ"), false);
		// ROT-067: missing service code must render "—", never phantom caries filling A16.07.002
		assert.equal(invoiceHtml.includes("A16.07.002"), false);
		assert.equal(actHtml.includes("A16.07.002"), false);
		assert.ok(invoiceHtml.includes("<td>—</td>"));
		assert.ok(actHtml.includes("<td>—</td>"));
		// Explicit service code is preserved verbatim
		const codedInv = {
			...sampleInv,
			items: [{ id: "i-2", code: "B01.003.004.005", name: "Анестезия", quantity: 1, priceRub: 900 }],
		};
		assert.ok(buildInvoicePrintHtml(codedInv).includes("<td>B01.003.004.005</td>"));
		assert.ok(buildActPrintHtml(codedInv).html.includes("<td>B01.003.004.005</td>"));

		const doseHtml = generateDoseSheetHtml([], {
			clinicName: XSS_PAYLOAD,
			patientFullName: XSS_PAYLOAD,
		});
		assert.equal(doseHtml.includes("<script>"), false);
		assert.ok(doseHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

		const emptyDoseHtml = generateDoseSheetHtml([]);
		assert.equal(emptyDoseHtml.includes("Денте Клиник"), false);
		assert.equal(emptyDoseHtml.includes("Клиника:"), false);
	});

	it("6. compileTomorrowReminders emits zero fake DENTE name/address/phone and formats target date in clinicTimezone", () => {
		const dashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "",
					address: "",
					phone: "",
					timezone: "Europe/Moscow",
				},
				staff: [],
				chairs: [],
			},
			patients: [],
			appointments: [],
		});
		const summary = compileTomorrowReminders(dashboard, MIDNIGHT_UTC, {
			timezone: "Europe/Moscow",
		});
		assert.ok(summary.targetDateFormatted.includes("22 декабря"));

		const summaryWithAppt = compileTomorrowReminders(
			createTestDashboard({
				clinicSettings: {
					profile: {
						clinicName: "",
						address: "",
						phone: "",
						timezone: "Europe/Moscow",
					},
					staff: [],
					chairs: [],
				},
				patients: [{ id: "p-1", fullName: "Тест", phone: "+79990001122" }],
				appointments: [
					{
						id: "a-1",
						patientId: "p-1",
						startsAt: "2026-12-22T10:00:00.000Z",
						endsAt: "2026-12-22T11:00:00.000Z",
						status: "planned",
					},
				],
			}),
			"2026-12-22",
			{ timezone: "Europe/Moscow" },
		);
		const reminderText = summaryWithAppt.reminders[0]?.reminderText ?? "";
		assert.equal(reminderText.includes("Стоматологическая клиника «ДЕНТЕ»"), false);
		assert.equal(reminderText.includes("ул. Медицинская, д. 10"), false);
		assert.equal(reminderText.includes("+7 (495) 100-20-30"), false);
	});
});
