import { Sliders, X } from "lucide-react";
import React from "react";
import { DenteButton, DenteSlider } from "../../ui";

export interface MobileFilterPopoverProps {
	isOpen: boolean;
	brightness: number;
	contrast: number;
	enhancementClahe: boolean;
	onChangeBrightness: (val: number) => void;
	onChangeContrast: (val: number) => void;
	onToggleClahe: () => void;
	onResetFilters: () => void;
	onClose: () => void;
}

export const MobileFilterPopover: React.FC<MobileFilterPopoverProps> = ({
	isOpen,
	brightness,
	contrast,
	enhancementClahe,
	onChangeBrightness,
	onChangeContrast,
	onToggleClahe,
	onResetFilters,
	onClose,
}) => {
	if (!isOpen) return null;

	return (
		<div
			className="mobile-radiology-slider-popover"
			data-testid="mobile-contrast-popover"
		>
			<div className="flex items-center justify-between pb-1 border-b border-white/10">
				<span className="text-xs font-bold text-white flex items-center gap-1.5">
					<Sliders size={14} className="text-[var(--palette-teal-300)]" />
					<span>Тонкая настройка видимости</span>
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-11 h-11 min-w-[44px] min-h-[44px] p-0 text-slate-300 hover:text-white hover:bg-white/10"
					aria-label="Закрыть настройки"
				>
					<X size={15} />
				</DenteButton>
			</div>

			<div className="space-y-3 pt-1">
				<DenteSlider
					label="Яркость"
					min={0.6}
					max={1.5}
					step={0.05}
					value={brightness}
					formatValue={(val) => `${Math.round(val * 100)}%`}
					onChange={onChangeBrightness}
				/>

				<DenteSlider
					label="Контраст"
					min={0.7}
					max={2.0}
					step={0.05}
					value={contrast}
					formatValue={(val) => `${Math.round(val * 100)}%`}
					onChange={onChangeContrast}
				/>

				<div className="flex items-center justify-between pt-1 gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onResetFilters}
						className="min-h-[44px] h-11 px-3 text-slate-200 hover:text-white bg-white/5 hover:bg-white/10 border-white/15 font-semibold"
						data-testid="btn-mobile-reset-filters"
					>
						Сброс фильтров
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleClahe}
						className={`min-h-[44px] h-11 px-3 font-bold ${
							enhancementClahe
								? "bg-[var(--palette-teal-700)] text-white border-[var(--palette-teal-300)] shadow-none hover:bg-[var(--palette-teal-800)]"
								: "bg-white/10 text-slate-200 border-white/15 hover:bg-white/15"
						}`}
						data-testid="btn-mobile-toggle-clahe"
					>
						Чёткость деталей
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
