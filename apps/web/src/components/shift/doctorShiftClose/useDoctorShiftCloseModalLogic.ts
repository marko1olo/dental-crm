import { useState, useEffect, useMemo } from "react";
import {
	formatKopecksHumanRu,
	rublesToKopecks,
	kopecksToRubles,
	kopecksSub,
	sumKopecks,
	toExactKopecks,
	calculatePercentDiscountKopecks,
	generateUuidV7,
	type Kopecks,
} from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import {
	isPlainRecord,
	safeReadJsonRecord,
	sanitizeServerErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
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
	readonly clinicTimezone?: string | null | undefined;
	readonly clinicLocale?: string | undefined;
	readonly shiftDateLabel?: string | undefined;
	readonly shiftNumber?: string | number | undefined;
	readonly cashRegisterId?: string | undefined;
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
		commissionPct: number | null;
		commissionRateConfigured: boolean;
	}) => void;
}

export interface DoctorShiftPayoutCalculationInput {
	readonly compensationModel: DoctorShiftCompensationModel;
	readonly totalRevenueRub: number;
	readonly doctorCommissionPct: number | null;
	readonly estimatedDoctorPayoutRub: number;
	readonly commissionPct: number | null;
	readonly labDeductionsRub: number;
	readonly fixedRentRub: number;
	readonly baseSalaryRub: number;
}

function resolveConfiguredCommissionPct(raw: number | null | undefined): number | null {
	if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 100) {
		return null;
	}
	return raw;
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
	const effectiveCommissionPct = resolveConfiguredCommissionPct(input.commissionPct);
	if (input.compensationModel === "salary_plus_bonus") {
		const baseSalaryKop = rublesToKopecks(input.baseSalaryRub);
		if (effectiveCommissionPct === null || effectiveCommissionPct === 0) {
			return baseSalaryKop;
		}
		const commissionKop = toExactKopecks(
			calculatePercentDiscountKopecks(netBaseKop, effectiveCommissionPct),
		);
		return sumKopecks([baseSalaryKop, commissionKop]);
	}
	if (effectiveCommissionPct === null || effectiveCommissionPct === 0) {
		return toExactKopecks(0);
	}
	if (
		labDeductionsKop === 0 &&
		input.doctorCommissionPct !== null &&
		effectiveCommissionPct === input.doctorCommissionPct
	) {
		return rublesToKopecks(input.estimatedDoctorPayoutRub);
	}
	return toExactKopecks(calculatePercentDiscountKopecks(netBaseKop, effectiveCommissionPct));
}

export type ShiftSummaryChannel = "telegram" | "journal" | "email";

export interface DispatchDoctorShiftSummaryParams {
	readonly doctorFullName?: string | undefined;
	readonly doctorSpecialtyRu?: string | undefined;
	readonly shiftDateLabel?: string | undefined;
	readonly channel?: ShiftSummaryChannel | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}

export interface DispatchDoctorShiftSummaryResult {
	readonly ok: boolean;
	readonly delivered: boolean;
	readonly configured: boolean | null;
	readonly toastLevel: "success" | "warning" | "error";
	readonly message: string;
}

/**
 * Dispatches shift summary to backend (server computes authoritative revenue/counts from PG18).
 * Never reports success unless `res.ok && payload.delivered === true`.
 */
