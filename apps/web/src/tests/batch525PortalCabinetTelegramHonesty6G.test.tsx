import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
globalThis.React = React;
import { renderToStaticMarkup } from "react-dom/server";
const { CabinetTaxSheet } = await import("../components/portal/telegramMiniApp/cabinet/CabinetTaxSheet");
const { CabinetTaxTab } = await import("../components/portal/telegramMiniApp/cabinet/CabinetTaxTab");
const { CabinetFinanceTab } = await import("../components/portal/telegramMiniApp/cabinet/CabinetFinanceTab");
const { AppointmentsTab } = await import("../components/portal/patientCabinet/tabs/AppointmentsTab");
const { FamilyAddMemberFields } = await import("../components/portal/patientCabinet/tabs/family/FamilyAddMemberFields");
const { InvoicesTab } = await import("../components/portal/patientCabinet/tabs/InvoicesTab");
const { TelegramMiniAppBooking } = await import("../components/portal/telegramMiniApp/TelegramMiniAppBooking");
const { useTelegramMiniAppState } = await import("../components/portal/telegramMiniApp/useTelegramMiniAppState");
const { DEMO_PATIENT_CABINET } = await import("../components/portal/patientCabinet/patientCabinetPresets");
const { RELATIONSHIP_KIND_OPTIONS } = await import("../components/portal/patientCabinet/tabs/family/familyConstants");

const noop = () => {};

