/**
 * DENTE Dental CRM — Gate 0 Anatomical Tooth Single Cell
 * Renders Wheeler 2.5D tooth with selection ring & status badge.
 * Mandate 8b <= 120 lines.
 */

import React, { useCallback, useMemo } from "react";
import type { ToothData } from "../ToothChart";
import { AnatomicalTooth } from "../gate0/AnatomicalTooth";
import { toothDataToGate0Flags } from "../gate0/gate0ToothAdapter";

export interface AnatomicalGate0CellProps {
	readonly toothNumber: number;
	readonly toothData?: ToothData | undefined;
	readonly isSelected: boolean;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly onClick?: ((e: React.MouseEvent<HTMLElement>, toothNumber: number) => void) | undefined;
}

function getWheelerToothWidthClass(toothNumber: number): string {
	const pos = toothNumber % 10;
	const isUpper = toothNumber < 30 || (toothNumber >= 50 && toothNumber < 70);
	if (pos === 1 || pos === 2) {
		if (isUpper) {
			return pos === 1 ? "w-[46px] sm:w-[42px]" : "w-[40px] sm:w-[38px]";
		}
		return "w-[42px] sm:w-[32px]";
	}
	if (pos === 3) {
		return isUpper ? "w-[44px] sm:w-[40px]" : "w-[42px] sm:w-[40px]";
	}
	if (pos === 4 || pos === 5) {
		return "w-[50px] sm:w-[46px]";
	}
	return "w-[56px] sm:w-[60px]";
}

function areAnatomicalGate0CellPropsEqual(
	prev: Readonly<AnatomicalGate0CellProps>,
	next: Readonly<AnatomicalGate0CellProps>,
): boolean {
	if (prev.toothNumber !== next.toothNumber) return false;
	if (prev.isSelected !== next.isSelected) return false;
	if (prev.isDark !== next.isDark) return false;
	if (prev.zoom !== next.zoom) return false;
	if (prev.onClick !== next.onClick) return false;

	if (prev.toothData === next.toothData) return true;
	if (!prev.toothData || !next.toothData) return false;

	if (prev.toothData.state !== next.toothData.state) return false;
	if (prev.toothData.material !== next.toothData.material) return false;
	if (prev.toothData.mobility !== next.toothData.mobility) return false;
	if (prev.toothData.hasPost !== next.toothData.hasPost) return false;
	if (prev.toothData.postType !== next.toothData.postType) return false;
	if (prev.toothData.periapicalLesion !== next.toothData.periapicalLesion) return false;
	if (prev.toothData.rootResorptionStage !== next.toothData.rootResorptionStage) return false;

	const prevSurfaces = prev.toothData.surfaces ?? [];
	const nextSurfaces = next.toothData.surfaces ?? [];
	if (prevSurfaces.length !== nextSurfaces.length) return false;
	for (let i = 0; i < prevSurfaces.length; i++) {
		if (prevSurfaces[i] !== nextSurfaces[i]) return false;
	}

	return true;
}

export const AnatomicalGate0Cell: React.FC<AnatomicalGate0CellProps> = React.memo(({
	toothNumber,
	toothData,
	isSelected,
	isDark,
	zoom,
	onClick,
}) => {
	const flags = useMemo(
		() => toothDataToGate0Flags(toothData ?? { toothNumber, state: "Healthy" }),
		[toothData, toothNumber],
	);
	const widthClass = getWheelerToothWidthClass(toothNumber);
	const isUpper = toothNumber < 30 || (toothNumber >= 50 && toothNumber < 70);

	const handleClick = useCallback(
		(e: React.MouseEvent<HTMLElement>) => {
			onClick?.(e, toothNumber);
		},
		[onClick, toothNumber],
	);

	return (
		<div
			data-testid={`anatomical-tooth-cell-${toothNumber}`}
			data-tooth-number={toothNumber}
			onClick={handleClick}
			className={`group relative flex flex-col items-center justify-start px-0 py-0.5 rounded-lg transition-all duration-150 cursor-pointer select-none shrink-0 ${widthClass} min-h-[116px] sm:min-h-[164px] ${
				isSelected
					? "ring-2 ring-[var(--primary)] bg-[var(--primary)]/10 shadow-sm"
					: "hover:bg-[var(--paper-soft)] active:scale-95"
			}`}
		>
			<div className="pointer-events-none flex items-center justify-center overflow-visible">
				<AnatomicalTooth
					toothNumber={toothNumber}
					layers={flags}
					isDark={isDark}
					zoom={zoom}
					badgeRadius={13.5}
					badgeCy={isUpper ? 16 : 176}
				/>
			</div>
		</div>
	);
}, areAnatomicalGate0CellPropsEqual);

AnatomicalGate0Cell.displayName = "AnatomicalGate0Cell";
