/**
 * DENTE CRM — Comprehensive Vitest Test Suite for PatientHeaderCard & TelegramMiniAppBooking
 * (DOMAIN: Modular Architecture, Miller's Law, Apple HIG, Touch Targets & State Progression)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

// 1. Patient Header Modules
import { formatPatientBirthAndAge } from "../../../patients/headerModules/patientHeaderTypes";
import { PatientHeaderIdentity } from "../../../patients/headerModules/PatientHeaderIdentity";
import { PatientHeaderBalanceBadge } from "../../../patients/headerModules/PatientHeaderBalanceBadge";
import { PatientHeaderAllergiesAlert } from "../../../patients/headerModules/PatientHeaderAllergiesAlert";
import { PatientHeaderQuickActions } from "../../../patients/headerModules/PatientHeaderQuickActions";

// 2. Telegram Mini App Booking Modules (Canonical SSOT Integration)
import { TelegramMiniAppBooking, SPECIALIST_CATEGORIES } from "../TelegramMiniAppBooking";
import { BookingSlotPicker } from "../../../booking/BookingSlotPicker";
import { BookingConfirmationView } from "../../../booking/BookingConfirmationView";
import { buildCalendarDays } from "../../../booking/bookingUtils";
import type { Patient } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../../../../contexts/AppLogicContext";
import { getMockDashboard } from "../../../schedule/__tests__/chairDoctorRosterTestHelpers";

describe("PatientHeaderCard & Header Modules — Architectural & Visual Invariants", () => {
	it("correctly formats Russian birth date and age with plurals (1 год, 2 года, 5 лет)", () => {
		const refDate = new Date("2026-06-01T12:00:00.000Z");
		const formatted = formatPatientBirthAndAge("1990-05-15", "Europe/Moscow", refDate);
		assert.strictEqual(formatted, "15.05.1990 (36 лет)");
		assert.strictEqual(formatPatientBirthAndAge("2005-05-15", "Europe/Moscow", refDate), "15.05.2005 (21 год)");
		assert.strictEqual(formatPatientBirthAndAge("2004-05-15", "Europe/Moscow", refDate), "15.05.2004 (22 года)");
		assert.strictEqual(formatPatientBirthAndAge(null), "");
	});

	it("PatientHeaderBalanceBadge renders positive balance with semantic deposit tokens", () => {
		const html = renderToString(
			<PatientHeaderBalanceBadge
				patientId="p-100"
				patientFullName="Иванов Иван"
				balance={15000}
			/>,
		);
		assert.match(html, /\+15[\s\u00A0]000\s?₽/);
		assert.ok(html.includes("header-balance-badge"));
		assert.ok(html.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(html.includes("dente-money"));
		assert.ok(html.includes("text-current shrink-0"));
	});

	it("PatientHeaderBalanceBadge renders debt balance with semantic danger tokens and distinguishes null from 0", () => {
		const html = renderToString(
			<PatientHeaderBalanceBadge
				patientId="p-101"
				patientFullName="Петров Петр"
				balance={-4500}
			/>,
		);
		assert.match(html, /Долг\s4[\s\u00A0]500\s?₽/);
		assert.ok(html.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));

		const unknownHtml = renderToString(
			<PatientHeaderBalanceBadge
				patientId="p-102"
				patientFullName="Сидоров Олег"
				balance={null}
			/>,
		);
		assert.ok(unknownHtml.includes("Баланс не рассчитан"));
		assert.equal(unknownHtml.includes("0 ₽"), false);
		assert.equal(unknownHtml.includes("bg-[var(--ok-bg)]"), false);
		assert.equal(unknownHtml.includes("bg-[var(--bad-bg)]"), false);
	});

	it("PatientHeaderAllergiesAlert renders critical allergy alert and somatic status flags", () => {
		const somaticFlags = [
			{ id: "warfarin", shortBadge: "Антикоагулянты (Варфарин)", description: "Риск кровотечения" },
			{ id: "pacemaker", shortBadge: "ЭКС (Кардиостимулятор)", description: "Запрет УЗ-скейлинга" },
		];
		const html = renderToString(
			<PatientHeaderAllergiesAlert
				allergyText="Аллергия на лидокаин и новокаин"
				criticalSomaticFlags={somaticFlags}
			/>,
		);
		assert.ok(html.includes("data-testid=\"header-allergy-alert\""));
		assert.ok(html.includes("СТОП-ФАКТОР / АЛЛЕРГИЯ:"));
		assert.ok(html.includes("Аллергия на лидокаин и новокаин"));
		assert.ok(html.includes("data-testid=\"header-somatic-alert\""));
		assert.ok(html.includes("СОМАТИЧЕСКИЙ СТАТУС:"));
		assert.ok(html.includes("Антикоагулянты (Варфарин)"));
	});

	it("PatientHeaderQuickActions adheres to Miller's law (2 primary CTA + 1 '...' menu)", () => {
		const html = renderToString(
			<PatientHeaderQuickActions
				resolvedPatient={{ id: "pat-1", fullName: "Сидорова Анна" }}
				fullName="Сидорова Анна"
				phone="+7 999 123-45-67"
				isActiveVisit={false}
				onOpenFamilyWallet={() => {}}
			/>,
		);
		assert.ok(html.includes("data-testid=\"header-open-visit-btn\""));
		assert.ok(html.includes("Начать приём"));
		assert.ok(html.includes("data-testid=\"header-book-appointment-btn\""));
		assert.ok(html.includes("Записать"));
		assert.ok(html.includes("data-testid=\"header-actions-menu-btn\""));
	});

	it("PatientHeaderCard renders complete facade in AppLogicProvider without crashing", () => {
		const mockPatient: Patient = {
			id: "pat-facade-1",
			organizationId: "org-1",
			status: "active",
			fullName: "Кузнецов Дмитрий Иванович",
			phone: "+7 900 111-22-33",
			birthDate: "1985-02-10",
			gender: null,
			email: null,
			notes: null,
			balanceRub: 2500,
			balanceKopecks: 250000,
			administrativeProfile: null,
			allergies: "Пенициллин",
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		};
		const mockContext: Partial<AppLogicContextType> = {
			dashboard: {
				...getMockDashboard(),
				patients: [mockPatient],
				appointments: [],
				activeVisit: null,
			},
			selectedPatient: mockPatient,
		};

		const html = renderToString(
			<AppLogicProvider value={mockContext}>
				<div className="patient-header-card" data-testid="patient-header-card">
					<PatientHeaderIdentity
						resolvedPatient={mockPatient}
						fullName="Кузнецов Дмитрий Иванович"
						initials="КД"
						birthDateStr={formatPatientBirthAndAge("1985-02-10")}
						phone="+7 900 111-22-33"
						diagnosisText={null}
						isActiveVisit={true}
						nextAppointment={null}
						contractStatus="signed"
						consentStatus="signed"
					/>
					<PatientHeaderBalanceBadge
						patientId="pat-facade-1"
						patientFullName="Кузнецов Дмитрий Иванович"
						balance={2500}
					/>
					<PatientHeaderQuickActions
						resolvedPatient={mockPatient}
						fullName="Кузнецов Дмитрий Иванович"
						phone="+7 900 111-22-33"
						clinicLegalName='ООО "ДЕНТЕ"'
						onOpenAnamnesis={() => {}}
						onEditPatient={() => {}}
						onOpenFamilyWallet={() => {}}
						isActiveVisit={true}
						nextAppointment={null}
					/>
					<PatientHeaderAllergiesAlert
						allergyText="Пенициллин"
						criticalSomaticFlags={[]}
					/>
				</div>
			</AppLogicProvider>,
		);

		assert.ok(html.includes("Кузнецов Дмитрий Иванович"));
		assert.match(html, /\+2[\s\u00A0]500\s?₽/);
		assert.ok(html.includes("data-testid=\"header-allergy-alert\""));
		assert.ok(html.includes("Пенициллин"));
		assert.ok(html.includes("data-testid=\"header-open-visit-btn\""));
	});
});

describe("TelegramMiniAppBooking & Booking Modules — Apple HIG & Touch Ergonomics", () => {
	it("SPECIALIST_CATEGORIES contains 4 standard dental specialties with icons", () => {
		assert.strictEqual(SPECIALIST_CATEGORIES.length, 4);
		const ids = SPECIALIST_CATEGORIES.map((c) => c.id);
		assert.deepStrictEqual(ids, ["therapist", "surgeon", "orthodontist", "hygienist"]);
	});

	it("BookingSlotPicker renders calendar days and time slots cleanly per Apple HIG", () => {
		const days = buildCalendarDays(new Date(), "2026-05-15");
		const slots = [
			{ time: "09:00", startsAt: "2026-05-15T09:00:00Z", endsAt: "2026-05-15T09:30:00Z", period: "morning" as const },
			{ time: "10:30", startsAt: "2026-05-15T10:30:00Z", endsAt: "2026-05-15T11:00:00Z", period: "morning" as const },
			{ time: "14:00", startsAt: "2026-05-15T14:00:00Z", endsAt: "2026-05-15T14:30:00Z", period: "afternoon" as const },
		];
		const secondSlot = slots[1];
		if (!secondSlot) throw new Error("Expected second booking slot");
		const html = renderToString(
			<BookingSlotPicker
				calendarDays={days}
				selectedDate="2026-05-15"
				onSelectDate={() => {}}
				monthLabel="Май 2026"
				onPrevMonth={() => {}}
				onNextMonth={() => {}}
				slots={slots}
				selectedSlot={secondSlot}
				onSelectSlot={() => {}}
				slotsLoading={false}
				slotError={null}
			/>,
		);
		assert.ok(html.includes("10:30"));
		assert.ok(html.includes("14:00"));
	});

	it("BookingConfirmationView renders appointment confirmation and clean clinical guide", () => {
		const confirmation = {
			referenceNumber: "DNT-999",
			date: "15 мая (Ср)",
			time: "14:00",
			startsAt: "2026-05-15T14:00:00Z",
			endsAt: "2026-05-15T14:30:00Z",
			patientName: "Алексей",
			patientPhone: "+7 (999) 123-45-67",
			doctor: {
				id: "doc-1",
				fullName: "Д-р Смирнов А.В.",
				specialties: ["Терапевт"],
				experienceYears: 12,
				rating: 4.9,
				reviewsCount: 45,
				categoryIds: ["therapy"],
			},
			createdAt: new Date().toISOString(),
		};
		const html = renderToString(
			<BookingConfirmationView
				confirmationData={confirmation}
				onReset={() => {}}
			/>,
		);
		assert.ok(html.includes("Запись создана"));
		assert.ok(html.includes("Д-р Смирнов А.В."));
		assert.ok(html.includes("DNT-999"));
	});

	it("TelegramMiniAppBooking full facade renders seamlessly with attached tooth complaints", () => {
		const complaints = [
			{
				toothNumber: 26,
				complaintType: "temperature_sensitivity" as const,
				symptomLabel: "Боль от холодного",
				painLevel: 5,
				cito: false,
			},
		];
		const html = renderToString(
			<TelegramMiniAppBooking
				organizationId="demo-clinic"
				patientId="pat-1"
				attachedComplaints={complaints}
			/>,
		);
		assert.ok(html.includes("data-testid=\"tg-booking-container\""));
		assert.ok(html.includes("Выбрано для осмотра:"));
		assert.ok(html.includes("#26"));
		assert.ok(html.includes("Боль от холодного"));
		assert.ok(html.includes("dente-booking-widget"));
	});
});
