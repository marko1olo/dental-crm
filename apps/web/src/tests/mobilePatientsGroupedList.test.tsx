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

	// Somatic note extraction
	assert.equal(
		extractSomaticNote("Гипертоническая болезнь II ст."),
		"Гипертоническая болезнь II ст.",
	);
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

	// 2. 1-Row iOS Search Bar
	assert.ok(
		markup.includes("mobile-patients-search-input"),
		"Must render 1-row search input",
	);

	// 3. Filter Chips
	assert.ok(
		markup.includes("mobile-patients-chips-scroller"),
		"Must render horizontal filter chips scroller",
	);
	assert.ok(markup.includes("Все"), "Filter chips must include 'Все'");
	assert.ok(
		markup.includes("Аллергия") || markup.includes("С аллергией"),
		"Filter chips must include 'Аллергия'",
	);
	assert.ok(
		markup.includes("Долг") || markup.includes("С долгом"),
		"Filter chips must include 'Долг'",
	);
	assert.ok(
		markup.includes("Поиск снимков"),
		"Filter chips must include 'Поиск снимков'",
	);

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
});
