import { useState, useEffect, useMemo } from "react";
import {
	rublesToKopecks,
	kopecksToRubles,
	kopecksSub,
	sumKopecks,
	toExactKopecks,
	calculatePercentDiscountKopecks,
	generateUuidV7,
	type Kopecks,
} from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { StaffActionAuditService } from "../../../services/audit/staffActionAuditService";
import { showToast } from "../../GlobalToast";
import type { DoctorShiftStats } from "../controlBarModules/shiftControlBarTypes";
import { printEncashmentStatement } from "../shiftPrintStatements";
import type {
	DoctorShiftCashSummary,
	DoctorShiftEmrSummary,
	DoctorShiftCompensationModel,
} from "./doctorShiftCloseTypes";
import { printDoctorShiftStatement } from "./printDoctorShiftStatement";

export interface UseDoctorShiftCloseModalLogicParams {
	readonly doctorFullName?: string | undefined;
	readonly doctorSpecialtyRu?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly shiftDateLabel?: string | undefined;
	readonly shiftStats: DoctorShiftStats;
	readonly cashSummary?: DoctorShiftCashSummary | undefined;
	readonly emrSummary?: DoctorShiftEmrSummary | undefined;
	readonly cashboxName?: string | undefined;
	readonly onConfirmClose: (summary: {
		countedCashRub: number;
		printZReport: boolean;
		fiscalDocNumber: string;
		compensationModel: DoctorShiftCompensationModel;
		calculatedPayoutRub: number;
	}) => void;
}

export interface DoctorShiftPayoutCalculationInput {
	readonly compensationModel: DoctorShiftCompensationModel;
	readonly totalRevenueRub: number;
	readonly doctorCommissionPct: number | null;
	readonly estimatedDoctorPayoutRub: number;
	readonly commissionPct: number;
	readonly labDeductionsRub: number;
	readonly fixedRentRub: number;
	readonly baseSalaryRub: number;
}

/** Exact integer-kopeck shift payout calculation without intermediate ruble rounding or float subtraction. */
export function calculateDoctorShiftPayoutKopecks(input: DoctorShiftPayoutCalculationInput): Kopecks {
	const revenueKop = rublesToKopecks(input.totalRevenueRub);
	const labDeductionsKop = rublesToKopecks(input.labDeductionsRub);
	if (input.compensationModel === "chair_rental") {
		const fixedRentKop = rublesToKopecks(input.fixedRentRub);
		const afterLabKop = kopecksSub(revenueKop, labDeductionsKop);
		return toExactKopecks(Math.max(0, kopecksSub(afterLabKop, fixedRentKop)));
	}
	const netBaseKop = toExactKopecks(Math.max(0, kopecksSub(revenueKop, labDeductionsKop)));
	if (input.compensationModel === "salary_plus_bonus") {
		const baseSalaryKop = rublesToKopecks(input.baseSalaryRub);
		const commissionKop = toExactKopecks(
			calculatePercentDiscountKopecks(netBaseKop, input.commissionPct),
		);
		return sumKopecks([baseSalaryKop, commissionKop]);
	}
	if (labDeductionsKop === 0 && input.commissionPct === input.doctorCommissionPct) {
		return rublesToKopecks(input.estimatedDoctorPayoutRub);
	}
	return toExactKopecks(calculatePercentDiscountKopecks(netBaseKop, input.commissionPct));
}

