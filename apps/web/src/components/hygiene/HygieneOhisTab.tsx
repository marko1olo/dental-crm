/**
 * @dental/web/components/hygiene/HygieneOhisTab.tsx
 *
 * Секция расчета индекса гигиены Грина-Вермиллиона (OHI-S).
 * 6 канонических зубов (16, 11, 26, 31 вестибулярно; 36, 46 язычно).
 * Сенсорная эргономика: кнопки 0..3 адаптируются под тач >=44px на экранах <sm.
 */

import React from "react";
import { Check } from "lucide-react";
import { CANONICAL_OHI_S_TEETH } from "./hygieneCatalogData";
import { DenteButton } from "../ui/DenteButton";

export interface HygieneOhisTabProps {
	readonly ohisTeeth: Readonly<Record<number, { debris?: number | undefined; calculus?: number | undefined }>>;
	readonly ohisResult: {
		readonly score: number | null;
		readonly label: string;
		readonly debris: number | null;
		readonly calculus: number | null;
		readonly badgeClass: string;
	};
	readonly onSetIdealOhis: () => void;
	readonly onUpdateTooth: (toothNumber: number, field: "debris" | "calculus", value: number) => void;
}

export const HygieneOhisTab: React.FC<HygieneOhisTabProps> = ({
	ohisTeeth,
	ohisResult,
	onSetIdealOhis,
	onUpdateTooth,
}) => {
	return (
		<div className="space-y-3 p-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">
						{ohisResult.score !== null ? `OHI-S = ${ohisResult.score.toFixed(1)}` : "OHI-S: не измерено"}
					</span>
					<span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${ohisResult.badgeClass}`}>
						{ohisResult.label}
					</span>
					{ohisResult.debris !== null && ohisResult.calculus !== null && (
						<span className="text-[11px] text-[var(--ink-muted)]">
							(DI: {ohisResult.debris.toFixed(1)}, CI: {ohisResult.calculus.toFixed(1)})
						</span>
					)}
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="hygiene-btn-ideal-ohis"
					onClick={onSetIdealOhis}
					leftIcon={ohisResult.score === 0 ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
					className={`max-md:min-h-[44px] px-2.5 py-1 h-auto text-xs font-semibold rounded-lg ${
						ohisResult.score === 0
							? "border-[var(--ok-fg)]/35! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
							: ""
					}`}
				>
					{ohisResult.score === 0 ? "Норма (0,0)" : "Отметить норму"}
				</DenteButton>
			</div>

			{/* Сетка 6 индексных зубов: адаптив 1 колонка на экранах <sm, 3 на sm, 6 на lg */}
			<div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
				{CANONICAL_OHI_S_TEETH.map((t) => {
					const current = ohisTeeth[t.toothNumber];
					return (
						<div
							key={t.toothNumber}
							className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-center flex flex-col gap-2"
						>
							<div className="text-xs font-bold text-[var(--ink)]">{t.surfaceLabelRu}</div>

							<div className="flex flex-col gap-1 text-left sm:text-center">
								<div className="text-[11px] sm:text-[10px] text-[var(--ink-muted)] font-medium">
									Налет (DI 0..3):
								</div>
								<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
									{[0, 1, 2, 3].map((val) => (
										<DenteButton
											key={`d-${val}`}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onUpdateTooth(t.toothNumber, "debris", val)}
											aria-pressed={current?.debris === val}
											className={`h-auto! min-h-[44px] md:h-6! md:min-h-[24px] px-0 text-xs md:text-[10px] font-bold rounded ${
												current?.debris === val
													? "bg-[var(--primary-soft)]! hover:bg-[var(--primary-soft)]! text-[var(--primary-text)]! border-[var(--primary)]! ring-1 ring-[var(--primary)]/35 shadow-2xs"
													: "border-0 hover:bg-[var(--paper-soft)]"
											}`}
											aria-label={`${t.surfaceLabelRu} налет ${val}`}
										>
											{val}
										</DenteButton>
									))}
								</div>
							</div>

							<div className="flex flex-col gap-1 text-left sm:text-center">
								<div className="text-[11px] sm:text-[10px] text-[var(--ink-muted)] font-medium">
									Камень (CI 0..3):
								</div>
								<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
									{[0, 1, 2, 3].map((val) => (
										<DenteButton
											key={`c-${val}`}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onUpdateTooth(t.toothNumber, "calculus", val)}
											aria-pressed={current?.calculus === val}
											className={`h-auto! min-h-[44px] md:h-6! md:min-h-[24px] px-0 text-xs md:text-[10px] font-bold rounded ${
												current?.calculus === val
													? "bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! ring-1 ring-[var(--warn-fg)]/35 shadow-2xs"
													: "border-0 hover:bg-[var(--paper-soft)]"
											}`}
											aria-label={`${t.surfaceLabelRu} камень ${val}`}
										>
											{val}
										</DenteButton>
									))}
								</div>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
};

HygieneOhisTab.displayName = "HygieneOhisTab";
