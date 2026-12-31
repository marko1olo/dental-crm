/**
 * @dental/web/components/hygiene/HygieneSilnessLoeTab.tsx
 *
 * Секция расчета индекса зубного налета Silness-Löe.
 * 6 ключевых зубов (16, 12, 24, 36, 32, 44), 4 анатомические поверхности.
 * Сенсорная эргономика: кнопки 0..3 адаптируются под тач >=44px на мобильных.
 */

import React from "react";
import { DenteButton } from "../ui/DenteButton";

export type SilnessSurface = "vestibular" | "oral" | "mesial" | "distal";

export const SILNESS_LOE_TEETH = [16, 12, 24, 36, 32, 44] as const;

export const SILNESS_SURFACES: readonly { key: SilnessSurface; label: string }[] = [
	{ key: "vestibular", label: "Вестиб." },
	{ key: "oral", label: "Оральн." },
	{ key: "mesial", label: "Медиал." },
	{ key: "distal", label: "Дистал." },
] as const;

export interface HygieneSilnessLoeTabProps {
	readonly silnessScores: Readonly<Record<number, Partial<Record<SilnessSurface, number>>>>;
	readonly silnessResult: {
		readonly score: number | null;
		readonly ratingText: string;
		readonly badgeClass: string;
	};
	readonly onSetIdealSilness: () => void;
	readonly onUpdateSurface: (toothNumber: number, surface: SilnessSurface, value: number) => void;
}

export const HygieneSilnessLoeTab: React.FC<HygieneSilnessLoeTabProps> = ({
	silnessScores,
	silnessResult,
	onSetIdealSilness,
	onUpdateSurface,
}) => {
	return (
		<div
			className="space-y-3 p-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl"
			data-testid="hygiene-silness-loe-panel"
		>
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">
						{silnessResult.score !== null
							? `Silness-Löe = ${silnessResult.score.toFixed(1)}`
							: "Silness-Löe: не измерено"}
					</span>
					<span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${silnessResult.badgeClass}`}>
						{silnessResult.ratingText}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="hygiene-btn-ideal-silness"
					onClick={onSetIdealSilness}
					className="max-md:min-h-[44px] h-auto px-2.5 py-1 text-xs font-semibold rounded-lg border-[var(--ok-fg)]/30! bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:opacity-90"
				>
					✓ Налета нет (0.0)
				</DenteButton>
			</div>

			<p className="text-xs text-[var(--ink-muted)]">
				Оценка зубного налета по 4 поверхностям ключевых зубов (16, 12, 24, 36, 32, 44): 0 — норма, 1 — тонкая пленка, 2 — умеренное скопление, 3 — обильные отложения.
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
				{SILNESS_LOE_TEETH.map((t) => {
					const current = silnessScores[t];
					const measuredValues = current
						? ([current.vestibular, current.oral, current.mesial, current.distal] as const).filter(
								(v): v is number => typeof v === "number" && Number.isFinite(v),
							)
						: [];
					const toothAvg =
						measuredValues.length > 0
							? (measuredValues.reduce((acc, v) => acc + v, 0) / measuredValues.length).toFixed(1)
							: "—";
					return (
						<div
							key={t}
							className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2"
						>
							<div className="flex items-center justify-between">
								<span className="text-xs font-bold text-[var(--ink)]">Зуб {t}</span>
								<span className="text-[11px] font-mono font-semibold text-[var(--ink-muted)]">
									Ср: {toothAvg}
								</span>
							</div>

							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-1.5">
								{SILNESS_SURFACES.map((surf) => (
									<div key={surf.key} className="flex flex-col gap-1 sm:gap-0.5">
										<span className="text-[11px] sm:text-[10px] text-[var(--ink-muted)] font-medium">
											{surf.label}
										</span>
										<div className="grid grid-cols-4 gap-1 sm:gap-0.5">
											{[0, 1, 2, 3].map((val) => {
												const isActive = current?.[surf.key] === val;
												return (
												<DenteButton
													key={val}
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => onUpdateSurface(t, surf.key, val)}
													aria-pressed={isActive}
													className={`h-11 md:h-6 min-h-[44px] md:min-h-[24px] px-0 text-xs md:text-[10px] font-bold rounded ${
														isActive
															? "bg-[var(--primary-soft)]! hover:bg-[var(--primary-soft)]! text-[var(--primary-text)]! border-[var(--primary)]! ring-1 ring-[var(--primary)]/35 shadow-2xs"
															: "border-0 hover:bg-[var(--paper-soft)]"
													}`}
													title={`${surf.label}: ${val} (${val === 0 ? "норма" : val === 1 ? "тонкая пленка" : val === 2 ? "умеренно" : "обильно"})`}
													aria-label={`Зуб ${t} ${surf.label} ${val}`}
												>
													{val}
												</DenteButton>
												);
											})}
										</div>
									</div>
								))}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
};

HygieneSilnessLoeTab.displayName = "HygieneSilnessLoeTab";