export async function dispatchDoctorShiftSummary(
	params: DispatchDoctorShiftSummaryParams,
): Promise<DispatchDoctorShiftSummaryResult> {
	const channel: ShiftSummaryChannel = params.channel ?? "telegram";
	const fetchFn = params.fetchImpl ?? fetch;
	const trimmedDoctorName = params.doctorFullName?.trim() ?? "";
	const trimmedSpecialty = params.doctorSpecialtyRu?.trim() ?? "";
	const trimmedShiftDate = params.shiftDateLabel?.trim() ?? "";
	try {
		const res = await fetchFn("/api/shifts/send-shift-summary", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				...(trimmedDoctorName ? { doctorFullName: trimmedDoctorName } : {}),
				...(trimmedSpecialty ? { doctorSpecialtyRu: trimmedSpecialty } : {}),
				...(trimmedShiftDate ? { shiftDateLabel: trimmedShiftDate } : {}),
				channel,
			}),
		});
		const rawPayload = await safeReadJsonRecord(res, "useDoctorShiftCloseModalLogic");
		const unwrapped = rawPayload !== null ? unwrapApiEnvelope(rawPayload) : null;
		const data = isPlainRecord(unwrapped) ? unwrapped : rawPayload;
		const serverMessageRaw = data && typeof data.message === "string" ? data.message : null;
		const cleanMessage = sanitizeServerErrorMessage(serverMessageRaw, "");

		if (!res.ok) {
			if (res.status === 501) {
				const fallback501 =
					channel === "email"
						? "Отправка сводки смены по электронной почте пока не подключена."
						: "Сохранение текстовой сводки смены в серверный журнал пока не подключено.";
				return {
					ok: false,
					delivered: false,
					configured: false,
					toastLevel: "warning",
					message: cleanMessage || fallback501,
				};
			}
			return {
				ok: false,
				delivered: false,
				configured: null,
				toastLevel: "error",
				message: cleanMessage || "Не удалось отправить сводку смены. Попробуйте ещё раз.",
			};
		}

		if (data === null || typeof data.delivered !== "boolean") {
			return {
				ok: false,
				delivered: false,
				configured: null,
				toastLevel: "error",
				message: "Сервер вернул некорректный ответ при отправке сводки. Повторите попытку позже.",
			};
		}

		if (data.delivered === true) {
			return {
				ok: true,
				delivered: true,
				configured: typeof data.configured === "boolean" ? data.configured : true,
				toastLevel: "success",
				message: cleanMessage || "Сводка смены отправлена руководству в Telegram",
			};
		}

		const isConfigured = typeof data.configured === "boolean" ? data.configured : null;
		if (isConfigured === false) {
			return {
				ok: false,
				delivered: false,
				configured: false,
				toastLevel: "warning",
				message:
					cleanMessage ||
					"Telegram-канал клиники не настроен. Подключите бота и укажите чат руководства в настройках.",
			};
		}

		return {
			ok: false,
			delivered: false,
			configured: isConfigured,
			toastLevel: "error",
			message:
				cleanMessage ||
				"Не удалось доставить сводку в Telegram. Проверьте настройки канала и повторите отправку.",
		};
	} catch (err: unknown) {
		clientLogger.warn("[useDoctorShiftCloseModalLogic] Failed to send shift summary", err, {
			module: "useDoctorShiftCloseModalLogic",
			channel,
		});
		return {
			ok: false,
			delivered: false,
			configured: null,
			toastLevel: "error",
			message: "Не удалось отправить сводку смены — нет связи с сервером. Проверьте подключение и попробуйте ещё раз.",
		};
	}
}

