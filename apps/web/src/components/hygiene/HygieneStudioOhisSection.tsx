/**
 * @dental/web/components/hygiene/HygieneStudioOhisSection.tsx
 *
 * Секция канонического 6-зубного калькулятора OHI-S и быстрых пресетов для Студии гигиены.
 * Мандаты: 8b (<=300 строк), 8ze (Apple HIG, тач >=44x44px).
 */

import React, { useState } from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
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
	readonly defaultDetailedOpen?: boolean | undefined;
}

export const HygieneStudioOhisSection: React.FC<HygieneStudioOhisSectionProps> = ({
	ohisTeeth,
	setOhisTeeth,
	selectedOhiS,
	defaultDetailedOpen = false,
}) => {
	const [mobileActiveTooth, setMobileActiveTooth] = useState<number>(CANONICAL_OHI_S_TEETH[0]?.toothNumber ?? 16);
	const [isDetailedOpen, setIsDetailedOpen] = useState<boolean>(defaultDetailedOpen);
	const isUnmeasured = selectedOhiS.score === null;
	const isIdealMeasured = selectedOhiS.score === 0;
	const formattedRatingText = selectedOhiS.ratingText.replace(/\./g, ",");
	const formattedDebris = selectedOhiS.debris !== null ? selectedOhiS.debris.toFixed(1).replace(".", ",") : "";
	const formattedCalculus = selectedOhiS.calculus !== null ? selectedOhiS.calculus.toFixed(1).replace(".", ",") : "";

	return (
		<div className="space-y-2.5 p-2.5 sm:p-3 bg-[var(--paper-soft)] rounded-xl">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center flex-wrap gap-2">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Индекс OHI-S
					</span>
					<span
						data-testid="hygiene-ohis-status-badge"
						className={
							isUnmeasured
								? "text-xs font-medium text-[var(--ink-muted)]"
								: `text-xs px-2.5 py-0.5 rounded-full border font-semibold ${selectedOhiS.badgeClass}`
						}
					>
						{isUnmeasured ? "Не измерено" : formattedRatingText}
					</span>
					{selectedOhiS.debris !== null && selectedOhiS.calculus !== null && (
						<span className="text-xs text-[var(--ink-muted)]">
							(DI: {formattedDebris}, CI: {formattedCalculus})
						</span>
					)}
				</div>

				<div className="flex items-center gap-1.5 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="hygiene-btn-ideal-ohis-studio"
						onClick={() => setOhisTeeth(createIdealOhiSTeethScores())}
						leftIcon={isIdealMeasured ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
						className={`max-md:min-h-[44px] max-md:[&.dente-ui-btn]:px-3 max-md:[&.dente-ui-btn]:text-xs px-2.5 py-1 text-xs font-semibold rounded-lg ${
							isIdealMeasured
								? "border-[var(--ok-fg)]/35! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
								: ""
						}`}
					>
						{isIdealMeasured ? "Норма (0,0)" : "Отметить норму"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						aria-expanded={isDetailedOpen}
						data-testid="hygiene-toggle-tooth-matrix-btn"
						onClick={() => setIsDetailedOpen((prev) => !prev)}
						rightIcon={
							isDetailedOpen
								? <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								: <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						}
						className="max-md:min-h-[44px] max-md:[&.dente-ui-btn]:px-3 max-md:[&.dente-ui-btn]:text-xs px-2.5 py-1 text-xs font-medium rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)]"
					>
						{isDetailedOpen ? "Скрыть расчёт по зубам" : "Позубный расчёт"}
					</DenteButton>
				</div>
			</div>

			{/* Быстрый выбор уровня гигиены OHI-S (без дубля нормы — 0,1–1,2 / 1,3–3,0 / от 3,1) */}
			<div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 text-xs">
				{OHI_S_PRESETS.filter((preset) => preset.id !== "ideal").map((preset) => {
					const isPresetActive = selectedOhiS.score !== null && selectedOhiS.id === preset.id;
					const presetLabel =
						preset.id === "fair"
							? "Лёгкий"
							: preset.id === "poor"
								? "Средний"
								: "Выраженный";
					const presetHint =
						preset.id === "fair"
							? "Лёгкий налёт (хорошая гигиена): OHI-S 0,1–1,2"
							: preset.id === "poor"
								? "Средний налёт (удовлетворительная): OHI-S 1,3–3,0"
								: "Выраженные отложения (плохая): OHI-S от 3,1";
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							size="sm"
							data-testid={`hygiene-preset-${preset.id}`}
							title={presetHint}
							aria-label={presetHint}
							aria-pressed={isPresetActive}
							onClick={() => {
								if (preset.id === "fair") {
									setOhisTeeth({ 16: { debris: 1, calculus: 0 }, 11: { debris: 1, calculus: 0 }, 26: { debris: 1, calculus: 0 }, 31: { debris: 1, calculus: 0 }, 36: { debris: 1, calculus: 0 }, 46: { debris: 0, calculus: 0 } });
								} else if (preset.id === "poor") {
									setOhisTeeth({ 16: { debris: 1, calculus: 1 }, 11: { debris: 1, calculus: 1 }, 26: { debris: 1, calculus: 1 }, 31: { debris: 1, calculus: 1 }, 36: { debris: 1, calculus: 0 }, 46: { debris: 1, calculus: 1 } });
								} else {
									setOhisTeeth({ 16: { debris: 2, calculus: 1 }, 11: { debris: 2, calculus: 1 }, 26: { debris: 2, calculus: 2 }, 31: { debris: 2, calculus: 1 }, 36: { debris: 1, calculus: 1 }, 46: { debris: 2, calculus: 2 } });
								}
							}}
							className={`w-full sm:w-auto min-w-0 h-11 min-h-[44px] md:h-8 md:min-h-[32px] max-md:[&.dente-ui-btn]:px-1.5 max-md:[&.dente-ui-btn]:text-xs max-md:[&.dente-ui-btn]:min-w-0 px-2.5 rounded-lg font-medium text-xs shrink-0 whitespace-nowrap justify-center ${
								isPresetActive
									? "border-[var(--primary)] bg-[var(--paper)] text-[var(--ink)] font-semibold"
									: "bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)]"
							}`}
						>
							{presetLabel}
						</DenteButton>
					);
				})}
			</div>

			{isDetailedOpen && (
				<div className="space-y-2 pt-2 border-t border-[var(--line-subtle)]" data-testid="hygiene-ohis-tooth-matrix">
					{/* Мобильный переключатель индексных зубов */}
					<div className="grid grid-cols-6 gap-1 p-1 rounded-xl bg-[var(--paper)] sm:hidden" role="radiogroup" aria-label="Индексные зубы OHI-S">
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
									multiline
									role="radio"
									aria-checked={isSelected}
									onClick={() => setMobileActiveTooth(t.toothNumber)}
									className={`min-h-[44px] h-auto px-1 py-1 rounded-lg text-xs font-semibold justify-center [&>span]:w-full [&>span]:flex [&>span]:flex-col [&>span]:items-center [&>span]:leading-tight [&>span]:overflow-visible ${
										isSelected
											? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs"
											: "text-[var(--ink-muted)]"
									}`}
								>
									<span className="font-mono text-[11px]">{t.toothNumber}</span>
									<span className="text-[11px] text-[var(--primary-text)] leading-tight">{displayDebris}/{displayCalculus}</span>
								</DenteButton>
							);
						})}
					</div>

					{/* Сетка 6 индексных зубов без лишней вложенности рамок */}
					<div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2">
						{CANONICAL_OHI_S_TEETH.map((t) => {
							const current = ohisTeeth[t.toothNumber];
							const isMobileActive = mobileActiveTooth === t.toothNumber;
							return (
								<div
									key={t.toothNumber}
									className={`p-2 rounded-lg bg-[var(--paper)] text-center flex-col gap-1.5 ${isMobileActive ? "flex" : "hidden sm:flex"}`}
								>
									<div className="text-xs font-semibold text-[var(--ink)]">{t.surfaceLabelRu}</div>

									<div className="flex flex-col gap-1 text-left sm:text-center">
										<div className="text-[11px] text-[var(--ink-muted)] font-medium">
											Налёт DI (0–3)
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
													className={`h-11 min-h-[44px] md:h-7 md:min-h-[28px] min-w-[28px] px-0 text-xs md:text-[11px] font-bold rounded ${
														current?.debris === val ? "bg-[var(--primary-strong)] hover:bg-[var(--primary-strong)] text-[var(--primary-fg)] border-[var(--primary-strong)]" : "hover:bg-[var(--paper-soft)]"
													}`}
													aria-label={`${t.surfaceLabelRu} налёт ${val}`}
												>
													{val}
												</DenteButton>
											))}
										</div>
									</div>

									<div className="flex flex-col gap-1 text-left sm:text-center">
										<div className="text-[11px] text-[var(--ink-muted)] font-medium">
											Камень CI (0–3)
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
													className={`h-11 min-h-[44px] md:h-7 md:min-h-[28px] min-w-[28px] px-0 text-xs md:text-[11px] font-bold rounded ${
														current?.calculus === val ? "bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! shadow-2xs" : "hover:bg-[var(--paper-soft)]"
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
			)}
		</div>
	);
};

HygieneStudioOhisSection.displayName = "HygieneStudioOhisSection";
