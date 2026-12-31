/**
 * @dental/web/components/hygiene/HygienePediatricAndPmaTabs.tsx
 *
 * Секции расчета:
 * 1. Детского индекса Федорова-Володкиной (6 нижних фронтальных 43..33)
 * 2. Индекса гингивита РМА Парма (16, 11, 26, 36, 31, 46)
 * Сенсорная эргономика: кнопки адаптируются под тач >=44px на мобильных.
 */

import React from "react";
import { DenteButton } from "../ui/DenteButton";

export const FEDOROV_TEETH = [43, 42, 41, 31, 32, 33] as const;
export const PMA_INDEX_TEETH = [16, 11, 26, 36, 31, 46] as const;

export interface HygieneFedorovTabProps {
	readonly fedorovScores: Readonly<Record<number, number>>;
	readonly fedorovResult: {
		readonly score: number | null;
		readonly ratingText: string;
	};
	readonly onSetIdealFedorov: () => void;
	readonly onUpdateTooth: (toothNumber: number, score: number) => void;
}

export const HygieneFedorovTab: React.FC<HygieneFedorovTabProps> = ({
	fedorovScores,
	fedorovResult,
	onSetIdealFedorov,
	onUpdateTooth,
}) => {
	return (
		<div className="space-y-3 p-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">
						{fedorovResult.score !== null
							? `Kср = ${fedorovResult.score.toFixed(1)} балла`
							: "Kср: не измерено"}
					</span>
					<span
						className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${
							fedorovResult.score !== null
								? "border-[var(--primary)]/30 bg-[var(--teal-soft)] text-[var(--primary-text)]"
								: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-muted)]"
						}`}
					>
						{fedorovResult.ratingText}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="hygiene-btn-ideal-fedorov"
					onClick={onSetIdealFedorov}
					className="max-md:min-h-[44px] h-auto px-2.5 py-1 text-xs font-semibold rounded-lg border-[var(--ok-fg)]/30! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
				>
					✓ Окрашивания нет (1.0)
				</DenteButton>
			</div>

			<p className="text-xs text-[var(--ink-muted)]">
				Окрашивание вестибулярных поверхностей 6 нижних фронтальных зубов (43..33) раствором Шиллера-Писарева.
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
				{FEDOROV_TEETH.map((t) => {
					const current = fedorovScores[t];
					return (
						<div
							key={t}
							className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-center flex flex-col gap-2"
						>
							<div className="text-xs font-bold text-[var(--ink)]">Зуб {t} (губная)</div>
							<div className="grid grid-cols-5 gap-1 sm:gap-0.5">
								{[1, 2, 3, 4, 5].map((val) => (
									<DenteButton
										key={val}
										type="button"
										variant={current === val ? "primary" : "secondary"}
										size="sm"
										onClick={() => onUpdateTooth(t, val)}
										aria-pressed={current === val}
										className={`h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-0 text-xs md:text-[10px] font-bold rounded ${
											current === val ? "shadow-xs" : "hover:bg-[var(--paper-soft)]"
										}`}
										title={`${val} балл: ${val === 1 ? "нет" : val === 2 ? "1/4" : val === 3 ? "1/2" : val === 4 ? "3/4" : "вся"}`}
										aria-label={`Зуб ${t} балл ${val}`}
									>
										{val}
									</DenteButton>
								))}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
};

HygieneFedorovTab.displayName = "HygieneFedorovTab";

export interface HygienePmaTabProps {
	readonly pmaScores: Readonly<Record<number, number>>;
	readonly pmaResult: {
		readonly pmaPercent: number | null;
		readonly isHealthy: boolean;
		readonly ratingText: string;
	};
	readonly onSetIdealPma: () => void;
	readonly onUpdateTooth: (toothNumber: number, score: number) => void;
}

export const HygienePmaTab: React.FC<HygienePmaTabProps> = ({
	pmaScores,
	pmaResult,
	onSetIdealPma,
	onUpdateTooth,
}) => {
	return (
		<div className="space-y-3 p-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">
						{pmaResult.pmaPercent !== null ? `PMA = ${pmaResult.pmaPercent}%` : "PMA: не измерено"}
					</span>
					<span
						className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${
							pmaResult.pmaPercent === null
								? "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-muted)]"
								: pmaResult.isHealthy
									? "border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] text-[var(--ok-fg)]"
									: "border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--bad-fg)]"
						}`}
					>
						{pmaResult.ratingText}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="hygiene-btn-ideal-pma"
					onClick={onSetIdealPma}
					className="max-md:min-h-[44px] h-auto px-2.5 py-1 text-xs font-semibold rounded-lg border-[var(--ok-fg)]/30! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
				>
					✓ Десна здорова (0%)
				</DenteButton>
			</div>

			<p className="text-xs text-[var(--ink-muted)]">
				0 — воспаления нет, 1 — воспален десневой сосочек (P), 2 — край десны (M), 3 — альвеолярная десна (A).
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
				{PMA_INDEX_TEETH.map((t) => {
					const current = pmaScores[t];
					return (
						<div
							key={t}
							className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-center flex flex-col gap-2"
						>
							<div className="text-xs font-bold text-[var(--ink)]">Зуб {t}</div>
							<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
								{[0, 1, 2, 3].map((val) => (
									<DenteButton
										key={val}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => onUpdateTooth(t, val)}
										aria-pressed={current === val}
										className={`h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-0 text-xs md:text-[10px] font-bold rounded ${
											current === val
												? "bg-[var(--bad-bg)]! hover:bg-[var(--bad-bg)]! text-[var(--bad-fg)]! border-[var(--bad-fg)]/70! ring-1 ring-[var(--bad-fg)]/35 shadow-2xs"
												: "hover:bg-[var(--paper-soft)]"
										}`}
										aria-label={`Зуб ${t} воспаление ${val}`}
									>
										{val}
									</DenteButton>
								))}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
};

HygienePmaTab.displayName = "HygienePmaTab";