export function useDoctorShiftCloseModalLogic(params: UseDoctorShiftCloseModalLogicParams) {
	const {
		doctorFullName = "",
		doctorSpecialtyRu = "",
		clinicName = "",
		clinicTimezone,
		clinicLocale,
		shiftDateLabel,
		shiftNumber,
		cashRegisterId,
		shiftStats,
		cashSummary,
		emrSummary,
		cashboxName = "",
		onConfirmClose,
	} = params;

	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const resolvedLocale = clinicLocale?.trim() || "ru-RU";
	const todayLabel =
		shiftDateLabel ||
		new Intl.DateTimeFormat(resolvedLocale, {
			day: "2-digit",
			month: "long",
			year: "numeric",
			timeZone: resolvedClinicTz,
		}).format(new Date());
	const statsBreakdown = shiftStats.cashBreakdown;
	const cashRub = cashSummary?.cashRub ?? statsBreakdown?.cashRub ?? 0;
	const cardRub = cashSummary?.cardRub ?? statsBreakdown?.cardRub ?? 0;
	const sbpRub = cashSummary?.sbpRub ?? statsBreakdown?.sbpRub ?? 0;
	const depositRub = cashSummary?.depositRub ?? statsBreakdown?.depositRub ?? 0;
	const breakdownTotalKopecks = sumKopecks([
		rublesToKopecks(cashRub),
		rublesToKopecks(cardRub),
		rublesToKopecks(sbpRub),
		rublesToKopecks(depositRub),
	]);
	const effectiveTotalCashRub =
		cashSummary?.totalRevenueRub ??
		(breakdownTotalKopecks > 0
			? kopecksToRubles(breakdownTotalKopecks)
			: shiftStats.totalRevenueRub);
	const resolvedCashRegisterId = cashRegisterId?.trim() || cashboxName.trim();
	const resolvedShiftNumber =
		shiftNumber !== undefined && String(shiftNumber).trim() !== ""
			? shiftNumber
			: shiftDateLabel?.trim() || todayLabel;

	const emrSigned = emrSummary?.signedCount ?? shiftStats.completedCount;
	const emrPending = emrSummary?.pendingSignatureCount ?? 0;

	const [countedCashRub, setCountedCashRub] = useState<number>(cashRub);
	const [printZReport, setPrintZReport] = useState<boolean>(true);
	const [printShiftSummary, setPrintShiftSummary] = useState<boolean>(true);
	const [compensationModel, setCompensationModel] = useState<DoctorShiftCompensationModel>("piece_rate");
	const [commissionPct, setCommissionPct] = useState<number | null>(() =>
		resolveConfiguredCommissionPct(shiftStats.doctorCommissionPct),
	);
	const commissionRateConfigured = commissionPct !== null;
	const [labDeductionsRub, setLabDeductionsRub] = useState<number>(0);
	const [fixedRentRub, setFixedRentRub] = useState<number>(0);
	const [baseSalaryRub, setBaseSalaryRub] = useState<number>(0);
	const [isEncashmentDone, setIsEncashmentDone] = useState<boolean>(false);

	useEffect(() => {
		setCountedCashRub(cashRub);
	}, [cashRub]);

	const cashDifferenceRub = kopecksToRubles(
		kopecksSub(rublesToKopecks(countedCashRub), rublesToKopecks(cashRub)),
	);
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
			commissionPct,
		});
	};

	const handleExecuteEncashment = () => {
		const amt = countedCashRub > 0 ? countedCashRub : cashRub;
		printEncashmentStatement({
			doctorFullName,
			clinicName: clinicName.trim(),
			encashmentAmount: amt,
			effectiveTotalRub: effectiveTotalCashRub,
			cashRub,
			cardRub,
			sbpRub,
			depositRub,
			doctorCommissionPct: commissionPct,
			estimatedDoctorPayoutRub: calculatedPayoutRub,
			clinicTimezone: resolvedClinicTz,
		});
		if (resolvedCashRegisterId) {
			StaffActionAuditService.logShiftClose({
				cashRegisterId: resolvedCashRegisterId,
				shiftNumber: resolvedShiftNumber,
				totalRevenueKopecks: rublesToKopecks(effectiveTotalCashRub),
				closingCashKopecks: rublesToKopecks(amt),
			});
		} else {
			clientLogger.warn(
				"[useDoctorShiftCloseModalLogic] Skipped shift_close audit entry: cashRegisterId/cashboxName missing",
				undefined,
				{ module: "useDoctorShiftCloseModalLogic" },
			);
		}
		setIsEncashmentDone(true);
		showToast(`Акт инкассации на ${formatKopecksHumanRu(rublesToKopecks(amt))} сформирован`, "info");
	};

	const [isSendingTelegram, setIsSendingTelegram] = useState<boolean>(false);

	const handleSendTelegramSummary = async () => {
		setIsSendingTelegram(true);
		try {
			const result = await dispatchDoctorShiftSummary({
				doctorFullName,
				doctorSpecialtyRu,
				shiftDateLabel: todayLabel,
				channel: "telegram",
			});
			showToast(result.message, result.toastLevel);
		} finally {
			setIsSendingTelegram(false);
		}
	};

	const handleConfirm = () => {
		if (printShiftSummary) handlePrint();
		if (resolvedCashRegisterId) {
			StaffActionAuditService.logShiftClose({
				cashRegisterId: resolvedCashRegisterId,
				shiftNumber: resolvedShiftNumber,
				totalRevenueKopecks: rublesToKopecks(effectiveTotalCashRub),
				closingCashKopecks: rublesToKopecks(countedCashRub),
			});
		} else {
			clientLogger.warn(
				"[useDoctorShiftCloseModalLogic] Skipped shift_close audit entry: cashRegisterId/cashboxName missing",
				undefined,
				{ module: "useDoctorShiftCloseModalLogic" },
			);
		}
		onConfirmClose({
			countedCashRub,
			printZReport,
			fiscalDocNumber,
			compensationModel,
			calculatedPayoutRub,
			commissionPct,
			commissionRateConfigured,
		});
	};

	return {
		todayLabel, cashRub, cardRub, sbpRub, depositRub, effectiveTotalCashRub,
		emrSigned, emrPending, countedCashRub, setCountedCashRub, printZReport,
		setPrintZReport, printShiftSummary, setPrintShiftSummary, compensationModel,
		setCompensationModel, commissionPct, setCommissionPct, commissionRateConfigured, labDeductionsRub,
		setLabDeductionsRub, fixedRentRub, setFixedRentRub, baseSalaryRub,
		setBaseSalaryRub, calculatedPayoutKopecks, calculatedPayoutRub, handlePrint, handleConfirm,
		handleExecuteEncashment, isEncashmentDone, handleSendTelegramSummary,
		isSendingTelegram,
	};
}
