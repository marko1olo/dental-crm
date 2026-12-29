/**
 * apps/web/src/tests/mobilePatientsGroupedList.test.tsx
 *
 * Automated verification of Mobile Patient Registry & Search (§2.3 Apple Health / iOS Settings HIG):
 * 1. 1-Row iOS Search Bar & Horizontal Filter Chips (All, Allergies, Debt, Lost, Matrix).
 * 2. Grouped Inset List Cards: single rounded card container, inset separators, avatar monogram 38px.
 * 3. Clinical Ergonomics: Russian FIO, age & phone, red allergy chip (⚠ Аллергия: ...).
 * 4. 1-Tap Quick Call: tel:${phone} with >=44x44px touch target.
 * 5. Natural Thumb Zone FAB: fixed bottom right "+ Новый пациент".
 */

import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
	MobilePatientsGroupedList,
	calculateAge,
	formatAgeRu,
	extractAllergy,
	extractSomaticNote,
} from "../components/patients/mobile/MobilePatientsGroupedList";
import { MobilePatientsFilterChips } from "../components/patients/mobile/MobilePatientsFilterChips";
import { MobilePatientToothQuadrantSelector } from "../components/patients/mobileProfile/MobilePatientToothQuadrantSelector";
import type { Patient } from "@dental/shared";

test("Mobile Patients HIG — calculateAge, formatAgeRu and extractAllergy clinical helpers", () => {
	// Age calculation
	const age38 = calculateAge("1988-04-12");
	assert.ok(typeof age38 === "number" && age38 >= 35 && age38 <= 40);

	assert.equal(formatAgeRu(1), "1 год");
	assert.equal(formatAgeRu(2), "2 года");
	assert.equal(formatAgeRu(5), "5 лет");
	assert.equal(formatAgeRu(11), "11 лет");
	assert.equal(formatAgeRu(21), "21 год");
	assert.equal(formatAgeRu(38), "38 лет");

	// Allergy extraction from clinical notes
	assert.equal(
		extractAllergy("Аллергия на лидокаин. Острая реакция в анамнезе."),
		"лидокаин",
	);
	assert.equal(
		extractAllergy("ВНИМАНИЕ: Аллергия на пенициллин. Пульпит 3.6."),
		"пенициллин",
	);
	assert.equal(
		extractAllergy("Аллергия на ультракаин и сульфиты."),
		"ультракаин и сульфиты",
	);
	assert.equal(
		extractAllergy("Гипертоническая болезнь II ст. Кариес 1.6, 2.4"),
		null,
	);
	assert.equal(
		extractAllergy("Аллергическая реакция на лидокаин"),
		"реакция на лидокаин",
	);
	assert.equal(
		extractAllergy("Аллергический шок на пенициллин"),
		"шок на пенициллин",
	);
	assert.equal(extractAllergy("Аллергические реакции: отрицает"), null);
	assert.equal(extractAllergy("неаллергический ринит"), null);
	assert.equal(extractAllergy("без аллергии на лидокаин"), null);
	assert.equal(extractAllergy(null), null);

	// Somatic note extraction returns full note so CSS line-clamp-2 + title handle display without losing clinical text
	assert.equal(
		extractSomaticNote("Гипертоническая болезнь II ст."),
		"Гипертоническая болезнь II ст.",
	);
	assert.equal(
		extractSomaticNote("Хирургический приём: титановый имплантат 4.5×10 мм в области 4.6."),
		"Хирургический приём: титановый имплантат 4.5×10 мм в области 4.6.",
	);
	assert.equal(extractSomaticNote("ВНИМАНИЕ:   Сахарный диабет 2 типа"), "Сахарный диабет 2 типа");
	assert.equal(extractSomaticNote("   "), null);
	const rawLongNote =
		"Очень длинное клиническое примечание пациента о хроническом состоянии с несколькими важными деталями наблюдения у врача";
	const longNote = extractSomaticNote(rawLongNote);
	assert.equal(longNote, rawLongNote);
	assert.equal(longNote?.includes("…"), false);
});

