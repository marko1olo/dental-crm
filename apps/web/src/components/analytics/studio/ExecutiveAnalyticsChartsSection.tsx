/**
 * apps/web/src/components/analytics/studio/ExecutiveAnalyticsChartsSection.tsx
 *
 * Секции аналитики: Структура оплат (Касса), Услуги по направлениям, Рейтинг врачей и Когорты Recall
 * (Мандат 8e: Автономия врача, Мандат 8n: Малая клиника, честные расчеты).
 */

import React, { useMemo, useState } from "react";
import {
	Activity,
	CheckCircle2,
	CreditCard,
	MessageCircle,
	QrCode,
	Sparkles,
	Users,
	Wallet,
} from "lucide-react";
import { type ClinicAnalyticsSSOT, normalizeServiceCategoryRu } from "../analyticsCatalogData";
import { DenteButton, DenteProgressBar } from "../../ui";
import { DenteDonutChart, type DenteDonutDatum } from "../../ui/charts";

export interface ExecutiveAnalyticsChartsSectionProps {
	readonly data: ClinicAnalyticsSSOT;
	readonly activeWhatsappCohort: string | null;
	readonly onCopyWhatsapp: (template: string, cohortKey: string) => void;
}

export const ExecutiveAnalyticsChartsSection: React.FC<ExecutiveAnalyticsChartsSectionProps> = ({
	data,
	activeWhatsappCohort,
	onCopyWhatsapp,
}) => {
	const [selectedServiceCategory, setSelectedServiceCategory] = useState<string | null>(null);

	const serviceDonutData = useMemo<readonly DenteDonutDatum[]>(
		() =>
			data.serviceStructure
				.filter((s) => Number.isFinite(s.revenueKopecks) && s.revenueKopecks > 0)
				.map((s) => ({
					key: s.category,
					label: normalizeServiceCategoryRu(s.category),
					valueKopecks: Math.round(s.revenueKopecks),
				})),
		[data.serviceStructure],
	);

	return (
		<div className="space-y-4">
			{/* 2 Секции: Способы оплаты кассы & Рейтинг врачей */}
			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
				{/* Секция 1: Структура оплат кассы */}
				<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
					<div className="flex items-center justify-between">
						<h2 className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
							<Wallet className="w-3.5 h-3.5 text-current" />
							Структура оплат (касса)
						</h2>
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Итого: {data.revenueFormatted}
						</span>
					</div>

					<div className="space-y-2">
						{data.paymentBreakdown.methods.map((m) => (
							<div
								key={m.id}
								className="flex items-center justify-between p-2 rounded-lg bg-[var(--paper-soft)] text-xs border border-[var(--line)]/50"
							>
								<div className="flex items-center gap-2 min-w-0">
									{m.id === "cash" && <Wallet className="w-4 h-4 text-current" />}
									{m.id === "card" && <CreditCard className="w-4 h-4 text-current" />}
									{m.id === "sbp" && <QrCode className="w-4 h-4 text-current" />}
									{m.id === "deposit" && <Sparkles className="w-4 h-4 text-current" />}
									<span className="font-medium text-[var(--ink)] truncate">{m.label}</span>
								</div>
								<div className="flex items-center gap-2.5 shrink-0">
									<span className="font-semibold text-[var(--ink)]">{m.formatted}</span>
									<span className="w-10 text-right text-[11px] font-bold text-[var(--ink-muted)]">
										{m.percent}%
									</span>
								</div>
							</div>
						))}
					</div>

					{/* Направления услуг */}
					<div className="pt-2 border-t border-[var(--line)] space-y-2">
						<span className="text-[11px] font-semibold text-[var(--ink-muted)] block">
							Услуги по направлениям
						</span>
						{serviceDonutData.length > 0 ? (
							<DenteDonutChart
								data={serviceDonutData}
								centerLabel="Услуги"
								activeKey={selectedServiceCategory}
								onSliceClick={(slice) =>
									setSelectedServiceCategory((prev) =>
										prev === slice.key ? null : slice.key,
									)
								}
								legendPosition="bottom"
								height={186}
							/>
						) : data.serviceStructure.length > 0 ? (
							<div className="grid grid-cols-2 gap-1.5 text-xs">
								{data.serviceStructure.map((s, idx) => (
									<div
										key={`${s.category}-${idx}`}
										className="p-1.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]/40 flex flex-col justify-between"
									>
										<span className="text-[11px] text-[var(--ink-muted)] truncate">{normalizeServiceCategoryRu(s.category)}</span>
										<span className="font-semibold text-[var(--ink)] mt-0.5">{s.formattedRevenue}</span>
									</div>
								))}
							</div>
						) : (
							<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/50 text-xs text-[var(--ink-muted)] text-center">
								Нет оказанных услуг за выбранный период
							</div>
						)}
					</div>
				</div>

				{/* Секция 2: Рейтинг врачей и продуктивность кресел */}
				<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
					<div className="flex items-center justify-between">
						<h2 className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
							<Users className="w-3.5 h-3.5 text-current" />
							Рейтинг врачей ({data.doctors.length})
						</h2>
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Часы и повторная запись
						</span>
					</div>

					<div className="space-y-2">
						{data.doctors.length === 0 ? (
							<div className="p-4 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/60 text-xs text-[var(--ink-muted)] text-center">
								Нет проведённых приёмов по специалистам за выбранный период.
							</div>
						) : data.doctors.map((doc, idx) => (
							<div
								key={doc.id}
								className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/60 flex flex-col gap-1.5 text-xs"
							>
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-2 min-w-0">
										<span className="w-5 h-5 rounded-full bg-[var(--primary)]/15 text-[var(--primary)] font-bold text-[11px] flex items-center justify-center shrink-0">
											{idx + 1}
										</span>
										<span className="font-semibold text-[var(--ink)] truncate">{doc.name}</span>
									</div>
									<span className="font-bold text-[var(--primary)] shrink-0">
										{doc.revenueFormatted}
									</span>
								</div>
								<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] pl-7">
									<span>{doc.specialty}</span>
									<div className="flex items-center gap-3">
										<span>{doc.visitsCount} визитов ({doc.chairHours}ч)</span>
										<span className="font-medium text-[var(--primary)]">
											Повторная явка {doc.rebookingPercent}%
										</span>
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
			</div>

			{/* 3 Секция: Когорты возвращаемости пациентов (3/6/12 мес) и WhatsApp */}
			<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<div className="flex items-center justify-between">
					<h2 className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
						<Activity className="w-3.5 h-3.5 text-current" />
						Возвращаемость пациентов (норма ≥ 70%)
					</h2>
					<span className="text-xs text-[var(--ink-muted)] hidden sm:inline">
						Генерация сообщения в мессенджер
					</span>
				</div>

				{data.recallCohorts.length > 0 ? (
					<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
						{data.recallCohorts.map((cohort) => {
							const isCopied = activeWhatsappCohort === cohort.cohortKey;
							return (
								<div
									key={cohort.cohortKey}
									className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between gap-2 text-xs"
								>
									<div>
										<div className="flex items-center justify-between mb-1">
											<span className="font-semibold text-[var(--ink)]">
												{cohort.cohortLabel}
											</span>
											<span
												className={
													cohort.recallRatePercent >= 70
														? "studio-badge-norm-optimal"
														: "studio-badge-norm-reserve"
												}
											>
												{cohort.recallRatePercent}% явка
											</span>
										</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											Пациентов к возврату:{" "}
											<span className="font-bold text-[var(--ink)]">
												{cohort.patientsCount} чел.
											</span>
										</div>
										<div className="mt-1.5">
											<DenteProgressBar
												valuePct={cohort.recallRatePercent}
												targetMarkerPct={70}
												tone={cohort.recallRatePercent >= 70 ? "positive" : "warning"}
												size="sm"
												ariaLabel={`Возвращаемость когорты ${cohort.cohortLabel}`}
											/>
										</div>
										<div className="text-[11px] text-[var(--ink)] mt-1 font-medium truncate">
											{cohort.recommendedService}
										</div>
									</div>

									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() =>
											onCopyWhatsapp(cohort.messageTemplate, cohort.cohortKey)
										}
										clinicalAutonomy
										title="Скопировать шаблон приглашения в мессенджер"
										leftIcon={
											isCopied ? (
												<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" />
											) : (
												<MessageCircle className="w-3.5 h-3.5" />
											)
										}
									>
										{isCopied ? "Скопировано в буфер!" : "В мессенджер"}
									</DenteButton>
								</div>
							);
						})}
					</div>
				) : (
					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/50 text-center">
						<p className="text-xs text-[var(--ink-muted)]">
							Все пациенты текущего периода охвачены контрольными визитами либо когорты сформируются при накоплении данных.
						</p>
					</div>
				)}
			</div>
		</div>
	);
};
