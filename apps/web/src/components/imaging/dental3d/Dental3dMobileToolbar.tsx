/**
 * apps/web/src/components/imaging/dental3d/Dental3dMobileToolbar.tsx
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * APPLE HIG MOBILE CONTROLS FOR DENTAL 3D VIEWER (SMARTPHONE VIEWPORTS)
 * ═══════════════════════════════════════════════════════════════════════════
 * Compact Top Bar (1 row <= 44px) + Natural Thumb Zone Floating Bottom Bar
 * with Segmented Layer Toggles, Material Switchers, Kinematic Bite & Caliper.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React from "react";
import {
	RotateCcw,
	Send,
	Ruler,
	Eye,
	EyeOff,
	X,
	FolderOpen,
	Box,
} from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type {
	DentalArchLayer,
	DentalMaterialMode,
	LayerVisibilityState,
} from "./dental3dTypes.js";

export interface Dental3dMobileToolbarProps {
	readonly patientName?: string | undefined;
	readonly displayTooth?: string | undefined;
	readonly layerVisibility: LayerVisibilityState;
	readonly onToggleLayer: (layer: DentalArchLayer) => void;
	readonly materialMode: DentalMaterialMode;
	readonly onChangeMaterialMode: (mode: DentalMaterialMode) => void;
	readonly isBiteClosed: boolean;
	readonly onToggleBite: () => void;
	readonly isCaliperActive: boolean;
	readonly onToggleCaliper: () => void;
	readonly onResetCamera: () => void;
	readonly onOpenFilePicker: () => void;
	readonly onOpenLabOrder?: (() => void) | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly isFullscreen?: boolean | undefined;
	readonly hasModelsLoaded?: boolean | undefined;
}

export const Dental3dMobileToolbar: React.FC<Dental3dMobileToolbarProps> = ({
	patientName,
	displayTooth,
	layerVisibility,
	onToggleLayer,
	materialMode,
	onChangeMaterialMode,
	isBiteClosed,
	onToggleBite,
	isCaliperActive,
	onToggleCaliper,
	onResetCamera,
	onOpenFilePicker,
	onOpenLabOrder,
	onClose,
	isFullscreen = false,
	hasModelsLoaded = true,
}) => {
	const layerItems: ReadonlyArray<{ readonly id: DentalArchLayer; readonly label: string; readonly shortLabel: string }> = [
		{ id: "upper", label: "Верхняя", shortLabel: "ВЧ" },
		{ id: "lower", label: "Нижняя", shortLabel: "НЧ" },
		{ id: "bite", label: "Прикус", shortLabel: "Прикус" },
		{ id: "prep", label: "Преп", shortLabel: "Преп" },
		{ id: "scanbody", label: "Скан-боди", shortLabel: "Боди" },
	];

	const modeItems: ReadonlyArray<{ readonly id: DentalMaterialMode; readonly label: string; readonly shortLabel: string }> = [
		{ id: "truecolor", label: "Цвет 3D", shortLabel: "Цвет" },
		{ id: "occlusion", label: "Окклюзия", shortLabel: "Окклюзия" },
		{ id: "undercut", label: "Поднутрения", shortLabel: "Поднутр." },
		{ id: "wireframe", label: "Сетка 3D", shortLabel: "Сетка" },
	];

	return (
		<>
			{/* Compact Mobile Top Bar (Strictly 1 Row <= 44px) */}
			<div className="flex md:hidden absolute top-0 left-0 right-0 z-30 pointer-events-none p-2 flex-col gap-1.5">
				<div
					className="pointer-events-auto h-11 px-3 rounded-xl backdrop-blur-md border shadow-md flex items-center justify-between gap-2"
					style={{
						backgroundColor: "var(--paper-strong)",
						borderColor: "var(--line)",
						color: "var(--ink)",
					}}
				>
					{/* Left: Box Icon, Short Title & Tooth Badge */}
					<div className="flex items-center gap-2 min-w-0">
						<Box className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span className="text-xs font-bold tracking-tight whitespace-nowrap" style={{ color: "var(--ink)" }}>
							3D-скан
						</span>
						{displayTooth && (
							<span
								className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded whitespace-nowrap"
								style={{
									backgroundColor: "var(--primary-soft)",
									color: "var(--primary-text)",
									border: "1px solid var(--primary-line)",
								}}
								data-testid="viewer3d-tooth-badge-mobile"
							>
								{displayTooth}
							</span>
						)}
						{patientName && (
							<span className="hidden sm:inline text-[11px] font-semibold truncate max-w-[100px]" style={{ color: "var(--muted)" }}>
								{patientName}
							</span>
						)}
					</div>

					{/* Right: Compact Icon Actions */}
					<div className="flex items-center gap-1.5 shrink-0">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onOpenFilePicker}
							className="w-8 px-0"
							title="Файл"
							aria-label="Файл"
							data-testid="btn-open-3d-file-mobile"
						>
							<FolderOpen className="w-3.5 h-3.5 text-[var(--muted)]" />
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onResetCamera}
							className="w-8 px-0"
							title="Сброс камеры"
							aria-label="Сброс камеры"
							data-testid="btn-reset-camera-mobile"
						>
							<RotateCcw className="w-3.5 h-3.5 text-[var(--muted)]" />
						</DenteButton>

						{onClose && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={onClose}
								className="w-8 px-0 text-[var(--muted)]"
								title="Закрыть"
								aria-label="Закрыть"
								data-testid="btn-close-3d-viewer-mobile"
							>
								<X className="w-4 h-4" />
							</DenteButton>
						)}
					</div>
				</div>
			</div>

			{hasModelsLoaded ? (
				<div
					className={`flex md:hidden ${
						isFullscreen
							? "fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))]"
							: "absolute bottom-2"
					} left-2 right-2 z-30 pointer-events-auto flex-col gap-1.5 p-2 rounded-2xl backdrop-blur-lg border shadow-xl`}
					style={{
						backgroundColor: "var(--paper-strong)",
						borderColor: "var(--line)",
						color: "var(--ink)",
					}}
				>
					<div
						className="flex items-center gap-1 p-0.5 rounded-lg border overflow-x-auto no-scrollbar"
						style={{
							backgroundColor: "var(--paper-soft)",
							borderColor: "var(--line-subtle)",
						}}
					>
						{layerItems.map((layer) => {
							const isVisible = layerVisibility[layer.id];
							return (
								<DenteButton
									key={layer.id}
									variant={isVisible ? "secondary" : "ghost"}
									onClick={() => onToggleLayer(layer.id)}
									className={`shrink-0 min-h-[44px] h-11 px-2.5 rounded-md text-xs flex items-center justify-center gap-1 whitespace-nowrap ${
										isVisible ? "font-bold text-[var(--ink)] bg-[var(--paper)] border-[var(--line)]" : "font-medium text-[var(--muted)] border-transparent"
									}`}
									title={layer.label}
									data-testid={`layer-toggle-mobile-${layer.id}`}
								>
									{isVisible ? <Eye className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}
									<span>{layer.shortLabel}</span>
								</DenteButton>
							);
						})}
					</div>

					<div
						className="flex items-center gap-1 p-0.5 rounded-lg border overflow-x-auto no-scrollbar"
						style={{
							backgroundColor: "var(--paper-soft)",
							borderColor: "var(--line-subtle)",
						}}
					>
						{modeItems.map((mode) => {
							const isActive = materialMode === mode.id;
							return (
								<DenteButton
									key={mode.id}
									variant={isActive ? "secondary" : "ghost"}
									onClick={() => onChangeMaterialMode(mode.id)}
									className={`shrink-0 min-h-[44px] h-11 px-2.5 rounded-md text-xs whitespace-nowrap ${
										isActive ? "font-bold text-[var(--ink)] bg-[var(--paper)] border-[var(--line)]" : "font-medium text-[var(--muted)]"
									}`}
									title={mode.label}
									data-testid={`material-mode-mobile-${mode.id}`}
								>
									<span>{mode.shortLabel}</span>
								</DenteButton>
							);
						})}
					</div>

					<div className="grid grid-cols-2 gap-1.5">
						<DenteButton
							variant="secondary"
							size="lg"
							onClick={onToggleBite}
							className={isBiteClosed ? "border-[var(--primary-line)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}
							data-testid="btn-toggle-bite-mobile"
						>
							<span>{isBiteClosed ? "Сомкнуты" : "Разомкнуты"}</span>
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="lg"
							onClick={onToggleCaliper}
							className={isCaliperActive ? "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning)] font-semibold" : ""}
							leftIcon={<Ruler className="w-3.5 h-3.5" />}
							data-testid="btn-toggle-caliper-mobile"
						>
							<span>{isCaliperActive ? "Циркуль вкл." : "Циркуль"}</span>
						</DenteButton>
					</div>

					{onOpenLabOrder && (
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							fullWidth
							onClick={onOpenLabOrder}
							data-testid="btn-create-lab-order-from-3d-mobile"
							leftIcon={<Send className="w-4 h-4" />}
						>
							В лабораторию
						</DenteButton>
					)}
				</div>
			) : null}
		</>
	);
};
