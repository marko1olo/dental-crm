import React from "react";
import { Eye, Glasses } from "lucide-react";
import {
	DenteBadge,
	DenteCard,
	DenteSegmented,
} from "../../../../components/ui/index.js";
import {
	A11Y_FONT_SCALE_MAP,
	type A11yFontSize,
} from "../../../../lib/themeClasses";
import { useThemeStore } from "../../../../store/themeStore";

const FONT_SCALE_OPTIONS: ReadonlyArray<{
	readonly value: A11yFontSize;
	readonly label: string;
	readonly shortLabel: string;
	readonly testId: string;
}> = [
	{ value: "normal", label: "100%", shortLabel: "100%", testId: "profile-scale-normal" },
	{ value: "large", label: "115%", shortLabel: "115%", testId: "profile-scale-large" },
	{ value: "x-large", label: "130%", shortLabel: "130%", testId: "profile-scale-x-large" },
	{ value: "xx-large", label: "150%", shortLabel: "150%", testId: "profile-scale-xx-large" },
];

function isA11yFontSize(value: string): value is A11yFontSize {
	return (
		value === "normal" ||
		value === "large" ||
		value === "x-large" ||
		value === "xx-large"
	);
}

export interface ProfileAppearanceScaleCardProps {
	readonly tableDensity?: string | undefined;
	readonly reducedMotion?: boolean | undefined;
}

export const ProfileAppearanceScaleCard: React.FC<ProfileAppearanceScaleCardProps> = ({
	tableDensity = "comfortable",
	reducedMotion = false,
}) => {
	const a11yFontSize = useThemeStore((s) => s.a11yFontSize);
	const setA11yFontSize = useThemeStore((s) => s.setA11yFontSize);
	const scaleFactor = A11Y_FONT_SCALE_MAP[a11yFontSize] ?? 1;
	const scalePercent = Math.round(scaleFactor * 100);
	const densityLabel = tableDensity === "compact" ? "Компактная" : "Обычная";

	const rowPadClass = tableDensity === "compact" ? "py-1.5 px-3" : "py-2.5 px-3";

	return (
		<DenteCard
			title="Масштаб шрифта и предпросмотр"
			subtitle="Текст до 150% и предпросмотр таблиц"
			className="max-md:p-3"
			data-testid="profile-appearance-scale-card"
		>
			<div className="space-y-2.5 sm:space-y-3.5">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
					<div className="flex items-center gap-2 min-w-0">
						<div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<Glasses className="w-4 h-4 shrink-0" aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
								Размер текста
							</div>
							<div className="text-xs text-[var(--ink-muted)] leading-snug">
								Действует сразу без перезагрузки
							</div>
						</div>
					</div>

					<DenteSegmented
						size="sm"
						ariaLabel="Масштаб шрифта интерфейса"
						value={a11yFontSize}
						onChange={(val) => {
							if (isA11yFontSize(val)) {
								setA11yFontSize(val);
							}
						}}
						options={FONT_SCALE_OPTIONS.map((opt) => ({
							value: opt.value,
							label: opt.label,
							shortLabel: opt.shortLabel,
							testId: opt.testId,
						}))}
					/>
				</div>

				<div
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-2.5 sm:p-3.5 space-y-2"
					data-testid="appearance-live-preview-card"
				>
					<div className="flex flex-wrap items-center justify-between gap-1.5">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>Образец</span>
						</span>
						<div className="flex flex-wrap items-center gap-1.5">
							<DenteBadge tone="accent">{scalePercent}%</DenteBadge>
							<DenteBadge tone="neutral">{densityLabel}</DenteBadge>
							{reducedMotion ? (
								<DenteBadge tone="neutral">Минимум анимаций</DenteBadge>
							) : null}
						</div>
					</div>

					<div
						role="table"
						aria-label="Образец плотности таблицы"
						className="rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden text-xs"
					>
						<div role="rowgroup">
							<div
								role="row"
								className={`flex items-center justify-between gap-3 border-b border-[var(--line)] text-[var(--ink-muted)] ${rowPadClass}`}
							>
								<span role="columnheader" className="font-medium">
									Услуга
								</span>
								<span role="columnheader" className="font-medium text-right shrink-0">
									Стоимость
								</span>
							</div>
						</div>
						<div role="rowgroup">
							<div
								role="row"
								className={`flex items-center justify-between gap-3 ${rowPadClass}`}
							>
								<span role="cell" className="text-[var(--ink)] font-medium min-w-0">
									Консультация и план лечения
								</span>
								<span
									role="cell"
									className="text-right dente-money font-semibold text-[var(--ink)] shrink-0"
								>
									1 500 ₽
								</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		</DenteCard>
	);
};
