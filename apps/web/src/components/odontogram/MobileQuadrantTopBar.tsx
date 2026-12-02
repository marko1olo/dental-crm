import React, { memo } from "react";
import { DenteButton, DenteSegmented } from "../ui";
import type { OdontogramQuadrantId } from "./chart/toothChartTypes";

export interface MobileQuadrantTopBarProps {
	readonly mobileDisplayMode?: "quadrant" | "carousel" | undefined;
	readonly onToggleMobileDisplayMode?: ((mode: "quadrant" | "carousel") => void) | undefined;
	readonly showAllOption?: boolean | undefined;
	readonly currentQuadrant: OdontogramQuadrantId;
	readonly allTeethCount: string;
	readonly onSelectQuadrant: (q: OdontogramQuadrantId) => void;
}

export const MobileQuadrantTopBar: React.FC<MobileQuadrantTopBarProps> = memo(
	({
		mobileDisplayMode = "quadrant",
		onToggleMobileDisplayMode,
		showAllOption = true,
		currentQuadrant,
		allTeethCount,
		onSelectQuadrant,
	}) => {
		return (
			<div className="flex items-center justify-between px-1 gap-2 flex-wrap">
				<DenteSegmented<"quadrant" | "carousel">
					size="sm"
					value={mobileDisplayMode === "carousel" ? "carousel" : "quadrant"}
					onChange={(mode) => onToggleMobileDisplayMode?.(mode)}
					ariaLabel="Режим отображения мобильной формулы"
					options={[
						{
							value: "quadrant",
							label: "Квадранты (8)",
							testId: "mobile-mode-quadrant-btn",
						},
						{
							value: "carousel",
							label: "Фокус (1)",
							testId: "mobile-mode-carousel-btn",
						},
					]}
				/>
				{showAllOption && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelectQuadrant("all")}
						className={`mobile-quadrant-all-btn ${
							currentQuadrant === "all"
								? "active !bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text,var(--primary))]"
								: ""
						}`}
						title="Показать полную зубную дугу"
						data-testid="mobile-quadrant-btn-all"
					>
						<span>Все ({allTeethCount})</span>
					</DenteButton>
				)}
			</div>
		);
	},
);

MobileQuadrantTopBar.displayName = "MobileQuadrantTopBar";
