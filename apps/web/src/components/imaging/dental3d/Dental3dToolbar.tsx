/**
 * apps/web/src/components/imaging/dental3d/Dental3dToolbar.tsx
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * APPLE HIG DENTAL 3D CONTROLS TOOLBAR & SEGMENTED SWITCHERS
 * ═══════════════════════════════════════════════════════════════════════════
 * Dual-arch layer toggles, TrueColor/Occlusion/Undercut modes, 3D Caliper,
 * Anti-Desktop-Squeeze responsive architecture (compact topbar + bottom bar
 * on mobile, segmented controls on desktop), Zero Clipped Words, and Zero Emojis.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React from "react";
import {
	RotateCcw,
	ExternalLink,
	Send,
	Ruler,
	Layers,
	Eye,
	EyeOff,
	X,
	Maximize2,
	Minimize2,
	FolderOpen,
	Box,
} from "lucide-react";
import type {
	DentalArchLayer,
	DentalMaterialMode,
	LayerVisibilityState,
	CaliperMeasurement,
} from "./dental3dTypes.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { Dental3dMobileToolbar } from "./Dental3dMobileToolbar.js";
import { Dental3dCaliperToast } from "./Dental3dCaliperToast.js";

export interface Dental3dToolbarProps {
	readonly patientName?: string | undefined;
	readonly toothCode?: (string | number) | undefined;
	readonly activeTeeth?: string[] | undefined;
	readonly layerVisibility: LayerVisibilityState;
	readonly onToggleLayer: (layer: DentalArchLayer) => void;
	readonly materialMode: DentalMaterialMode;
	readonly onChangeMaterialMode: (mode: DentalMaterialMode) => void;
	readonly isBiteClosed: boolean;
	readonly onToggleBite: () => void;
	readonly isCaliperActive: boolean;
	readonly onToggleCaliper: () => void;
	readonly caliperMeasurement: CaliperMeasurement | null;
	readonly onClearCaliper: () => void;
	readonly onResetCamera: () => void;
	readonly onOpenFilePicker: () => void;
	readonly onOpenLabOrder?: (() => void) | undefined;
	readonly onPopout?: (() => void) | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly isFullscreen?: boolean | undefined;
	readonly onToggleFullscreen?: (() => void) | undefined;
	readonly isStandalone?: boolean | undefined;
	readonly hasModelsLoaded?: boolean | undefined;
}

export const Dental3dToolbar: React.FC<Dental3dToolbarProps> = ({
	patientName,
	toothCode,
	activeTeeth,
	layerVisibility,
	onToggleLayer,
	materialMode,
	onChangeMaterialMode,
	isBiteClosed,
	onToggleBite,
	isCaliperActive,
	onToggleCaliper,
	caliperMeasurement,
	onClearCaliper,
	onResetCamera,
	onOpenFilePicker,
	onOpenLabOrder,
	onPopout,
	onClose,
	isFullscreen,
	onToggleFullscreen,
	isStandalone,
	hasModelsLoaded = true,
}) => {
	const displayTooth = toothCode !== undefined ? String(toothCode) : (activeTeeth && activeTeeth.length > 0 ? activeTeeth.join(", ") : undefined);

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
			{/* ═══════════════════════════════════════════════════════════════════
			    1. DESKTOP TOOLBAR (md:flex - Screens > 768px)
			    ═══════════════════════════════════════════════════════════════════ */}
			<div className="hidden md:flex absolute top-0 left-0 right-0 z-30 pointer-events-none p-3 flex-col gap-2">
				{/* Top Bar: Title & Primary Actions */}
				<div
					className="pointer-events-auto flex items-center justify-between gap-3 px-3 py-2 rounded-xl backdrop-blur-md border shadow-md"
					style={{
						backgroundColor: "var(--paper-strong)",
						borderColor: "var(--line)",
						color: "var(--ink)",
					}}
				>
					{/* Left: Box Icon, Title & Clinical Badges */}
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="flex items-center gap-1.5 shrink-0">
							<Box className="w-4 h-4 text-[var(--primary-text)]" />
							<span className="text-sm font-bold tracking-tight whitespace-nowrap" style={{ color: "var(--ink)" }}>
								3D-скан челюстей
							</span>
						</div>

						{patientName && (
							<span
								className="text-xs font-semibold px-2 py-0.5 rounded-md truncate max-w-[280px]"
								style={{
									backgroundColor: "var(--primary-soft)",
									color: "var(--primary-text)",
									border: "1px solid var(--primary-line)",
								}}
								title={`Пациент: ${patientName}`}
							>
								{patientName}
							</span>
						)}

						{displayTooth && (
							<span
								className="text-xs font-mono font-bold px-2 py-0.5 rounded-md whitespace-nowrap"
								style={{
									backgroundColor: "var(--primary-soft)",
									color: "var(--primary-text)",
									border: "1px solid var(--primary-line)",
								}}
								title={`Зуб FDI: ${displayTooth}`}
								data-testid="viewer3d-tooth-badge"
							>
								{`Зуб №${displayTooth}`}
							</span>
						)}
					</div>

					{/* Right Actions: File, Reset, Popout, Lab Order, Fullscreen, Close */}
					<div className="flex items-center gap-2 shrink-0 ml-auto">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenFilePicker}
							title="Загрузить сканы челюстей (.ply, .stl, .obj, .zip)"
							data-testid="btn-open-3d-file"
							leftIcon={<FolderOpen className="w-3.5 h-3.5 text-[var(--muted)]" />}
						>
							Файл
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onResetCamera}
							title="Сброс камеры в анатомический ракурс"
							data-testid="btn-reset-camera"
							leftIcon={<RotateCcw className="w-3.5 h-3.5 text-[var(--muted)]" />}
						>
							Сброс камеры
						</DenteButton>

						{onPopout && !isStandalone && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onPopout}
								title="Открыть на 2-м мониторе врача/пациента"
								data-testid="btn-scan3d-popout"
								leftIcon={<ExternalLink className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
							>
								На 2-й монитор
							</DenteButton>
						)}

						{onOpenLabOrder && (
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								onClick={onOpenLabOrder}
								title="Создать зуботехнический наряд в лабораторию"
								data-testid="btn-create-lab-order-from-3d"
								leftIcon={<Send className="w-3.5 h-3.5" />}
							>
								В лабораторию
							</DenteButton>
						)}

						{onToggleFullscreen && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onToggleFullscreen}
								title={isFullscreen ? "Свернуть" : "На весь экран"}
								aria-label={isFullscreen ? "Свернуть" : "На весь экран"}
								leftIcon={isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
							/>
						)}

						{onClose && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onClose}
								title="Закрыть окно (Esc)"
								aria-label="Закрыть"
								data-testid="btn-close-3d-scan-modal"
								leftIcon={<X className="w-4 h-4" />}
							/>
						)}
					</div>
				</div>

				{/* Second Row: Segmented Controls for Layers, Materials, and Kinematics */}
				<div
					data-testid="dental3d-desktop-controls-row"
					className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl backdrop-blur-md border shadow-xs"
					style={{
						backgroundColor: "var(--paper-strong)",
						borderColor: "var(--line)",
						color: "var(--ink)",
					}}
				>
					{/* Group 1: Segmented Layer Toggles */}
					<div
						className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
						style={{
							backgroundColor: "var(--paper-soft)",
							borderColor: "var(--line-subtle)",
						}}
					>
						<span className="text-[10px] font-semibold px-2 tracking-wider flex items-center gap-1" style={{ color: "var(--ink-muted)" }}>
							<Layers className="w-3 h-3" />
							Слои:
						</span>

						{layerItems.map((layer) => {
							const isVisible = layerVisibility[layer.id];
							return (
								<DenteButton
									key={layer.id}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onToggleLayer(layer.id)}
									className={`h-7 px-2.5 text-xs ${
										isVisible
											? "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-semibold"
											: "text-[var(--ink-muted)]"
									}`}
									title={`Видимость слоя: ${layer.label}`}
									data-testid={`layer-toggle-${layer.id}`}
									leftIcon={isVisible ? <Eye className="w-3 h-3 text-[var(--primary-text)]" /> : <EyeOff className="w-3 h-3 text-[var(--muted)]" />}
								>
									{layer.label}
								</DenteButton>
							);
						})}
					</div>

					{/* Group 2: Segmented Material Mode Switcher */}
					<div
						className="flex items-center gap-1 p-0.5 rounded-lg border shrink-0"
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
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onChangeMaterialMode(mode.id)}
									className={`h-7 px-3 text-xs whitespace-nowrap ${
										isActive
											? "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-semibold shadow-xs"
											: "text-[var(--ink-muted)]"
									}`}
									title={`Режим отображения: ${mode.label}`}
									data-testid={`material-mode-${mode.id}`}
								>
									{mode.label}
								</DenteButton>
							);
						})}
					</div>

					{/* Group 3: Kinematic Bite & Caliper Buttons */}
					<div className="flex items-center gap-2 shrink-0 ml-auto">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onToggleBite}
							className={isBiteClosed ? "bg-[var(--primary-soft)] border-[var(--primary-line)] text-[var(--primary-text)] font-semibold" : ""}
							title={isBiteClosed ? "Челюсти сомкнуты в прикусе (нажмите, чтобы разомкнуть)" : "Челюсти разомкнуты для обзора окклюзии"}
							data-testid="btn-toggle-bite"
						>
							{isBiteClosed ? "Смыкание: Прикус" : "Разомкнуты"}
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onToggleCaliper}
							className={isCaliperActive ? "bg-[var(--warning-soft)] border-[var(--warning-line)] text-[var(--warning)] font-semibold" : ""}
							title="Микрометрический штангенциркуль — нажмите на 2 точки на челюсти для замера"
							data-testid="btn-toggle-caliper"
							leftIcon={<Ruler className="w-3.5 h-3.5" />}
						>
							Штангенциркуль
						</DenteButton>
					</div>
				</div>
			</div>

			{/* ═══════════════════════════════════════════════════════════════════
			    2. MOBILE TOOLBAR (md:hidden - Screens <= 768px, Apple HIG)
			    ═══════════════════════════════════════════════════════════════════ */}
			<Dental3dMobileToolbar
				patientName={patientName}
				displayTooth={displayTooth}
				layerVisibility={layerVisibility}
				onToggleLayer={onToggleLayer}
				materialMode={materialMode}
				onChangeMaterialMode={onChangeMaterialMode}
				isBiteClosed={isBiteClosed}
				onToggleBite={onToggleBite}
				isCaliperActive={isCaliperActive}
				onToggleCaliper={onToggleCaliper}
				onResetCamera={onResetCamera}
				onOpenFilePicker={onOpenFilePicker}
				onOpenLabOrder={onOpenLabOrder}
				onClose={onClose}
				isFullscreen={isFullscreen}
				hasModelsLoaded={hasModelsLoaded}
			/>

			{/* ═══════════════════════════════════════════════════════════════════
			    3. 3D CALIPER ACTIVE MEASUREMENT TOAST / HUD
			    ═══════════════════════════════════════════════════════════════════ */}
			<Dental3dCaliperToast
				isCaliperActive={isCaliperActive}
				caliperMeasurement={caliperMeasurement}
				onClearCaliper={onClearCaliper}
			/>
		</>
	);
};
