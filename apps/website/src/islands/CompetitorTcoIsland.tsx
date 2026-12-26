import React, { useMemo, useState } from "react";
import { ArrowRight, Calculator, Check } from "../components/Icons";
import {
	COMPETITOR_PRICING_DISCLAIMER,
	COMPETITOR_PRICING_SNAPSHOT_DATE,
	TCO_COMPETITOR_OPTIONS,
	type TcoCompetitorSlug,
	calculateCompetitorTco,
} from "../data/competitorPricingAtlas";
import { formatChairsGenitive } from "../data/lossCalculator";
import { formatWebsiteRubles } from "../lib/money";

export interface CompetitorTcoIslandProps {
	readonly initialVendor?: TcoCompetitorSlug | undefined;
	readonly initialChairs?: number | undefined;
	readonly initialHorizonYears?: 1 | 3 | undefined;
	readonly hideSelfVsLinkFor?: TcoCompetitorSlug | undefined;
}

export const CompetitorTcoIsland: React.FC<CompetitorTcoIslandProps> = ({
	initialVendor = "dentalpro",
	initialChairs = 3,
	initialHorizonYears = 3,
	hideSelfVsLinkFor,
}) => {
	const [vendor, setVendor] = useState<TcoCompetitorSlug>(initialVendor);
	const [chairsCount, setChairsCount] = useState<number>(initialChairs);
	const [horizonYears, setHorizonYears] = useState<1 | 3>(initialHorizonYears);
	const [includeImaging, setIncludeImaging] = useState<boolean>(true);
	const [includePatientApp, setIncludePatientApp] = useState<boolean>(true);
	const [includeVoiceAi, setIncludeVoiceAi] = useState<boolean>(false);

	const tco = useMemo(
		() =>
			calculateCompetitorTco({
				vendor,
				chairsCount,
				horizonYears,
				includeImaging,
				includePatientApp,
				includeVoiceAi,
			}),
		[vendor, chairsCount, horizonYears, includeImaging, includePatientApp, includeVoiceAi],
	);

	const horizonLabel = horizonYears === 1 ? "за 1 год" : "за 3 года";

	return (
		<div
			className="dente-card p-5 sm:p-7 flex flex-col gap-6"
			data-testid="competitor-tco-island"
		>
			<div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
				<div className="space-y-1.5 max-w-2xl">
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
						<Calculator className="w-4 h-4 shrink-0" />
						<span>Сравнение стоимости владения · снимок прайсов: {COMPETITOR_PRICING_SNAPSHOT_DATE}</span>
					</div>
					<h3 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
						Сколько клиника тратит на программу и модули за 1 и 3 года
					</h3>
				</div>

				<div className="dente-segmented w-full sm:w-auto" role="group" aria-label="Горизонт расчёта">
					{([1, 3] as const).map((yr) => (
						<button
							key={yr}
							type="button"
							aria-pressed={horizonYears === yr}
							data-tco-horizon={yr}
							onClick={() => setHorizonYears(yr)}
							className="dente-segmented-btn flex-1 sm:flex-none text-xs"
						>
							{yr === 1 ? "1 год" : "3 года"}
						</button>
					))}
				</div>
			</div>

			<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
				{/* Левая часть: выбор программы, кресел и опций */}
				<div className="lg:col-span-6 flex flex-col gap-5">
					<div className="flex flex-col gap-2">
						<span className="text-sm font-medium text-[var(--ink-2)]">С чем сравниваете</span>
						<div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="group" aria-label="Выбор текущей системы">
							{TCO_COMPETITOR_OPTIONS.map((opt) => {
								const active = vendor === opt.slug;
								return (
									<button
										key={opt.slug}
										type="button"
										aria-pressed={active}
										data-tco-vendor={opt.slug}
										onClick={() => setVendor(opt.slug)}
										className={`min-h-[44px] md:min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-medium text-left transition-colors cursor-pointer ${
											active
												? "bg-[var(--primary-surface)] border-[var(--primary)] text-[var(--accent-text)] font-semibold"
												: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-2)] hover:text-[var(--ink)]"
										}`}
									>
										{opt.label}
									</button>
								);
							})}
						</div>
					</div>

					<label className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between text-sm">
							<span className="font-medium text-[var(--ink-2)]">Кресел в клинике</span>
							<span className="dente-money font-bold text-[var(--ink)]" data-testid="tco-chairs-value">
								{tco.chairsCount}
							</span>
						</div>
						<input
							type="range"
							min={1}
							max={15}
							step={1}
							value={chairsCount}
							onChange={(e) => setChairsCount(Number(e.target.value))}
							aria-label="Количество кресел для сравнения стоимости"
							className="w-full accent-[#0d9488] cursor-pointer h-11 md:h-6"
						/>
						<div className="flex justify-between text-xs text-[var(--ink-muted)]">
							<span>1 кресло (соло)</span>
							<span>15 кресел</span>
						</div>
					</label>

					<fieldset className="flex flex-col gap-1.5 border-0 p-0 m-0">
						<legend className="text-sm font-medium text-[var(--ink-2)] mb-1">
							Отметьте платные модули, которые вы докупаете у конкурента (в DENTE они уже входят в базу за 0 ₽):
						</legend>

						<label className="flex items-center gap-2.5 cursor-pointer select-none min-h-[44px] md:min-h-[34px] text-sm text-[var(--ink)]">
							<input
								type="checkbox"
								checked={includeImaging}
								onChange={(e) => setIncludeImaging(e.target.checked)}
								className="w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
							/>
							<span>3D КЛКТ / анализ снимков и автоподхват папок</span>
						</label>

						<label className="flex items-center gap-2.5 cursor-pointer select-none min-h-[44px] md:min-h-[34px] text-sm text-[var(--ink)]">
							<input
								type="checkbox"
								checked={includePatientApp}
								onChange={(e) => setIncludePatientApp(e.target.checked)}
								className="w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
							/>
							<span>Мобильное приложение под брендом клиники</span>
						</label>

						<label className="flex items-center gap-2.5 cursor-pointer select-none min-h-[44px] md:min-h-[34px] text-sm text-[var(--ink)]">
							<input
								type="checkbox"
								checked={includeVoiceAi}
								onChange={(e) => setIncludeVoiceAi(e.target.checked)}
								className="w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
							/>
							<span>Голосовой ввод карты и ассистент врача</span>
						</label>
					</fieldset>
				</div>

				{/* Правая часть: прозрачная разбивка */}
				<div className="lg:col-span-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 flex flex-col gap-4">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">
								{tco.vendorName} ({horizonLabel})
							</div>
							<div
								className="dente-money text-xl font-bold text-[var(--ink)]"
								data-testid="tco-competitor-total"
							>
								{formatWebsiteRubles(tco.competitorTotalKopecks)}
							</div>
							<div className="text-[11px] text-[var(--ink-muted)]">
								База {formatWebsiteRubles(tco.competitorBaseTotalKopecks)}
								{tco.competitorAddonsTotalKopecks > 0
									? ` + опции ${formatWebsiteRubles(tco.competitorAddonsTotalKopecks)}`
									: ""}
								{tco.competitorOnboardingKopecks > 0
									? ` + старт ${formatWebsiteRubles(tco.competitorOnboardingKopecks)}`
									: ""}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--primary-border)] bg-[var(--primary-surface)] p-3.5 space-y-1">
							<div className="text-xs font-semibold text-[var(--accent-text)]">
								DENTE «{tco.denteTariffName}» ({horizonLabel})
							</div>
							<div
								className="dente-money text-xl font-bold text-[var(--accent-text)]"
								data-testid="tco-dente-total"
							>
								{formatWebsiteRubles(tco.denteTotalKopecks)}
							</div>
							<div className="text-[11px] text-[var(--ink-2)]">
								Годовая оплата (−15%) · 0 ₽ за модули и внедрение
							</div>
						</div>
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 flex items-center justify-between gap-3">
						<div className="space-y-0.5">
							<div className="text-xs font-medium text-[var(--ink-muted)]">
								Ориентировочная разница {horizonLabel} для {formatChairsGenitive(tco.chairsCount)}
							</div>
							<div className="text-xs text-[var(--ink-2)]">
								{tco.savingsKopecks > 0
									? "Без учёта дополнительной скидки 20% за переезд с платной программы."
									: "Базовая стоимость сопоставима — главная разница в локальном офлайне и 3D КЛКТ."}
							</div>
						</div>
						<div
							className="dente-money text-xl sm:text-2xl font-bold text-[var(--accent-text)] shrink-0"
							data-testid="tco-savings-total"
						>
							{tco.savingsKopecks > 0 ? formatWebsiteRubles(tco.savingsKopecks) : "0 ₽"}
						</div>
					</div>

					<ul className="space-y-1.5 text-xs text-[var(--ink-2)]">
						<li className="flex items-start gap-2">
							<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
							<span>{tco.competitorCaveat}</span>
						</li>
					</ul>

					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
						{hideSelfVsLinkFor === tco.vendor ? (
							<a
								href="/tariffs"
								className="dente-btn-secondary flex-1 text-xs"
								data-testid="tco-tariffs-link"
							>
								<span>Посмотреть все тарифы</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						) : (
							<a
								href={`/vs-${tco.vendor}`}
								className="dente-btn-secondary flex-1 text-xs"
								data-testid="tco-vs-link"
							>
								<span>Полный разбор DENTE vs {tco.vendorName}</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						)}
						<a
							href={`/tariffs?chairs=${tco.chairsCount}#checkout`}
							className="dente-btn-secondary flex-1 text-xs"
						>
							<span>Рассчитать со скидкой 20%</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>
				</div>
			</div>

			<p className="text-xs text-[var(--ink-muted)] border-t border-[var(--line)] pt-3">
				{COMPETITOR_PRICING_DISCLAIMER}
			</p>
		</div>
	);
};

export default CompetitorTcoIsland;
