/**
 * CbctHeaderLayoutButtons.tsx — Кнопки переключения раскладки, фуллскрина и закрытия (Мандат 8b).
 */

import React from "react";
import { Columns2, Columns3, Grid2X2, Maximize2, Minimize2, X } from "lucide-react";
import type { ViewLayoutMode } from "../cbctStudioTypes";
import { DenteButton } from "../../../ui";

export interface CbctHeaderLayoutButtonsProps {
	readonly viewLayout: ViewLayoutMode;
	readonly setViewLayout: (layout: ViewLayoutMode) => void;
	readonly isFullscreen: boolean;
	readonly handleToggleFullscreenModal: () => void;
	readonly onClose: () => void;
}

export const CbctHeaderLayoutButtons: React.FC<CbctHeaderLayoutButtonsProps> = ({
	viewLayout,
	setViewLayout,
	isFullscreen,
	handleToggleFullscreenModal,
	onClose,
}) => {
	return (
		<div className="flex items-center gap-1 flex-shrink-0">
			<div className="max-md:hidden flex items-center gap-0.5 bg-[var(--paper-soft)] p-0.5 rounded-lg border border-[var(--line)]">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewLayout("quad_view")}
					style={{ paddingInline: 6 }}
					className={`h-7 min-h-0 rounded border ${viewLayout === "quad_view" ? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] shadow-xs" : "[&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)]"}`}
					title="Сетка 2×2 (Аксиальный, Сагиттальный, Коронарный, 3D)"
					leftIcon={<Grid2X2 className="w-3.5 h-3.5" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewLayout("axial_primary")}
					style={{ paddingInline: 6 }}
					className={`h-7 min-h-0 rounded border ${viewLayout === "axial_primary" ? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] shadow-xs" : "[&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)]"}`}
					title="Крупный аксиальный срез"
					leftIcon={<Columns2 className="w-3.5 h-3.5" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewLayout("pano_cross")}
					style={{ paddingInline: 6 }}
					className={`h-7 min-h-0 rounded border ${viewLayout === "pano_cross" ? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] shadow-xs" : "[&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)]"}`}
					title="Панорама и Кросс-секция"
					leftIcon={<Columns3 className="w-3.5 h-3.5" />}
				/>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleToggleFullscreenModal}
				className="max-md:hidden w-8 h-8 px-0 shadow-none"
				title={isFullscreen ? "Выйти из полноэкранного режима" : "Полноэкранный режим"}
			>
				{isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onClose}
				className="w-8 h-8 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:min-w-[44px] max-md:[&.dente-ui-btn]:min-h-[44px] px-0 hover:bg-[var(--danger)]/15 hover:text-[var(--danger)] shadow-none"
				title="Закрыть 3D-просмотрщик"
				aria-label="Закрыть 3D-просмотрщик"
			>
				<X className="w-4 h-4" />
			</DenteButton>
		</div>
	);
};