test("Mobile Patients HIG — MobilePatientsGroupedList renders Apple Health Grouped Inset Card structure", () => {
	const samplePatients: Patient[] = [
		{
			id: "pat-1",
			organizationId: "org-1",
			status: "active",
			fullName: "Смирнова Анна Сергеевна",
			phone: "+79161234567",
			birthDate: "1988-04-12",
			gender: "female",
			administrativeProfile: null,
			email: null,
			notes: "Аллергия на лидокаин. Острая реакция.",
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		},
		{
			id: "pat-2",
			organizationId: "org-1",
			status: "active",
			fullName: "Кузнецов Михаил Викторович",
			phone: "+79159998877",
			birthDate: "1975-11-20",
			gender: "male",
			administrativeProfile: null,
			email: null,
			notes: "Сахарный диабет 2 типа",
			balanceRub: -3500,
			balanceKopecks: -350000,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		},
	];

	const markup = renderToStaticMarkup(
		React.createElement(MobilePatientsGroupedList, {
			patients: samplePatients,
			selectedPatientId: "pat-1",
			onSelectPatient: () => {},
			onCreatePatient: () => {},
			onOpenTactileSearch: () => {},
			query: "",
			onQueryChange: () => {},
			onClearQuery: () => {},
			money: (amt: number) => `${amt} ₽`,
		}),
	);

	// 1. Grouped Inset Card Container
	assert.ok(
		markup.includes("mobile-grouped-inset-card"),
		"Must render unified .mobile-grouped-inset-card container",
	);

	// 2. 1-Row iOS Search Bar + Collapsible Filters Sheet Trigger (Apple HIG <= 125px stack)
	assert.ok(
		markup.includes("mobile-patients-search-input"),
		"Must render 1-row search input",
	);
	assert.ok(
		markup.includes('data-testid="mobile-patients-filter-toggle-btn"'),
		"Must render collapsible Filters sheet trigger button",
	);
	assert.ok(
		markup.includes('aria-label="Фильтры пациентов"'),
		"Filters trigger button must expose accessible 'Фильтры пациентов' label",
	);

	// 3. Filter Chips inside BottomSheet content (direct SUT verification)
	const chipsMarkup = renderToStaticMarkup(
		React.createElement(MobilePatientsFilterChips, {
			activeFilter: "all",
			onSelectFilter: () => {},
			countAll: 2,
			countAllergy: 1,
			countDebt: 1,
			showLostPatientsOnly: false,
			onToggleLostPatients: () => {},
			onOpenTactileSearch: () => {},
		}),
	);
	assert.ok(
		chipsMarkup.includes("mobile-patients-chips-scroller"),
		"Filter sheet must render filter chips container",
	);
	assert.ok(chipsMarkup.includes("Все"), "Filter chips must include 'Все'");
	assert.ok(chipsMarkup.includes("Аллергия"), "Filter chips must include 'Аллергия'");
	assert.ok(chipsMarkup.includes("Долг"), "Filter chips must include 'Долг'");
	assert.ok(chipsMarkup.includes("Потеряны"), "Filter chips must include 'Потеряны'");
	assert.ok(chipsMarkup.includes("Поиск снимков"), "Filter chips must include 'Поиск снимков'");

	// 4. Clinical Row details: Russian FIO & Avatar
	assert.ok(
		markup.includes("Смирнова Анна Сергеевна"),
		"Full Russian name must be rendered without ellipsis truncation",
	);
	assert.ok(
		markup.includes("Кузнецов Михаил Викторович"),
		"Full Russian name must be rendered without ellipsis truncation",
	);
	assert.ok(
		markup.includes("patient-avatar"),
		"Each patient row must render PatientAvatar monogram",
	);

	// 5. Red Allergy Chip
	assert.ok(
		markup.includes("mobile-patient-allergy-chip"),
		"Must render .mobile-patient-allergy-chip for allergic patient",
	);
	assert.ok(
		markup.includes("Аллергия: лидокаин"),
		"Must display extracted allergen 'Аллергия: лидокаин'",
	);

	// 6. Debt Chip
	assert.ok(
		markup.includes("mobile-patient-debt-chip"),
		"Must render .mobile-patient-debt-chip for debtor patient",
	);

	// 7. 1-Tap Quick Call Button
	assert.ok(
		markup.includes("mobile-patient-call-btn"),
		"Must render 1-tap quick call button with min 44x44px target",
	);
	assert.ok(
		markup.includes("href=\"tel:+79161234567\""),
		"Quick call button must have tel: link",
	);

	// 8. Natural Thumb Zone FAB
	assert.ok(
		markup.includes("mobile-patients-fab"),
		"Must render Natural Thumb Zone FAB (+ Новый пациент)",
	);
	assert.ok(
		markup.includes("Новый пациент"),
		"FAB must display 'Новый пациент'",
	);
});

