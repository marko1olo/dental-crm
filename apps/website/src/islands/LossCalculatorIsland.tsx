import React, { useMemo, useState } from "react";
import { ArrowRight, Calculator, TrendingUp } from "../components/Icons";
import { LossFlowSankeySvg, buildLossFlowSankeyLayout } from "../components/LossFlowSankeySvg";
import {
	LOSS_CALCULATOR_ASSUMPTIONS,
	calculateClinicLoss,
	formatChairsGenitive,
	formatChairsNominative,
} from "../data/lossCalculator";
import { buildLiveDemoUrl } from "../lib/demoLinks";
import { formatWebsiteRubles } from "../lib/money";

export interface LossCalculatorPreset {
	readonly id: "solo" | "clinic" | "center";
	readonly title: string;
	readonly chairsTag: string;
	readonly label: string;
	readonly chairsCount: number;
	readonly avgCheckRubles: number;
	readonly primaryPatientsPerMonth: number;
}

export const LOSS_CALCULATOR_PRESETS: readonly LossCalculatorPreset[] = [
	{
		id: "solo",
		title: "Соло",
		chairsTag: "1 кресло",
		label: "Соло · 1 кресло",
		chairsCount: 1,
		avgCheckRubles: 9_500,
		primaryPatientsPerMonth: 20,
	},
	{
		id: "clinic",
		title: "Клиника",
		chairsTag: "3 кресла",
		label: "Клиника · 3 кресла",
		chairsCount: 3,
		avgCheckRubles: 12_500,
		primaryPatientsPerMonth: 45,
	},
	{
		id: "center",
		title: "Центр",
		chairsTag: "7 кресел",
		label: "Центр · 7 кресел",
		chairsCount: 7,
		avgCheckRubles: 18_000,
		primaryPatientsPerMonth: 110,
	},
] as const;

export interface LossCalculatorIslandProps {
	readonly defaultChairs?: number | undefined;
	readonly defaultAvgCheckRubles?: number | undefined;
	readonly defaultPrimaryPatients?: number | undefined;
}

