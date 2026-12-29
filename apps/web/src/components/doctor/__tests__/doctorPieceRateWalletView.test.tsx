import React from "react";
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { SAMPLE_DOCTOR_SHIFT_APPOINTMENTS } from "@dental/shared";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { useSettingsStore } from "../../../store/settingsStore";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { fetchDoctorMyEarnings } from "../../../services/doctorWorkbenchApi";
import {
	DoctorMobileShiftModal,
	resolveShiftInsertVisitDateTime,
} from "../../doctor-portal/mobileShiftModal/index";
import {
	DoctorShiftTimeline,
} from "../../doctor-portal/mobileShiftModal/DoctorShiftTimeline";
import { calculateDoctorShiftEarnings, type DoctorShiftAppointment } from "@dental/shared";
import {
	DoctorPieceRateWalletView,
	pluralizeRu,
	resolveEffectiveWalletDoctorId,
} from "../DoctorPieceRateWalletView";
import { DoctorWalletHeader } from "../pieceRateWallet/DoctorWalletHeader";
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
		assert.equal(hasDisabledButtonAttr(html), false);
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

	it("DoctorWalletHeader renders single DenteDateInput RU overlay (no duplicate dpr-date-ru-label)", () => {
		const html = renderToString(
			<DoctorWalletHeader
				doctorName="Д-р Соколов А. В."
				doctorSpecialty="Терапевт"
				selectedDate="2026-12-26"
				activePeriodFilter="today"
				isLoading={false}
				onSelectToday={() => {}}
				onSelectYesterday={() => {}}
				onDateChange={() => {}}
				onRefresh={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="dente-date-ru-display"'));
		assert.ok(html.includes("26.12.2026"));
		assert.equal(html.includes('data-testid="dpr-date-ru-label"'), false, "Duplicate RU date overlay must be removed");
	});

	it("DoctorWalletHeader omits dangling separator dot when doctorSpecialty is empty", () => {
		const html = renderToString(
			<DoctorWalletHeader
				doctorName="Д-р Соколов А. В."
				doctorSpecialty=""
				selectedDate="2026-12-26"
				activePeriodFilter="today"
				isLoading={false}
				onSelectToday={() => {}}
				onSelectYesterday={() => {}}
				onDateChange={() => {}}
				onRefresh={() => {}}
			/>,
		);
		assert.ok(html.includes("Д-р Соколов А. В."));
		assert.equal(html.includes("·"), false, "Must not render dangling · separator when specialty is empty");
	});

	it("resolveEffectiveWalletDoctorId forces doctor's own staffToken userId (prevents 403 on foreign doctorId) while owners keep requested doctorId", () => {
		const selfDoctorId = "01945000-0000-7000-8000-000000000001";
		const otherDoctorId = "01945000-0000-7000-8000-000000000004";
		const doctorToken = `${Buffer.from(
			JSON.stringify({ userId: selfDoctorId, role: "doctor" }),
			"utf8",
		)
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "")}.sig`;
		const ownerToken = `${Buffer.from(
			JSON.stringify({ userId: otherDoctorId, role: "owner" }),
			"utf8",
		)
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "")}.sig`;

		assert.equal(
			resolveEffectiveWalletDoctorId({
				requestedDoctorId: otherDoctorId,
				staffToken: doctorToken,
			}),
			selfDoctorId,
		);
		assert.equal(
			resolveEffectiveWalletDoctorId({
				requestedDoctorId: selfDoctorId,
				staffToken: ownerToken,
			}),
			selfDoctorId,
		);
	});

	it("DoctorShiftTimeline formats UUIDv7 card numbers via formatShortEntityCode (no 01A000 prefix collision)", () => {
		const appts: DoctorShiftAppointment[] = [
			{
				id: "apt-1",
				patientId: "01a00000-0000-0000-0000-000000000001",
				patientFullName: "Иванов А. С.",
				cardNumber: "01a00000-0000-0000-0000-000000000001",
				doctorId: "doc-1",
				doctorFullName: "Д-р Соколов",
				doctorSpecialty: "Терапевт",
				startsAtIso: "2026-12-26T09:00:00.000Z",
				endsAtIso: "2026-12-26T10:00:00.000Z",
				status: "completed",
				services: [],
				emrCard043uStatus: "signed",
			},
			{
				id: "apt-2",
				patientId: "01a00000-0000-0000-0000-000000000002",
				patientFullName: "Смирнова Е. В.",
				cardNumber: "01a00000-0000-0000-0000-000000000002",
				doctorId: "doc-1",
				doctorFullName: "Д-р Соколов",
				doctorSpecialty: "Терапевт",
				startsAtIso: "2026-12-26T10:00:00.000Z",
				endsAtIso: "2026-12-26T11:00:00.000Z",
				status: "completed",
				services: [],
				emrCard043uStatus: "signed",
			},
		];
		const earnings = calculateDoctorShiftEarnings(appts, "doc-1", "2026-12-26", 0);
		const html = renderToString(
			<DoctorShiftTimeline
				doctorAppointments={appts}
				filteredAppointments={appts}
				activeTab="all"
				setActiveTab={() => {}}
				expandedAptId={null}
				setExpandedAptId={() => {}}
				earnings={earnings}
				unsignedAppointmentIds={[]}
				isSoloDoctor={false}
				onStatusChange={() => {}}
				onSessionPepSigning={() => {}}
				onInitiateSingleSmsSigning={() => {}}
				onEmergencyVisit={() => {}}
			/>,
		);
		assert.equal(html.includes("Карта № 01A000"), false, "Must not slice UUIDv7 timestamp prefix 01A000");
		assert.ok(html.includes("Карта № 000001"));
		assert.ok(html.includes("Карта № 000002"));
	});

	it("DoctorMobileShiftModal forwards clinicTimezone to timeline and resolveShiftInsertVisitDateTime avoids UTC slicing", () => {
		const tzAppt: DoctorShiftAppointment = {
			id: "apt-tz-modal",
			patientId: "pat-tz-1",
			patientFullName: "Пациент Дальний Восток",
			cardNumber: "К-9",
			doctorId: "doc-1",
			doctorFullName: "Д-р Соколов",
			doctorSpecialty: "Терапевт",
			startsAtIso: "2026-12-26T14:30:00.000Z",
			endsAtIso: "2026-12-26T15:30:00.000Z",
			status: "waiting",
			services: [],
			emrCard043uStatus: "draft",
		};
		const vlHtml = renderToString(
			<DoctorMobileShiftModal
				isOpen={true}
				onClose={() => {}}
				initialDoctorId="doc-1"
				initialDoctorName="Д-р Соколов"
				initialShiftDateIso="2026-12-26"
				clinicTimezone="Asia/Vladivostok"
				initialAppointments={[tzAppt]}
			/>,
		);
		const normalizedVlHtml = vlHtml.replace(/<!--\s*-->/g, "");
		assert.ok(normalizedVlHtml.includes("00:30 – 01:30"), "DoctorMobileShiftModal must forward Asia/Vladivostok TZ to timeline");
		assert.equal(normalizedVlHtml.includes("14:30 – 15:30"), false, "must not display UTC time");
		assert.equal(normalizedVlHtml.includes("17:30 – 18:30"), false, "must not fall back to Europe/Moscow time");

		assert.deepEqual(
			resolveShiftInsertVisitDateTime("2026-12-26T14:30:00.000Z", "Asia/Vladivostok"),
			{ visitDate: "2026-12-27", visitTime: "00:30" },
		);
		assert.deepEqual(
			resolveShiftInsertVisitDateTime("2026-12-26T20:30:00.000Z", "Europe/Samara"),
			{ visitDate: "2026-12-27", visitTime: "00:30" },
		);
		assert.deepEqual(
			resolveShiftInsertVisitDateTime("2026-12-26T14:30:00.000Z", "Europe/Moscow"),
			{ visitDate: "2026-12-26", visitTime: "17:30" },
		);
		assert.deepEqual(
			resolveShiftInsertVisitDateTime("invalid-iso", "Europe/Moscow"),
			{ visitDate: undefined, visitTime: "" },
		);
	});
});