test("Mobile Patients HIG — handles empty query result, missing phone, and somatic edge cases", () => {
	assert.equal(calculateAge(null), null);
	assert.equal(calculateAge("invalid-date"), null);
	assert.equal(extractAllergy("Жалоб нет, соматически здоров"), null);
	assert.equal(extractSomaticNote("Сахарный диабет 2 типа в анамнезе") !== null, true);

	const emptyMarkup = renderToStaticMarkup(
		React.createElement(MobilePatientsGroupedList, {
			patients: [],
			selectedPatientId: null,
			onSelectPatient: () => {},
			onCreatePatient: () => {},
			onOpenTactileSearch: () => {},
			query: "НесуществующийПациент",
			onQueryChange: () => {},
			onClearQuery: () => {},
			money: (amt: number) => `${amt} ₽`,
		}),
	);

	assert.ok(emptyMarkup.includes("mobile-patients-search-input"), "Search bar remains rendered when list is empty");
	assert.ok(emptyMarkup.includes("mobile-patients-fab"), "Primary add-patient FAB remains reachable");
	assert.ok(!emptyMarkup.includes("mobile-patient-allergy-chip"), "Zero allergy noise when list is empty");

	// Full long somatic note stays in DOM + title attribute for visual line-clamp-2 without JS truncation
	const fullLongClinicalNote =
		"Гипертоническая болезнь II ст., принимает бисопролол 5 мг утром, контроль давления перед анестезией";
	const longNoteMarkup = renderToStaticMarkup(
		React.createElement(MobilePatientsGroupedList, {
			patients: [
				{
					id: "pat-long",
					organizationId: "org-1",
					status: "active",
					fullName: "Волкова Елена Ивановна",
					phone: "+79160001122",
					birthDate: "1968-02-10",
					gender: "female",
					administrativeProfile: null,
					email: null,
					notes: fullLongClinicalNote,
					balanceRub: 0,
					balanceKopecks: 0,
					createdAt: new Date().toISOString(),
					updatedAt: new Date().toISOString(),
				},
			],
			selectedPatientId: null,
			onSelectPatient: () => {},
			onCreatePatient: () => {},
			onOpenTactileSearch: () => {},
			query: "",
			onQueryChange: () => {},
			onClearQuery: () => {},
			money: (amt: number) => `${amt} ₽`,
		}),
	);
	assert.ok(longNoteMarkup.includes(`title="${fullLongClinicalNote}"`));
	assert.ok(longNoteMarkup.includes(`>${fullLongClinicalNote}</div>`));
	assert.equal(longNoteMarkup.includes("…"), false);
});

test("Mobile Patients HIG — MobilePatientToothQuadrantSelector supports adult/primary segmented switcher without FDI jargon or competing Primary CTA", () => {
	const html = renderToStaticMarkup(
		React.createElement(MobilePatientToothQuadrantSelector, {
			patientId: "pat-child-1",
			teethData: [{ toothNumber: 16, state: "Caries" }, { toothNumber: 55, state: "Filled" }],
		}),
	);

	assert.ok(html.includes("Взрослые зубы"), "Must display clinical label 'Взрослые зубы'");
	assert.ok(!html.includes("FDI"), "Must not leak '(FDI)' jargon into visible UI");
	assert.ok(html.includes("btn-dentition-adult"), "Must render adult dentition tab");
	assert.ok(html.includes("btn-dentition-primary"), "Must render primary dentition tab ('Молочные')");
	assert.ok(html.includes("Молочные"), "Must offer deciduous teeth toggle");
	assert.ok(html.includes("18–11") && html.includes("48–41"), "Must render adult quadrant tabs");
	assert.ok(html.includes('data-testid="btn-quadrant-tooth-16"'), "Must render tooth 16 button");
	assert.ok(html.includes("min-h-[44px]") && html.includes("min-h-[48px]"), "Must keep >=44px touch targets");
	assert.ok(!html.includes("bg-[var(--primary)] text-white"), "Must not render competing Primary CTA inside selector card");
	assert.ok(!html.includes("text-[10px]"), "Must not emit micro 10px font labels");
});
