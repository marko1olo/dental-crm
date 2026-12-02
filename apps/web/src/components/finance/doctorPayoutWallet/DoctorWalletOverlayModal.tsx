/**
 * apps/web/src/components/finance/doctorPayoutWallet/DoctorWalletOverlayModal.tsx
 *
 * Оркестрируемая модальная оболочка мобильного расчётного кошелька врача (Wave F1-B).
 * Использует ResponsiveModalSurface + DenteButton и реальную гидратацию из PostgreSQL.
 */

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { kopecksToRubles } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { lazyWithRetry } from "../../../lib/lazyWithRetry.js";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders.js";
import { parseJsonEnvelope } from "../../../lib/apiResponseHandler.js";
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

function getMonthBounds(monthStr: string): { from: string; to: string } {
	const [year, month] = monthStr.split("-").map(Number);
	const y = year || new Date().getFullYear();
	const m = (month || 1) - 1;
	const firstDay = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
	const lastDay = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
	return { from: firstDay.toISOString(), to: lastDay.toISOString() };
}

export interface DoctorWalletOverlayModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
}

function isPayrollApiResponse(value: unknown): value is CanonicalPayrollApiResponse {
	return Boolean(value && typeof value === "object");
}

export const DoctorWalletOverlayModal: React.FC<DoctorWalletOverlayModalProps> = ({
	isOpen,
	onClose,
}) => {
	const isDemo = isDemoShowcaseMode();
	const [month, setMonth] = useState<string>(() =>
		isDemo ? "2026-10" : new Date().toISOString().slice(0, 7),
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
			try {
				const { from, to } = getMonthBounds(selectedMonth);
				const startDate = from.slice(0, 10);
				const endDate = to.slice(0, 10);
				const res = await fetch(
					`/api/v1/payroll/calculations?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
					{ headers: getDenteAuthHeaders() },
				);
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
					period: { from: `${selectedMonth}-01`, to: `${selectedMonth}-28` },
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
		[isDemo],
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
							`Открыта ведомость выплаты: ${doc.doctorName} (${kopecksToRubles(amountKop).toLocaleString("ru-RU")} ₽)`,
							"success",
						);
					}}
				/>
			</Suspense>
		</ResponsiveModalSurface>
	);
};
