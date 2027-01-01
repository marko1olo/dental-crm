/**
 * apps/web/src/components/analytics/ExecutiveAnalyticsStudioModal.tsx
 *
 * ОРКЕСТРАТОР СТУДИИ УПРАВЛЕНЧЕСКОЙ АНАЛИТИКИ И ДАШБОРДА РУКОВОДИТЕЛЯ DENTE CRM
 * (Мандат 8b & 8zi: Компактный оркестратор в Sweet Spot 140–180 строк).
 * (Мандат 8am: Единый дизайн-код, ровно 1 Primary CTA кнопка #0d9488).
 * (Мандат 8n: Малая клиника 1–3 кресла, честная касса, загрузка кресел, Recall).
 * (Apple HIG: мобильный Bottom Sheet rounded-t-[24px], Drag Handle 36x5px, 0px горизонтального скролла).
 * (Мандат 8e: Автономия врача, кнопки экспорта и печати никогда не блокируются).
 * (Мандат 8ap: Zero fake mock simulation. Честный Empty State при нулевых данных).
 */

import React, { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar } from "lucide-react";
import { logger } from "../../utils/logger";
import { useEffectiveClinicName } from "../../lib/effectiveClinicName";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { exportExecutiveAnalyticsPdf } from "../finance/shared/financialReportPdfExporter";
import {
	type AnalyticsPeriod,
	type ClinicAnalyticsSSOT,
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
	fetchClinicAnalyticsSSOT,
} from "./analyticsCatalogData";
import { boundedReportsAllTimeRange } from "./periodMapping";
import {
	ExecutiveAnalyticsChartsSection,
	ExecutiveAnalyticsKpiGrid,
	ExecutiveAnalyticsStudioFooter,
	ExecutiveAnalyticsStudioHeader,
} from "./studio/index";
import { DenteButton, copyToClinicClipboard } from "../ui";
import { showToast } from "../GlobalToast";
import "./styles/analyticsStudio.css";

export interface ExecutiveAnalyticsStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialPeriod?: AnalyticsPeriod;
}

