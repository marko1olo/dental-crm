import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveEffectivePatient } from "../../../views/financeView/useFinanceView.js";
import { Billing1CExportModal } from "../Billing1CExportModal";
import { OneCExportButton } from "../OneCExportButton";
import { generateTaxDeductionCertificate } from "../fiscalEngine/taxAndMathHelpers";
import { generateFiscalReceipt54Fz } from "../fiscalReceiptEngine";
import { generateCompletedActAndWarrantyHtml } from "../invoiceEngine";
import { resolvePdfTodayYmd } from "../shared/financialReportPdfExporter";

const FAKE_KPP = "770101001";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

describe("Wave 10B: No fake KPP 770101001, no nil/patient-borrowed orgId, timezone-safe PDF dates", () => {
	it("1. resolveEffectivePatient берёт organizationId строго из настроек/сессии клиники, а не из первого пациента или nil UUID", () => {
		const withoutOrg = resolveEffectivePatient({
			pendingCheckout: {
				patientId: "pat-pending-1",
				patientName: "Пациент Новый",
				totalDueRub: 5000,
				services: [{ name: "Осмотр", priceRub: 5000, quantity: 1 }],
				timestamp: Date.now(),
			},
			dashboard: {
				patients: [
					{ id: "pat-other", organizationId: "org-from-stale-patient" },
				],
			} as never,
		});
		assert.equal(
			withoutOrg?.organizationId,
			"",
			"Нельзя заимствовать organizationId у первого пациента или подставлять nil UUID",
		);
		assert.notEqual(withoutOrg?.organizationId, NIL_UUID);
		assert.notEqual(withoutOrg?.organizationId, "org-from-stale-patient");

		const fromSettings = resolveEffectivePatient({
			pendingCheckout: {
				patientId: "pat-pending-2",
				patientName: "Пациент из Настроек",
				totalDueRub: 5000,
				services: [{ name: "Осмотр", priceRub: 5000, quantity: 1 }],
				timestamp: Date.now(),
			},
			dashboard: {
				patients: [{ id: "pat-other", organizationId: "org-wrong" }],
				clinicSettings: { profile: { organizationId: "org-real-session" } },
			} as never,
		});
		assert.equal(
			fromSettings?.organizationId,
			"org-real-session",
			"organizationId обязан браться из clinicSettings.profile.organizationId",
		);
	});

	it("2. ИП без КПП не получает фейковый московский КПП 770101001 в акте, справке НДФЛ и 1С-экспорте", () => {
		const actHtml = generateCompletedActAndWarrantyHtml({
			actNumber: "АКТ-ИП-1",
			contractNumber: "Д-ИП-1",
			clinic: {
				name: "ИП Смирнов А.В.",
				legalName: "ИП Смирнов Андрей Викторович",
				inn: "526012345678",
				address: "г. Нижний Новгород, ул. Большая Покровская, д. 5",
			},
			patient: { fullName: "Волкова Анна Сергеевна" },
			doctor: { fullName: "Смирнов А.В." },
			items: [{ id: "s1", name: "Осмотр", quantity: 1, priceRub: 2000 }],
		});
		assert.equal(actHtml.includes(FAKE_KPP), false, "Акт ИП без КПП не должен содержать 770101001");
		assert.equal(actHtml.includes("КПП:"), false, "Строка КПП не должна выводиться для ИП без КПП");
		assert.equal(actHtml.includes("+7 (495) 789-01-23"), false, "Акт не должен подставлять чужой телефон");

		const receipt = generateFiscalReceipt54Fz({
			items: [{
				id: "1",
				toothNumber: 16,
				code804n: "A16.07.002.001",
				name: "Кариес",
				priceRub: 4000,
				unitPriceRub: 4000,
				discountRub: 0,
				quantity: 1,
				category: "Терапия",
				stageKind: "stage_1_therapy",
			}],
			splitPayment: { cardRub: 4000 },
			patientId: "pat-1",
			patientName: "Волкова А. С.",
			customerContact: "+79001112233",
		});
		const cert = generateTaxDeductionCertificate({
			receipt,
			taxYear: 2026,
		});
		assert.equal(cert.clinicKpp, "", "Справка НДФЛ без clinicKpp не должна подставлять 770101001");
		assert.equal(cert.clinicOgrn, "", "Справка НДФЛ без clinicOgrn не должна подставлять чужой ОГРН");

		const modalHtml = renderToStaticMarkup(
			React.createElement(Billing1CExportModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-1",
				items: [{ name: "Осмотр", priceRub: 2000, quantity: 1 }],
				totalRub: 2000,
				clinicInn: "526012345678",
			}),
		);
		assert.equal(modalHtml.includes(FAKE_KPP), false, "Billing1CExportModal не должен подставлять 770101001");

		const btnHtml = renderToStaticMarkup(
			React.createElement(OneCExportButton, {
				actNumber: "АКТ-ИП-1",
				patientId: "pat-1",
				items: [{ name: "Осмотр", priceRub: 2000, quantity: 1 }],
				totalRub: 2000,
				clinicInn: "526012345678",
			}),
		);
		assert.equal(btnHtml.includes(FAKE_KPP), false, "OneCExportButton не должен подставлять 770101001");
	});

	it("3. resolvePdfTodayYmd считает дату файла по clinicTimezone на границе полуночи UTC", () => {
		const lateUtc = new Date("2026-12-31T22:30:00.000Z");
		assert.equal(
			resolvePdfTodayYmd("Europe/Moscow", lateUtc),
			"2027-01-01",
			"В Москве (+3) в 22:30 UTC уже следующий день (2027-01-01)",
		);
		assert.equal(
			resolvePdfTodayYmd("Asia/Vladivostok", lateUtc),
			"2027-01-01",
			"Во Владивостоке (+10) в 22:30 UTC уже 2027-01-01",
		);
		assert.equal(
			resolvePdfTodayYmd("America/New_York", lateUtc),
			"2026-12-31",
			"В Нью-Йорке (-5) в 22:30 UTC ещё 2026-12-31",
		);
		assert.equal(
			resolvePdfTodayYmd("Invalid/Zone", lateUtc),
			"2027-01-01",
			"При некорректной таймзоне должен срабатывать DEFAULT_CLINIC_TIMEZONE (Europe/Moscow)",
		);
	});
});
