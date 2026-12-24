/**
 * apps/web/src/tests/phantomActorsClinicalChatBatch6G.test.ts
 *
 * 6G behavioral tests proving clinical/chat/payroll/navigation helpers
 * never fabricate phantom actors ("Пациент", "Лечащий врач", "Дежурный врач", "Не указан").
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildDoctorPayrollDetailProps } from "../app/modalOrchestratorHelpers";
import { patientName } from "../appHelpers/appointmentHelpers";
import { formatAnesthesiaPatientMemo } from "../components/anesthesia/anesthesiaEngine";
import {
	applyTemplateVariables,
	OMNICHANNEL_TEMPLATES,
} from "../components/chat/operatorDesk/omnichannelChatTemplates";
import { buildQuickTemplates } from "../components/chat/whatsAppChatTemplates";
import { executeBookAppointmentFromChat } from "../components/communications/bookFromChatAutonomy";
import { StaffChatMessageItem } from "../components/communications/staffMessenger/StaffChatMessageItem";
import { useAppStore } from "../store/appStore";
import { useScheduleStore } from "../store/scheduleStore";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";

describe("Phantom actor fallback elimination (clinical / chat / pricelist / payroll)", () => {
	it("formatAnesthesiaPatientMemo omits patient/doctor lines when blank and keeps real names", () => {
		const emptyMemo = formatAnesthesiaPatientMemo({
			clinicName: "Клиника Тест",
			clinicPhone: "",
			patientName: "   ",
			doctorName: "",
			drugTradeName: "Скандонест 3%",
			carpulesCount: 1,
		});
		assert.equal(emptyMemo.includes("Пациент:"), false);
		assert.equal(emptyMemo.includes("Врач:"), false);
		assert.equal(emptyMemo.includes("Лечащий врач"), false);

		const filledMemo = formatAnesthesiaPatientMemo({
			clinicName: "Клиника Тест",
			clinicPhone: "+7 (900) 111-22-33",
			patientName: "Иванова Мария",
			doctorName: "Д-р Соколов",
			drugTradeName: "Скандонест 3%",
			carpulesCount: 2,
		});
		assert.ok(filledMemo.includes("Пациент: Иванова Мария"));
		assert.ok(filledMemo.includes("Врач: Д-р Соколов"));
	});

	it("omnichannel applyTemplateVariables omits missing name/doctor cleanly without broken punctuation", () => {
		const reminder = OMNICHANNEL_TEMPLATES.find((t) => t.id === "reminder_tomorrow");
		assert.ok(reminder);

		const withoutActors = applyTemplateVariables(reminder.text, {});
		assert.equal(withoutActors.includes("пациент"), false);
		assert.equal(withoutActors.includes("лечащему врачу"), false);
		assert.equal(withoutActors.includes(", !"), false);
		assert.equal(withoutActors.includes("к доктору ."), false);
		assert.ok(withoutActors.startsWith("Здравствуйте!"));

		const withActors = applyTemplateVariables(reminder.text, {
			name: "Анна",
			doctor: "Петрова Е.В.",
		});
		assert.ok(withActors.includes("Здравствуйте, Анна!"));
		assert.ok(withActors.includes("к доктору Петрова Е.В."));
	});

	it("executeBookAppointmentFromChat does not synthesize 'Пациент' label when fullName is empty", () => {
		useAppStore.setState({ currentView: "communications" });
		useUiSurfaceStore.setState({ activeDrawer: null });

		executeBookAppointmentFromChat(
			{
				id: null,
				fullName: "",
				phone: "+79990001122",
			},
			{ todayIso: "2026-12-24" },
		);

		const pending = useScheduleStore.getState().pendingStageBooking;
		assert.ok(pending);
		assert.equal(pending.patientName, "+79990001122");
		assert.equal(pending.patientName.includes("Пациент"), false);
	});

	it("patientName and buildDoctorPayrollDetailProps return empty string instead of 'Пациент'", () => {
		assert.equal(patientName(null, "pat-missing"), "");
		assert.equal(patientName([], "pat-missing"), "");
		assert.equal(
			patientName([{ id: "pat-1", fullName: "Волков Олег" }] as Parameters<typeof patientName>[0], "pat-1"),
			"Волков Олег",
		);

		const payrollProps = buildDoctorPayrollDetailProps({
			doctor: {
				doctorUserId: "doc-real-1",
				doctorName: "Воронцова Е.А.",
				role: "doctor",
				visits: [
					{
						visitId: "vis-1",
						patientPaidKopecks: 500_000,
					},
				],
			},
		});
		assert.equal(payrollProps.orders?.[0]?.patientName, "");
	});

	it("buildQuickTemplates handles empty effectiveName cleanly without 'Здравствуйте, !'", () => {
		const templates = buildQuickTemplates({
			clinicName: "Клиника Тест",
			clinicAddress: "ул. Мира, 1",
			effectiveName: "",
			upcomingAppointment: {
				formattedDate: "25 декабря",
				formattedTime: "10:00",
				startsAt: "2026-12-25T10:00:00.000Z",
				doctorName: null,
			},
			financialSummary: { formattedDebt: "0 ₽" },
		});
		const reminderText = templates.find((t) => t.id === "appt_reminder")?.buildText() ?? "";
		assert.ok(reminderText.startsWith("Здравствуйте!"));
		assert.equal(reminderText.includes("Здравствуйте, !"), false);
		assert.equal(reminderText.includes("специалисту"), false);
		assert.equal(reminderText.includes("к врачу"), false);
	});

	it("StaffChatMessageItem hides empty doctor label instead of rendering 'Не указан'", () => {
		const htmlWithoutDoctor = renderToStaticMarkup(
			React.createElement(StaffChatMessageItem, {
				message: {
					id: "msg-1",
					organizationId: "org-1",
					channelId: "ch-1",
					senderId: "u-1",
					senderName: "Ковалёва Н.",
					senderRole: "administrator",
					messageType: "text",
					urgency: "normal",
					content: "Пациент в холле",
					patientAttachment: {
						patientId: "pat-1",
						fullName: "Сидоров Д.",
						cabinetNumber: "Каб. 2",
						doctorName: null,
						hasAllergyAlert: false,
					},
					intercomAcks: [],
					createdAt: "2026-12-24T10:00:00.000Z",
				} as Parameters<typeof StaffChatMessageItem>[0]["message"],
				onIntercomAck: () => {},
			}),
		);
		assert.equal(htmlWithoutDoctor.includes("Не указан"), false);
		assert.equal(htmlWithoutDoctor.includes("Врач:"), false);
		assert.ok(htmlWithoutDoctor.includes("Каб. 2"));
		assert.equal(htmlWithoutDoctor.includes(" • "), false);

		const htmlWithDoctor = renderToStaticMarkup(
			React.createElement(StaffChatMessageItem, {
				message: {
					id: "msg-2",
					organizationId: "org-1",
					channelId: "ch-1",
					senderId: "u-1",
					senderName: "Ковалёва Н.",
					senderRole: "administrator",
					messageType: "text",
					urgency: "normal",
					content: "Пациент в холле",
					patientAttachment: {
						patientId: "pat-1",
						fullName: "Сидоров Д.",
						cabinetNumber: "Каб. 2",
						doctorName: "Д-р Смирнова",
						hasAllergyAlert: false,
					},
					intercomAcks: [],
					createdAt: "2026-12-24T10:00:00.000Z",
				} as Parameters<typeof StaffChatMessageItem>[0]["message"],
				onIntercomAck: () => {},
			}),
		);
		assert.ok(htmlWithDoctor.includes("Каб. 2 • "));
		assert.ok(htmlWithDoctor.includes("Врач: Д-р Смирнова"));
	});
});
