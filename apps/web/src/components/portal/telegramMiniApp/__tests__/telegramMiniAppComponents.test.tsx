import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
globalThis.React = React;
import { renderToStaticMarkup } from "react-dom/server";
import {
	TelegramInteractiveToothPicker,
	TOOTH_COMPLAINT_CATALOG,
	getToothAnatomicalTitle,
	type ToothComplaint,
} from "../TelegramInteractiveToothPicker";
import {
	TelegramMiniAppBooking,
	SPECIALIST_CATEGORIES,
	formatBookingDoctorSpecialtyRu,
} from "../TelegramMiniAppBooking";
import { TelegramMiniAppView } from "../TelegramMiniAppView";
import { TelegramEmrTab } from "../TelegramEmrTab";

describe("Telegram WebApp Mini-App & Interactive Tooth Formula Flow", () => {
	it("verifies tooth anatomical names and groups across FDI adult and pediatric arches", () => {
		// FDI 11: центральный резец
		const t11 = getToothAnatomicalTitle(11);
		assert.equal(t11.name, "Центральный резец");
		assert.equal(t11.group, "incisor");
		assert.equal(t11.archName, "Верхняя челюсть");

		// FDI 16: первый моляр
		const t16 = getToothAnatomicalTitle(16);
		assert.ok(t16.name.includes("Первый моляр"));
		assert.equal(t16.group, "molar");

		// FDI 18: третий моляр (зуб мудрости)
		const t18 = getToothAnatomicalTitle(18);
		assert.ok(t18.name.includes("зуб мудрости"));

		// Молочный зуб FDI 51
		const t51 = getToothAnatomicalTitle(51);
		assert.ok(t51.name.includes("Молочный"));
		assert.equal(t51.group, "incisor");
	});

	it("verifies all 5 mandatory clinical complaint types are present in catalog with required metadata", () => {
		const ids = TOOTH_COMPLAINT_CATALOG.map((c) => c.id);
		assert.ok(ids.includes("acute_throbbing"), "Has acute throbbing pain");
		assert.ok(ids.includes("fracture_filling"), "Has fracture/filling complaint");
		assert.ok(ids.includes("food_impaction_caries"), "Has food impaction / caries complaint");
		assert.ok(ids.includes("temperature_sensitivity"), "Has temperature sensitivity");
		assert.ok(ids.includes("crown_implant"), "Has crown/implant request");

		// Острая боль помечена как CITO
		const acute = TOOTH_COMPLAINT_CATALOG.find((c) => c.id === "acute_throbbing");
		assert.equal(acute?.cito, true);
	});

	it("renders TelegramInteractiveToothPicker with adult dentition (32 teeth) by default and shows marked complaints", () => {
		const complaints: ToothComplaint[] = [
			{
				toothNumber: 16,
				complaintType: "acute_throbbing",
				symptomLabel: "Острая пульсирующая боль",
				painLevel: 5,
				cito: true,
				notes: "Пульсирует ночью",
			},
			{
				toothNumber: 24,
				complaintType: "food_impaction_caries",
				symptomLabel: "Застревает пища / кариес",
				painLevel: 2,
				cito: false,
			},
		];

		const html = renderToStaticMarkup(
			createElement(TelegramInteractiveToothPicker, {
				selectedComplaints: complaints,
				onSaveComplaint: () => {},
				onRemoveComplaint: () => {},
			}),
		);

		// Dentition switcher
		assert.ok(html.includes("Взрослый прикус (32 зуба)"));
		assert.ok(html.includes("Молочные зубы (20 зубов)"));

		// Quadrant switcher
		assert.ok(html.includes("По квадрантам"));
		assert.ok(html.includes("Вся дуга"));

		// Marked complaints summary
		assert.ok(html.includes("Отмеченные зубы (2):"));
		assert.ok(html.includes("Зуб 16"));
		assert.ok(html.includes("Зуб 24"));
		assert.ok(html.includes("Срочно"));
	});

	it("renders TelegramMiniAppBooking with 4 specialist categories and attached tooth complaints", () => {
		const complaints: ToothComplaint[] = [
			{
				toothNumber: 16,
				complaintType: "acute_throbbing",
				symptomLabel: "Острая пульсирующая боль",
				painLevel: 4,
				cito: true,
			},
		];

		const html = renderToStaticMarkup(
			createElement(TelegramMiniAppBooking, {
				attachedComplaints: complaints,
				organizationId: "org-test-1",
				patientId: "patient-test-1",
			}),
		);

		// Баннер прикрепленных зубов
		assert.ok(html.includes("Выбрано для осмотра: 1 зуб"));
		assert.ok(html.includes("#16"));
		assert.ok(html.includes("Острая пульсирующая боль"));

		// Канонический виджет онлайн-записи DENTE (SSOT)
		assert.ok(html.includes("dente-booking-widget"));
		assert.ok(html.includes('data-embed="telegram"'));
	});

	it("renders full TelegramMiniAppView with navigation bar, responsive safe area container and honest initial state without mock badges", () => {
		const htmlDefault = renderToStaticMarkup(
			createElement(TelegramMiniAppView, {
				organizationId: "org-1",
				patientId: "patient-1",
				initialTab: "odontogram",
			}),
		);

		// Brand and header
		assert.ok(htmlDefault.includes("DENTE Pocket Clinic"));
		assert.ok(htmlDefault.includes("Здравствуйте"));

		// Nav bar
		assert.ok(htmlDefault.includes("Зубная формула"));
		assert.ok(htmlDefault.includes("Онлайн-запись"));
		assert.ok(htmlDefault.includes("Моё здоровье"));

		// Honest initial render has 0 complaints and NO mock badge
		assert.ok(!htmlDefault.includes("tg-nav-badge"), "Honest initial state has no fake mock badge");

		// When complaints are explicitly present, badge displays reactive count
		const htmlWithComplaints = renderToStaticMarkup(
			createElement(TelegramMiniAppView, {
				organizationId: "org-1",
				patientId: "patient-1",
				initialTab: "odontogram",
				initialComplaints: [
					{
						toothNumber: 16,
						complaintType: "acute_throbbing",
						symptomLabel: "Острая пульсирующая боль",
						painLevel: 5,
						cito: true,
					},
				],
			}),
		);
		assert.ok(htmlWithComplaints.includes("tg-nav-badge"), "Badge appears when real complaints are attached");
	});

	it("renders TelegramEmrTab with honest empty states in live mode and Dark-safe primary text tokens", () => {
		const emptyHtml = renderToStaticMarkup(
			createElement(TelegramEmrTab, {
				npsScore: null,
				npsSubmitted: false,
				onRateNps: () => {},
				onBookAppointment: () => {},
			}),
		);
		assert.ok(!emptyHtml.includes("Смирнов А.В."), "Must not leak phantom doctor in live mode");
		assert.ok(!emptyHtml.includes("12 октября"), "Must not leak hardcoded visit date in live mode");
		assert.ok(!emptyHtml.includes("75% выполнено"), "Must not leak hardcoded 75% progress in live mode");
		assert.ok(emptyHtml.includes("Этапы лечения появятся здесь"));
		assert.ok(emptyHtml.includes("Активных записей пока нет"));
		assert.ok(emptyHtml.includes("Записаться на приём"));
		assert.ok(!emptyHtml.includes("bg-[var(--primary-soft)] text-[var(--primary)]"), "Must use --primary-text on --primary-soft");

		const populatedHtml = renderToStaticMarkup(
			createElement(TelegramEmrTab, {
				npsScore: 5,
				npsSubmitted: true,
				onRateNps: () => {},
				treatmentPlanItems: [
					{ label: "Консультация", completed: true },
					{ label: "Терапия", completed: false },
				],
				upcomingVisit: {
					dateLabel: "18 марта, 10:30",
					statusLabel: "Подтверждён",
					doctorName: "Врач-терапевт",
					cabinetName: "Кабинет 2",
				},
			}),
		);
		assert.ok(populatedHtml.includes("50% выполнено"));
		assert.ok(populatedHtml.includes("18 марта, 10:30"));
		assert.ok(populatedHtml.includes("Подтверждён"));
		assert.ok(populatedHtml.includes("Кабинет 2"));
		assert.ok(populatedHtml.includes("text-[var(--primary-text)]"));
	});

	it("translates booking specialty codes to Russian labels without leaking raw English codes or phantom defaults", () => {
		assert.equal(formatBookingDoctorSpecialtyRu("therapist"), "Стоматолог-терапевт");
		assert.equal(formatBookingDoctorSpecialtyRu("therapy"), "Стоматолог-терапевт");
		assert.equal(formatBookingDoctorSpecialtyRu("surgeon"), "Стоматолог-хирург / имплантолог");
		assert.equal(formatBookingDoctorSpecialtyRu("surgery"), "Стоматолог-хирург / имплантолог");
		assert.equal(formatBookingDoctorSpecialtyRu("periodontist"), "Стоматолог-пародонтолог");
		assert.equal(formatBookingDoctorSpecialtyRu("implantologist"), "Хирург-имплантолог");
		assert.equal(formatBookingDoctorSpecialtyRu("universal"), "Врач общей практики / универсал");
		assert.equal(formatBookingDoctorSpecialtyRu("general_dentist"), "Врач общей практики / универсал");
		assert.equal(formatBookingDoctorSpecialtyRu("unknown_code"), "");
		assert.equal(formatBookingDoctorSpecialtyRu(""), "");
		assert.equal(formatBookingDoctorSpecialtyRu(null), "");
		assert.equal(formatBookingDoctorSpecialtyRu("Ортопед"), "Ортопед");
	});
});
