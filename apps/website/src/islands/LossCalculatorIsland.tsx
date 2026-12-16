import React, { useMemo, useState } from "react";
import { ArrowRight, Calculator, TrendingUp } from "../components/Icons";
import {
	AVG_CHECK_RUBLES_MAX,
	AVG_CHECK_RUBLES_MIN,
	CHAIRS_COUNT_MAX,
	CHAIRS_COUNT_MIN,
	PRIMARY_PATIENTS_MAX,
	PRIMARY_PATIENTS_MIN,
	calculateClinicLoss,
} from "../data/lossCalculator";
import { formatWebsiteRubles } from "../lib/money";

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

	return (
		<div
			className="dente-card p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
			data-testid="loss-calculator-island"
		>
			<div className="lg:col-span-6 flex flex-col gap-5">
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--primary)]">
					<Calculator className="w-4 h-4 shrink-0" />
					<span>Калькулятор потерь и экономии клиники</span>
				</div>
				<h2 className="text-xl sm:text-2xl font-bold text-[var(--ink)] leading-snug">
					Сколько выручки утекает между первым снимком и повторным визитом
				</h2>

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
							className="w-full accent-[#0d9488] cursor-pointer h-6"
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
							min={AVG_CHECK_RUBLES_MIN}
							max={AVG_CHECK_RUBLES_MAX}
							step={500}
							value={avgCheckRubles}
							onChange={(e) => setAvgCheckRubles(Number(e.target.value))}
							aria-label="Средний чек лечения"
							className="w-full accent-[#0d9488] cursor-pointer h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>{formatWebsiteRubles(AVG_CHECK_RUBLES_MIN * 100)}</span>
							<span>{formatWebsiteRubles(AVG_CHECK_RUBLES_MAX * 100)}</span>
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
							className="w-full accent-[#0d9488] cursor-pointer h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>10 пациентов</span>
							<span>180 пациентов</span>
						</div>
					</label>
				</div>

				<p className="text-xs text-[var(--ink-muted)]">
					Расчётная оценка по типовым утечкам клиник: незакрытые планы после консультации, пустые окна после отмен и пропущенные полугодовые осмотры.
				</p>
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
						<span className="text-[var(--ink-2)]">Зависшие комплексные планы после КТ</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.stalledPlansLossKopecks)}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-2)]">Пустые окна без листа ожидания</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.emptySlotsLossKopecks)}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-2)]">Пропущенные профосмотры раз в 6 мес.</span>
						<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
							{formatWebsiteRubles(result.missedRecallsLossKopecks)}
						</span>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div className="rounded-xl bg-[var(--paper)] border border-[var(--line)] p-3">
						<div className="text-xs text-[var(--ink-muted)]">Потенциал возврата за год</div>
						<div className="dente-money text-lg font-bold text-[var(--primary)] mt-0.5">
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

				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
					<div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
						<TrendingUp className="w-4 h-4 text-[var(--primary)] shrink-0" />
						<span>
							Тариф «{result.recommendedTariffName}» ({formatWebsiteRubles(result.recommendedTariffMonthlyKopecks)}/мес) окупается уже первым возвращённым планом.
						</span>
					</div>
					<a href="/demo?role=owner" className="dente-btn-primary">
						<span>Проверить в живом демо</span>
						<ArrowRight className="w-4 h-4" />
					</a>
				</div>
			</div>
		</div>
	);
};

export default LossCalculatorIsland;
