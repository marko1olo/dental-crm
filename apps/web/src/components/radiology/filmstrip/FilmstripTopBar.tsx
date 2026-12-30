import React from "react";
import { ChevronLeft, ChevronRight, Layers, ZoomIn, ZoomOut } from "lucide-react";
import { DenteButton, DenteSelect, DenteSlider } from "../../ui";

const FILMSTRIP_MODALITY_OPTIONS = [
	{ value: "all", label: "Все режимы" },
	{ value: "io", label: "IO-сенсор (RVG)" },
	{ value: "pano", label: "Панорама (ОПТГ)" },
	{ value: "cbct", label: "КТ 3D (КЛКТ)" },
] as const;

export interface FilmstripTopBarProps {
	totalCount: number;
	modalityFilter: string;
	setModalityFilter: (val: string) => void;
	cardWidth: number;
	setCardWidth: (val: number) => void;
	onScrollLeft: () => void;
	onScrollRight: () => void;
	onToggleCollapse?: (() => void) | undefined;
}

export function FilmstripTopBar({
	totalCount, modalityFilter, setModalityFilter, cardWidth, setCardWidth,
	onScrollLeft, onScrollRight, onToggleCollapse,
}: FilmstripTopBarProps) {
	return (
		<div className="flex items-center justify-between px-3 py-1 bg-[var(--paper)] border-b border-[var(--line)] text-[11px] text-[var(--ink-muted)] h-7 shrink-0">
			<div className="flex items-center gap-2.5">
				<div className="flex items-center gap-1 font-semibold text-[var(--ink)]">
					<Layers size={12} className="text-[var(--palette-teal-200)]" />
					<span>Лента снимков</span>
					<span className="text-emerald-500 font-bold">({totalCount})</span>
				</div>

				<div className="flex items-center gap-1.5 min-w-[145px]">
					<span>Режим:</span>
					<DenteSelect
						value={modalityFilter}
						options={FILMSTRIP_MODALITY_OPTIONS}
						onChange={setModalityFilter}
						testId="filmstrip-modality-filter"
						ariaLabel="Режим фильтрации ленты снимков"
					/>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<div className="flex items-center gap-1.5 mr-2 min-w-[115px]" title="Масштаб превью снимков в ленте">
					<ZoomOut size={12} className="text-[var(--ink-muted)] shrink-0" />
					<DenteSlider
						ariaLabel="Масштаб превью снимков в ленте"
						min={70}
						max={150}
						step={5}
						value={cardWidth}
						showValueBadge={false}
						onChange={setCardWidth}
						testId="filmstrip-zoom-slider"
					/>
					<ZoomIn size={12} className="text-[var(--ink-muted)] shrink-0" />
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onScrollLeft}
					className="h-auto p-1 rounded border border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
					title="Прокрутить влево"
					data-testid="filmstrip-scroll-left"
				>
					<ChevronLeft size={14} />
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onScrollRight}
					className="h-auto p-1 rounded border border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
					title="Прокрутить вправо"
					data-testid="filmstrip-scroll-right"
				>
					<ChevronRight size={14} />
				</DenteButton>

				{onToggleCollapse && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleCollapse}
						className="h-auto px-1.5 py-0.5 rounded text-[10px] bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] ml-1 shadow-none"
						title="Свернуть ленту снимков"
					>
						Свернуть
					</DenteButton>
				)}
			</div>
		</div>
	);
}
