/**
 * apps/web/src/components/analytics/studio/ExecutiveAnalyticsChartsSection.tsx
 *
 * Секции аналитики: Структура оплат (Касса), Поток денег клиники (Sankey),
 * Услуги по направлениям, Рейтинг врачей (Bullet-индикаторы повторной явки) и Когорты возвращаемости
 * (Мандат 8e: Автономия врача, Мандат 8n: Малая клиника, честные расчёты в целых копейках).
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
import { formatPlural } from "@dental/shared/intl";
import { type ClinicAnalyticsSSOT, normalizeServiceCategoryRu } from "../analyticsCatalogData";
import { DenteButton } from "../../ui";
import {
	DenteBulletBar,
	DenteDonutChart,
	DenteSankeyFlow,
	formatChartKopecks,
	type DenteDonutDatum,
	type SankeyLinkInput,
	type SankeyNodeInput,
} from "../../ui/charts";

export interface ExecutiveAnalyticsChartsSectionProps {
	readonly data: ClinicAnalyticsSSOT;
	readonly activeWhatsappCohort: string | null;
	readonly onCopyWhatsapp: (template: string, cohortKey: string) => void;
}

export type ClinicCashflowBalanceKind =
	| "empty"
	| "balanced"
	| "debt_gap"
	| "advance_surplus";

export interface ClinicCashflowSankeyModel {
	readonly nodes: readonly SankeyNodeInput[];
	readonly links: readonly SankeyLinkInput[];
	readonly paymentsTotalKopecks: bigint;
	readonly servicesTotalKopecks: bigint;
	readonly turnoverTotalKopecks: bigint;
	readonly deltaKopecks: bigint;
	readonly balanceKind: ClinicCashflowBalanceKind;
	readonly subtitle: string;
}

const MAX_SERVICE_SANKEY_NODES = 5;

const RU_HOURS_FORMATTER = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

function toPositiveBigIntKop(raw: number): bigint {
	if (!Number.isFinite(raw) || raw <= 0) return 0n;
	return BigInt(Math.round(raw));
}

/**
 * Pure accounting-exact 3-column Sankey model (`Оплаты → Оборот клиники → Направления услуг`).
 * Never stretches mismatched totals silently: if `services > payments`, inserts an explicit
 * balancing node `«В долг и рассрочку»` on the left; if `payments > services`, inserts
 * `«Авансы и нераспределено»` on the right so `sum(left) === turnover === sum(right)` to the kopeck.
 */
