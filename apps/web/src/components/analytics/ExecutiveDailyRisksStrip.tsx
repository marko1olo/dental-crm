/**
 * ExecutiveDailyRisksStrip.tsx — Компактная 1-строчная полоса «Контроль дня» в ExecutiveFinancialSummary.
 *
 * Инварианты (Мандаты 8n, 8ba, 8am):
 * - Для ролей без `analytics.fraud_audit` и для `solo_doctor` — 0 сетевых запросов и `null` (`0px`).
 * - Если открытых сигналов `0` — рендерит `null` (`0px` шума).
 * - При `> 0` открытых сигналах показывает кликабельные счётчики категорий, общую сумму риска и
 *   Secondary-кнопку «Открыть разбор» (не дублирует Primary CTA экрана).
 */

import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, ShieldAlert } from "lucide-react";
import { formatKopecksToRub } from "@dental/shared";
import {
	fetchFraudAuditAlertsApi,
	type FraudAuditAlert,
} from "../../services/analyticsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui";
import {
	buildDailyRisksSummary,
	canAccessFraudAudit,
} from "./fraudAuditAccess";

export interface ExecutiveDailyRisksStripProps {
	readonly workspaceRole: string | null | undefined;
	readonly isSoloDoctor: boolean;
	readonly onOpenFraudAudit: () => void;
	readonly initialAlerts?: readonly FraudAuditAlert[] | undefined;
}

export const ExecutiveDailyRisksStrip: React.FC<ExecutiveDailyRisksStripProps> = ({
	workspaceRole,
	isSoloDoctor,
	onOpenFraudAudit,
	initialAlerts,
}) => {
	const canView = canAccessFraudAudit(workspaceRole, isSoloDoctor);
	const [alerts, setAlerts] = useState<readonly FraudAuditAlert[]>(() => initialAlerts ?? []);
	const [loaded, setLoaded] = useState<boolean>(() => initialAlerts !== undefined);

	useEffect(() => {
		if (initialAlerts !== undefined) {
			setAlerts(initialAlerts);
			setLoaded(true);
			return;
		}
		if (!canView) {
			setAlerts([]);
			setLoaded(false);
			return;
		}

		const controller = new AbortController();
		const load = async () => {
			try {
				const list = await fetchFraudAuditAlertsApi(
					{ status: "open", limit: 100 },
					{ signal: controller.signal },
				);
				if (controller.signal.aborted) return;
				setAlerts(list);
				setLoaded(true);
			} catch (err: unknown) {
				if (
					controller.signal.aborted ||
					(err instanceof Error && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn("Не удалось загрузить сводку рисков дня", {
					module: "ExecutiveDailyRisksStrip",
					error: err instanceof Error ? err.message : String(err),
				});
				setAlerts([]);
				setLoaded(true);
			}
		};
		void load();
		return () => controller.abort();
	}, [canView, initialAlerts]);

	const summary = useMemo(() => buildDailyRisksSummary(alerts), [alerts]);

	if (!canView || !loaded || summary.totalCount === 0) {
		return null;
	}

	const accentBorder = summary.hasCritical
		? "border-[var(--danger)]/35 bg-[var(--danger-soft)]"
		: "border-[var(--warning)]/35 bg-[var(--warning-soft)]";
	const accentIconColor = summary.hasCritical
		? "text-[var(--danger)]"
		: "text-[var(--warning)]";

	return (
		<div
			className={`rounded-xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${accentBorder}`}
			data-testid="executive-daily-risks-strip"
			role="region"
			aria-label="Контроль дня"
		>
			<div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
				<ShieldAlert
					className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${accentIconColor}`}
					aria-hidden="true"
				/>
				<div className="min-w-0 flex-1 space-y-1.5 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1 text-sm text-[var(--ink)]">
					<div className="flex items-center justify-between gap-2 sm:contents">
						<span className="font-semibold shrink-0">Контроль дня:</span>
						{summary.totalExposureKopecks > 0 && (
							<span className="sm:hidden dente-money font-sans tabular-nums font-semibold text-sm text-[var(--ink)] shrink-0">
								{formatKopecksToRub(summary.totalExposureKopecks)}
							</span>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-1.5 sm:contents">
						{summary.items.map((item, idx) => (
							<React.Fragment key={item.ruleCode}>
								{idx > 0 && (
									<span
										className="hidden sm:inline text-[var(--ink-muted)]"
										aria-hidden="true"
									>
										·
									</span>
								)}
								<DenteButton
									variant="ghost"
									size="sm"
									clinicalAutonomy
									onClick={onOpenFraudAudit}
									className="h-7 px-2 text-xs sm:text-sm font-normal text-[var(--ink)] hover:text-[var(--primary-text)] max-sm:min-h-[36px] max-sm:bg-[var(--paper)]/70 max-sm:border max-sm:border-[var(--line)] max-sm:rounded-lg"
									data-testid={`daily-risk-counter-${item.ruleCode}`}
								>
									{item.label}
								</DenteButton>
							</React.Fragment>
						))}
						{summary.extraCount > 0 && (
							<>
								<span
									className="hidden sm:inline text-[var(--ink-muted)]"
									aria-hidden="true"
								>
									·
								</span>
								<DenteButton
									variant="ghost"
									size="sm"
									clinicalAutonomy
									onClick={onOpenFraudAudit}
									className="h-7 px-2 text-xs sm:text-sm font-normal text-[var(--ink-muted)] hover:text-[var(--primary-text)] max-sm:min-h-[36px] max-sm:bg-[var(--paper)]/70 max-sm:border max-sm:border-[var(--line)] max-sm:rounded-lg"
								>
									ещё {summary.extraCount}
								</DenteButton>
							</>
						)}
					</div>

					{summary.totalExposureKopecks > 0 && (
						<>
							<span
								className="hidden sm:inline text-[var(--ink-muted)]"
								aria-hidden="true"
							>
								·
							</span>
							<span className="hidden sm:inline dente-money font-sans tabular-nums font-semibold text-sm text-[var(--ink)] shrink-0">
								{formatKopecksToRub(summary.totalExposureKopecks)}
							</span>
						</>
					)}
				</div>
			</div>

			<div className="shrink-0 flex items-center">
				<DenteButton
					variant="secondary"
					size="sm"
					clinicalAutonomy
					className="max-sm:w-full max-sm:min-h-[44px]"
					rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
					onClick={onOpenFraudAudit}
					data-testid="executive-daily-risks-open-btn"
				>
					Открыть разбор
				</DenteButton>
			</div>
		</div>
	);
};
