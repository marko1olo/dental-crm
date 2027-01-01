import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../store/appStore";
import { onClinicEvent } from "../lib/clinicEventBus";
import {
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage";
import { useSickLeaveActions } from "../components/documents/sickLeave/elnModal/useSickLeaveActions";
import type { SickLeaveFormState, SickLeavePatientData, SickLeaveValidationResult } from "../components/documents/sickLeave/sickLeaveElnEngine";
import {
	buildLiveKktPrintFeedback,
	formatKktReceiptTimestamp,
	useKktActions,
} from "../components/settings/hardware/kkt/useKktActions";
import { KktReceiptFeedbackCard } from "../components/settings/hardware/kkt/KktReceiptFeedbackCard";
import { KktLanPrinterService } from "../services/hardware/kktLanPrinter";
import { resolveRosterTemplateTarget } from "../components/schedule/roster/rosterToolbar";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import {
	DEFAULT_DOCTOR_ADVANCE_RUB,
	readAdvanceExpenseErrorMessage,
	resolveAdvancePayAmountRub,
	resolvePayrollExpenseDate,
} from "../components/payroll/DoctorPayrollTabPanel";
import { calculateServiceProfitability } from "../components/catalog/pricelist/servicePricelist/serviceProfitability";
import type { ServicePricelistItem } from "../components/catalog/pricelist/servicePricelistPresets";
import { useDoctorPayoutWallet } from "../components/finance/doctorPayoutWallet/useDoctorPayoutWallet";
import type { DoctorPayoutReport } from "../components/finance/doctorPayoutWallet/types";

const sampleService: ServicePricelistItem = {
	id: "srv-kopeck-test",
	code804n: "A16.07.002.001",
	statutoryTitle804n: "Восстановление зуба пломбой",
	commercialTitle: "Пломба тест",
	category: "therapy",
	specialty: "therapist",
	basePriceRub: 19.99,
	basePriceKopecks: 1999,
	materialCostRub: 0.1,
	labCostRub: 0,
	estimatedDurationMin: 30,
	icd10Indications: ["K02.1"],
	vatRate: 0,
	vatExemptionArticle: "пп. 2 п. 2 ст. 149 НК РФ",
	isActive: true,
	isArchived: false,
	tags: [],
};

describe("Helium-156 Red Team Frontend Security & Money Fixes", () => {
	const capturedToasts: Array<{ text: string; type: string }> = [];
	let unsubscribeToast: (() => void) | null = null;
	const initialAppState = useAppStore.getState();

	beforeEach(() => {
		capturedToasts.length = 0;
		unsubscribeToast = onClinicEvent("toast:show", (detail) => {
			capturedToasts.push({ text: detail.text, type: detail.type });
		});
	});

	afterEach(() => {
		unsubscribeToast?.();
		unsubscribeToast = null;
		useAppStore.setState(initialAppState);
		safeLocalStorageRemoveItem("dente_clinic_token");
		safeLocalStorageRemoveItem("dente_staff_token");
		resetInMemoryAuthTokens();
	});

	it("1. useSickLeaveActions.handleSendSfr never reports fake SFR registration", () => {
		const dummyForm: SickLeaveFormState = {
			elnNumber: "999000000016",
			issueDate: "2026-12-21",
			isDuplicate: false,
			reasonCode: "01",
			regimeType: "ambulatory",
			icd10Code: "K04.0",
			diagnosisText: "Пульпит",
			periods: [],
			closingCode: "31",
			workResumeDate: "2026-12-25",
			isVkRequired: false,
			organizationName: "Тест",
			organizationOgrn: "",
			organizationAddress: "",
			medicalLicenceNumber: "",
		};
		const dummyPatient: SickLeavePatientData = {
			patientFio: "Иванов Иван",
			patientBirthDate: "1990-01-01",
			patientGender: "male",
			patientSnils: "",
			patientOmsNumber: "",
			employerName: "",
			isPrimaryWorkplace: true,
			patientPhone: "",
		};
		const dummyValidation: SickLeaveValidationResult = {
			isValid: true,
			totalDays: 5,
			singleDoctorLimitExceeded: false,
			isVkRequired: false,
			errors: [],
			warnings: [],
			infoMessages: [],
		};

		let captured: ReturnType<typeof useSickLeaveActions> | null = null;
		function Probe() {
			captured = useSickLeaveActions({
				formState: dummyForm,
				patientData: dummyPatient,
				validation: dummyValidation,
				onClose: () => {},
			});
			return null;
		}

		renderToStaticMarkup(React.createElement(Probe));
		assert.ok(captured);
		assert.equal(captured.isSfrSent, false);
		captured.handleSendSfr();

		assert.equal(capturedToasts.length, 1);
		assert.equal(capturedToasts[0]?.type, "info");
		assert.ok(capturedToasts[0]?.text.includes("Интеграция с СФР пока не подключена"));
		assert.ok(!capturedToasts[0]?.text.includes("зарегистрирован"));
	});

	it("2. Live KKT feedback never fabricates 00001/123456789 and renders warning state", () => {
		const missing = buildLiveKktPrintFeedback(
			{ fiscalDocNum: undefined, fiscalSign: "", qrString: "" },
			10.0,
			"12:00:00",
		);
		assert.equal(missing.receipt.docNum, null);
		assert.equal(missing.receipt.fpd, null);
		assert.equal(missing.receipt.fiscalMissing, true);
		assert.equal(missing.toastType, "warning");
		assert.ok(missing.toastMessage.includes("не вернул номер чека"));
		assert.ok(!missing.toastMessage.includes("00001"));
		assert.ok(!missing.toastMessage.includes("123456789"));

		const partialMissing = buildLiveKktPrintFeedback(
			{ fiscalDocNum: "42", fiscalSign: "   ", qrString: "" },
			10.0,
			"12:00:01",
		);
		assert.equal(partialMissing.receipt.docNum, "42");
		assert.equal(partialMissing.receipt.fpd, null);
		assert.equal(partialMissing.receipt.fiscalMissing, true);
		assert.equal(partialMissing.toastType, "warning");

		const cardHtml = renderToStaticMarkup(
			React.createElement(KktReceiptFeedbackCard, { lastReceipt: missing.receipt }),
		);
		assert.ok(cardHtml.includes("не получен"));
		assert.ok(!cardHtml.includes("00001"));
		assert.ok(!cardHtml.includes("123456789"));

		const ok = buildLiveKktPrintFeedback(
			{ fiscalDocNum: "77", fiscalSign: "9988776655", qrString: "t=1&s=10.00" },
			10.0,
			"12:05:00",
		);
		assert.equal(ok.receipt.docNum, "77");
		assert.equal(ok.receipt.fpd, "9988776655");
		assert.equal(ok.receipt.fiscalMissing, false);
		assert.equal(ok.toastType, "success");

		let kktHook: ReturnType<typeof useKktActions> | null = null;
		function KktProbe() {
			kktHook = useKktActions({
				protocol: "atol",
				host: "127.0.0.1",
				port: 16732,
				cashier: "Кассир",
				isEmulatorMode: false,
			});
			return null;
		}
		renderToStaticMarkup(React.createElement(KktProbe));
		assert.ok(kktHook);
		const origReset = KktLanPrinterService.resetCircuitBreaker;
		let resetCalled = false;
		KktLanPrinterService.resetCircuitBreaker = () => {
			resetCalled = true;
		};
		try {
			kktHook.handleResetCircuitBreaker();
		} finally {
			KktLanPrinterService.resetCircuitBreaker = origReset;
		}
		assert.equal(resetCalled, true);
		assert.ok(capturedToasts[0]?.text.includes("Подключение к кассовому аппарату сброшено"));
		assert.ok(!capturedToasts[0]?.text.includes("Circuit Breaker"));

		// Verify KKT receipt timestamp follows clinicTimezone + locale (no hardcoded ru-RU / host TZ)
		const instant = new Date("2026-12-20T15:05:00.000Z");
		const vladivostokEn = formatKktReceiptTimestamp(instant, {
			clinicTimezone: "Asia/Vladivostok",
			locale: "en-US",
		});
		assert.match(vladivostokEn, /01:05/);
		const moscowRu = formatKktReceiptTimestamp(instant, {
			clinicTimezone: "Europe/Moscow",
			locale: "ru-RU",
		});
		assert.equal(moscowRu, "18:05");
	});

	it("3. resolveRosterTemplateTarget rejects empty cabinets/chairs without cab-1/chair-1 fallback", () => {
		assert.equal(
			resolveRosterTemplateTarget({
				selectedChairKey: "",
				allChairs: [],
				cabinets: [],
			}),
			null,
		);
		assert.equal(
			resolveRosterTemplateTarget({
				selectedChairKey: ":::",
				allChairs: [],
				cabinets: [{ id: "cab-real" }],
			}),
			null,
		);
		assert.deepEqual(
			resolveRosterTemplateTarget({
				selectedChairKey: "cab-real:::chair-real",
				allChairs: [{ cabinetId: "cab-a", chairId: "ch-a", cabinetName: "Каб", chairName: "Кр" }],
				cabinets: [{ id: "cab-a" }],
			}),
			{ cabinetId: "cab-real", chairId: "chair-real" },
		);
	});

	it("4. denteRequestHeaders SSOT forwards staff/clinic tokens and never injects x-dente-admin-secret", () => {
		safeLocalStorageSetItem("dente_clinic_token", "clinic-tok-1");
		safeLocalStorageSetItem("dente_staff_token", "staff-tok-2");

		const readHeaders = denteClinicalReadHeaders({ "X-Custom": "1" });
		assert.equal(readHeaders["x-dente-clinic-token"], "clinic-tok-1");
		assert.equal(readHeaders["x-dente-staff-token"], "staff-tok-2");
		assert.equal(readHeaders.Authorization, "Bearer staff-tok-2");
		assert.equal(readHeaders["x-dente-admin-secret"], undefined);
		assert.equal(readHeaders["X-Custom"], "1");

		const mutHeaders = denteClinicalMutationHeaders({ "Content-Type": "application/json" });
		assert.equal(mutHeaders["Content-Type"], "application/json");
		assert.equal(mutHeaders.Authorization, "Bearer staff-tok-2");
		assert.equal(mutHeaders["x-dente-admin-secret"], undefined);
	});

	it("5. DoctorPayrollTabPanel helpers respect clinicTimezone midnight, custom advance amount, and clean server errors", async () => {
		// 2026-12-20T22:30:00Z is Dec 21 in Europe/Samara (UTC+4) and Dec 20 in America/New_York (UTC-5)
		const utcBoundary = new Date("2026-12-20T22:30:00.000Z");
		assert.equal(resolvePayrollExpenseDate("Europe/Samara", utcBoundary), "2026-12-21");
		assert.equal(resolvePayrollExpenseDate("America/New_York", utcBoundary), "2026-12-20");

		useAppStore.setState({
			clinicProfileDraft: {
				...initialAppState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		// 2026-12-20T15:00:00Z is 2026-12-21 01:00 in Asia/Vladivostok (UTC+10)
		assert.equal(
			resolvePayrollExpenseDate(undefined, new Date("2026-12-20T15:00:00.000Z")),
			"2026-12-21",
		);

		assert.equal(resolveAdvancePayAmountRub(0), DEFAULT_DOCTOR_ADVANCE_RUB);
		assert.equal(resolveAdvancePayAmountRub(3250.5), 3250.5);
		assert.equal(resolveAdvancePayAmountRub(-100), null);
		assert.equal(resolveAdvancePayAmountRub(Number.NaN), null);

		const humanRes = new Response(
			JSON.stringify({ message: "В кассе недостаточно наличных средств" }),
			{ status: 400, headers: { "Content-Type": "application/json" } },
		);
		assert.equal(
			await readAdvanceExpenseErrorMessage(humanRes),
			"В кассе недостаточно наличных средств",
		);

		const leakyRes = new Response(
			JSON.stringify({ message: "SQLSTATE 23505 ECONNREFUSED internal stack" }),
			{ status: 500, headers: { "Content-Type": "application/json" } },
		);
		const sanitized = await readAdvanceExpenseErrorMessage(leakyRes);
		assert.ok(!sanitized.includes("SQLSTATE"));
		assert.ok(!sanitized.includes("ECONNREFUSED"));
		assert.ok(!sanitized.includes("500"));
	});

	it("6. calculateServiceProfitability and useDoctorPayoutWallet stay exact in integer kopecks", () => {
		const prof = calculateServiceProfitability(sampleService, "standard");
		assert.equal(prof.sellingPriceRub, 19.99);
		assert.equal(prof.totalCostRub, 0.1);
		assert.equal(prof.grossProfitKopecks, 1989);
		assert.equal(prof.grossProfitRub, 19.89);
		assert.equal(prof.marginPercent, 99.5);
		assert.equal(prof.level, "high");

		const trickyLoss = calculateServiceProfitability(
			{ ...sampleService, basePriceRub: 0.3, basePriceKopecks: 30, materialCostRub: 0.1, labCostRub: 0.2 },
			"standard",
		);
		assert.equal(trickyLoss.grossProfitKopecks, 0);
		assert.equal(trickyLoss.grossProfitRub, 0);
		assert.equal(trickyLoss.level, "loss");

		const report: DoctorPayoutReport = {
			scope: "all",
			period: { from: "2026-12-01", to: "2026-12-31" },
			rows: [
				{
					doctorUserId: "d1",
					doctorName: "Врач Тест",
					role: "doctor",
					isActive: true,
					revenueRub: 100,
					paymentCount: 1,
					materialCostRub: 0.2,
					materialMovements: 1,
					materialMovementsUnpriced: 0,
					materialsState: "counted",
					withheldLabRub: 0.1,
					withheldMaterialRub: 0.2,
					commissionPct: 30,
					materialDeductionPct: 100,
					rateEffectiveFrom: "2026-01-01",
					rateRowCount: 1,
					state: "computed",
					accruedRub: 30,
					payoutRub: 29.7,
					note: "",
				},
			],
			totals: {
				revenueRub: 100,
				paymentCount: 1,
				attributableRevenueRub: 100,
				unattributedRevenueRub: 0,
				materialCostRub: 0.2,
				accruedRub: 30,
				withheldMaterialRub: 0.2,
				payoutRub: 29.7,
				doctorsCounted: 1,
				doctorsWithoutRate: 0,
			},
			methodNote: "",
			limitations: [],
			isEmpty: false,
		};
		let capturedWallet: ReturnType<typeof useDoctorPayoutWallet> | null = null;
		function WalletProbe() {
			capturedWallet = useDoctorPayoutWallet(report);
			return null;
		}
		renderToStaticMarkup(React.createElement(WalletProbe));
		assert.ok(capturedWallet);
		assert.equal(capturedWallet.totalWithheld, 0.3);
	});
});
