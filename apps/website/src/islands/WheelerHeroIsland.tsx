import React, { useId, useMemo, useState } from "react";
import { Check, Sparkles } from "../components/Icons";
import { type Kopecks, formatWebsiteRubles, rublesToKopecks, sumKopecks, toExactKopecks } from "../lib/money";
import { IMPLANT_36_GEOMETRY, getWheelerToothPaths } from "./wheeler/wheelerGeometry";

export type HeroScenarioId = "norma" | "implant_36" | "three_tier";
export type TreatmentTier = "econom" | "optimum" | "premium";

export interface HeroEstimateRow {
	readonly toothNumber: number;
	readonly label: string;
	readonly economKopecks: Kopecks;
	readonly optimumKopecks: Kopecks;
	readonly premiumKopecks: Kopecks;
}

const UPPER_TEETH = [16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26] as const;
const LOWER_TEETH = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36] as const;

const TOOTH_CATALOG_PRICES: Readonly<Record<number, HeroEstimateRow>> = {
	36: {
		toothNumber: 36,
		label: "Имплантация и коронка на зуб 36",
		economKopecks: rublesToKopecks(48_500),
		optimumKopecks: rublesToKopecks(69_000),
		premiumKopecks: rublesToKopecks(96_000),
	},
	46: {
		toothNumber: 46,
		label: "Восстановление коронки зуба 46",
		economKopecks: rublesToKopecks(18_900),
		optimumKopecks: rublesToKopecks(32_000),
		premiumKopecks: rublesToKopecks(46_000),
	},
	24: {
		toothNumber: 24,
		label: "Лечение кариеса и реставрация 24",
		economKopecks: rublesToKopecks(6_800),
		optimumKopecks: rublesToKopecks(9_500),
		premiumKopecks: rublesToKopecks(13_200),
	},
	16: {
		toothNumber: 16,
		label: "Замена пломбы на вкладку 16",
		economKopecks: rublesToKopecks(9_200),
		optimumKopecks: rublesToKopecks(22_400),
		premiumKopecks: rublesToKopecks(31_500),
	},
};

function getToothPlanItem(toothNumber: number): HeroEstimateRow {
	const preset = TOOTH_CATALOG_PRICES[toothNumber];
	if (preset) return preset;
	return {
		toothNumber,
		label: `Эстетическая реставрация зуба ${toothNumber}`,
		economKopecks: rublesToKopecks(6_500),
		optimumKopecks: rublesToKopecks(9_800),
		premiumKopecks: rublesToKopecks(14_500),
	};
}

export function computeHeroPlanTotals(
	selectedTeeth: readonly number[],
	scenario: HeroScenarioId,
): {
	readonly rows: readonly HeroEstimateRow[];
	readonly economTotalKopecks: Kopecks;
	readonly optimumTotalKopecks: Kopecks;
	readonly premiumTotalKopecks: Kopecks;
} {
	if (scenario === "norma" && selectedTeeth.length === 0) {
		const zero = toExactKopecks(0);
		return {
			rows: [],
			economTotalKopecks: zero,
			optimumTotalKopecks: zero,
			premiumTotalKopecks: zero,
		};
	}

	const uniqueTeeth = Array.from(new Set(selectedTeeth));
	const rows = uniqueTeeth.map((num) => getToothPlanItem(num));
	return {
		rows,
		economTotalKopecks: sumKopecks(rows.map((r) => r.economKopecks)),
		optimumTotalKopecks: sumKopecks(rows.map((r) => r.optimumKopecks)),
		premiumTotalKopecks: sumKopecks(rows.map((r) => r.premiumKopecks)),
	};
}

export interface WheelerHeroIslandProps {
	readonly initialScenario?: HeroScenarioId | undefined;
}

