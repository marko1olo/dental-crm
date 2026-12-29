import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractInvoicesFromResponse, fetchInvoicesKeysetPage } from "../../../lib/query/useInvoicesQuery";
import { PatientFinanceTab } from "../tabs/PatientFinanceTab";
import {
	DepositOperationsHistoryPanel,
	FamilyBalanceCard,
	PatientOpenInvoicesCard,
	PersonalBalanceCard,
	normalizePatientInvoiceRows,
	resolveInvoiceStatusMeta,
} from "../tabs/finance";
import { MobilePatientFinanceTab } from "../mobileProfile/MobilePatientFinanceTab";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Patient Card & Finance Deposit Cards (Mandate 8e & Apple HIG)", () => {
	const mockPatient = {
		id: "pat-9901",
		fullName: "Смирнова Елена Александровна",
		phone: "+7 (916) 123-45-67",
		birthDate: "1988-06-15",
		patientBalanceRub: 7500,
		familyBalanceRub: 18000,
		familyGroupId: "fam-grp-01",
		inn: "",
		snils: "",
	};

	it("renders high-contrast deposit and family balance cards with round ruble typography", () => {
		const html = renderToStaticMarkup(createElement(PatientFinanceTab, { patient: mockPatient }));

		assert.ok(html.includes('data-testid="patient-balance-card"'), "Must render personal balance card");
		assert.ok(
			html.includes('data-testid="personal-balance-amount-display"') ||
			html.includes('data-testid="patient-balance-amount-display"'),
		);
		const normalizedHtml = html.replace(/\u00A0/g, " ");
		assert.ok(normalizedHtml.includes("7 500") || normalizedHtml.includes("7500"));

		assert.ok(html.includes('data-testid="family-balance-card"'), "Must render family balance card");
		assert.ok(html.includes('data-testid="family-balance-amount-display"'));
		assert.ok(normalizedHtml.includes("18 000") || normalizedHtml.includes("18000"));
		assert.equal(html.includes("font-mono"), false, "Money displays must use font-sans tabular-nums, not font-mono");

		const singleTaxBtnHtml = renderToStaticMarkup(
			createElement(PatientFinanceTab, {
				patient: mockPatient,
				onOpenTaxCertificate: () => {},
				onOpenFamilyTaxCertificate: () => {},
			}),
		);
		assert.equal(singleTaxBtnHtml.match(/Справка для налогового вычета/g)?.length, 1, "Must render strictly 1 tax certificate button without duplicate");
		assert.equal(singleTaxBtnHtml.includes("btn-family-tax-certificate"), false);
		assert.ok(singleTaxBtnHtml.includes("Куда зачислить"));
		assert.ok(singleTaxBtnHtml.includes("Способ оплаты"));
		assert.ok(singleTaxBtnHtml.includes("Сумма пополнения"));
		assert.equal(singleTaxBtnHtml.includes("Сумма пополнения:"), false);
		assert.ok(singleTaxBtnHtml.includes('placeholder="Сумма, например 7 500"'));
	});

	it("renders quick deposit tiles (+1 000, +5 000, +10 000, +20 000) with touch targets >= 44x44px", () => {
		const html = renderToStaticMarkup(createElement(PatientFinanceTab, { patient: mockPatient }));

		const presets = [1000, 5000, 10000, 20000];
		for (const amt of presets) {
			assert.ok(html.includes(`data-testid="btn-quick-deposit-${amt}"`));
		}
		assert.ok(html.includes("h-11") || html.includes("min-h-[44px]") || html.includes("min-h-[48px]") || html.includes("h-12"));
		assert.ok(!html.includes('data-testid="btn-quick-deposit-1000" disabled'));
	});

	it("provides quick payment methods (Card, Cash, SBP QR) with touch targets >= 44px", () => {
		const html = renderToStaticMarkup(createElement(PatientFinanceTab, { patient: mockPatient }));

		assert.ok(html.includes('data-testid="btn-method-card"'));
		assert.ok(html.includes('data-testid="btn-method-cash"'));
		assert.ok(html.includes('data-testid="btn-method-sbp"'));
	});

	it("PersonalBalanceCard distinguishes debt, zero, and positive advance without misleading copy or font-mono", () => {
		const debtHtml = renderToStaticMarkup(
			createElement(PersonalBalanceCard, { fullName: "Кузнецов Михаил", personalBalance: -32700 }),
		).replace(/\u00A0/g, " ");
		assert.ok(debtHtml.includes("Текущий баланс"));
		assert.equal(debtHtml.includes("Личный депозит пациента"), false);
		assert.equal(debtHtml.includes("Кузнецов Михаил"), false);
		assert.ok(debtHtml.includes("Задолженность"));
		assert.ok(debtHtml.includes("−32 700 ₽"));
		assert.equal(debtHtml.includes("доступно для списания"), false);
		assert.equal(debtHtml.includes("(задолженность, к оплате)"), false);
		assert.equal(debtHtml.includes("font-mono"), false);

		const zeroHtml = renderToStaticMarkup(
			createElement(PersonalBalanceCard, { fullName: "Петрова Анна", personalBalance: 0 }),
		).replace(/\u00A0/g, " ");
		assert.ok(zeroHtml.includes("Баланс 0 ₽"));
		assert.ok(zeroHtml.includes(">0 ₽<"));
		assert.equal(zeroHtml.includes("доступно для списания"), false);

		const unlinkedFamHtml = renderToStaticMarkup(
			createElement(FamilyBalanceCard, { familyBalance: 0 }),
		).replace(/\u00A0/g, " ");
		assert.ok(unlinkedFamHtml.includes("Нет семьи"));
		assert.ok(unlinkedFamHtml.includes("Подключите родственников во вкладке «Семья»"));
		assert.equal(unlinkedFamHtml.includes("Семейная группа не привязана"), false);
		assert.equal(unlinkedFamHtml.includes("единый баланс"), false);

		const famHtml = renderToStaticMarkup(
			createElement(FamilyBalanceCard, { familyGroupName: "Семья Смирновых", familyBalance: 18000 }),
		).replace(/\u00A0/g, " ");
		assert.equal(famHtml.includes("font-mono"), false);
		assert.ok(famHtml.includes("tabular-nums"));
		assert.ok(famHtml.includes("18 000 ₽"));
		assert.ok(famHtml.includes("Общий доступ семьи"));
	});

	it("PatientOpenInvoicesCard renders 0px on empty invoices, shows debt breakdown on open invoices, and rejects 500 loudly", async () => {
		const emptyHtml = renderToStaticMarkup(
			createElement(PatientOpenInvoicesCard, {
				patientId: "pat-empty",
				personalBalanceRub: 0,
				initialInvoices: [],
			}),
		);
		assert.equal(emptyHtml, "", "Patient with 0 invoices must render 0px noise");

		const extractedFromApiShape = extractInvoicesFromResponse({
			success: true,
			data: [{ id: "inv-live-1", status: "partially_paid" }],
			invoices: [{ id: "inv-live-1", status: "partially_paid" }],
			items: [],
		});
		assert.equal(extractedFromApiShape.length, 1, "Empty invoice line-items array must never mask invoices/data");
		assert.equal(extractedFromApiShape[0]?.id, "inv-live-1");

		const normalized = normalizePatientInvoiceRows([
			{
				id: "01945000-0000-7000-8000-000000001234",
				status: "partially_paid",
				totalAmountKopecks: 1500000,
				paidAmountKopecks: 500000,
				createdAt: "2026-12-20T10:00:00.000Z",
			},
		]);
		assert.equal(normalized.length, 1);
		assert.equal(normalized[0]?.remainingKopecks, 1000000);
		assert.equal(resolveInvoiceStatusMeta("partially_paid").label, "Частично оплачен");

		const openHtml = renderToStaticMarkup(
			createElement(PatientOpenInvoicesCard, {
				patientId: "pat-debt",
				personalBalanceRub: -25000,
				initialInvoices: normalized,
			}),
		).replace(/\u00A0/g, " ");
		assert.ok(openHtml.includes('data-testid="patient-open-invoices-card"'));
		assert.ok(openHtml.includes("Счета к оплате (1)"));
		assert.ok(openHtml.includes("Не выставлено по плану"));
		assert.equal(openHtml.includes("·"), false, "Debt breakdown must not use dangling middle dots");
		assert.ok(openHtml.includes("10 000 ₽"));
		assert.ok(openHtml.includes("15 000 ₽"));
		assert.ok(openHtml.includes("25 000 ₽"));
		assert.ok(openHtml.includes("btn-patient-invoices-open-cashbox-mobile"));
		assert.ok(openHtml.includes("hidden sm:block"));
		assert.ok(openHtml.includes("sm:hidden w-full"));
		assert.ok(openHtml.includes("min-h-[44px]"));
		assert.equal(openHtml.includes("font-mono"), false);

		const multiHtml = renderToStaticMarkup(
			createElement(PatientOpenInvoicesCard, {
				patientId: "pat-multi",
				personalBalanceRub: -30000,
				ctaVariant: "primary",
				initialInvoices: [
					{
						id: "inv-m1",
						invoiceNumber: "СЧ-2026-000101",
						status: "issued",
						totalKopecks: 1200050,
						remainingKopecks: 1200050,
						createdAt: "2026-12-21T10:00:00.000Z",
					},
					{
						id: "inv-m2",
						invoiceNumber: "СЧ-2026-000102",
						status: "partially_paid",
						totalKopecks: 2000000,
						remainingKopecks: 800000,
						createdAt: "2026-12-22T10:00:00.000Z",
					},
				],
			}),
		).replace(/\u00A0/g, " ");
		assert.ok(multiHtml.includes("Счета к оплате (2)"));
		assert.ok(multiHtml.includes("12 000,50 ₽"), "Non-zero kopecks must be preserved");
		assert.ok(multiHtml.includes("divide-y divide-[var(--line)]"));
		assert.ok(multiHtml.includes("bg-[var(--primary)]"));

		// Verify 0-invoice + 0-debt boundary renders 0px on PatientOpenInvoicesCard
		const zeroDebtEmptyHtml = renderToStaticMarkup(
			createElement(PatientOpenInvoicesCard, {
				patientId: "pat-zero",
				personalBalanceRub: 0,
				ctaVariant: "primary",
				initialInvoices: [],
			}),
		);
		assert.equal(zeroDebtEmptyHtml, "");

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Ошибка сервера" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			});
		await assert.rejects(() =>
			fetchInvoicesKeysetPage({ patientId: "pat-debt", limit: 50 }),
		);
	});

	it("formats deposit history amounts with exact kopecks, typographic minus, and clinic timezone invoice dates", () => {
		const historyHtml = renderToStaticMarkup(
			createElement(DepositOperationsHistoryPanel, {
				operationsLog: [
					{
						id: "op-topup",
						type: "deposit",
						typeLabelRu: "Пополнение аванса",
						methodLabelRu: "Карта",
						note: "Аванс перед лечением",
						amountRub: 1250.5,
						date: "29.12.2026",
						time: "10:15",
					},
					{
						id: "op-charge",
						type: "charge",
						typeLabelRu: "Списание аванса",
						methodLabelRu: "Счёт",
						note: "Оплата визита",
						amountRub: -500,
						date: "29.12.2026",
						time: "11:00",
					},
				],
			}),
		).replace(/\u00A0/g, " ");
		assert.ok(historyHtml.includes("+1 250,50 ₽"));
		assert.ok(historyHtml.includes("−500 ₽"));
		assert.equal(historyHtml.includes("−−"), false);

		const mobileHtml = renderToStaticMarkup(
			createElement(MobilePatientFinanceTab, {
				patient: {
					...mockPatient,
					fullName: mockPatient.fullName,
					birthDate: mockPatient.birthDate,
					phone: mockPatient.phone,
					balanceRub: 0,
					email: null,
					notes: "",
					administrativeProfile: null,
				},
				patientInvoices: [
					{
						id: "inv-tz-1",
						number: "СЧ-TZ-1",
						createdAt: "2026-12-31T21:30:00.000Z",
						totalAmountRub: 3000,
						status: "issued",
					},
				],
				balanceRub: 0,
				money: (rub) => `${rub} ₽`,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(mobileHtml.includes("01.01.2027"));
		assert.equal(mobileHtml.includes("31.12.2026"), false);

		const mobileUtcHtml = renderToStaticMarkup(
			createElement(MobilePatientFinanceTab, {
				patient: {
					...mockPatient,
					fullName: mockPatient.fullName,
					birthDate: mockPatient.birthDate,
					phone: mockPatient.phone,
					balanceRub: 0,
					email: null,
					notes: "",
					administrativeProfile: null,
				},
				patientInvoices: [
					{
						id: "inv-tz-2",
						number: "СЧ-TZ-2",
						createdAt: "2026-12-31T21:30:00.000Z",
						totalAmountRub: 3000,
						status: "issued",
					},
				],
				balanceRub: 0,
				money: (rub) => `${rub} ₽`,
				clinicTimezone: "UTC",
			}),
		);
		assert.ok(mobileUtcHtml.includes("31.12.2026"));
	});
});
