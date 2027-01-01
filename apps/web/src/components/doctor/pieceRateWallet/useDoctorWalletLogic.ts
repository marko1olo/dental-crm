/**
 * useDoctorWalletLogic.ts — Хук загрузки данных, периодов и печати сдельной оплаты врача.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import {
	calculateProgressiveNdflTax,
	generateDoctorEarningsPayslipHtml,
	kopecksToRubles,
	rublesToKopecks,
	shiftCalendarDay,
	type CashAdvanceAllocationPolicy,
	type IdentSalaryModel,
} from "@dental/shared";
import {
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { fetchDoctorMyEarnings } from "../../../services/doctorWorkbenchApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { useAppStore } from "../../../store/appStore";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore";
import { showToast } from "../../GlobalToast.js";
import { closeSettlementPeriodApi } from "../../payroll/closeSettlementPeriodApi.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import type { EarningsDataState } from "./types.js";

export function useDoctorWalletLogic(
	doctorId: string,
	initialDateIso: string,
	onPrintPayslipProp?: (() => void) | undefined,
	clinicTimezoneOverride?: string | null,
) {
	const storeClinicTimezone = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicTimezone = resolveClinicTimeZone(
		clinicTimezoneOverride ?? storeClinicTimezone,
	);
	const initialTargetDate =
		(initialDateIso ? initialDateIso.split("T")[0] : "") ||
		getClinicTodayYmd(clinicTimezone);
	const [selectedDate, setSelectedDate] = useState<string>(initialTargetDate);
	const [activePeriodFilter, setActivePeriodFilter] = useState<
		"today" | "yesterday" | "custom"
	>("today");
	const [identSalaryModel, setIdentSalaryModel] = useState<IdentSalaryModel>(
		"net_proportional_discount",
	);
	const [cashAdvancePolicy, setCashAdvancePolicy] =
		useState<CashAdvanceAllocationPolicy>("proportional");
	const [data, setData] = useState<EarningsDataState | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const [isReconciliationModalOpen, setIsReconciliationModalOpen] =
		useState<boolean>(false);
	const [isReconciledConfirmed, setIsReconciledConfirmed] =
		useState<boolean>(false);
	const fetchAbortRef = useRef<AbortController | null>(null);

	const fetchEarnings = useCallback(
		async (
			targetDate: string,
			salaryModel: IdentSalaryModel = identSalaryModel,
			advancePolicy: CashAdvanceAllocationPolicy = cashAdvancePolicy,
		) => {
			if (!doctorId) {
				setIsLoading(false);
				return;
			}
			fetchAbortRef.current?.abort();
			const controller = new AbortController();
			fetchAbortRef.current = controller;
			setIsLoading(true);
			setError(null);
			try {
				const payload = await fetchDoctorMyEarnings({
					doctorId,
					date: targetDate,
					identSalaryModel: salaryModel,
					cashAdvancePolicy: advancePolicy,
					signal: controller.signal,
				});
				if (!controller.signal.aborted) {
					setData(payload);
				}
			} catch (err: unknown) {
				if (
					controller.signal.aborted ||
					(err instanceof Error && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.error("[DoctorWalletLogic] Fetch error:", err);
				const message =
					err instanceof Error
						? err.message
						: "Не удалось загрузить начисления врача";
				setError(message);
			} finally {
				if (!controller.signal.aborted) {
					setIsLoading(false);
				}
			}
		},
		[doctorId, identSalaryModel, cashAdvancePolicy],
	);

	useEffect(() => {
		void fetchEarnings(selectedDate, identSalaryModel, cashAdvancePolicy);
		return () => {
			fetchAbortRef.current?.abort();
		};
	}, [selectedDate, identSalaryModel, cashAdvancePolicy, fetchEarnings]);

	const handleSelectToday = () => {
		const today = getClinicTodayYmd(clinicTimezone);
		setSelectedDate(today);
		setActivePeriodFilter("today");
	};

	const handleSelectYesterday = () => {
		const yesterday = shiftCalendarDay(getClinicTodayYmd(clinicTimezone), -1);
		setSelectedDate(yesterday);
		setActivePeriodFilter("yesterday");
	};

	const handlePrintSlip = () => {
		if (onPrintPayslipProp) {
			onPrintPayslipProp();
			return;
		}
		if (!data) return;

		try {
			const earnedKop =
				data.summary.totalDoctorEarnedKop ??
				rublesToKopecks(data.summary.totalDoctorEarnedRub);
			const isSelfEmployedOrRental =
				data.summary.taxRegime === "self_employed" ||
				data.summary.payoutModel === "chair_rental";
			const serverNdflKop =
				typeof data.summary.ndflTaxKop === "number" &&
				Number.isFinite(data.summary.ndflTaxKop)
					? data.summary.ndflTaxKop
					: null;
			const ndflKop = isSelfEmployedOrRental
				? 0
				: (serverNdflKop ??
					calculateProgressiveNdflTax(
						earnedKop,
						data.summary.cumulativeYtdGrossKop ?? 0,
					).ndflTaxKop);
			const priorDebtDeductedKop = data.summary.priorDebtDeductedKop ?? 0;
			const netPayoutKop =
				data.summary.netPayoutToDoctorKop ??
				Math.max(0, earnedKop - ndflKop - priorDebtDeductedKop);

			const clinicName = (useDocumentBrandingStore.getState().clinicName || "").trim();
			const html = generateDoctorEarningsPayslipHtml({
				organizationName: clinicName,
				doctorName: data.doctorName,
				specialtyTitle: data.doctorSpecialty,
				periodFromIso: `${data.period.date || selectedDate}T08:00:00.000Z`,
				periodToIso: `${data.period.date || selectedDate}T20:00:00.000Z`,
				grossRevenueRub: kopecksToRubles(
					data.summary.totalGrossRevenueKop ??
						rublesToKopecks(data.summary.totalGrossRevenueRub),
				),
				netBaseRevenueRub: kopecksToRubles(
					data.summary.netBaseRevenueKop ??
						rublesToKopecks(data.summary.netBaseRevenueRub),
				),
				pieceworkAccruedRub: kopecksToRubles(earnedKop),
				totalAccruedRub: kopecksToRubles(earnedKop),
				ndflTaxRub: kopecksToRubles(ndflKop),
				withheldLabRub: kopecksToRubles(
					data.summary.totalLabDeductionsKop ??
						rublesToKopecks(data.summary.totalLabDeductionsRub),
				),
				withheldMaterialRub: kopecksToRubles(
					data.summary.totalMaterialDeductionsKop ??
						rublesToKopecks(data.summary.totalMaterialDeductionsRub),
				),
				netPayoutRub: kopecksToRubles(netPayoutKop),
			});

			DentePrintEngine.printHtml(html, {
				iframeId: "dente-doctor-wallet-print-iframe",
				title: "Расчётный лист врача",
			});
		} catch (e: unknown) {
			clientLogger.error("Print error:", e);
			showToast("Ошибка формирования ведомости зарплаты", "error");
		}
	};

	const handleConfirmReconciliation = async () => {
		if (!data) return;
		try {
			const earnedKop =
				data.summary.totalDoctorEarnedKop ??
				rublesToKopecks(data.summary.totalDoctorEarnedRub);
			const isSelfEmployedOrRental =
				data.summary.taxRegime === "self_employed" ||
				data.summary.payoutModel === "chair_rental";
			const serverNdflKop =
				typeof data.summary.ndflTaxKop === "number" &&
				Number.isFinite(data.summary.ndflTaxKop)
					? data.summary.ndflTaxKop
					: null;
			const ndflKop = isSelfEmployedOrRental
				? 0
				: (serverNdflKop ??
					calculateProgressiveNdflTax(
						earnedKop,
						data.summary.cumulativeYtdGrossKop ?? 0,
					).ndflTaxKop);
			const priorDebtDeductedKop = data.summary.priorDebtDeductedKop ?? 0;
			const netPayoutKop =
				data.summary.netPayoutToDoctorKop ??
				Math.max(0, earnedKop - ndflKop - priorDebtDeductedKop);

			await closeSettlementPeriodApi({
				doctorId: data.doctorId || doctorId,
				periodStart: data.period.from || selectedDate,
				periodEnd: data.period.to || selectedDate,
				payoutModel:
					data.summary.payoutModel === "chair_rental"
						? "chair_rental"
						: "percentage",
				identSalaryModel,
				cashAdvancePolicy,
				grossRevenueKop:
					data.summary.totalGrossRevenueKop ??
					rublesToKopecks(data.summary.totalGrossRevenueRub),
				labCostKop:
					data.summary.totalLabDeductionsKop ??
					rublesToKopecks(data.summary.totalLabDeductionsRub),
				materialCostKop:
					data.summary.totalMaterialDeductionsKop ??
					rublesToKopecks(data.summary.totalMaterialDeductionsRub),
				netBaseKop:
					data.summary.netBaseRevenueKop ??
					rublesToKopecks(data.summary.netBaseRevenueRub),
				categoryPercent: data.summary.averageCommissionPercent ?? 0,
				totalAccruedKop: earnedKop,
				ndflKop,
				netPayoutKop,
				markPaid: false,
				doctorReconciled: true,
			});

			setIsReconciledConfirmed(true);
			setIsReconciliationModalOpen(false);
			showToast(
				"Акт сверки зафиксирован и направлен в финансовый отдел.",
				"success",
			);
			await fetchEarnings(selectedDate, identSalaryModel, cashAdvancePolicy);
		} catch (err: unknown) {
			clientLogger.error("[DoctorWalletLogic] Settle period error:", err);
			const message =
				err instanceof Error
					? err.message
					: "Не удалось зафиксировать акт сверки";
			showToast(message, "error");
		}
	};

	return {
		clinicTimezone,
		selectedDate,
		setSelectedDate,
		activePeriodFilter,
		setActivePeriodFilter,
		identSalaryModel,
		setIdentSalaryModel,
		cashAdvancePolicy,
		setCashAdvancePolicy,
		data,
		isLoading,
		error,
		isReconciliationModalOpen,
		setIsReconciliationModalOpen,
		isReconciledConfirmed,
		fetchEarnings,
		handleSelectToday,
		handleSelectYesterday,
		handlePrintSlip,
		handleConfirmReconciliation,
	};
}
