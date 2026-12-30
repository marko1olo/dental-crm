/**
 * DENTE CRM — CBCT 3D Volume Header Toolbar (Layer 4 Presentation)
 * Standards: DICOM Part 3 PS 3.3, Planmeca Romexis 6.x
 */

import {
	ChevronDown,
	CircleDot,
	Compass,
	Layers,
	Maximize2,
	Minimize2,
	RotateCcw,
	Scissors,
	SlidersHorizontal,
} from "lucide-react";
import React from "react";
import {
	CbctSkullProjectionsToolbar,
	type SkullProjectionKey,
	SkullSvgIcon,
} from "../CbctSkullProjectionsToolbar";
import {
	ALL_CBCT_VOLUME_3D_PRESETS,
	getVolume3DPreset,
	type Volume3DPresetId,
	type Volume3DPresetSpec,
} from "../cbctVolume3DMath";
import { EXTRA_SKULL_PROJECTIONS } from "./constants";
import type { ExtraSkullProjectionItem } from "./types";
import { DenteButton } from "../../../ui";

export interface CbctVolume3DHeaderToolbarProps {
	readonly switcherSlot?: React.ReactNode;
	readonly activePreset: Volume3DPresetId;
	readonly onSelectPreset: (presetId: Volume3DPresetId) => void;
	readonly isPresetOpen: boolean;
	readonly onTogglePresetOpen: () => void;
	readonly isProjectionsMenuOpen: boolean;
	readonly onToggleProjectionsMenuOpen: () => void;
	readonly onSetOrientation: (orientation: "coronal" | "sagittal" | "isometric") => void;
	readonly onSelectExtraProjection: (projection: ExtraSkullProjectionItem) => void;
	readonly isCoronalActive: boolean;
	readonly isSagittalActive: boolean;
	readonly isIsometricActive: boolean;
	readonly isExtraActive: boolean;
	readonly activeExtraProjection?: ExtraSkullProjectionItem | undefined;
	readonly isAngleNear: (targetYaw: number, targetPitch: number, tolerance?: number) => boolean;
	readonly isClippingOpen: boolean;
	readonly hasActiveClipping: boolean;
	readonly onToggleClipping: () => void;
	readonly implantCountMode: "quad" | "single";
	readonly onToggleImplantCountMode: () => void;
	readonly hideImplants?: boolean | undefined;
	readonly isMarActive: boolean;
	readonly onToggleMarActive: () => void;
	readonly onResetCamera: () => void;
	readonly isMaximized?: boolean;
	readonly onToggleMaximize?: (() => void) | undefined;
}

