import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, Patient } from "@dental/shared";
import { QuickBookingDrawer } from "./QuickBookingDrawer";
import {
	createTestDashboard,
	createTestPatient,
} from "./__tests__/scheduleTestFixtures";

const mockPatients: Patient[] = [
	createTestPatient({
		id: "pat-1",
		organizationId: "org-1",
		fullName: "Иванов Иван Иванович",
		phone: "+7 999 111-22-33",
		birthDate: "1990-05-15",
		balanceRub: 0,
	}),
	createTestPatient({
		id: "pat-2",
		organizationId: "org-1",
		fullName: "Смирнова Елена Петровна",
		phone: "+7 999 444-55-66",
		birthDate: "1985-11-20",
		balanceRub: 0,
	}),
];

const mockDashboard: Dashboard = createTestDashboard({
	patients: mockPatients,
	appointments: [],
	clinicSettings: {
		staff: [
			{ id: "doc-1", fullName: "Д-р Айболит", role: "doctor", active: true },
		],
		chairs: [
			{ id: "chair-1", name: "Кабинет 1", active: true },
		],
		profile: {
			mode: "solo_doctor",
			timezone: "Europe/Samara",
		},
	},
});

describe("QuickBookingDrawer", () => {
	it("returns null when isOpen is false", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: false,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
			}),
		);
		assert.equal(html, "");
	});

	it("renders quick booking drawer with header, duration buttons and typeahead input", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Быстрая запись на приём"), "должен быть заголовок быстрой записи");
		assert.ok(html.includes("data-testid=\"quick-booking-drawer\""), "должен быть testid");
		assert.ok(html.includes("30 мин"), "должна быть кнопка длительности 30 мин");
		assert.ok(html.includes("60 мин"), "должна быть кнопка длительности 60 мин");
		assert.ok(html.includes("ФИО, телефон или дата рождения"), "должен быть placeholder поиска");
		assert.ok(html.includes("+ Новый пациент"), "должна быть кнопка inline создания пациента");
	});

	it("renders CITO emergency header, badge, and express patient button when isCitoEmergency is true", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 20,
					reason: "CITO! Острая боль",
					isCitoEmergency: true,
				},
			}),
		);

		assert.ok(
			html.includes("Срочная запись: острая боль"),
			"должен быть заголовок экстренного приема острая боль",
		);
		assert.ok(
			!html.includes("⚡"),
			"не должно быть эмодзи молнии в заголовке",
		);
		assert.ok(
			html.includes("Острая боль"),
			"должен быть бейдж Острая боль",
		);
		assert.ok(
			html.includes("quick-booking-cito-express-btn"),
			"должна быть кнопка быстрого создания срочного пациента",
		);
	});
	it("renders all receptionist duration presets with service hints", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("15 мин"), "должен содержать 15 мин");
		assert.ok(html.includes("Осмотр"), "должен содержать подсказку Осмотр");
		assert.ok(html.includes("30 мин"), "должен содержать 30 мин");
		assert.ok(html.includes("Терапия") || html.includes("Гигиена/Швы"), "должен содержать подсказку Терапия или Гигиена/Швы");
		assert.ok(html.includes("60 мин"), "должен содержать 60 мин");
		assert.ok(html.includes("Лечение") || html.includes("Эндо/Коронка"), "должен содержать подсказку Лечение или Эндо/Коронка");
		assert.ok(html.includes("90 мин"), "должен содержать 90 мин");
		assert.ok(html.includes("Хирургия") || html.includes("Хирургия/Имплантация"), "должен содержать подсказку Хирургия или Хирургия/Имплантация");
		assert.ok(html.includes("120 мин"), "должен содержать 120 мин");
		assert.ok(html.includes("Ортопедия"), "должен содержать подсказку Ортопедия");
		assert.ok(html.includes("data-testid=\"quick-booking-duration-presets\""), "должен быть testid контейнера длительностей");
	});

	it("renders fast appointment type selector with primary, secondary and emergency options", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Тип приёма"), "должен содержать лейбл Тип приёма");
		assert.ok(html.includes("Первичный"), "должен содержать вариант Первичный");
		assert.ok(html.includes("Повторный"), "должен содержать вариант Повторный");
		assert.ok(html.includes("Острая боль"), "должен содержать вариант Острая боль");
		assert.ok(html.includes("quick-booking-type-primary"), "должен быть testid для primary");
		assert.ok(html.includes("quick-booking-type-secondary"), "должен быть testid для secondary");
		assert.ok(html.includes("quick-booking-type-emergency"), "должен быть testid для emergency");
	});

	it("renders selected patient card with reliability badge and debt balance", () => {
		const patientWithDebt: Patient = {
			...mockPatients[0]!,
			id: "pat-debt",
			fullName: "Должников Петр Сергеевич",
			balanceRub: -4500,
		};

		const dashboardWithHistory = createTestDashboard({
			...mockDashboard,
			patients: [patientWithDebt],
			appointments: [
				{
					id: "app-1",
					patientId: "pat-debt",
					status: "completed",
					startsAt: "2026-07-01T10:00:00.000Z",
					endsAt: "2026-07-01T10:30:00.000Z",
					notes: "Прием завершен вовремя",
				},
				{
					id: "app-2",
					patientId: "pat-debt",
					status: "completed",
					startsAt: "2026-07-15T10:00:00.000Z",
					endsAt: "2026-07-15T10:30:00.000Z",
					notes: "Прием завершен вовремя",
				},
			],
		});

		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: dashboardWithHistory,
				initialSlot: {
					patientId: "pat-debt",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Должников Петр Сергеевич"), "должно отображаться имя пациента");
		assert.ok(html.includes("Долг"), "должен отображаться бейдж финансового долга");
		assert.ok(html.includes("500"), "должна отображаться сумма долга");
		assert.ok(html.includes("patient-reliability-section"), "должен быть блок надежности пациента");
		assert.ok(html.includes("patient-financial-badge"), "должен быть testid финансового бейджа");
	});

	it("renders clean 1-click booking without blocking or 2-hour confirmation demands for patient with past no-shows", () => {
		const riskyPatient: Patient = {
			...mockPatients[0]!,
			id: "pat-risk",
			fullName: "Неявин Артем Игоревич",
			balanceRub: 0,
		};

		const dashboardWithNoShows = createTestDashboard({
			...mockDashboard,
			patients: [riskyPatient],
			appointments: [
				{
					id: "app-1",
					patientId: "pat-risk",
					status: "no_show",
					startsAt: "2026-07-01T10:00:00.000Z",
					endsAt: "2026-07-01T10:30:00.000Z",
					notes: "Не явился на прием без предупреждения",
				},
				{
					id: "app-2",
					patientId: "pat-risk",
					status: "no_show",
					startsAt: "2026-07-10T10:00:00.000Z",
					endsAt: "2026-07-10T10:30:00.000Z",
					notes: "Пациент не пришел, на звонки не ответил",
				},
			],
		});

		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: dashboardWithNoShows,
				initialSlot: {
					patientId: "pat-risk",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Неявин Артем Игоревич"), "должно отображаться имя пациента");
		assert.ok(!html.includes("Требуется подтверждение за 2 часа"), "не должно быть блокирующих требований подтверждения за 2 часа (Мандат 8e)");
		assert.ok(html.includes("quick-drawer-save-btn"), "кнопка записи должна присутствовать и быть доступной для 1-клик записи");
	});

	it("initializes existing patient by patientName from initialSlot", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					patientName: "Иванов Иван Иванович",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Иванов Иван Иванович"), "должен быть найден существующий пациент");
		assert.ok(html.includes("selected-patient-card"), "должна быть карточка выбранного пациента");
	});

	it("initializes inline new patient form when patientName is not in database", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					patientName: "Новиков Сергей Васильевич",
					patientPhone: "+7 999 777-88-99",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("Новиков Сергей Васильевич"), "должно отображаться введенное имя");
		assert.ok(
			html.includes("+7 (999) 777-88-99") || html.includes("+7 999 777-88-99"),
			"должен отображаться введенный телефон",
		);
		assert.ok(html.includes("quick-booking-inline-print-contract-btn"), "должна быть кнопка печати договора в форме нового пациента");
		assert.ok(html.includes("Бланк договора") || html.includes("Печать договора"), "должен быть текст кнопки печати договора");
	});

	it("renders blank contract print button in header with underscores for empty contract", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		assert.ok(html.includes("quick-booking-print-blank-contract-btn"), "должна быть кнопка печати чистого договора");
		assert.ok(html.includes("Бланк договора"), "должно содержать подпись бланка договора без мусорных подчёркиваний");
	});

	it("guarantees 5-second booking flow: optional assistant, 1-click status chips and enabled save button per Mandates 8e, 8n", () => {
		const multiStaffDashboard = createTestDashboard({
			...mockDashboard,
			clinicSettings: {
				...mockDashboard.clinicSettings,
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
				staff: [
					{ id: "doc-1", fullName: "Д-р Айболит", role: "doctor", active: true },
					{ id: "doc-2", fullName: "Д-р Быков", role: "doctor", active: true },
					{ id: "ast-1", fullName: "Асс. Варя", role: "assistant", active: true },
				],
				chairs: [
					{ id: "chair-1", name: "Кабинет 1", active: true },
					{ id: "chair-2", name: "Кабинет 2", active: true },
				],
			},
		});

		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: multiStaffDashboard,
				initialSlot: {
					patientId: "pat-1",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
				},
			}),
		);

		// 1. Assistant is rendered as strictly optional in multi-staff clinic
		assert.ok(
			html.includes('data-testid="select-booking-assistant"'),
			"Assistant selector rendered in multi-staff mode",
		);
		assert.ok(
			html.includes("-- Без ассистента (соло-приём) --"),
			"Must offer solo reception without assistant by default",
		);
		assert.ok(
			html.includes("Ассистент"),
			"Assistant label must be clean without spec dumping",
		);

		// 2. 1-Click status selection buttons are present
		assert.ok(
			html.includes('data-testid="quick-booking-status-selector"'),
			"Status selector must be rendered",
		);
		assert.ok(
			html.includes('data-testid="quick-status-btn-planned"'),
			"1-click planned button rendered",
		);
		assert.ok(
			html.includes('data-testid="quick-status-btn-confirmed"'),
			"1-click confirmed button rendered",
		);
		assert.ok(
			html.includes('data-testid="quick-status-btn-arrived"'),
			"1-click arrived button rendered",
		);

		// 3. Save button is active and ready
		assert.ok(
			html.includes('data-testid="quick-drawer-save-btn"'),
			"Save button must be rendered",
		);
		assert.ok(
			!html.includes('data-testid="quick-drawer-save-btn" disabled'),
			"Save button must never be disabled when patient and time are present",
		);
	});

	it("supports multi-tooth input and optional reason without required asterisk on Тип приёма", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: mockDashboard as Dashboard,
				initialSlot: {
					patientId: "pat-1",
					dateKey: "2026-08-20",
					startTime: "14:00",
					durationMinutes: 30,
					reason: "Реставрация зубы 16, 17, 26",
				},
			}),
		);
		assert.ok(html.includes('data-testid="quick-booking-teeth-input"'), "Must expose multi-tooth FDI input");
		assert.ok(html.includes("16, 17, 26"), "Must initialize teeth input cleanly with all teeth");
		assert.ok(!html.includes("Тип приёма *"), "Must NOT show required asterisk on Тип приёма");
	});
});

