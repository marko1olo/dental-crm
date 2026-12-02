import React from "react";
import { Printer } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { ProfessionalA4Tabs } from "./ProfessionalA4Tabs";
import type { A4ZoomMode, ProfessionalA4DocumentTab } from "./types";

export interface ProfessionalA4ToolbarProps {
	activeTab: ProfessionalA4DocumentTab;
	onTabChange?: ((tab: ProfessionalA4DocumentTab) => void) | undefined;
	zoom: A4ZoomMode;
	setZoom: (zoom: A4ZoomMode) => void;
	handlePrint: () => void;
	isInformedConsentTab: boolean;
}

export const ProfessionalA4Toolbar: React.FC<ProfessionalA4ToolbarProps> = ({
	activeTab,
	onTabChange,
	zoom,
	setZoom,
	handlePrint,
	isInformedConsentTab,
}) => {
	return (
		<div className="pro-a4-toolbar no-print">
			<ProfessionalA4Tabs
				activeTab={activeTab}
				onTabChange={onTabChange}
				isInformedConsentTab={isInformedConsentTab}
			/>

			<div className="pro-a4-toolbar-actions">
				<div
					className="pro-a4-zoom-group p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] inline-flex items-center gap-1"
					role="group"
					aria-label="Масштаб отображения"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className={`pro-a4-zoom-btn ${zoom === "80%" ? "active bg-[var(--paper)] shadow-xs text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)]"}`}
						onClick={() => setZoom("80%")}
						data-testid="zoom-80"
						title="Уменьшить масштаб до 80%"
					>
						80%
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className={`pro-a4-zoom-btn ${zoom === "100%" ? "active bg-[var(--paper)] shadow-xs text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)]"}`}
						onClick={() => setZoom("100%")}
						data-testid="zoom-100"
						title="Масштаб 100%"
					>
						100%
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className={`pro-a4-zoom-btn ${zoom === "fit" ? "active bg-[var(--paper)] shadow-xs text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)]"}`}
						onClick={() => setZoom("fit")}
						data-testid="zoom-fit"
						title="Вписать по ширине окна"
					>
						По ширине
					</DenteButton>
				</div>

				<span className="pro-a4-format-caption text-xs text-[var(--ink-muted)] font-medium hidden lg:inline">
					Формат A4 · 210 × 297 мм
				</span>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					className="pro-a4-print-btn shrink-0"
					onClick={handlePrint}
					leftIcon={<Printer className="w-4 h-4" />}
					data-testid="btn-print-a4-document"
					title="Печать на принтере (Ctrl+P)"
				>
					Печать А4
				</DenteButton>
			</div>
		</div>
	);
};
