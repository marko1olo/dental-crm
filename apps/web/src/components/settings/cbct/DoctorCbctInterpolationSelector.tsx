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

const INTERPOLATION_DISPLAY_RU: Readonly<Record<CbctInterpolationMethod, { readonly title: string; readonly subtitle: string; readonly desc: string }>> = {
	catmull_rom: {
		title: "Высокая чёткость",
		subtitle: "По умолчанию · Максимум деталей",
		desc: "Точные контуры эмали и корней для всех типов исследований.",
	},
	b_spline: {
		title: "Плавное сглаживание",
		subtitle: "Снижение шума · Импланты",
		desc: "Уменьшает шум матрицы томографа и помехи от металла.",
	},
	bilinear: {
		title: "Быстрый режим",
		subtitle: "Базовый · Для слабых ПК",
		desc: "Лёгкое сглаживание для комфортной скорости на офисных компьютерах.",
	},
	nearest: {
		title: "Без сглаживания",
		subtitle: "Исходные пиксели",
		desc: "Показывает исходную сетку вокселей без сглаживания.",
	},
};

export function DoctorCbctInterpolationSelector({
	activeInterpolation,
	onSelect,
}: DoctorCbctInterpolationSelectorProps) {
	const activeMeta =
		CBCT_INTERPOLATION_METHODS.find((m) => m.id === activeInterpolation) ??
		CBCT_INTERPOLATION_METHODS[1];

	const activeDisplay = INTERPOLATION_DISPLAY_RU[activeInterpolation] ?? INTERPOLATION_DISPLAY_RU.catmull_rom;
	return (
		<div
			className="p-3 rounded-xl bg-[var(--paper)] space-y-2.5"
			data-testid="cbct-interpolation-selector-section"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
				<div className="flex items-center gap-2">
					<div className="w-5 h-5 rounded-md bg-teal-500/15 text-[var(--teal)] flex items-center justify-center shrink-0">
						<Layers size={13} />
					</div>
					<span className="text-xs font-bold text-[var(--ink)]">Сглаживание срезов КТ</span>
				</div>
				<span className="text-[11px] text-[var(--muted)]">
					Рекомендовано: <strong className="text-[var(--ink)]">{activeMeta?.recommendedFor}</strong>
				</span>
			</div>

			<div
				className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
				role="radiogroup"
				aria-label="Выбор алгоритма 2D-интерполяции срезов КТ"
				data-testid="cbct-interpolation-segmented-control"
			>
				{CBCT_INTERPOLATION_METHODS.map((method) => {
					const isSelected = activeInterpolation === method.id;
					return (
						<DenteButton
							key={method.id}
							variant={isSelected ? "primary" : "ghost"}
							multiline={true}
							onClick={() => onSelect(method.id)}
							className={`h-auto min-h-0 px-3 py-2 rounded-lg text-xs font-semibold flex-col items-center justify-center text-center gap-0.5 ${
								isSelected
									? "shadow-xs"
									: "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							data-testid={`cbct-interp-btn-${method.id}`}
							role="radio"
							aria-checked={isSelected}
							title={method.descriptionRu}
						>
							<span className="flex flex-col items-center justify-center text-center gap-0.5 w-full">
								<span className="font-bold text-xs">{INTERPOLATION_DISPLAY_RU[method.id].title}</span>
								<span
									className={`text-[10px] leading-snug ${
										isSelected ? "text-teal-100" : "text-[var(--muted)]"
									}`}
								>
									{INTERPOLATION_DISPLAY_RU[method.id].subtitle}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>

			<div className="flex items-start gap-2 pt-1 text-[11px] text-[var(--muted)] border-t border-[var(--line)]">
				<Info size={13} className="shrink-0 mt-0.5 text-[var(--teal)]" />
				<div className="leading-tight">
					<strong className="text-[var(--ink)] font-semibold">{activeDisplay.title}:</strong>{" "}
					<span>{activeDisplay.desc}</span>
				</div>
			</div>
		</div>
	);
}