export const WheelerHeroIsland: React.FC<WheelerHeroIslandProps> = ({
	initialScenario = "implant_36",
}) => {
	const rawUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const archUid = `wh-${rawUid}`;
	const sid = (name: string) => `${archUid}-${name}`;

	const [scenario, setScenario] = useState<HeroScenarioId>(initialScenario);
	const [activeTier, setActiveTier] = useState<TreatmentTier>("optimum");
	const [selectedTeeth, setSelectedTeeth] = useState<readonly number[]>(
		initialScenario === "norma" ? [] : initialScenario === "implant_36" ? [36] : [36, 24],
	);

	const handleSelectScenario = (next: HeroScenarioId) => {
		setScenario(next);
		if (next === "norma") {
			setSelectedTeeth([]);
		} else if (next === "implant_36") {
			setSelectedTeeth([36]);
		} else {
			setSelectedTeeth([36, 24]);
		}
	};

	const handleToothClick = (toothNumber: number) => {
		// Оба стора вычисляются из текущего состояния в обработчике —
		// апдейтеры остаются чистыми (контракт React StrictMode).
		const exists = selectedTeeth.includes(toothNumber);
		const nextTeeth = exists
			? selectedTeeth.filter((n) => n !== toothNumber)
			: [...selectedTeeth, toothNumber];
		setSelectedTeeth(nextTeeth);
		if (nextTeeth.length === 0) {
			setScenario("norma");
		} else if (scenario === "norma") {
			setScenario(toothNumber === 36 ? "implant_36" : "three_tier");
		}
	};

	const totals = useMemo(
		() => computeHeroPlanTotals(selectedTeeth, scenario),
		[selectedTeeth, scenario],
	);

	const activeTotalKopecks =
		activeTier === "econom"
			? totals.economTotalKopecks
			: activeTier === "optimum"
			? totals.optimumTotalKopecks
			: totals.premiumTotalKopecks;

	const renderTooth = (num: number) => {
		const isUpper = num < 30;
		const isFlipped = num >= 21 && num <= 38;
		const paths = getWheelerToothPaths(num);
		const isSelected = selectedTeeth.includes(num);
		const isImplant36 = num === 36 && (scenario !== "norma" || isSelected);
		const isCaries24 = num === 24 && (scenario === "three_tier" || isSelected);
		const isComposite16 = num === 16 && isSelected;

		const toothStateLabel = isImplant36
			? "Имплантат и коронка"
			: isCaries24
			? "Кариес эмали"
			: isSelected
			? "Отмечен в плане"
			: "Интактный";

		return (
			<button
				key={num}
				type="button"
				onClick={() => handleToothClick(num)}
				data-tooth={num}
				aria-pressed={isSelected}
				aria-label={`Зуб ${num}: ${toothStateLabel}`}
				className={`group relative flex flex-col items-center rounded-lg p-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488] ${
					isSelected
						? "bg-[var(--primary-surface)] ring-1 ring-[var(--primary)]"
						: "hover:bg-[var(--paper-soft)]"
				}`}
			>
				{isUpper && (
					<span className="text-[10px] leading-none font-semibold text-[var(--ink-muted)] mb-0.5 tabular-nums">
						{num}
					</span>
				)}
				<svg
					viewBox="0 0 100 170"
					className="w-[22px] h-[38px] sm:w-[30px] sm:h-[52px] md:w-[32px] md:h-[56px] overflow-visible"
					aria-hidden="true"
				>
					<g transform={isFlipped ? "translate(100, 0) scale(-1, 1)" : undefined}>
						{isImplant36 ? (
							<>
								<path
									d={IMPLANT_36_GEOMETRY.fixtureBody}
									fill={`url(#${sid("titanium")})`}
									stroke="#475569"
									strokeWidth="1"
								/>
								{IMPLANT_36_GEOMETRY.threads.map((t, idx) => (
									<path
										key={`${num}-thr-${idx}`}
										d={t}
										fill={`url(#${sid("titanium")})`}
										stroke="#334155"
										strokeWidth="0.7"
									/>
								))}
								<path
									d={IMPLANT_36_GEOMETRY.collar}
									fill={`url(#${sid("titanium")})`}
									stroke="#475569"
									strokeWidth="0.8"
								/>
								<path
									d={IMPLANT_36_GEOMETRY.crownShell}
									fill={`url(#${sid("zirconia")})`}
									stroke="#0d9488"
									strokeWidth="1.4"
								/>
								<path
									d={IMPLANT_36_GEOMETRY.milledFissure}
									fill="none"
									stroke="#64748b"
									strokeWidth="0.8"
									strokeLinecap="round"
								/>
							</>
						) : (
							<>
								<path
									d={paths.root}
									fill={`url(#${sid("dentin")})`}
									stroke="#a1886d"
									strokeWidth="1"
									strokeLinejoin="round"
								/>
								<path
									d={paths.crown}
									fill={
										isSelected
											? `url(#${sid("enamel-active")})`
											: `url(#${sid("enamel")})`
									}
									stroke={isSelected ? "#0d9488" : "#64748b"}
									strokeWidth={isSelected ? "1.6" : "1"}
									strokeLinejoin="round"
								/>
								<path
									d={paths.cej}
									fill="none"
									stroke="#947c61"
									strokeWidth="1"
								/>
								{paths.ridgeHighlight && (
									<path
										d={paths.ridgeHighlight}
										fill="none"
										stroke="#ffffff"
										strokeOpacity="0.65"
										strokeWidth="1"
										strokeLinecap="round"
									/>
								)}
								{paths.fissures.map((f, idx) => (
									<path
										key={`${num}-f-${idx}`}
										d={f}
										fill="none"
										stroke="#94a3b8"
										strokeOpacity="0.75"
										strokeWidth="0.8"
										strokeLinecap="round"
									/>
								))}
								{isCaries24 && (
									<path
										d={IMPLANT_36_GEOMETRY.cariesPath}
										fill={`url(#${sid("caries")})`}
										stroke="#9a3412"
										strokeWidth="0.9"
									/>
								)}
								{isComposite16 && (
									<path
										d={IMPLANT_36_GEOMETRY.compositeFilling}
										fill={`url(#${sid("zirconia")})`}
										stroke="#0d9488"
										strokeWidth="0.9"
									/>
								)}
							</>
						)}
					</g>
				</svg>
				{!isUpper && (
					<span className="text-[10px] leading-none font-semibold text-[var(--ink-muted)] mt-0.5 tabular-nums">
						{num}
					</span>
				)}
			</button>
		);
	};

	return (
		<div
			className="dente-card p-4 sm:p-5 flex flex-col gap-4 w-full"
			data-testid="wheeler-hero-island"
			data-arch-uid={archUid}
		>
			{/* Изолированные SVG-градиенты зубной панорамы */}
			<svg
				width="0"
				height="0"
				aria-hidden="true"
				focusable="false"
				style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}
			>
				<defs id={sid("defs")}>
					<linearGradient id={sid("enamel")} x1="0" y1="0" x2="1" y2="1">
						<stop offset="0%" stopColor="#ffffff" />
						<stop offset="55%" stopColor="#f1f5f9" />
						<stop offset="100%" stopColor="#dbeafe" />
					</linearGradient>
					<linearGradient id={sid("enamel-active")} x1="0" y1="0" x2="1" y2="1">
						<stop offset="0%" stopColor="#f0fdfa" />
						<stop offset="55%" stopColor="#ccfbf1" />
						<stop offset="100%" stopColor="#99f6e4" />
					</linearGradient>
					<linearGradient id={sid("dentin")} x1="0" y1="0" x2="1" y2="0.4">
						<stop offset="0%" stopColor="#faf6ef" />
						<stop offset="55%" stopColor="#e5d0b9" />
						<stop offset="100%" stopColor="#c5a47e" />
					</linearGradient>
					<linearGradient id={sid("titanium")} x1="0" y1="0" x2="1" y2="0">
						<stop offset="0%" stopColor="#64748b" />
						<stop offset="50%" stopColor="#e2e8f0" />
						<stop offset="100%" stopColor="#475569" />
					</linearGradient>
					<linearGradient id={sid("zirconia")} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor="#ffffff" />
						<stop offset="65%" stopColor="#fef9ee" />
						<stop offset="100%" stopColor="#e7d6be" />
					</linearGradient>
					<radialGradient id={sid("caries")} cx="50%" cy="50%" r="55%">
						<stop offset="0%" stopColor="#7c2d12" />
						<stop offset="65%" stopColor="#c2410c" />
						<stop offset="100%" stopColor="#f59e0b" stopOpacity="0.45" />
					</radialGradient>
				</defs>
			</svg>

			{/* Шапка интерактивного стенда */}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<div className="text-xs font-medium text-[var(--ink-muted)]">
						Живая зубная формула прямо на сайте
					</div>
					<h2 className="text-base font-semibold text-[var(--ink)]">
						Нажмите на любой зуб — особенно на 36
					</h2>
				</div>
				<span className="dente-badge">
					<Sparkles className="w-3.5 h-3.5" />
					<span>2.5D-анатомия</span>
				</span>
			</div>

			{/* 3 переключателя клинических сценариев */}
			<div className="dente-segmented w-full" role="group" aria-label="Сценарий зубной формулы">
				<button
					type="button"
					className="dente-segmented-btn flex-1 text-xs sm:text-sm"
					aria-pressed={scenario === "norma"}
					onClick={() => handleSelectScenario("norma")}
				>
					Физиологическая норма
				</button>
				<button
					type="button"
					className="dente-segmented-btn flex-1 text-xs sm:text-sm"
					aria-pressed={scenario === "implant_36"}
					onClick={() => handleSelectScenario("implant_36")}
				>
					Имплантат и коронка 36
				</button>
				<button
					type="button"
					className="dente-segmented-btn flex-1 text-xs sm:text-sm"
					aria-pressed={scenario === "three_tier"}
					onClick={() => handleSelectScenario("three_tier")}
				>
					Смета 3 варианта
				</button>
			</div>

			{/* Двухчелюстная панорама Wheeler 2.5D */}
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 sm:p-3 overflow-x-auto">
				<div className="min-w-[300px] flex flex-col items-center gap-1.5">
					<div className="flex items-end justify-center gap-0.5 sm:gap-1 w-full">
						{UPPER_TEETH.slice(0, 6).map(renderTooth)}
						<div className="w-px self-stretch bg-[var(--primary)]/40 mx-0.5 sm:mx-1.5" aria-hidden="true" />
						{UPPER_TEETH.slice(6).map(renderTooth)}
					</div>
					<div className="w-full flex items-center gap-2 px-1">
						<div className="flex-1 h-px bg-[var(--line-strong)]" />
						<span className="text-[11px] font-medium text-[var(--ink-muted)]">
							Линия смыкания
						</span>
						<div className="flex-1 h-px bg-[var(--line-strong)]" />
					</div>
					<div className="flex items-start justify-center gap-0.5 sm:gap-1 w-full">
						{LOWER_TEETH.slice(0, 6).map(renderTooth)}
						<div className="w-px self-stretch bg-[var(--primary)]/40 mx-0.5 sm:mx-1.5" aria-hidden="true" />
						{LOWER_TEETH.slice(6).map(renderTooth)}
					</div>
				</div>
			</div>

			{/* Живая 3-тарифная смета справа/снизу */}
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 flex flex-col gap-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="text-xs font-medium text-[var(--ink-muted)]">
						{totals.rows.length === 0
							? "Все зубы интактны — норма выставлена автоматически"
							: `Выбрано зубов в плане: ${totals.rows.length}`}
					</div>
					<div className="dente-segmented" role="group" aria-label="Вариант плана лечения">
						{(
							[
								{ id: "econom", label: "Эконом" },
								{ id: "optimum", label: "Оптимум" },
								{ id: "premium", label: "Премиум" },
							] as const
						).map((tier) => (
							<button
								key={tier.id}
								type="button"
								className="dente-segmented-btn md:!min-h-[30px] md:!py-1 !px-2.5 text-xs"
								aria-pressed={activeTier === tier.id}
								onClick={() => setActiveTier(tier.id)}
							>
								{tier.label}
							</button>
						))}
					</div>
				</div>

				{totals.rows.length === 0 ? (
					<div className="flex items-center justify-between gap-3 py-1">
						<div className="flex items-center gap-2 text-sm text-[var(--ink-2)]">
							<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />
							<span>Приём фиксируется за 30 секунд без прокликивания 32 зубов.</span>
						</div>
						<button
							type="button"
							className="dente-btn-secondary !h-8 !px-3 text-xs"
							onClick={() => handleSelectScenario("implant_36")}
						>
							Отметить 36
						</button>
					</div>
				) : (
					<div className="flex flex-col gap-2">
						<ul className="space-y-1.5 text-xs sm:text-sm">
							{totals.rows.slice(0, 3).map((row) => {
								const price =
									activeTier === "econom"
										? row.economKopecks
										: activeTier === "optimum"
										? row.optimumKopecks
										: row.premiumKopecks;
								return (
									<li key={row.toothNumber} className="flex items-center justify-between gap-2">
										<span className="text-[var(--ink-2)] truncate">{row.label}</span>
										<span className="dente-money font-semibold text-[var(--ink)] shrink-0">
											{formatWebsiteRubles(price)}
										</span>
									</li>
								);
							})}
						</ul>
						<div className="pt-2 border-t border-[var(--line)] flex items-center justify-between gap-2">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Итого по варианту «{activeTier === "econom" ? "Эконом" : activeTier === "optimum" ? "Оптимум" : "Премиум"}»
							</span>
							<span className="dente-money text-lg font-bold text-[var(--primary)]" data-testid="wheeler-total">
								{formatWebsiteRubles(activeTotalKopecks)}
							</span>
						</div>
					</div>
				)}
			</div>
		</div>
	);
};

export default WheelerHeroIsland;