describe("Batch525 — Portal Cabinet & Telegram Mini App Honesty (6G)", () => {
	it("1. CabinetTaxSheet shows honest draft badge when ukepCertThumbprint is null and drops '001' suffix", () => {
		const draftHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Тестов Пациент",
				onChangePayerFullName: noop,
				payerInn: "",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 0,
				totalYearExpense: 10000,
				taxCopiedNotice: false,
				ukepCertThumbprint: null,
				onDownloadTaxCert: noop,
			}),
		);
		assert.ok(draftHtml.includes("Черновик справки"));
		assert.equal(draftHtml.includes("Подписано УКЭП клиники"), false);
		assert.equal(draftHtml.includes("СПР-2026/001"), false);

		const signedHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Тестов Пациент",
				onChangePayerFullName: noop,
				payerInn: "500100732259",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 1300,
				totalYearExpense: 10000,
				taxCopiedNotice: false,
				ukepCertThumbprint: "ABCDEF123456",
				isVerifiedDigitalSignature: true,
				onDownloadTaxCert: noop,
			}),
		);
		assert.ok(signedHtml.includes("Подписано УКЭП клиники"));

		const unverifiedThumbHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Тестов Пациент",
				onChangePayerFullName: noop,
				payerInn: "500100732259",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 1300,
				totalYearExpense: 10000,
				taxCopiedNotice: false,
				ukepCertThumbprint: "ABCDEF123456",
				isVerifiedDigitalSignature: false,
				onDownloadTaxCert: noop,
			}),
		);
		assert.ok(unverifiedThumbHtml.includes("Черновик справки"));
		assert.equal(unverifiedThumbHtml.includes("Подписано УКЭП клиники"), false);
	});

	it("2. CabinetTaxTab hides RF 19 500 ₽ limit and nalog.gov.ru for non-RUB clinics; CabinetFinanceTab hides hardcoded 1000/500 bonuses", () => {
		const nonRubTax = renderToStaticMarkup(
			createElement(CabinetTaxTab, {
				taxYear: 2026,
				totalYearExpense: 500,
				calculatedDeduction: 0,
				onOpenTaxSheet: noop,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		assert.equal(nonRubTax.includes("19\u00a0500"), false);
		assert.equal(nonRubTax.includes("nalog.gov.ru"), false);
		assert.ok(nonRubTax.includes("EUR"));

		const rubTax = renderToStaticMarkup(
			createElement(CabinetTaxTab, {
				taxYear: 2026,
				totalYearExpense: 150000,
				calculatedDeduction: 19500,
				onOpenTaxSheet: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rubTax.includes("nalog.gov.ru"));

		const finNoOffer = renderToStaticMarkup(
			createElement(CabinetFinanceTab, {
				bonusBalance: 0,
				depositBalance: 0,
				isDemo: false,
			}),
		);
		assert.equal(finNoOffer.includes("+500 бонусов"), false);
		assert.equal(finNoOffer.includes("1 000 ₽"), false);

		const finWithOffer = renderToStaticMarkup(
			createElement(CabinetFinanceTab, {
				bonusBalance: 0,
				depositBalance: 0,
				isDemo: false,
				referralGiftAmount: 750,
				referralRewardBonus: 300,
				onShareReferral: noop,
			}),
		);
		assert.ok(finWithOffer.includes("750"));
		assert.ok(finWithOffer.includes("300"));
	});

	it("3. AppointmentsTab shows '—' instead of phantom '12:00'; InvoicesTab hides card button without handler", () => {
		const baseApt = DEMO_PATIENT_CABINET.appointments[0];
		assert.ok(baseApt);
		const aptHtml = renderToStaticMarkup(
			createElement(AppointmentsTab, {
				data: {
					...DEMO_PATIENT_CABINET,
					appointments: [{ ...baseApt, id: "apt-no-time", timeRu: "" }],
				},
			}),
		);
		assert.equal(aptHtml.includes(">12:00<"), false);
		assert.ok(aptHtml.includes(">—<"));

		const unpaidInv = DEMO_PATIENT_CABINET.invoices.find((i) => i.status === "unpaid" || i.status === "partially_paid");
		assert.ok(unpaidInv);
		const noCardHtml = renderToStaticMarkup(
			createElement(InvoicesTab, {
				data: { ...DEMO_PATIENT_CABINET, invoices: [unpaidInv] },
				onOpenSbpForInvoice: noop,
				onShowToast: noop,
			}),
		);
		assert.equal(noCardHtml.includes(`pay-card-btn-${unpaidInv.id}`), false);
	});

	it("4. FamilyAddMemberFields uses enum values & neutral E.164 placeholder without +7; useTelegramMiniAppState tracks Back history", () => {
		const fieldsHtml = renderToStaticMarkup(
			createElement(FamilyAddMemberFields, {
				newFullName: "",
				setNewFullName: noop,
				newRelationship: "spouse",
				setNewRelationship: noop,
				newBirthDate: "",
				setNewBirthDate: noop,
				newPhone: "",
				setNewPhone: noop,
				newCardNumber: "",
				setNewCardNumber: noop,
				cardPlaceholder: "Напр. 2026/10",
			}),
		);
		assert.equal(fieldsHtml.includes("+7"), false);
		assert.ok(RELATIONSHIP_KIND_OPTIONS.some((o) => o.value === "spouse"));

		const tgBookingHtml = renderToStaticMarkup(
			createElement(TelegramMiniAppBooking, {
				organizationId: "org-1",
				patientId: "pat-1",
			}),
		);
		assert.equal(tgBookingHtml.includes("Кабинет клиники"), false);

		let captured: ReturnType<typeof useTelegramMiniAppState> | null = null;
		const Harness: React.FC = () => {
			captured = useTelegramMiniAppState("cabinet");
			return null;
		};
		renderToStaticMarkup(createElement(Harness));
		assert.ok(captured);
		assert.equal((captured as ReturnType<typeof useTelegramMiniAppState>).activeTab, "cabinet");
		assert.equal(typeof (captured as ReturnType<typeof useTelegramMiniAppState>).goBack, "function");
	});

	it("5. CabinetTaxSheet hides RU-specific 13% НДФЛ, ФНС, Паспорт РФ & Налоги ФЛ copy for non-RUB clinics", () => {
		const eurFormHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Max Mustermann",
				onChangePayerFullName: noop,
				payerInn: "",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: false,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 130,
				totalYearExpense: 1000,
				taxCopiedNotice: false,
				onDownloadTaxCert: noop,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		for (const forbidden of ["НДФЛ", "ФНС", "13%", "Паспорт РФ", "150\u00a0000", "Код 1"]) {
			assert.equal(eurFormHtml.includes(forbidden), false, `EUR form must hide ${forbidden}`);
		}
		assert.ok(eurFormHtml.includes("Сводка оплат за период"));

		const eurPreviewHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Max Mustermann",
				onChangePayerFullName: noop,
				payerInn: "DE123456789",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 130,
				totalYearExpense: 1000,
				taxCopiedNotice: true,
				onDownloadTaxCert: noop,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		for (const forbidden of ["НДФЛ", "ФНС", "Налоги ФЛ", "tax-sheet-qr", "ИНН / КПП", "ИНН физлица"]) {
			assert.equal(eurPreviewHtml.includes(forbidden), false, `EUR preview must hide ${forbidden}`);
		}
		assert.ok(eurPreviewHtml.includes("Сводка оплат сформирована."));

		const rubPreviewHtml = renderToStaticMarkup(
			createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Тестов Пациент",
				onChangePayerFullName: noop,
				payerInn: "500100732259",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 1300,
				totalYearExpense: 10000,
				taxCopiedNotice: false,
				onDownloadTaxCert: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rubPreviewHtml.includes("НДФЛ"));
		assert.ok(rubPreviewHtml.includes("Налоги ФЛ"));
	});
});
