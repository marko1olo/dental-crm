import React from "react";
import { Contrast, Sun } from "lucide-react";
import { DenteSlider } from "../../ui";

interface ToothRvgSlidersProps {
	brightness: number;
	contrast: number;
	onChangeBrightness: (val: number) => void;
	onChangeContrast: (val: number) => void;
}

export const ToothRvgSliders: React.FC<ToothRvgSlidersProps> = ({
	brightness,
	contrast,
	onChangeBrightness,
	onChangeContrast,
}) => {
	return (
		<div className="flex flex-col gap-2 w-full">
			<div className="dente-rvg-slider-row">
				<Sun size={14} className="text-[var(--ink-muted)] shrink-0" />
				<DenteSlider
					min={60}
					max={160}
					value={brightness}
					onChange={onChangeBrightness}
					unit="%"
					ariaLabel="Яркость снимка"
				/>
			</div>

			<div className="dente-rvg-slider-row">
				<Contrast size={14} className="text-[var(--ink-muted)] shrink-0" />
				<DenteSlider
					min={60}
					max={180}
					value={contrast}
					onChange={onChangeContrast}
					unit="%"
					ariaLabel="Контраст снимка"
				/>
			</div>
		</div>
	);
};