export function buildClinicCashflowSankeyModel(
	data: ClinicAnalyticsSSOT,
): ClinicCashflowSankeyModel {
	const paymentPalette: Readonly<Record<string, string>> = {
		card: "var(--chart-series-2)",
		sbp: "var(--chart-series-3)",
		cash: "var(--chart-series-1)",
		deposit: "var(--chart-series-4)",
	};

	const positiveMethods = data.paymentBreakdown.methods
		.map((m) => ({
			id: `pay-${m.id}`,
			label: m.label,
			amountKopecks: toPositiveBigIntKop(m.amountKopecks),
			colorVar: paymentPalette[m.id] ?? "var(--chart-series-5)",
		}))
		.filter((m) => m.amountKopecks > 0n);

	const rawPositiveServices = data.serviceStructure
		.map((s, idx) => ({
			id: `srv-${idx}`,
			label: normalizeServiceCategoryRu(s.category),
			amountKopecks: toPositiveBigIntKop(s.revenueKopecks),
		}))
		.filter((s) => s.amountKopecks > 0n)
		.sort((a, b) =>
			b.amountKopecks > a.amountKopecks ? 1 : b.amountKopecks < a.amountKopecks ? -1 : 0,
		);

	// Group tail beyond top 5 into "Прочие направления" to preserve visual clarity
	const positiveServices: Array<{
		readonly id: string;
		readonly label: string;
		readonly amountKopecks: bigint;
	}> =
		rawPositiveServices.length <= MAX_SERVICE_SANKEY_NODES
			? rawPositiveServices
			: [
					...rawPositiveServices.slice(0, MAX_SERVICE_SANKEY_NODES - 1),
					{
						id: "srv-other",
						label: "Прочие направления",
						amountKopecks: rawPositiveServices
							.slice(MAX_SERVICE_SANKEY_NODES - 1)
							.reduce((acc, s) => acc + s.amountKopecks, 0n),
					},
				];

	const paymentsTotalKopecks = positiveMethods.reduce(
		(acc, m) => acc + m.amountKopecks,
		0n,
	);
	const servicesTotalKopecks = positiveServices.reduce(
		(acc, s) => acc + s.amountKopecks,
		0n,
	);

	if (paymentsTotalKopecks === 0n && servicesTotalKopecks === 0n) {
		return {
			nodes: [],
			links: [],
			paymentsTotalKopecks: 0n,
			servicesTotalKopecks: 0n,
			turnoverTotalKopecks: 0n,
			deltaKopecks: 0n,
			balanceKind: "empty",
			subtitle: "Оплаты и оказанные услуги за выбранный период",
		};
	}

	const turnoverTotalKopecks =
		paymentsTotalKopecks >= servicesTotalKopecks
			? paymentsTotalKopecks
			: servicesTotalKopecks;

	const nodes: SankeyNodeInput[] = [];
	const links: SankeyLinkInput[] = [];

	// Column 0: real cash inflows
	for (const method of positiveMethods) {
		nodes.push({
			id: method.id,
			label: method.label,
			column: 0,
			colorVar: method.colorVar,
		});
		links.push({
			id: `link-${method.id}-turnover`,
			source: method.id,
			target: "clinic-turnover",
			value: method.amountKopecks,
			colorVar: method.colorVar,
		});
	}

	let balanceKind: ClinicCashflowBalanceKind = "balanced";
	let deltaKopecks = 0n;

	if (servicesTotalKopecks > paymentsTotalKopecks) {
		balanceKind = "debt_gap";
		deltaKopecks = servicesTotalKopecks - paymentsTotalKopecks;
		nodes.push({
			id: "balance-debt",
			label: "В долг и рассрочку",
			column: 0,
			colorVar: "var(--chart-warning, var(--warn-fg))",
		});
		links.push({
			id: "link-balance-debt-turnover",
			source: "balance-debt",
			target: "clinic-turnover",
			value: deltaKopecks,
			colorVar: "var(--chart-warning, var(--warn-fg))",
		});
	}

	// Column 1: exact clinic turnover hub
	nodes.push({
		id: "clinic-turnover",
		label: "Оборот клиники",
		column: 1,
		colorVar: "var(--chart-series-1)",
	});

	// Column 2: real service categories
	const serviceColors = [
		"var(--chart-series-1)",
		"var(--chart-series-2)",
		"var(--chart-series-3)",
		"var(--chart-series-4)",
		"var(--chart-series-5)",
	];
	positiveServices.forEach((srv, idx) => {
		const colorVar = serviceColors[idx % serviceColors.length] ?? "var(--chart-series-5)";
		nodes.push({
			id: srv.id,
			label: srv.label,
			column: 2,
			colorVar,
		});
		links.push({
			id: `link-turnover-${srv.id}`,
			source: "clinic-turnover",
			target: srv.id,
			value: srv.amountKopecks,
			colorVar,
		});
	});

	if (paymentsTotalKopecks > servicesTotalKopecks) {
		balanceKind = "advance_surplus";
		deltaKopecks = paymentsTotalKopecks - servicesTotalKopecks;
		nodes.push({
			id: "balance-unallocated",
			label: "Авансы и нераспределено",
			column: 2,
			colorVar: "var(--chart-series-5)",
		});
		links.push({
			id: "link-turnover-balance-unallocated",
			source: "clinic-turnover",
			target: "balance-unallocated",
			value: deltaKopecks,
			colorVar: "var(--chart-series-5)",
		});
	}

	const subtitle =
		balanceKind === "debt_gap"
			? `Оплаты кассы (${formatChartKopecks(paymentsTotalKopecks)}) и начисления услуг (${formatChartKopecks(servicesTotalKopecks)}); разница ${formatChartKopecks(deltaKopecks)} показана как долг и рассрочка`
			: balanceKind === "advance_surplus"
				? `Поступления кассы (${formatChartKopecks(paymentsTotalKopecks)}) выше начисленных услуг (${formatChartKopecks(servicesTotalKopecks)}) на ${formatChartKopecks(deltaKopecks)} — остаток вынесен в авансы`
				: `Точное соответствие поступлений кассы и оказанных услуг (${formatChartKopecks(turnoverTotalKopecks)})`;

	return {
		nodes,
		links,
		paymentsTotalKopecks,
		servicesTotalKopecks,
		turnoverTotalKopecks,
		deltaKopecks,
		balanceKind,
		subtitle,
	};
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

	const cashflowSankey = useMemo(
		() => buildClinicCashflowSankeyModel(data),
		[data],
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
										<span className="text-[11px] text-[var(--ink-muted)] truncate">
											{normalizeServiceCategoryRu(s.category)}
										</span>
										<span className="font-semibold text-[var(--ink)] mt-0.5">
											{s.formattedRevenue}
										</span>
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

				{/* Секция 2: Рейтинг врачей и повторная запись (Stephen Few Bullet Bar) */}
				<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
					<div className="flex items-center justify-between gap-2">
						<h2 className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
							<Users className="w-3.5 h-3.5 text-current" />
							Рейтинг врачей ({data.doctors.length})
						</h2>
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							{data.doctors.length > 0 &&
							data.doctors.every((d) => d.retentionMetricKind === "attendance")
								? "Явка пациентов · цель ≥ 70%"
								: "Повторная запись · цель ≥ 70%"}
						</span>
					</div>

					<div className="space-y-2">
						{data.doctors.length === 0 ? (
							<div className="p-4 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/60 text-xs text-[var(--ink-muted)] text-center">
								Нет проведённых приёмов по специалистам за выбранный период.
							</div>
						) : (
							data.doctors.map((doc, idx) => {
								const visitsText = formatPlural("ru-RU", doc.visitsCount, {
									one: "{count} визит",
									few: "{count} визита",
									many: "{count} визитов",
									other: "{count} визитов",
								});
								return (
									<div
										key={doc.id}
										className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/60 flex flex-col gap-2 text-xs"
									>
										<div className="flex items-center justify-between gap-2">
											<div className="flex items-center gap-2 min-w-0">
												<span className="w-5 h-5 rounded-full bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary-text)] font-bold text-[11px] flex items-center justify-center shrink-0">
													{idx + 1}
												</span>
												<span className="font-semibold text-[var(--ink)] truncate">
													{doc.name || "—"}
												</span>
											</div>
											<span className="dente-money font-sans tabular-nums font-bold text-[var(--primary-text)] shrink-0">
												{doc.revenueFormatted}
											</span>
										</div>
										<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] pl-7">
											<span className="truncate">{doc.specialty}</span>
											<span className="shrink-0 font-mono tabular-nums">
												{visitsText} ({RU_HOURS_FORMATTER.format(Number.isFinite(doc.chairHours) ? doc.chairHours : 0)} ч)
											</span>
										</div>
										<div className="pl-7">
											<DenteBulletBar
												valuePct={doc.rebookingPercent ?? Number.NaN}
												targetPreset="rebooking"
												targetPct={70}
												mode="at_least"
												label={
													doc.retentionMetricKind === "attendance"
														? "Явка пациентов"
														: "Повторная запись"
												}
												compact
												showStatusBadge
												testId={`doctor-rebooking-bullet-${doc.id}`}
											/>
										</div>
									</div>
								);
							})
						)}
					</div>
				</div>
			</div>

			{/* Секция 2.5: Денежный поток клиники (Sankey — Оплаты -> Оборот -> Направления услуг) */}
			<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)]">
				<DenteSankeyFlow
					nodes={cashflowSankey.nodes}
					links={cashflowSankey.links}
					unit="kopecks"
					title="Поток денег клиники"
					subtitle={cashflowSankey.subtitle}
					sourceColumnTitle="Оплаты (касса)"
					middleColumnTitle="Оборот"
					targetColumnTitle="Направления услуг"
					height={264}
					emptyTitle="Поток оплат появится после первых чеков"
					emptyDescription="Проведите оплату или завершите приём за период, чтобы увидеть движение денег по направлениям."
					testId="executive-cashflow-sankey"
				/>
			</div>

			{/* 3 Секция: Когорты возвращаемости пациентов (3/6/12 мес) и мессенджер */}
			<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<div className="flex items-center justify-between">
					<h2 className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
						<Activity className="w-3.5 h-3.5 text-current" />
						Возвращаемость пациентов (норма ≥ 70%)
					</h2>
					<span className="text-xs text-[var(--ink-muted)] hidden sm:inline">
						Шаблон сообщения в мессенджер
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
											<DenteBulletBar
												valuePct={cohort.recallRatePercent}
												targetPreset="rebooking"
												targetPct={70}
												mode="at_least"
												compact
												showStatusBadge={false}
												ariaLabel={`Возвращаемость когорты ${cohort.cohortLabel}`}
												testId={`recall-cohort-bullet-${cohort.cohortKey}`}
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
												<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />
											) : (
												<MessageCircle className="w-3.5 h-3.5" />
											)
										}
									>
										{isCopied ? "Скопировано в буфер" : "В мессенджер"}
									</DenteButton>
								</div>
							);
						})}
					</div>
				) : (
					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]/50 text-center">
						<p className="text-xs text-[var(--ink-muted)]">
							Все пациенты текущего периода охвачены контрольными визитами либо когорты появятся по мере накопления визитов.
						</p>
					</div>
				)}
			</div>
		</div>
	);
};
