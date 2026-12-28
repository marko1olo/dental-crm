import { Info, Layers } from "lucide-react";
import React from "react";
import {
	CBCT_INTERPOLATION_METHODS,
	type CbctInterpolationMethod,
} from "../../radiology/cbctLutMath";
import { DenteButton } from "../../ui";

interface DoctorCbctInterpolationSelectorProps {
	activeInterpolation: CbctInterpolationMethod;
	onSelect: (method: CbctInterpolationMethod) => void;
}

const INTERPOLATION_DISPLAY_RU: Readonly<
	Record<
		CbctInterpolationMethod,
		{ readonly title: string; readonly subtitle: string; readonly desc: string; readonly recommendedFor: string }
	>
> = {
	catmull_rom: {
		title: "Высокая чёткость",
		subtitle: "По умолчанию · Максимум деталей",
		desc: "Точные контуры эмали и корней для всех типов исследований.",
		recommendedFor: "Подходит для большинства исследований",
	},
	b_spline: {
		title: "Плавное сглаживание",
		subtitle: "Снижение шума · Импланты",
		desc: "Уменьшает шум матрицы томографа и помехи от металла.",
		recommendedFor: "Гайморовы пазухи, мягкие ткани и импланты",
	},
	bilinear: {
		title: "Быстрый режим",
		subtitle: "Базовый · Для слабых ПК",
		desc: "Лёгкое сглаживание для комфортной скорости на офисных компьютерах.",
		recommendedFor: "Слабые офисные ПК и быстрый просмотр",
	},
	nearest: {
		title: "Без сглаживания",
		subtitle: "Исходные пиксели",
		desc: "Показывает исходную сетку вокселей без сглаживания.",
		recommendedFor: "Оценка исходной сетки вокселей",
	},
};

export function DoctorCbctInterpolationSelector({
	activeInterpolation,
	onSelect,
}: DoctorCbctInterpolationSelectorProps) {
	const activeDisplay = INTERPOLATION_DISPLAY_RU[activeInterpolation] ?? INTERPOLATION_DISPLAY_RU.catmull_rom;
	return (
		<div
			className="p-3 rounded-xl bg-[var(--paper)] space-y-2.5"
			data-testid="cbct-interpolation-selector-section"
		>
			<div className="flex flex-col gap-1">
				<div className="flex items-center gap-2">
					<div className="w-5 h-5 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Layers size={13} />
					</div>
					<span className="text-xs font-bold text-[var(--ink)]">Сглаживание срезов КТ</span>
				</div>
				<span className="text-[11px] text-[var(--muted)]">
					Рекомендовано:{" "}
					<strong className="text-[var(--ink)]">
						{activeDisplay.recommendedFor.charAt(0).toLowerCase() + activeDisplay.recommendedFor.slice(1)}
					</strong>
				</span>
			</div>

			<div
				className="grid grid-cols-1 gap-1.5 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
				role="radiogroup"
				aria-label="Выбор алгоритма 2D-интерполяции срезов КТ"
				data-testid="cbct-interpolation-segmented-control"
			>
				{CBCT_INTERPOLATION_METHODS.map((method) => {
					const isSelected = activeInterpolation === method.id;
					return (
						<DenteButton
							key={method.id}
							variant={isSelected ? "secondary" : "ghost"}
							multiline={true}
							onClick={() => onSelect(method.id)}
							className={`w-full px-3 py-2 rounded-lg text-xs font-semibold justify-start text-left ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[#115e59] dark:text-[var(--primary-text)] hover:bg-[var(--primary-soft)] shadow-xs"
									: "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							data-testid={`cbct-interp-btn-${method.id}`}
							role="radio"
							aria-checked={isSelected}
							title={method.descriptionRu}
						>
							<span className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 w-full min-w-0 leading-normal">
								<span className="font-bold text-xs">{INTERPOLATION_DISPLAY_RU[method.id].title}</span>
								<span
									className={`text-[11px] leading-snug ${
										isSelected ? "text-[#115e59] dark:text-[var(--primary-text)]" : "text-[var(--muted)]"
									}`}
								>
									{INTERPOLATION_DISPLAY_RU[method.id].subtitle}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>

			<div className="flex items-start gap-2 pt-2 text-[11px] text-[var(--muted)] border-t border-[var(--line)] leading-relaxed">
				<Info size={13} className="shrink-0 mt-0.5 text-[var(--primary-text)]" aria-hidden="true" />
				<div className="min-w-0 space-y-0.5">
					<div className="text-[var(--ink)] font-semibold">{activeDisplay.title}</div>
					<div>{activeDisplay.desc}</div>
				</div>
			</div>
		</div>
	);
}
