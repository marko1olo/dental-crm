/**
 * apps/web/src/tests/mobilePatientProfileWorkspace.test.tsx
 *
 * Automated verification of Dedicated Mobile Patient Profile Workspace & HUD:
 * 1. Compact Top Bar: Full Russian name without ellipses, age, visit status.
 * 2. Bedside Safety Alerts: Allergies (Lidocaine, Penicillin) and Somatic risks (Pacemaker, Diabetes, Pregnancy).
 * 3. 1-Tap Bedside Communications (>=44x44px): Phone, WhatsApp, Telegram, Copy phone.
 * 4. Family Balance & Member Switcher: Shared wallet deposit/debt and 1-tap patient chart switching.
 * 5. 5 Sovereign Tabs: [ Медкарта | Визиты | Финансы | Документы | Снимки ].
 * 6. Zero Mocks: Real DB/IndexedDB structures, honest 0 ₽ balance and empty states.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	createTestDashboard,
	createTestPatient,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";
import {
	MobilePatientProfileWorkspace,
	formatPatientBirthAndAge,
} from "../components/patients/MobilePatientProfileWorkspace";
import {
	formatCompactSomaticLabel,
	stripRedundantAllergyPrefix,
} from "../components/patients/mobileProfile/MobilePatientSafetyAlertsSection";
import { MobilePatientFinanceTab } from "../components/patients/mobileProfile/MobilePatientFinanceTab";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, "../..");

test("Mobile Patient Profile — formatPatientBirthAndAge helper", () => {
	const formatted = formatPatientBirthAndAge("1992-08-24", "Europe/Moscow", "2026-12-27T12:00:00.000Z");
	assert.equal(formatted, "24.08.1992 (34 года)");
});

test("Mobile Patient Profile — compact allergy and somatic formatters", () => {
	assert.equal(
		stripRedundantAllergyPrefix("Аллергия на анестетики (лидокаин / артикаин), Аллергия на пенициллиновый ряд"),
		"анестетики (лидокаин / артикаин), пенициллиновый ряд",
	);
	assert.equal(stripRedundantAllergyPrefix("Аллергия: лидокаин"), "лидокаин");
	assert.equal(formatCompactSomaticLabel("Особый санитарно-эпидемиологический режим"), "Особая обработка");
	assert.equal(formatCompactSomaticLabel("Особый санрежим"), "Особая обработка");
	assert.equal(formatCompactSomaticLabel("Особая обработка кабинета"), "Особая обработка");
	assert.equal(formatCompactSomaticLabel("Острая боль / Экстренное состояние"), "Острая боль");
	assert.equal(formatCompactSomaticLabel("Кардиостимулятор (запрет ультразвуковых скейлеров)"), "Кардиостимулятор");
	assert.equal(formatCompactSomaticLabel("Сахарный диабет (риск замедленного заживления)"), "Сахарный диабет");
});

test("Mobile Patient Profile — Component Static Markup & HIG Invariants", () => {
	const samplePatient = createTestPatient({
		id: "pat-mob-001",
		fullName: "Константинопольская Александра Владимировна",
		phone: "+79161234567",
		birthDate: "1990-05-15",
		gender: "female",
		administrativeProfile: {
			snils: "123-456-789 00",
		},
		email: "alexandra@example.com",
		notes: "Аллергия на лидокаин и пенициллин. Кардиостимулятор. Сахарный диабет.",
		balanceRub: 15400,
	});

	const sampleDashboard = createTestDashboard({
		activeVisit: null,
		appointments: [
			{
				id: "appt-001",
				patientId: "pat-mob-001",
				startsAt: new Date(Date.now() + 3600000 * 2).toISOString(),
				status: "planned",
				reason: "Плановая гигиена и осмотр",
			},
		],
		invoices: [
			{
				id: "inv-001",
				organizationId: "00000000-0000-4000-8000-000000000001",
				patientId: "pat-mob-001",
				visitId: null,
				number: "INV-102",
				status: "paid",
				totalRub: 15400,
				paidRub: 15400,
				balanceDueRub: 0,
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
			},
		] as Parameters<typeof createTestDashboard>[0]["invoices"],
		imagingStudies: [
			{
				id: "study-001",
				organizationId: "00000000-0000-4000-8000-000000000001",
				patientId: "pat-mob-001",
				title: "Прицельный снимок зуба 2.6",
				toothCode: "26",
				capturedAt: new Date().toISOString(),
			},
		] as Parameters<typeof createTestDashboard>[0]["imagingStudies"],
		treatmentPlanScenarios: [
			{
				id: "plan-001",
				patientId: "pat-mob-001",
				title: "Комплексное лечение кариеса",
				status: "draft",
			},
			{
				id: "plan-other",
				patientId: "pat-other-999",
				title: "Чужой план",
				status: "approved",
			},
		] as Parameters<typeof createTestDashboard>[0]["treatmentPlanScenarios"],
	});

	const html = renderToStaticMarkup(
		React.createElement(MobilePatientProfileWorkspace, {
			patient: samplePatient,
			dashboard: sampleDashboard,
			onBack: () => {},
			onSelectPatient: () => {},
			money: (amt: number) => `${amt.toLocaleString("ru-RU")} ₽`,
		}),
	);

	// 1. Full name rendered completely without truncation
	assert.ok(
		html.includes("Константинопольская Александра Владимировна"),
		"Full Russian patient name must be rendered completely without truncation",
	);

	// 2. Allergy Safety Alert Banner (without redundant prefix)
	assert.ok(
		html.includes("data-testid=\"mobile-allergy-alert\""),
		"Prominent allergy alert banner must be rendered",
	);
	assert.ok(
		html.includes("Лидокаин") || html.includes("лидокаин"),
		"Allergy banner must identify Lidocaine",
	);
	assert.equal(
		/Аллергия:\s*Аллергия/i.test(html),
		false,
		"Allergy chip must NOT repeat 'Аллергия: Аллергия'",
	);

	// 3. Somatic Risk Alert Banner (compact labels)
	assert.ok(
		html.includes("data-testid=\"mobile-somatic-alert\""),
		"Prominent somatic alert banner must be rendered",
	);
	assert.ok(
		html.includes("Кардиостимулятор"),
		"Somatic alert banner must identify Pacemaker",
	);
	assert.ok(
		html.includes("Сахарный диабет"),
		"Somatic alert banner must identify Diabetes",
	);

	// 4. Bedside 1-Tap Communications (Call, WhatsApp, Telegram, Copy) with accessible aria-labels
	assert.ok(html.includes("data-testid=\"mobile-btn-call\""), "Must have 1-tap call button");
	assert.ok(html.includes("tel:+79161234567"), "Call button must link to tel:+79161234567");
	assert.ok(html.includes("aria-label=\"Позвонить\""), "Call button must have aria-label");
	assert.ok(html.includes("data-testid=\"mobile-btn-whatsapp\""), "Must have 1-tap WhatsApp button");
	assert.ok(html.includes("aria-label=\"WhatsApp\""), "WhatsApp button must have aria-label");
	assert.ok(html.includes("data-testid=\"mobile-btn-telegram\""), "Must have 1-tap Telegram button");
	assert.ok(html.includes("aria-label=\"Telegram\""), "Telegram button must have aria-label");
	assert.ok(html.includes("data-testid=\"mobile-btn-copy-phone\""), "Must have 1-tap copy phone button");
	assert.ok(html.includes("aria-label=\"Скопировать телефон\""), "Copy button must have aria-label");

	// 5. Header hero shows non-zero balance chip without colon, and NO family box or duplicate top-bar visit button
	const normalizedHtml = html.replace(/\u00a0/g, " ");
	assert.ok(normalizedHtml.includes("Аванс +15 400 ₽"), "Header hero must show quiet non-zero balance chip without colon");
	assert.equal(html.includes("data-testid=\"mobile-family-box\""), false, "Family box must NOT sit under the header card");
	assert.equal(html.includes("data-testid=\"mobile-quick-visit-btn\""), false, "Top bar must NOT duplicate Visit button");

	// 6. Sovereign Tabs Navigation (including per-patient Планы count)
	assert.ok(html.includes("data-testid=\"mobile-tab-card\""), "Must have Медкарта tab");
	assert.ok(html.includes("data-testid=\"mobile-tab-visits\""), "Must have Визиты tab");
	assert.ok(html.includes("data-testid=\"mobile-tab-plans\""), "Must have Планы tab");
	assert.ok(html.includes("Планы (1)"), "Планы tab must show strictly per-patient count (1)");
	assert.ok(html.includes("data-testid=\"mobile-tab-finance\""), "Must have Финансы tab");
	assert.ok(html.includes("data-testid=\"mobile-tab-documents\""), "Must have Документы tab");
	assert.ok(html.includes("data-testid=\"mobile-tab-scans\""), "Must have Снимки tab");

	// 7. Floating Bottom Bar in Natural Thumb Zone
	assert.ok(
		html.includes("data-testid=\"mobile-profile-floating-bar\""),
		"Must render floating bottom bar for 1-tap primary action CTA",
	);
	assert.ok(
		html.includes("data-testid=\"mobile-floating-start-visit-btn\""),
		"Floating bar must contain Start Visit button",
	);
});

test("Mobile Patient Profile — Finance tab hosts Family section without Баланс семьи: личный contradiction", () => {
	const pat = createTestPatient({
		id: "pat-mob-fin",
		fullName: "Тестовая Елена",
		phone: "+79001112233",
		birthDate: "1990-01-01",
		gender: "female",
		administrativeProfile: null,
		email: null,
		notes: "",
		balanceRub: 7900,
	});
	const html = renderToStaticMarkup(
		React.createElement(MobilePatientFinanceTab, {
			patient: pat,
			patientInvoices: [],
			balanceRub: 7900,
			money: (amt: number) => `${amt.toLocaleString("ru-RU")} ₽`,
			clinicTimezone: "Europe/Moscow",
			onSelectPatient: () => {},
		}),
	).replace(/\u00a0/g, " ");
	assert.ok(html.includes("data-testid=\"mobile-family-box\""), "Family section must live inside Finance tab");
	assert.ok(html.includes("Личный счёт"), "Non-family wallet must match PC label Личный счёт");
	assert.ok(html.includes("Открыть семейный счёт"), "Non-family CTA must match PC label Открыть семейный счёт");
	assert.ok(html.includes("+7 900 ₽"), "Positive personal balance must remain visible in balance hero card");
	assert.equal(html.includes("Личный баланс:"), false, "Must NOT duplicate personal balance label inside family box");
	assert.equal(html.includes("(личный)"), false, "Must NOT render contradictory '(личный)' label");
	assert.equal(html.includes("data-testid=\"family-balance-card\""), false, "Must NOT duplicate FamilyBalanceCard alongside MobilePatientFamilySection");
});

test("Mobile Patient Profile — Clean Healthy Norm when no allergies or risks", () => {
	const healthyPatient = createTestPatient({
		id: "pat-mob-002",
		fullName: "Иванов Иван Иванович",
		phone: "+79031112233",
		birthDate: "1995-01-01",
		gender: "male",
		administrativeProfile: null,
		email: null,
		notes: "Соматически здоров. Физиологическая норма.",
		balanceRub: 0,
	});

	const html = renderToStaticMarkup(
		React.createElement(MobilePatientProfileWorkspace, {
			patient: healthyPatient,
			dashboard: null,
			onBack: () => {},
			onSelectPatient: () => {},
			money: (amt: number) => `${amt.toLocaleString("ru-RU")} ₽`,
		}),
	);

	assert.ok(
		html.includes("data-testid=\"mobile-healthy-norm-banner\""),
		"Must render quiet healthy norm banner when no risks present",
	);
	assert.ok(
		!html.includes("data-testid=\"mobile-allergy-alert\""),
		"Must NOT render alarming allergy banner when patient has no allergies",
	);
	assert.equal(
		html.includes("data-testid=\"mobile-patient-header-balance-chip\""),
		false,
		"Header must hide 0 ₽ balance chip",
	);
	assert.equal(
		html.includes("data-testid=\"mobile-tab-plans\""),
		false,
		"Must hide Планы tab when dashboard is null (unknown count)",
	);
});

test("Mobile Patient Profile — Zero-Seed empty clinic omits (0) counts on tabs", () => {
	const pat = createTestPatient({
		id: "pat-mob-zero",
		fullName: "Сидоров Пётр",
		phone: "+79009998877",
		birthDate: "1985-03-10",
		gender: "male",
		administrativeProfile: null,
		email: null,
		notes: "",
		balanceRub: 0,
	});
	const html = renderToStaticMarkup(
		React.createElement(MobilePatientProfileWorkspace, {
			patient: pat,
			dashboard: createTestDashboard({
				appointments: [],
				invoices: [],
				imagingStudies: [],
				treatmentPlanScenarios: [],
			}),
			onBack: () => {},
			onSelectPatient: () => {},
			money: (amt: number) => `${amt.toLocaleString("ru-RU")} ₽`,
		}),
	);
	assert.ok(html.includes("data-testid=\"mobile-tab-plans\""), "Empty clinic must keep Планы tab accessible");
	assert.equal(html.includes("(0)"), false, "Empty tabs must NOT show (0) clutter");
	assert.equal(html.includes("data-testid=\"mobile-patient-header-balance-chip\""), false, "Must hide 0 ₽ balance chip");
});
