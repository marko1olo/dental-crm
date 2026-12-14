import React from "react";
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { SAMPLE_DOCTOR_SHIFT_APPOINTMENTS } from "@dental/shared";
import { useSettingsStore } from "../../../store/settingsStore";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { fetchDoctorMyEarnings } from "../../../services/doctorWorkbenchApi";
import { DoctorMobileShiftModal } from "../../doctor-portal/DoctorMobileShiftModal";
import { DoctorPieceRateWalletView, pluralizeRu } from "../DoctorPieceRateWalletView";
import { ReconciliationModal } from "../pieceRateWallet/ReconciliationModal";
import type { EarningsDataState } from "../pieceRateWallet/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	useSettingsStore.getState().setClinicMode(null);
});

const SAMPLE_EARNINGS: EarningsDataState = {
	doctorId: "doc-1",
	doctorName: "Смирнов Алексей Петрович",
	doctorSpecialty: "Терапевт-ортопед",
	period: { from: "2026-10-11", to: "2026-10-11", date: "2026-10-11" },
	summary: {
		totalGrossRevenueRub: 15000,
		totalGrossRevenueKop: 1500000,
		totalLabDeductionsRub: 3000,
		totalLabDeductionsKop: 300000,
		totalMaterialDeductionsRub: 1000,
		totalMaterialDeductionsKop: 100000,
		netBaseRevenueRub: 11000,
		netBaseRevenueKop: 1100000,
		totalDoctorEarnedRub: 2750,
		totalDoctorEarnedKop: 275000,
		averageCommissionPercent: 25,
		completedAppointmentsCount: 2,
		inChairAppointmentsCount: 0,
		totalAppointmentsCount: 2,
		totalServicesCount: 2,
		paidAmountRub: 15000,
		unpaidAmountRub: 0,
		paymentReconciliationStatus: "fully_reconciled",
	},
	specialtyBreakdown: [],
	appointments: [],
	formulaExplanationRu: "15 000 − 3 000 − 1 000 = 11 000 × 25% = 2 750 ₽",
};

