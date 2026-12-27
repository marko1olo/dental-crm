import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitSummaryModal } from "../VisitSummaryModal";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";

describe("Chairside POS Checkout & Cashier Plan Sync Inquisitor", () => {
	const mockPatient = {
		id: "pat-chairside-001",
		fullName: "Иванов Иван Иванович",
		phone: "+7 (999) 111-22-33",
		cardNumber: "K-10492",
		birthDate: "1988-04-12",
		depositRub: 5000,
		balanceRub: 5000,
	};

	const mockDiary = {
		complaints: "Острая боль в области зуба 36",
		anamnesis: "Заболел 2 дня назад",
		statusLocalis: "Кариозная полость на жевательной поверхности",
		diagnosis: "К02.1 Кариес дентина 36",
		treatmentDescription: "Препарирование, пломба светового отверждения",
		diagnosisIcd10: "K02.1",
		diagnosisTooth: "36",
		complications: "",
		comorbidities: "",
	};

	it("1. VisitSummaryModal renders prominent chairside POS block with rubles without kopeck drift", () => {
		const html = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: {
						activeVisitId: "visit-test-1",
						activeDoctor: { fullName: "Д-р Смирнова А.В.", specialties: ["Терапевт"] },
						dashboard: {
							activeVisit: { id: "visit-test-1", completedServices: [] },
							clinicSettings: { legalName: "ООО «ДЕНТЕ»" },
						},
					},
					children: createElement(VisitSummaryModal, {
						isOpen: true,
						onClose: () => {},
						patient: mockPatient,
						diary: mockDiary,
						doctorName: "Д-р Смирнова А.В.",
						totalDueRub: 4500,
						patientDepositRub: 5000,
						isPaid: false,
						defaultDocsDropupOpen: true,
					}),
				},
			]),
		);

		// 1. Chairside POS block presence
		const normalizedHtml = html.replace(/[\u00a0\u202f\s]+/g, " ");
		assert.ok(normalizedHtml.includes("chairside-pos-block"), "Renders chairside-pos-block");
		assert.ok(normalizedHtml.includes("Оплата приёма в кресле"), "Shows clean clinical title 'Оплата приёма в кресле'");
		assert.ok(normalizedHtml.includes("chairside-total-due"), "Renders chairside-total-due element");
		assert.ok(normalizedHtml.includes("4 500 ₽"), "Displays total amount in rubles without kopeck drift: '4 500 ₽'");

		// 2. 1-click Quick Tender Buttons
		assert.ok(normalizedHtml.includes("chairside-pay-sbp-qr-btn"), "Renders SBP QR payment button");
		assert.ok(normalizedHtml.includes("Оплатить по QR (СБП)"), "Button text has human SBP label");
		assert.ok(normalizedHtml.includes("chairside-pay-card-btn"), "Renders Bank Card button");
		assert.ok(normalizedHtml.includes("Банковская карта"), "Button text has Bank Card label");
		assert.ok(normalizedHtml.includes("chairside-pay-deposit-btn"), "Renders Patient Deposit button");
		assert.ok(normalizedHtml.includes("Списать с депозита"), "Button text has Deposit debit label");
		assert.ok(normalizedHtml.includes("5 000 ₽"), "Displays available patient deposit balance");

		// 3. Footer quick pay button
		assert.ok(normalizedHtml.includes("summary-quick-pay-btn"), "Renders quick pay in footer");
		assert.ok(normalizedHtml.includes("Оплата приёма (4 500 ₽)"), "Footer button shows total sum");
	});

	it("2. VisitSummaryModal renders paid state with issued receipt confirmation and zero bird language", () => {
		const html = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: {
						activeVisitId: "visit-test-1",
						dashboard: {
							activeVisit: { id: "visit-test-1" },
							clinicSettings: { legalName: "ООО «ДЕНТЕ»" },
						},
					},
					children: createElement(VisitSummaryModal, {
						isOpen: true,
						onClose: () => {},
						patient: mockPatient,
						diary: mockDiary,
						doctorName: "Д-р Смирнова А.В.",
						totalDueRub: 4500,
						isPaid: true,
						defaultDocsDropupOpen: true,
					}),
				},
			]),
		);

		assert.ok(html.includes("chairside-paid-badge"), "Renders chairside-paid-badge when paid");
		assert.ok(html.includes("Чек выдан"), "Displays 'Чек выдан' status badge");
		assert.ok(html.includes("Оплата приёма принята"), "Displays confirmation 'Оплата приёма принята'");
		assert.ok(html.includes("summary-paid-indicator"), "Renders paid indicator in footer");

		// Strict Ban on Bird Language (Mandate 8x & System Directive)
		assert.ok(!html.includes("54-ФЗ"), "UI must not contain regulatory code '54-ФЗ'");
		assert.ok(!html.includes("ФФД 1.2"), "UI must not contain bureaucratic code 'ФФД 1.2'");
		assert.ok(!html.includes("Мандат 8e"), "UI must not contain dev jargon 'Мандат 8e'");
		assert.ok(!html.includes("ККТ"), "UI must not contain hardware abbreviation 'ККТ'");
		assert.ok(!html.includes("ОФД"), "UI must not contain technical term 'ОФД'");
		assert.ok(!html.includes("Печать карты 043/у"), "Button must use human title 'Печать медицинской карты' instead of '043/у'");
	});
});
