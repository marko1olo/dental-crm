/**
 * apps/web/src/components/finance/doctorPayoutWallet/DoctorWalletOverlayModal.tsx
 *
 * Оркестрируемая модальная оболочка мобильного расчётного кошелька врача (Wave F1-B).
 * Использует ResponsiveModalSurface + DenteButton и реальную гидратацию из PostgreSQL.
 */

import React, { Suspense, useCallback, useEffect, useState } from "react";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { lazyWithRetry } from "../../../lib/lazyWithRetry.js";
import { parseJsonEnvelope } from "../../../lib/apiResponseHandler.js";
import { fetchPayrollCalculationsRawRequest } from "../../payroll/fetchDoctorEarningsApi.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { showToast } from "../../GlobalToast.js";
import { DenteSkeleton, ResponsiveModalSurface } from "../../ui/index.js";
import {
	canonicalPayrollToWalletReport,
	type CanonicalPayrollApiResponse,
} from "./canonicalPayrollAdapter.js";
import { DEMO_SHOWCASE_REPORT, type DoctorPayoutReport } from "./types.js";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore.js";

const DoctorPayoutMobileWallet = lazyWithRetry(() =>
	import("./DoctorPayoutMobileWallet.js").then((m) => ({
		default: m.DoctorPayoutMobileWallet,
	})),
);

function getMonthBounds(
	monthStr: string,
	clinicTimezone?: string | null,
): { from: string; to: string } {
	const fallbackYmd = todayDateKeyInTimeZone(
		resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow"),
	);
	const [yearPart, monthPart] = monthStr.split("-").map(Number);
	const y = Number.isInteger(yearPart) && (yearPart ?? 0) > 1900 ? (yearPart as number) : Number(fallbackYmd.slice(0, 4));
	const m = Number.isInteger(monthPart) && (monthPart ?? 0) >= 1 && (monthPart ?? 0) <= 12 ? (monthPart as number) : Number(fallbackYmd.slice(5, 7));
	const mm = String(m).padStart(2, "0");
	const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return {
		from: `${y}-${mm}-01`,
		to: `${y}-${mm}-${String(lastDayOfMonth).padStart(2, "0")}`,
	};
}

export interface DoctorWalletOverlayModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

function isPayrollApiResponse(value: unknown): value is CanonicalPayrollApiResponse {
	return Boolean(value && typeof value === "object");
}

export const DoctorWalletOverlayModal: React.FC<DoctorWalletOverlayModalProps> = ({
	isOpen,
	onClose,
	currencyCode,
	locale,
}) => {
	const isDemo = isDemoShowcaseMode();
	const resolvedTz = useEffectiveClinicTimezone();
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const [month, setMonth] = useState<string>(() =>
		isDemo ? "2026-10" : todayDateKeyInTimeZone(resolvedTz).slice(0, 7),
	);
	const [report, setReport] = useState<DoctorPayoutReport | null>(() =>
		isDemo ? DEMO_SHOWCASE_REPORT : null,
	);
	const [isLoading, setIsLoading] = useState<boolean>(!isDemo);

	const fetchReport = useCallback(
		async (selectedMonth: string) => {
			if (isDemo) {
				setReport(DEMO_SHOWCASE_REPORT);
				setIsLoading(false);
				return;
			}
			setIsLoading(true);
			const { from: startDate, to: endDate } = getMonthBounds(selectedMonth, resolvedTz);
			try {
				const res = await fetchPayrollCalculationsRawRequest({ startDate, endDate });
				const rawData = await parseJsonEnvelope<CanonicalPayrollApiResponse>(
					res,
					isPayrollApiResponse,
					"Не удалось загрузить ведомость начислений врача",
				);
				setReport(canonicalPayrollToWalletReport(rawData, { from: startDate, to: endDate }));
			} catch (err) {
				console.warn("[DoctorWalletOverlayModal] Failed to load payroll calculations:", err);
				setReport({
					scope: "all",
					period: { from: startDate, to: endDate },
					rows: [],
					totals: {
						revenueRub: 0,
						paymentCount: 0,
						attributableRevenueRub: 0,
						unattributedRevenueRub: 0,
						materialCostRub: 0,
						accruedRub: 0,
						withheldMaterialRub: 0,
						payoutRub: 0,
						doctorsCounted: 0,
						doctorsWithoutRate: 0,
					},
					methodNote: "Фактические начисления по базе данных",
					limitations: [],
					isEmpty: true,
				});
			} finally {
				setIsLoading(false);
			}
		},
		[isDemo, resolvedTz],
	);

	useEffect(() => {
		if (isOpen) {
			void fetchReport(month);
		}
	}, [fetchReport, isOpen, month]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Кошелёк начислений врача"
			size="md"
			testId="doctor-wallet-standalone-workspace"
		>
			<Suspense
				fallback={
					<div className="space-y-3">
						<DenteSkeleton variant="card" />
						<DenteSkeleton variant="card" />
					</div>
				}
			>
				<DoctorPayoutMobileWallet
					report={report}
					month={month}
					onMonthChange={(newMonth) => setMonth(newMonth)}
					onRefresh={() => void fetchReport(month)}
					onOpenPayrollModal={(doc) => {
						useModalOrchestratorStore.getState().open(
							{
								kind: "doctor_payroll_detail",
								detail: { doctorId: doc.doctorUserId, doctor: doc },
							},
							{ pushBack: true },
						);
					}}
					canEditRates={false}
					isLoading={isLoading}
					onRequestPayout={(doc, amountKop) => {
						useModalOrchestratorStore.getState().open(
							{
								kind: "doctor_payroll_detail",
								detail: { doctorId: doc.doctorUserId, doctor: doc },
							},
							{ pushBack: true },
						);
						showToast(
							`Открыта ведомость выплаты: ${doc.doctorName} (${formatMinorDisplayMoney(amountKop, {
								currencyCode: effectiveCurrency,
								locale: effectiveLocale,
							})})`,
							"success",
						);
					}}
				/>
			</Suspense>
		</ResponsiveModalSurface>
	);
};