export const CbctVolume3DHeaderToolbar: React.FC<CbctVolume3DHeaderToolbarProps> = ({
	switcherSlot,
	activePreset,
	onSelectPreset,
	isPresetOpen,
	onTogglePresetOpen,
	isProjectionsMenuOpen,
	onToggleProjectionsMenuOpen,
	onSetOrientation,
	onSelectExtraProjection,
	isCoronalActive,
	isSagittalActive,
	isIsometricActive,
	isExtraActive,
	activeExtraProjection,
	isAngleNear,
	isClippingOpen,
	hasActiveClipping,
	onToggleClipping,
	implantCountMode,
	onToggleImplantCountMode,
	hideImplants = false,
	isMarActive,
	onToggleMarActive,
	onResetCamera,
	isMaximized = false,
	onToggleMaximize,
}) => {
	const activePresetSpec = getVolume3DPreset(activePreset === "airway" ? "skull" : activePreset);

	return (
		<div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-auto z-20 gap-1.5 min-w-0">
			{/* Left: Switcher slot (3D Объем vs Панорама ОПТГ) */}
			{switcherSlot}

			{/* Right: Presets, Angles & Reset */}
			<div className="h-9 min-h-[34px] max-h-[36px] min-w-0 max-w-full overflow-x-auto no-scrollbar flex items-center gap-0.5 bg-[var(--paper-strong)]/95 backdrop-blur-md px-1 py-0.5 rounded-lg border border-[var(--line)] shadow-lg select-none">
				{/* Compact Preset Selector Popover */}
				<div className="relative shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onTogglePresetOpen}
						className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 rounded-md gap-1 group ${
							isPresetOpen
								? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)]"
								: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] border border-[var(--line)]"
						}`}
						data-testid="cbct-volume-3d-preset-trigger"
						title={`3D Пресет плотности: ${activePresetSpec.label} (${activePresetSpec.huMin}..${activePresetSpec.huMax} HU)`}
						aria-label={`3D Пресет: ${activePresetSpec.label}`}
						leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--palette-teal-200)] transition-transform group-hover:scale-105" />}
						rightIcon={<ChevronDown
							className={`w-2.5 h-2.5 text-[var(--ink-muted)] transition-transform ${
								isPresetOpen ? "rotate-180" : ""
							}`}
						/>}
					>
						<span className="text-[11px] font-semibold text-[var(--ink)] leading-normal py-0.5 whitespace-nowrap">
							{activePresetSpec.shortLabel}
						</span>
					</DenteButton>

					{isPresetOpen && (
						<div
							className="absolute left-0 top-full mt-1 z-40 bg-[var(--paper-strong)] backdrop-blur-md p-1.5 rounded-lg border border-[var(--line)] shadow-xl flex flex-col gap-1 min-w-[150px]"
							data-testid="cbct-volume-3d-presets-menu"
						>
							{ALL_CBCT_VOLUME_3D_PRESETS.filter((p) => p.id !== "airway").map((p) => {
								const isSelected = p.id === activePreset;
								return (
									<DenteButton
										key={p.id}
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => onSelectPreset(p.id)}
										title={`${p.label}: ${p.description} (${p.huMin}..${p.huMax} HU)`}
										className={`w-full h-auto px-2 py-1 rounded-md text-[11px] font-medium text-left justify-between ${
											isSelected
												? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] font-semibold border border-[rgba(94,234,212,0.45)]"
												: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
										}`}
										data-testid={`cbct-preset-chip-${p.id}`}
									>
										<span>{p.label}</span>
										<span className="font-mono text-[11px] text-[var(--ink-muted)]">
											{p.huMin} HU
										</span>
									</DenteButton>
								);
							})}
						</div>
					)}
				</div>

				<div className="hidden @[640px]:block w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

				{/* Quick Direct VR Preset Pills (shown in full/wide pane so narrow quad panes never clip Clipping) */}
				<div className="hidden @[760px]:flex items-center gap-0.5 shrink-0">
					{(
						[
							{ id: "skull" as const, label: "Кость и зубы" },
							{ id: "transparent_skull" as const, label: "Прозрачная кость" },
							{ id: "mip" as const, label: "MIP" },
						] as const
					).map((vp) => {
						const isVpActive = activePreset === vp.id;
						return (
							<DenteButton
								key={vp.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onSelectPreset(vp.id)}
								data-testid={`cbct-3d-quick-preset-${vp.id}`}
								className={`h-7 min-h-0 px-2 rounded-md text-[11px] whitespace-nowrap border transition-colors ${
									isVpActive
										? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
										: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)]"
								}`}
							>
								{vp.label}
							</DenteButton>
						);
					})}
				</div>

				<div className="hidden @[640px]:block w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

				{/* Проекции черепа с анатомическими векторными иконками */}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSetOrientation("coronal")}
					title="Фас: фронтальная проекция (0°, 0°)"
					aria-label="Фас"
					className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 @[840px]:[&.dente-ui-btn]:w-auto @[840px]:[&.dente-ui-btn]:px-2 gap-1 rounded-md group shrink-0 border ${
						isCoronalActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
					}`}
					data-testid="cbct-btn-orientation-coronal"
					leftIcon={<SkullSvgIcon
						projection="anterior"
						className={`w-3.5 h-3.5 transition-colors ${
							isCoronalActive
								? "text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
						}`}
					/>}
				>
					<span className="hidden @[840px]:inline text-[11px] font-medium whitespace-nowrap">Фас</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSetOrientation("sagittal")}
					title="Профиль: боковая проекция (90°, 0°)"
					aria-label="Профиль"
					className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 @[840px]:[&.dente-ui-btn]:w-auto @[840px]:[&.dente-ui-btn]:px-2 gap-1 rounded-md group shrink-0 border ${
						isSagittalActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
					}`}
					data-testid="cbct-btn-orientation-sagittal"
					leftIcon={<SkullSvgIcon
						projection="right_lateral"
						className={`w-3.5 h-3.5 transition-colors ${
							isSagittalActive
								? "text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
						}`}
					/>}
				>
					<span className="hidden @[840px]:inline text-[11px] font-medium whitespace-nowrap">Бок</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSetOrientation("isometric")}
					title="3D-реконструкция челюсти: ракурс 3/4 (45°, 15°)"
					aria-label="3/4"
					className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 @[840px]:[&.dente-ui-btn]:w-auto @[840px]:[&.dente-ui-btn]:px-2 gap-1 rounded-md group shrink-0 border ${
						isIsometricActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
					}`}
					data-testid="cbct-btn-orientation-isometric"
					leftIcon={<SkullSvgIcon
						projection="right_oblique"
						className={`w-3.5 h-3.5 transition-colors ${
							isIsometricActive
								? "text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
						}`}
					/>}
				>
					<span className="hidden @[840px]:inline text-[11px] font-medium whitespace-nowrap">3/4</span>
				</DenteButton>

				{/* Extra Projections Dropdown */}
				<div className="relative shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onToggleProjectionsMenuOpen}
						title={`Дополнительные проекции: ${
							activeExtraProjection
								? activeExtraProjection.label
								: "Затылок, Левый профиль, Сверху, Снизу, 3/4L"
						}`}
						aria-label="Дополнительные проекции черепа"
						className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-1.5 rounded-md gap-0.5 group shrink-0 border ${
							isExtraActive || isProjectionsMenuOpen
								? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
								: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
						}`}
						data-testid="cbct-btn-projections-more"
						leftIcon={<Compass
							className={`w-3.5 h-3.5 transition-colors ${
								isExtraActive || isProjectionsMenuOpen
									? "text-[var(--palette-teal-200)]"
									: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
							}`}
						/>}
					>
						<span className="hidden @[840px]:inline text-[11px] font-medium whitespace-nowrap">
							{activeExtraProjection ? activeExtraProjection.label : "Ракурс"}
						</span>
						<ChevronDown
							className={`w-2.5 h-2.5 inline transition-transform ${
								isProjectionsMenuOpen ? "rotate-180" : ""
							}`}
						/>
					</DenteButton>

					{isProjectionsMenuOpen && (
						<div
							className="absolute right-0 top-full mt-1 z-40 bg-[var(--paper-strong)] backdrop-blur-md p-1.5 rounded-lg border border-[var(--line)] shadow-xl flex flex-col gap-1 min-w-[160px]"
							data-testid="cbct-projections-more-menu"
						>
							{EXTRA_SKULL_PROJECTIONS.map((p) => {
								const isSelected = isAngleNear(p.yaw, p.pitch, 15);
								return (
									<DenteButton
										key={p.id}
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => onSelectExtraProjection(p)}
										title={p.tooltip}
										className={`w-full h-auto px-2 py-1 rounded-md text-[10px] font-medium text-left justify-between gap-2 ${
											isSelected
												? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] font-semibold border border-[rgba(94,234,212,0.45)]"
												: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] border border-transparent"
										}`}
										data-testid={p.testId}
									>
										<span className="flex items-center gap-1.5">
											<SkullSvgIcon
												projection={p.id as SkullProjectionKey}
												className="w-3.5 h-3.5 text-[var(--palette-teal-200)]"
											/>
											<span>{p.label}</span>
										</span>
										<span className="font-mono text-[11px] text-[var(--ink-muted)]">
											{p.yaw}°
										</span>
									</DenteButton>
								);
							})}
						</div>
					)}
				</div>

				<div className="w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

				{/* Clipping Box Toggle Button */}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleClipping}
					title="Отсечение 3D-области по осям X / Y / Z"
					className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:px-0 @[840px]:[&.dente-ui-btn]:w-auto @[840px]:[&.dente-ui-btn]:px-2 rounded-md relative group gap-1 border ${
						isClippingOpen || hasActiveClipping
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
					}`}
					data-testid="cbct-btn-toggle-clipping"
					aria-label="Обрезка X/Y/Z"
					leftIcon={<Scissors
						className={`w-3.5 h-3.5 transition-colors ${
							isClippingOpen || hasActiveClipping
								? "text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
						}`}
					/>}
				>
					<span className="hidden @[840px]:inline text-[11px] font-medium whitespace-nowrap">Обрезка</span>
					{hasActiveClipping && (
						<span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--palette-teal-300)]" />
					)}
				</DenteButton>

				{!hideImplants && (
					<>
						<div className="w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

						{/* Implants Jaw Selector Toggle */}
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onToggleImplantCountMode}
							title={
								implantCountMode === "quad"
									? "Показаны опорные имплантаты в кости. Нажмите для режима 1 имплантата"
									: "Показан 1 активный имплантат. Нажмите для обзора опор"
							}
							className={`[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-1.5 rounded-md relative gap-1 group border ${
								implantCountMode === "quad"
									? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
									: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
							}`}
							data-testid="cbct-volume-3d-implant-toggle"
							aria-label={
								implantCountMode === "quad" ? "4 импланта" : "1 имплант"
							}
							leftIcon={<CircleDot
								className={`w-3.5 h-3.5 transition-colors ${
									implantCountMode === "quad"
										? "text-[var(--palette-teal-200)]"
										: "text-[var(--ink-muted)] group-hover:text-[var(--ink)]"
								}`}
							/>}
						>
							<span
								className={`text-[11px] font-bold font-mono px-1.5 py-0.5 rounded leading-none transition-colors ${
									implantCountMode === "quad"
										? "bg-[var(--paper)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.45)]"
										: "bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
								}`}
							>
								{implantCountMode === "quad" ? "4 опоры" : "1 опора"}
							</span>
						</DenteButton>
					</>
				)}

				<div className="w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

				{/* Metal Artifact Filter Toggle */}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleMarActive}
					title={
						isMarActive
							? "Подавление металлического фона активно"
							: "Включить подавление металлического фона"
					}
					className={`[&.dente-ui-btn]:w-7 [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 rounded-md relative group border ${
						isMarActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]"
					}`}
					data-testid="cbct-volume-3d-mar-toggle"
					aria-label="Фильтр металла"
					leftIcon={<SlidersHorizontal
						className="w-3.5 h-3.5 text-current transition-colors"
					/>}
				>
					<span
						className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full transition-colors ${
							isMarActive
								? "bg-[var(--primary)]"
								: "bg-[var(--line)]"
						}`}
					/>
					<span className="sr-only">Фильтр металла</span>
				</DenteButton>

				<div className="hidden @[640px]:block w-[1px] h-4 bg-[var(--line)] mx-0.5 shrink-0" />

				{/* Reset 3D Camera Button */}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onResetCamera}
					title="Сбросить положение камеры 3D объема"
					aria-label="Сброс камеры 3D"
					className="[&.dente-ui-btn]:w-7 [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] border border-[var(--line)] bg-[var(--paper-soft)] shrink-0"
					data-testid="cbct-btn-reset-3d-camera"
				>
					<RotateCcw className="w-3.5 h-3.5" />
				</DenteButton>

				{/* Maximize / Restore Button */}
				{onToggleMaximize && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onToggleMaximize();
						}}
						title={
							isMaximized
								? "Свернуть в сетку (Esc)"
								: "Развернуть 3D объем на весь экран"
						}
						className="[&.dente-ui-btn]:w-7 [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] border border-[var(--line)] bg-[var(--paper-soft)] shrink-0"
						data-testid={
							isMaximized
								? "btn-viewport-collapse-volume3d"
								: "btn-viewport-expand-volume3d"
						}
						{...{ "data-legacy-testid": "cbct-btn-toggle-maximize-3d" }}
						/* data-testid="cbct-btn-toggle-maximize-3d" */
						/* data-testid="cbct-viewport-container-volume3d" */
						data-expand-testid="btn-viewport-expand-volume3d"
						data-collapse-testid="btn-viewport-collapse-volume3d"
						aria-label={isMaximized ? "Свернуть 3D" : "Развернуть 3D"}
					>
						{isMaximized ? (
							<Minimize2 className="w-3.5 h-3.5" />
						) : (
							<Maximize2 className="w-3.5 h-3.5" />
						)}
					</DenteButton>
				)}
			</div>
		</div>
	);
};
