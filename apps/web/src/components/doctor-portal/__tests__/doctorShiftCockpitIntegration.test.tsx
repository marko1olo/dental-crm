import React from "react";
import { afterEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { DoctorShiftControlBar } from "../../shift/DoctorShiftControlBar";
import { DoctorMobileShiftModal } from "../DoctorMobileShiftModal";
import { VisitTimer } from "../../visit/VisitTimer";
import { useSettingsStore } from "../../../store/settingsStore";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { fetchDoctorShiftAppointments } from "../../../services/doctorWorkbenchApi";
import {
	calculateDoctorShiftEarnings,
	filterDoctorShiftAppointments,
	SAMPLE_DOCTOR_SHIFT_APPOINTMENTS,
} from "@dental/shared";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	useSettingsStore.getState().setClinicMode(null);
});

describe("Doctor Shift Cockpit & Header Integration (6G Live SUT)", () => {
	it("DoctorShiftControlBar: renders shift admission, piece-rate earnings summary without barriers", () => {
		const html = renderToString(
			<DoctorShiftControlBar
				isShiftOpen={true}
				onToggleShift={() => {}}
				onOpenPayrollModal={() => {}}
				shiftStats={{
					totalAppointments: 8,
					completedCount: 5,
					inProgressCount: 1,
					totalRevenueRub: 45000,
					doctorCommissionPct: 25,
					estimatedDoctorPayoutRub: 11250,
					hasActiveOvertime: false,
				}}
			/>,
		);

		assert.ok(html.includes("doctor-shift-control-bar"));
		assert.ok(html.includes("Рабочая смена врача открыта"));
		assert.ok(html.includes("Пациенты за смену"));
		assert.ok(html.includes("Гонорар врача"));

		assert.equal(html.includes("🔥"), false);
		assert.equal(html.includes("👑"), false);
		assert.equal(html.includes("✨"), false);
		assert.equal(html.includes("🔩"), false);
		assert.equal(html.includes("❌"), false);
		assert.equal(html.includes("🌀"), false);
	});

	it("DoctorMobileShiftModal: renders ResponsiveModalSurface without dev-jargon, 804н, or invented 82%", () => {
		useSettingsStore.getState().setClinicMode("small_clinic");
		const html = renderToString(
			<DoctorMobileShiftModal
				isOpen={true}
				onClose={() => {}}
				initialDoctorId="doc-1"
				initialDoctorName="Д-р Смирнов Алексей Петрович"
				initialDoctorSpecialty="Терапевт-ортопед"
				initialShiftDateIso="2026-08-29"
				initialAppointments={SAMPLE_DOCTOR_SHIFT_APPOINTMENTS}
			/>,
		);

		assert.ok(html.includes('data-testid="doctor-mobile-shift-modal"'));
		assert.ok(html.includes("Заработано за смену (сделка %)"));
		assert.ok(html.includes("Д-р Смирнов Алексей Петрович"));
		assert.ok(html.includes("Все"));
		assert.ok(html.includes("В кресле"));
		assert.ok(html.includes("Завершены"));
		assert.ok(html.includes('data-testid="sign-all-cards-btn"'));
		assert.ok(html.includes('data-testid="doctor-pwa-close-shift-btn"'));
		assert.ok(html.includes("Закрыть смену"));

		assert.equal(html.includes("DENTE Doctor PWA"), false);
		assert.equal(html.includes("804н"), false);
		assert.equal(html.includes("Удержание: 82%"), false);
		assert.equal(html.includes("Кабинет № 1"), false);
		assert.equal(html.includes("💼"), false);
	});

	it("solo_doctor (8n): DoctorMobileShiftModal hides piece-rate tab and shows revenue without %", () => {
		useSettingsStore.getState().setClinicMode("solo_doctor");
		const html = renderToString(
			<DoctorMobileShiftModal
				isOpen={true}
				onClose={() => {}}
				initialDoctorId="doc-1"
				initialDoctorName="Д-р Смирнов Алексей Петрович"
				initialDoctorSpecialty="Терапевт"
				initialShiftDateIso="2026-08-29"
				initialAppointments={SAMPLE_DOCTOR_SHIFT_APPOINTMENTS}
			/>,
		);

		assert.ok(html.includes("Выручка за смену"));
		assert.equal(html.includes('data-testid="tab-wallet"'), false);
		assert.equal(html.includes("сделка %"), false);
	});

	it("VisitTimer: safely protects against NaN and malformed timestamps", () => {
		const validHtml = renderToString(
			<VisitTimer createdAt="2026-08-29T10:00:00.000Z" />,
		);
		assert.ok(validHtml.includes('role="timer"'));
		assert.equal(validHtml.includes("NaN"), false);

		const invalidHtml = renderToString(
			<VisitTimer createdAt="invalid-date-format" />,
		);
		assert.strictEqual(invalidHtml, "");

		const nullHtml = renderToString(<VisitTimer createdAt={null} />);
		assert.strictEqual(nullHtml, "");
	});

	it("doctorShiftEngine: validates exact mathematical piece-rate calculation without floating-point drift", () => {
		const filtered = filterDoctorShiftAppointments(
			SAMPLE_DOCTOR_SHIFT_APPOINTMENTS,
			"doc-1",
			"2026-08-29",
		);
		const earnings = calculateDoctorShiftEarnings(
			filtered,
			"doc-1",
			"2026-08-29",
			25,
		);

		assert.ok(Number.isInteger(earnings.grossRevenueKop));
		assert.ok(Number.isInteger(earnings.totalLabDeductionsKop));
		assert.ok(Number.isInteger(earnings.totalMaterialDeductionsKop));
		assert.ok(Number.isInteger(earnings.netDealBaseKop));
		assert.ok(Number.isInteger(earnings.totalEarnedDealKop));

		assert.strictEqual(earnings.grossRevenueKop, 6660000);
		assert.strictEqual(earnings.totalLabDeductionsKop, 800000);
		assert.strictEqual(earnings.totalMaterialDeductionsKop, 460000);
		assert.strictEqual(earnings.netDealBaseKop, 5400000);
		assert.strictEqual(earnings.totalEarnedDealKop, 1150000);
	});

	it("fetchDoctorShiftAppointments propagates HttpResponseError on API failure", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Ошибка БД расписания" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});

		await assert.rejects(
			() =>
				fetchDoctorShiftAppointments({
					doctorId: "doc-1",
					date: "2026-08-29",
				}),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 500);
				assert.ok(err.message.includes("Ошибка БД расписания"));
				return true;
			},
		);
	});
});