describe("DoctorPieceRateWalletView & Doctor Mobile Shift Integration (6G Live SUT)", () => {
	it("DoctorPieceRateWalletView: рендерит 4-карточную сводку, UI Kit контролы и кнопки без ошибок", () => {
		useSettingsStore.getState().setClinicMode("small_clinic");
		const html = renderToString(
			<DoctorPieceRateWalletView
				doctorId="doc-1"
				doctorName="Д-р Смирнов Алексей Петрович"
				doctorSpecialty="Врач-стоматолог терапевт-ортопед"
				shiftDateIso="2026-10-11"
				onClose={() => {}}
			/>,
		);

		assert.ok(html.includes("doctor-piece-rate-container"));
		assert.ok(html.includes("dpr-mobile-drag-handle-bar"));
		assert.ok(html.includes('data-testid="dpr-header-close-btn"'));
		assert.ok(html.includes("Сдельная оплата и вычеты ЗТЛ"));
		assert.ok(html.includes("Д-р Смирнов Алексей Петрович"));
		assert.ok(html.includes("Сегодня"));
		assert.ok(html.includes("Вчера"));
		assert.ok(html.includes('data-testid="dpr-ident-salary-model-select"'));
		assert.equal(html.includes("Мандат 8e"), false);
		assert.equal(html.includes("1-клик допуск"), false);
		assert.equal(html.includes('disabled=""'), false);
	});

	it("solo_doctor (8n): скрывает ЗП-проценты, IDENT селектор и сверку с бухгалтерией", () => {
		useSettingsStore.getState().setClinicMode("solo_doctor");
		const html = renderToString(
			<DoctorPieceRateWalletView
				doctorId="doc-1"
				doctorName="Д-р Смирнов Алексей Петрович"
				doctorSpecialty="Врач-стоматолог"
				shiftDateIso="2026-10-11"
				onClose={() => {}}
			/>,
		);

		assert.ok(html.includes("Выручка и наряды ЗТЛ"));
		assert.equal(html.includes('data-testid="dpr-ident-salary-model-select"'), false);
		assert.equal(html.includes("Сдельная оплата и вычеты ЗТЛ"), false);
	});

	it("ReconciliationModal: рендерит суммы через DenteMoney без деления float", () => {
		const html = renderToString(
			<ReconciliationModal
				isOpen={true}
				selectedDate="2026-10-11"
				data={SAMPLE_EARNINGS}
				onClose={() => {}}
				onConfirm={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="dpr-reconciliation-modal"'));
		assert.ok(html.includes("dente-money"));
		assert.ok(html.includes("15"));
		assert.ok(html.includes("2"));
		assert.ok(html.includes("Отмена"));
		assert.ok(html.includes("Подтвердить сверку"));
	});

	it("pluralizeRu: формирует грамотное русское склонение ('3 приёма • 4 услуги')", () => {
		const aptForms = ["приём", "приёма", "приёмов"] as const;
		const srvForms = ["услуга", "услуги", "услуг"] as const;

		assert.equal(
			`3 ${pluralizeRu(3, aptForms)} • 4 ${pluralizeRu(4, srvForms)}`,
			"3 приёма • 4 услуги",
		);
		assert.equal(
			`1 ${pluralizeRu(1, aptForms)} • 1 ${pluralizeRu(1, srvForms)}`,
			"1 приём • 1 услуга",
		);
		assert.equal(
			`5 ${pluralizeRu(5, aptForms)} • 12 ${pluralizeRu(12, srvForms)}`,
			"5 приёмов • 12 услуг",
		);
	});

	it("DoctorMobileShiftModal: поддерживает вкладку Сделка и ЗТЛ (tab-wallet) и скрывает её в solo_doctor", () => {
		useSettingsStore.getState().setClinicMode("small_clinic");
		const clinicHtml = renderToString(
			<DoctorMobileShiftModal
				isOpen={true}
				onClose={() => {}}
				initialDoctorId="doc-1"
				initialDoctorName="Д-р Смирнов Алексей Петрович"
				initialDoctorSpecialty="Терапевт-ортопед"
				initialShiftDateIso="2026-10-11"
				initialAppointments={SAMPLE_DOCTOR_SHIFT_APPOINTMENTS}
			/>,
		);

		assert.ok(clinicHtml.includes('data-testid="tab-wallet"'));
		assert.ok(clinicHtml.includes("Сделка и ЗТЛ"));
		assert.ok(clinicHtml.includes("doctor-shift-earnings-card"));
		assert.equal(clinicHtml.includes("💼"), false);

		useSettingsStore.getState().setClinicMode("solo_doctor");
		const soloHtml = renderToString(
			<DoctorMobileShiftModal
				isOpen={true}
				onClose={() => {}}
				initialDoctorId="doc-1"
				initialDoctorName="Д-р Смирнов Алексей Петрович"
				initialDoctorSpecialty="Терапевт-ортопед"
				initialShiftDateIso="2026-10-11"
				initialAppointments={SAMPLE_DOCTOR_SHIFT_APPOINTMENTS}
			/>,
		);

		assert.equal(soloHtml.includes('data-testid="tab-wallet"'), false);
		assert.ok(soloHtml.includes("Выручка за смену"));
	});

	it("fetchDoctorMyEarnings: пробрасывает HttpResponseError при 403 без тихого null", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ message: "Нет доступа к начислениям" }),
				{ status: 403, headers: { "Content-Type": "application/json" } },
			);

		await assert.rejects(
			() =>
				fetchDoctorMyEarnings({
					doctorId: "doc-1",
					date: "2026-10-11",
					identSalaryModel: "net_proportional_discount",
					cashAdvancePolicy: "proportional",
				}),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 403);
				assert.ok(err.message.includes("Нет доступа к начислениям"));
				return true;
			},
		);
	});
});
