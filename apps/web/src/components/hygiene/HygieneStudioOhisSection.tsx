/**
 * @dental/web/components/hygiene/HygieneStudioOhisSection.tsx
 *
 * Секция канонического 6-зубного калькулятора OHI-S и быстрых пресетов для Студии гигиены.
 * Мандаты: 8b (<=300 строк), 8ze (Apple HIG, тач >=44x44px).
 */

import React, { useState } from "react";
import { DenteButton } from "../ui/DenteButton";
import {
	OHI_S_PRESETS,
	CANONICAL_OHI_S_TEETH,
	createIdealOhiSTeethScores,
	type HygieneOhiSDisplayState,
} from "./hygieneCatalogData";

export interface HygieneStudioOhisSectionProps {
	readonly ohisTeeth: Record<number, { debris?: number | undefined; calculus?: number | undefined }>;
	readonly setOhisTeeth: React.Dispatch<React.SetStateAction<Record<number, { debris?: number | undefined; calculus?: number | undefined }>>>;
	readonly selectedOhiS: HygieneOhiSDisplayState;
}

export const HygieneStudioOhisSection: React.FC<HygieneStudioOhisSectionProps> = ({
	ohisTeeth,
	setOhisTeeth,
	selectedOhiS,
}) => {
	const [mobileActiveTooth, setMobileActiveTooth] = useState<number>(CANONICAL_OHI_S_TEETH[0]?.toothNumber ?? 16);

	return (
		<div className="space-y-1 sm:space-y-2 p-1.5 sm:p-2.5 bg-[var(--paper)] border border-[var(--line)] rounded-xl">
			<div className="flex items-center justify-between flex-wrap gap-1.5">
				<div className="flex items-center flex-wrap gap-1.5">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Индекс OHI-S
					</span>
					<span className={`text-xs px-2 py-0.5 rounded-full border font-bold ${selectedOhiS.badgeClass}`}>
						{selectedOhiS.ratingText}
					</span>
					{selectedOhiS.debris !== null && selectedOhiS.calculus !== null && (
						<span className="text-xs text-[var(--ink-muted)]">
							(DI: {selectedOhiS.debris.toFixed(1)}, CI: {selectedOhiS.calculus.toFixed(1)})
						</span>
					)}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="hygiene-btn-ideal-ohis-studio"
					onClick={() => setOhisTeeth(createIdealOhiSTeethScores())}
					className="max-md:min-h-[44px] px-2.5 py-1 text-xs font-bold rounded-lg border-[var(--ok-fg)]/35! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
				>
					✓ Норма (0.0)
				</DenteButton>
			</div>

			{/* Мобильный переключатель индексных зубов */}
			<div className="grid grid-cols-6 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] sm:hidden" role="radiogroup" aria-label="Индексные зубы OHI-S">
				{CANONICAL_OHI_S_TEETH.map((t) => {
					const cur = ohisTeeth[t.toothNumber];
					const isSelected = mobileActiveTooth === t.toothNumber;
					const displayDebris = cur?.debris !== undefined ? String(cur.debris) : "—";
					const displayCalculus = cur?.calculus !== undefined ? String(cur.calculus) : "—";
					return (
						<DenteButton
							key={t.toothNumber}
							type="button"
							variant="ghost"
							size="sm"
							role="radio"
							aria-checked={isSelected}
							onClick={() => setMobileActiveTooth(t.toothNumber)}
							className={`min-h-[44px] h-auto px-1 py-1 rounded-lg text-xs font-semibold justify-center [&>span]:w-full [&>span]:flex [&>span]:flex-col [&>span]:items-center [&>span]:leading-tight [&>span]:overflow-visible ${
								isSelected
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
									: "text-[var(--ink-muted)]"
							}`}
						>
							<span className="font-mono text-[11px]">{t.toothNumber}</span>
							<span className="text-[11px] text-[var(--primary-text)] leading-tight">{displayDebris}/{displayCalculus}</span>
						</DenteButton>
					);
				})}
			</div>

			{/* Сетка 6 индексных зубов: компактно на мобильном через селектор, 3 на sm, 6 на lg */}
			<div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2">
				{CANONICAL_OHI_S_TEETH.map((t) => {
					const current = ohisTeeth[t.toothNumber];
					const isMobileActive = mobileActiveTooth === t.toothNumber;
					return (
						<div
							key={t.toothNumber}
							className={`p-1.5 sm:p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-center flex-col gap-1 sm:gap-1.5 ${isMobileActive ? "flex" : "hidden sm:flex"}`}
						>
							<div className="text-xs font-bold text-[var(--ink)]">{t.surfaceLabelRu}</div>

							<div className="flex flex-col gap-1 text-left sm:text-center">
								<div className="text-[11px] text-[var(--ink-muted)] font-medium">
									Налет DI (0..3):
								</div>
								<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
									{[0, 1, 2, 3].map((val) => (
										<DenteButton
											key={`d-${val}`}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setOhisTeeth((p) => {
												const prevEntry = p[t.toothNumber] ?? {};
												return { ...p, [t.toothNumber]: { ...prevEntry, debris: val } };
											})}
											aria-pressed={current?.debris === val}
											className={`h-auto! min-h-[44px] md:h-7! md:min-h-[28px] min-w-[28px] px-0 text-xs md:text-[11px] font-bold rounded ${
												current?.debris === val ? "bg-[var(--primary-strong)] hover:bg-[var(--primary-strong)] text-[var(--primary-fg)] border-[var(--primary-strong)]" : "hover:bg-[var(--paper-soft)]"
											}`}
											aria-label={`${t.surfaceLabelRu} налет ${val}`}
										>
											{val}
										</DenteButton>
									))}
								</div>
							</div>

							<div className="flex flex-col gap-1 text-left sm:text-center">
								<div className="text-[11px] text-[var(--ink-muted)] font-medium">
									Камень CI (0..3):
								</div>
								<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
									{[0, 1, 2, 3].map((val) => (
										<DenteButton
											key={`c-${val}`}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setOhisTeeth((p) => {
												const prevEntry = p[t.toothNumber] ?? {};
												return { ...p, [t.toothNumber]: { ...prevEntry, calculus: val } };
											})}
											aria-pressed={current?.calculus === val}
											className={`h-auto! min-h-[44px] md:h-7! md:min-h-[28px] min-w-[28px] px-0 text-xs md:text-[11px] font-bold rounded ${
												current?.calculus === val ? "bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! ring-1 ring-[var(--warn-fg)]/35 shadow-2xs" : "hover:bg-[var(--paper-soft)]"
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

			{/* Быстрые пресеты для совместимости с автотестами */}
			<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1 sm:gap-1.5 pt-1 border-t border-[var(--line-subtle)] text-xs">
				{OHI_S_PRESETS.map((preset) => (
					<DenteButton
						key={preset.id}
						type="button"
						variant="secondary"
						size="sm"
						multiline
						data-testid={`hygiene-preset-${preset.id}`}
						onClick={() => {
							if (preset.id === "ideal") {
								setOhisTeeth(createIdealOhiSTeethScores());
							} else if (preset.id === "fair") {
								setOhisTeeth({ 16: { debris: 1, calculus: 0 }, 11: { debris: 1, calculus: 0 }, 26: { debris: 1, calculus: 0 }, 31: { debris: 1, calculus: 0 }, 36: { debris: 1, calculus: 0 }, 46: { debris: 0, calculus: 0 } });
							} else if (preset.id === "poor") {
								setOhisTeeth({ 16: { debris: 1, calculus: 1 }, 11: { debris: 1, calculus: 1 }, 26: { debris: 1, calculus: 1 }, 31: { debris: 1, calculus: 1 }, 36: { debris: 1, calculus: 0 }, 46: { debris: 1, calculus: 1 } });
							} else {
								setOhisTeeth({ 16: { debris: 2, calculus: 1 }, 11: { debris: 2, calculus: 1 }, 26: { debris: 2, calculus: 2 }, 31: { debris: 2, calculus: 1 }, 36: { debris: 1, calculus: 1 }, 46: { debris: 2, calculus: 2 } });
							}
						}}
						className="w-full sm:w-auto h-auto! min-h-[44px] md:min-h-[28px] px-2 py-1 rounded-md bg-[var(--paper-soft)] hover:bg-[var(--paper)] font-semibold text-xs md:text-[11px] shrink-0 text-center leading-tight"
					>
						<span className="hidden sm:inline">{preset.label}</span>
						<span className="sm:hidden">
							{preset.id === "poor"
								? "Удовл. (1.8)"
								: preset.id === "severe"
									? "Плохая (3.2)"
									: preset.label}
						</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};

HygieneStudioOhisSection.displayName = "HygieneStudioOhisSection";