export const LossCalculatorIsland: React.FC<LossCalculatorIslandProps> = ({
	defaultChairs = 3,
	defaultAvgCheckRubles = 12_500,
	defaultPrimaryPatients = 45,
}) => {
	const [chairsCount, setChairsCount] = useState<number>(defaultChairs);
	const [avgCheckRubles, setAvgCheckRubles] = useState<number>(defaultAvgCheckRubles);
	const [primaryPatients, setPrimaryPatients] = useState<number>(defaultPrimaryPatients);

	const result = useMemo(
		() =>
			calculateClinicLoss({
				chairsCount,
				avgCheckRubles,
				primaryPatientsPerMonth: primaryPatients,
			}),
		[chairsCount, avgCheckRubles, primaryPatients],
	);

	const sankeySummary = useMemo(
		() =>
			buildLossFlowSankeyLayout({
				stalledPlansLossKopecks: result.stalledPlansLossKopecks,
				emptySlotsLossKopecks: result.emptySlotsLossKopecks,
				missedRecallsLossKopecks: result.missedRecallsLossKopecks,
			}),
		[
			result.stalledPlansLossKopecks,
			result.emptySlotsLossKopecks,
			result.missedRecallsLossKopecks,
		],
	);

	const tariffBridgeHref = `/tariffs?chairs=${result.chairsCount}#checkout`;
	const tariffBridgeLabel = `Посчитать тариф для ${formatChairsGenitive(result.chairsCount)}`;

	return (
		<div
			className="dente-card p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
			data-testid="loss-calculator-island"
		>
			<div className="lg:col-span-6 flex flex-col gap-5">
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
					<Calculator className="w-4 h-4 shrink-0" />
					<span>Калькулятор потерь и экономии клиники</span>
				</div>
				<h2 className="text-xl sm:text-2xl font-bold text-[var(--ink)] leading-snug">
					Сколько выручки утекает между первым снимком и повторным визитом
				</h2>

				<div
					className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:gap-2"
					role="group"
					aria-label="Быстрый выбор формата клиники"
					data-testid="calc-clinic-presets"
				>
					{LOSS_CALCULATOR_PRESETS.map((preset) => {
						const isActive =
							chairsCount === preset.chairsCount &&
							avgCheckRubles === preset.avgCheckRubles &&
							primaryPatients === preset.primaryPatientsPerMonth;
						return (
							<button
								key={preset.id}
								type="button"
								aria-pressed={isActive}
								data-preset={preset.id}
								onClick={() => {
									setChairsCount(preset.chairsCount);
									setAvgCheckRubles(preset.avgCheckRubles);
									setPrimaryPatients(preset.primaryPatientsPerMonth);
								}}
								className={`inline-flex flex-col sm:flex-row items-center justify-center sm:gap-1 min-h-[44px] md:min-h-[34px] px-2 sm:px-3 py-1.5 sm:py-0 rounded-lg text-xs font-medium border transition-colors cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
									isActive
										? "bg-[var(--primary-surface)] border-[var(--primary)] text-[var(--accent-text)] font-semibold"
										: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-2)] hover:text-[var(--ink)] hover:border-[var(--line-strong)]"
								}`}
							>
								<span>{preset.title}</span>
								<span className="hidden sm:inline" aria-hidden="true">·</span>
								<span className="text-[11px] sm:text-xs opacity-85 sm:opacity-100">{preset.chairsTag}</span>
							</button>
						);
					})}
				</div>

				<div className="flex flex-col gap-4">
					<label className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between text-sm">
							<span className="font-medium text-[var(--ink-2)]">Количество кресел в клинике</span>
							<span className="dente-money font-bold text-[var(--ink)]" data-testid="calc-chairs-value">
								{chairsCount}
							</span>
						</div>
						<input
							type="range"
							min={1}
							max={15}
							step={1}
							value={chairsCount}
							onChange={(e) => setChairsCount(Number(e.target.value))}
							aria-label="Количество кресел в клинике"
							className="w-full accent-[#0d9488] cursor-pointer h-11 md:h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>1 кресло (соло)</span>
							<span>15 кресел</span>
						</div>
					</label>

					<label className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between text-sm">
							<span className="font-medium text-[var(--ink-2)]">Средний чек лечения</span>
							<span className="dente-money font-bold text-[var(--ink)]" data-testid="calc-check-value">
								{formatWebsiteRubles(result.avgCheckKopecks)}
							</span>
						</div>
						<input
							type="range"
							min={3000}
							max={50000}
							step={500}
							value={avgCheckRubles}
							onChange={(e) => setAvgCheckRubles(Number(e.target.value))}
							aria-label="Средний чек лечения"
							className="w-full accent-[#0d9488] cursor-pointer h-11 md:h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>3 000 ₽</span>
							<span>50 000 ₽</span>
						</div>
					</label>

					<label className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between text-sm">
							<span className="font-medium text-[var(--ink-2)]">Первичных пациентов в месяц</span>
							<span className="dente-money font-bold text-[var(--ink)]" data-testid="calc-patients-value">
								{primaryPatients}
							</span>
						</div>
						<input
							type="range"
							min={10}
							max={180}
							step={5}
							value={primaryPatients}
							onChange={(e) => setPrimaryPatients(Number(e.target.value))}
							aria-label="Первичных пациентов в месяц"
							className="w-full accent-[#0d9488] cursor-pointer h-11 md:h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>10 пациентов</span>
							<span>180 пациентов</span>
						</div>
					</label>
				</div>
			</div>

			<div className="lg:col-span-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 flex flex-col gap-4">
				<div>
					<div className="text-xs font-medium text-[var(--ink-muted)]">
						Расчётная упущенная выручка в месяц
					</div>
					<div
						className="dente-money text-2xl sm:text-3xl font-bold text-[var(--ink)] mt-1"
						data-testid="calc-monthly-leak"
					>
						{formatWebsiteRubles(result.totalMonthlyLeakKopecks)}
					</div>
				</div>

				<div className="space-y-2.5 text-sm border-y border-[var(--line)] py-3.5">
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-2)]">Недозакрытые планы после КТ</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.stalledPlansLossKopecks)}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-2)]">Пустые окна и неявки</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.emptySlotsLossKopecks)}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-2)]">Потерянные повторные осмотры</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.missedRecallsLossKopecks)}
						</span>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div className="rounded-xl bg-[var(--paper)] border border-[var(--line)] p-3">
						<div className="text-xs text-[var(--ink-muted)]">Потенциал возврата за год</div>
						<div className="dente-money text-lg font-bold text-[var(--accent-text)] mt-0.5">
							{formatWebsiteRubles(result.annualRecoverableKopecks)}
						</div>
					</div>
					<div className="rounded-xl bg-[var(--paper)] border border-[var(--line)] p-3">
						<div className="text-xs text-[var(--ink-muted)]">Экономия на модулях в год</div>
						<div className="dente-money text-lg font-bold text-[var(--ink)] mt-0.5">
							{formatWebsiteRubles(result.annualTcoSavingsVsCompetitorKopecks)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
					<TrendingUp className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
					<span>
						Для {formatChairsGenitive(result.chairsCount)} подходит тариф «{result.recommendedTariffName}» —{" "}
						<strong className="dente-money text-[var(--ink)]">
							{formatWebsiteRubles(result.recommendedTariffMonthlyKopecks)}/мес
						</strong>{" "}
						при оплате за год; окупается уже первым возвращённым планом.
					</span>
				</div>

				<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
					<a
						href={buildLiveDemoUrl({ role: "owner", scale: result.chairsCount <= 3 ? "solo" : "clinic", preset: "implant" })}
						className="dente-btn-secondary"
					>
						<span>Проверить в живом демо</span>
						<ArrowRight className="w-4 h-4" />
					</a>
					<a
						href={tariffBridgeHref}
						className="dente-btn-secondary"
						data-testid="calc-tariffs-bridge"
					>
						<span>{tariffBridgeLabel}</span>
						<ArrowRight className="w-4 h-4" />
					</a>
				</div>
			</div>

			<div className="lg:col-span-12 flex flex-col gap-3">
				<LossFlowSankeySvg
					stalledPlansLossKopecks={result.stalledPlansLossKopecks}
					emptySlotsLossKopecks={result.emptySlotsLossKopecks}
					missedRecallsLossKopecks={result.missedRecallsLossKopecks}
				/>

				<details
					className="rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden group"
					data-testid="calc-methodology-details"
				>
					<summary className="px-4 py-3 min-h-[44px] flex items-center justify-between gap-3 cursor-pointer list-none text-xs sm:text-sm font-semibold text-[var(--ink)] hover:bg-[var(--paper-soft-hover)] transition-colors">
						<span>Как мы считаем? Все допущения открыты</span>
						<span
							className="text-[var(--accent-text)] text-lg font-normal leading-none shrink-0 transition-transform duration-150 group-open:rotate-45"
							aria-hidden="true"
						>
							+
						</span>
					</summary>
					<div className="px-4 pb-4 pt-1 border-t border-[var(--line)] text-xs text-[var(--ink-2)] space-y-2.5 leading-relaxed">
						<p>
							Калькулятор считает точно до копейки по четырём открытым коэффициентам — без скрытых поправок. Подставьте свои цифры выше и проверьте каждую строку на обычном калькуляторе:
						</p>
						<ul className="space-y-1.5">
							<li>
								<strong className="text-[var(--ink)]">1. Недозакрытые планы:</strong>{" "}
								<span className="dente-money">
									{result.primaryPatientsPerMonth} первичных × {formatWebsiteRubles(result.avgCheckKopecks)} ×{" "}
									{(LOSS_CALCULATOR_ASSUMPTIONS.complexPlanMultiplierPct / 100).toFixed(1)} ×{" "}
									{LOSS_CALCULATOR_ASSUMPTIONS.stalledPlansSharePct}% ={" "}
									{formatWebsiteRubles(result.stalledPlansLossKopecks)}
								</span>{" "}
								(доля первичных планов, которые зависают без трёх вариантов сметы и напоминаний).
							</li>
							<li>
								<strong className="text-[var(--ink)]">2. Пустые окна и неявки:</strong>{" "}
								<span className="dente-money">
									{formatChairsNominative(result.chairsCount)} × {LOSS_CALCULATOR_ASSUMPTIONS.emptySlotsPerChairPerMonth} окна/мес ×{" "}
									{LOSS_CALCULATOR_ASSUMPTIONS.emptySlotCheckSharePct}% чека ={" "}
									{formatWebsiteRubles(result.emptySlotsLossKopecks)}
								</span>{" "}
								(поздние отмены без листа ожидания).
							</li>
							<li>
								<strong className="text-[var(--ink)]">3. Потерянные повторные осмотры:</strong>{" "}
								<span className="dente-money">
									{formatChairsNominative(result.chairsCount)} × {(LOSS_CALCULATOR_ASSUMPTIONS.missedRecallVisitsPerChairPct / 100).toFixed(1)} визита/мес ×{" "}
									{LOSS_CALCULATOR_ASSUMPTIONS.missedRecallCheckSharePct}% чека ={" "}
									{formatWebsiteRubles(result.missedRecallsLossKopecks)}
								</span>{" "}
								(полугодовая профгигиена и контрольные осмотры).
							</li>
							<li>
								<strong className="text-[var(--ink)]">4. Консервативный возврат:</strong>{" "}
								берём{" "}
								<span className="dente-money font-semibold text-[var(--accent-text)]">
									{LOSS_CALCULATOR_ASSUMPTIONS.conservativeRecoverySharePct}%
								</span>{" "}
								от суммы потерь ({formatWebsiteRubles(sankeySummary.recoveredMonthlyKopecks)}/мес,{" "}
								{formatWebsiteRubles(result.annualRecoverableKopecks)}/год). Оставшиеся{" "}
								<span className="dente-money">{LOSS_CALCULATOR_ASSUMPTIONS.growthReserveSharePct}%</span>{" "}
								({formatWebsiteRubles(sankeySummary.reserveMonthlyKopecks)}/мес) показаны как резерв роста клиники.
							</li>
						</ul>
					</div>
				</details>
			</div>
		</div>
	);
};

export default LossCalculatorIsland;