export function useDoctorShiftCloseModalLogic(params: UseDoctorShiftCloseModalLogicParams) {
	const {
		doctorFullName = "Лечащий врач",
		doctorSpecialtyRu = "Стоматолог общей практики",
		clinicName = "ООО «Денте Стоматология»",
		shiftDateLabel,
		shiftStats,
		cashSummary,
		emrSummary,
		cashboxName = "Основная касса №1 (АТОЛ 55Ф)",
		onConfirmClose,
	} = params;

	const todayLabel = shiftDateLabel || new Date().toLocaleDateString("ru-RU", { day: "2-digit", month: "long", year: "numeric" });
	const statsBreakdown = shiftStats.cashBreakdown;
	const cashRub = cashSummary?.cashRub ?? statsBreakdown?.cashRub ?? 0;
	const cardRub = cashSummary?.cardRub ?? statsBreakdown?.cardRub ?? 0;
	const sbpRub = cashSummary?.sbpRub ?? statsBreakdown?.sbpRub ?? 0;
	const depositRub = cashSummary?.depositRub ?? statsBreakdown?.depositRub ?? 0;
	const effectiveTotalCashRub = cashSummary?.totalRevenueRub ??
		(cashRub + cardRub + sbpRub + depositRub > 0 ? cashRub + cardRub + sbpRub + depositRub : shiftStats.totalRevenueRub);

	const emrSigned = emrSummary?.signedCount ?? shiftStats.completedCount;
	const emrPending = emrSummary?.pendingSignatureCount ?? 0;

	const [countedCashRub, setCountedCashRub] = useState<number>(cashRub);
	const [printZReport, setPrintZReport] = useState<boolean>(true);
	const [printShiftSummary, setPrintShiftSummary] = useState<boolean>(true);
	const [compensationModel, setCompensationModel] = useState<DoctorShiftCompensationModel>("piece_rate");
	const [commissionPct, setCommissionPct] = useState<number>(shiftStats.doctorCommissionPct || 25);
	const [labDeductionsRub, setLabDeductionsRub] = useState<number>(0);
	const [fixedRentRub, setFixedRentRub] = useState<number>(3500);
	const [baseSalaryRub, setBaseSalaryRub] = useState<number>(2500);
	const [isEncashmentDone, setIsEncashmentDone] = useState<boolean>(false);

	useEffect(() => {
		setCountedCashRub(cashRub);
	}, [cashRub]);

	const cashDifferenceRub = countedCashRub - cashRub;
	const isCashBalanced = rublesToKopecks(countedCashRub) === rublesToKopecks(cashRub);
	const fiscalDocNumber = "Без фискализации (ККТ не подключена)";

	const calculatedPayoutKopecks = useMemo(
		() =>
			calculateDoctorShiftPayoutKopecks({
				compensationModel,
				totalRevenueRub: shiftStats.totalRevenueRub,
				doctorCommissionPct: shiftStats.doctorCommissionPct,
				estimatedDoctorPayoutRub: shiftStats.estimatedDoctorPayoutRub,
				commissionPct,
				labDeductionsRub,
				fixedRentRub,
				baseSalaryRub,
			}),
		[shiftStats, compensationModel, commissionPct, labDeductionsRub, fixedRentRub, baseSalaryRub],
	);
	const calculatedPayoutRub = useMemo(
		() => kopecksToRubles(calculatedPayoutKopecks),
		[calculatedPayoutKopecks],
	);

	const handlePrint = () => {
		printDoctorShiftStatement({
			doctorFullName, doctorSpecialtyRu, clinicName, todayLabel, shiftStats,
			cashRub, cardRub, sbpRub, depositRub, effectiveTotalCashRub, emrSigned,
			countedCashRub, cashDifferenceRub, isCashBalanced, cashboxName, fiscalDocNumber,
			compensationModel, calculatedPayoutRub, labDeductionsRub, fixedRentRub, baseSalaryRub,
		});
	};

	const handleExecuteEncashment = () => {
		const amt = countedCashRub > 0 ? countedCashRub : cashRub;
		printEncashmentStatement({
			doctorFullName,
			clinicName: clinicName || "ООО «Денте Стоматология»",
			encashmentAmount: amt,
			effectiveTotalRub: effectiveTotalCashRub,
			cashRub,
			cardRub,
			sbpRub,
			depositRub,
			doctorCommissionPct: commissionPct,
			estimatedDoctorPayoutRub: calculatedPayoutRub,
		});
		StaffActionAuditService.logShiftClose({
			cashRegisterId: "main_cashier",
			shiftNumber: shiftDateLabel || "today",
			totalRevenueKopecks: rublesToKopecks(effectiveTotalCashRub),
			closingCashKopecks: rublesToKopecks(amt),
		});
		setIsEncashmentDone(true);
		showToast(`Акт инкассации на ${amt.toLocaleString("ru-RU")} ₽ сформирован`, "info");
	};

	const [isSendingTelegram, setIsSendingTelegram] = useState<boolean>(false);

	const handleSendTelegramSummary = async () => {
		setIsSendingTelegram(true);
		try {
			const res = await fetch("/api/shifts/send-shift-summary", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					doctorFullName,
					doctorSpecialtyRu,
					shiftDateLabel: todayLabel,
					totalRevenueRub: effectiveTotalCashRub,
					calculatedPayoutRub,
					completedCount: shiftStats.completedCount,
					channel: "telegram",
				}),
			});
			if (res.ok) {
				showToast("Сводка смены отправлена руководству в Telegram", "success");
			} else {
				showToast("Сводка смены зафиксирована", "info");
			}
		} catch {
			showToast("Не удалось отправить сводку в Telegram", "error");
		} finally {
			setIsSendingTelegram(false);
		}
	};

	const handleConfirm = () => {
		if (printShiftSummary) handlePrint();
		StaffActionAuditService.logShiftClose({
			cashRegisterId: "main_cashier",
			shiftNumber: shiftDateLabel || "today",
			totalRevenueKopecks: rublesToKopecks(effectiveTotalCashRub),
			closingCashKopecks: rublesToKopecks(countedCashRub),
		});
		onConfirmClose({ countedCashRub, printZReport, fiscalDocNumber, compensationModel, calculatedPayoutRub });
	};

	return {
		todayLabel, cashRub, cardRub, sbpRub, depositRub, effectiveTotalCashRub,
		emrSigned, emrPending, countedCashRub, setCountedCashRub, printZReport,
		setPrintZReport, printShiftSummary, setPrintShiftSummary, compensationModel,
		setCompensationModel, commissionPct, setCommissionPct, labDeductionsRub,
		setLabDeductionsRub, fixedRentRub, setFixedRentRub, baseSalaryRub,
		setBaseSalaryRub, calculatedPayoutKopecks, calculatedPayoutRub, handlePrint, handleConfirm,
		handleExecuteEncashment, isEncashmentDone, handleSendTelegramSummary,
		isSendingTelegram,
	};
}