export const ExecutiveAnalyticsStudioModal: React.FC<ExecutiveAnalyticsStudioModalProps> = ({
	isOpen,
	onClose,
	initialPeriod = "month",
}) => {
	const titleId = useId();
	const clinicName = useEffectiveClinicName();
	const clinicTimezone = useEffectiveClinicTimezone();
	const [period, setPeriod] = useState<AnalyticsPeriod>(initialPeriod);
	const [data, setData] = useState<ClinicAnalyticsSSOT>(() =>
		createEmptyAnalyticsState(initialPeriod),
	);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [hasError, setHasError] = useState<boolean>(false);
	const [exportSuccess, setExportSuccess] = useState<boolean>(false);
	const [activeWhatsappCohort, setActiveWhatsappCohort] = useState<string | null>(null);

	useEffect(() => {
		if (!isOpen) return;

		let isMounted = true;
		const controller = new AbortController();

		setIsLoading(true);
		setHasError(false);

		// R30 MC-7: при custom («Всё время») передаём честный диапазон from/to
		fetchClinicAnalyticsSSOT(
			period,
			controller.signal,
			period === "custom" ? boundedReportsAllTimeRange(clinicTimezone) : undefined,
		)
			.then((res) => {
				if (isMounted) {
					setData(res);
					setIsLoading(false);
					setHasError(false);
				}
			})
			.catch((err: unknown) => {
				if (isMounted) {
					logger.error("[ExecutiveAnalytics] Failed to fetch clinic analytics SSOT:", err);
					// Никакой подмены данных моками! Честный Empty State при сбое
					setData(createEmptyAnalyticsState(period));
					setIsLoading(false);
					setHasError(true);
				}
			});

		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [clinicTimezone, isOpen, period]);

	if (!isOpen) return null;

	const handleExport = () => {
		exportAnalyticsToCsv(data, clinicName || undefined, clinicTimezone);
		setExportSuccess(true);
		setTimeout(() => setExportSuccess(false), 2500);
	};

	const handlePrint = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleExportPdf = () => {
		exportExecutiveAnalyticsPdf(data, clinicName || undefined, clinicTimezone);
	};

	const refreshData = () => {
		setIsLoading(true);
		setHasError(false);
		fetchClinicAnalyticsSSOT(
			period,
			undefined,
			period === "custom" ? boundedReportsAllTimeRange(clinicTimezone) : undefined,
		)
			.then((res) => {
				setData(res);
				setIsLoading(false);
				setHasError(false);
			})
			.catch((err: unknown) => {
				logger.error("[ExecutiveAnalytics] Failed to refresh clinic analytics SSOT:", err);
				setData(createEmptyAnalyticsState(period));
				setIsLoading(false);
				setHasError(true);
			});
	};

	const copyWhatsappTemplate = (template: string, cohortKey: string) => {
		void copyToClinicClipboard(template).then((ok) => {
			if (ok) {
				setActiveWhatsappCohort(cohortKey);
				setTimeout(() => setActiveWhatsappCohort(null), 2500);
			} else {
				logger.warn("[ExecutiveAnalytics] Clipboard copy failed");
				showToast("Не удалось скопировать шаблон сообщения", "warning");
			}
		});
	};

	const isEmptyState =
		Boolean(data.isEmpty) || (data.revenueKopecks === 0 && data.totalVisitsCount === 0);

	const overlayNode = (
		<div
			id="executive-analytics-studio-overlay"
			className="studio-overlay"
			role="dialog"
			aria-modal="true"
			aria-labelledby={titleId}
			data-testid="executive-analytics-studio-modal"
		>
			<div className="studio-modal-container max-w-5xl flex flex-col overflow-hidden">
				{/* 1. Шапка студии, переключатели периодов и Apple HIG Drag Handle */}
				<ExecutiveAnalyticsStudioHeader
					titleId={titleId}
					period={period}
					onPeriodChange={setPeriod}
					onClose={onClose}
				/>

				{/* 2. Основное тело: 3 доминантных столпа (Apple Health / Cards) */}
				<main className="flex-1 min-h-0 p-3 sm:p-4 space-y-2.5 overflow-y-auto pb-5">
					{hasError && (
						<div
							className="p-3.5 rounded-xl border border-[var(--danger-line,var(--danger-soft))] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between text-xs"
							role="alert"
						>
							<span>Не удалось загрузить данные аналитики с сервера. Проверьте соединение.</span>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={refreshData}
								clinicalAutonomy
							>
								Повторить
							</DenteButton>
						</div>
					)}

					{/* Честное пустое состояние (Empty State) при отсутствии записей и оплат за период */}
					{isEmptyState && (
						<div
							className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-3 text-left"
							data-testid="analytics-empty-state"
						>
							<div className="flex items-center gap-3 min-w-0 flex-1">
								<div className="w-9 h-9 rounded-full bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center shrink-0 text-[var(--ink-muted)]">
									<Calendar className="w-4 h-4" />
								</div>
								<div className="min-w-0">
									<h2 className="text-sm font-bold text-[var(--ink)] m-0">
										За выбранный период операций не зафиксировано
									</h2>
									<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5 leading-relaxed">
										За выбранный период ({data.periodLabel}) проведённых приёмов и чеков нет.
									</p>
								</div>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									onClose();
									navigateClinicHash("#schedule");
								}}
								data-testid="analytics-empty-open-schedule-btn"
							>
								Открыть расписание
							</DenteButton>
						</div>
					)}

					{/* Сетка 3 Доминантных KPI (Выручка, Загрузка кресел, Средний чек / Recall) */}
					<ExecutiveAnalyticsKpiGrid data={data} />

					{/* Секции: Структура оплат кассы, Услуги, Рейтинг врачей и Когорты Recall */}
					<ExecutiveAnalyticsChartsSection
						data={data}
						activeWhatsappCohort={activeWhatsappCohort}
						onCopyWhatsapp={copyWhatsappTemplate}
					/>
				</main>

				{/* 3. Нижний тулбар: статус, печать и РОВНО ОДНА Primary CTA кнопка #0d9488 (Мандат 8am) */}
				<ExecutiveAnalyticsStudioFooter
					isLoading={isLoading}
					exportSuccess={exportSuccess}
					onRefresh={refreshData}
					onPrint={handlePrint}
					onExport={handleExport}
					onExportPdf={handleExportPdf}
				/>
			</div>
		</div>
	);

	return typeof document !== "undefined"
		? createPortal(overlayNode, document.body)
		: overlayNode;
};
