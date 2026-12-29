import { Sliders } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { PRIMARY_CLINICAL_RADIOLOGY_PRESETS } from "../cbctLutMath";
import { type SlabProjectionMode } from "../cbctMprMath";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton, DenteCheckbox, DenteSlider } from "../../ui";
import { CbctWlScopeToggle } from "../CbctLeftToolDock";

export interface CbctContrastPopoverProps {
	readonly isOpen?: boolean | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly mobileSheet?: boolean | undefined;
	readonly activePresetId?: string | undefined;
	readonly onSelectClinicalPreset?: ((presetId: string) => void) | undefined;
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;
	readonly windowWidth: number;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly windowLevel: number;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly windowScope?: "all" | "active" | undefined;
	readonly onChangeWindowScope?: ((scope: "all" | "active") => void) | undefined;
	readonly slabThicknessMm: number;
	readonly onChangeSlabThicknessMm?: ((th: number) => void) | undefined;
	readonly slabMode: SlabProjectionMode;
	readonly onChangeSlabMode?: ((mode: SlabProjectionMode) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((th: number) => void) | undefined;
	readonly panoTroughPreset?: "1mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly onSelectPanoTroughPreset?: ((preset: "1mm" | "12mm" | "variable" | "25mm") => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
	readonly gamma?: number | undefined;
	readonly onChangeGamma?: ((g: number) => void) | undefined;
	readonly denoiseAmount?: number | undefined;
	readonly onChangeDenoiseAmount?: ((amount: number) => void) | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly onChangeSharpenAmount?: ((amount: number) => void) | undefined;
	readonly metalArtifactReduction?: boolean | undefined;
	readonly onToggleMetalArtifactReduction?: ((next: boolean) => void) | undefined;
}

export function formatSlabModeLabel(mode: SlabProjectionMode): string {
	switch (mode) {
		case "single":
			return "Тонкий";
		case "average":
			return "Мягкий";
		case "sum":
			return "Сумма";
		case "minip":
			return "Воздушный";
		case "mip":
			return "MIP";
	}
}

const SLAB_MODE_OPTIONS: ReadonlyArray<{
	readonly id: SlabProjectionMode;
	readonly label: string;
	readonly title: string;
}> = [
	{
		id: "single",
		label: "Тонкий",
		title: "Одиночный тонкий чистый срез без наслоений",
	},
	{
		id: "average",
		label: "Интеграл",
		title: "Рентгеновский интеграл плотностей (Average IP)",
	},
	{
		id: "mip",
		label: "MIP",
		title: "Максимальная интенсивность (только для костных ориентиров)",
	},
	{
		id: "sum",
		label: "Сумма",
		title: "Рентгеновская суммация плотностей вдоль толстого слоя",
	},
];

export const CbctContrastPopover: React.FC<CbctContrastPopoverProps> = ({
	isOpen = true,
	onClose,
	mobileSheet = false,
	activePresetId,
	onSelectClinicalPreset,
	onSelectPreset,
	windowWidth,
	onChangeWindowWidth,
	windowLevel,
	onChangeWindowLevel,
	windowScope = "all",
	onChangeWindowScope,
	slabThicknessMm,
	onChangeSlabThicknessMm,
	slabMode,
	onChangeSlabMode,
	panoThicknessMm = 12.0,
	onChangePanoThicknessMm,
	panoTroughPreset,
	onSelectPanoTroughPreset,
	isUnsharpActive: _isUnsharpActive,
	onToggleUnsharp: _onToggleUnsharp,
	gamma = 1.0,
	onChangeGamma,
	denoiseAmount = 0,
	onChangeDenoiseAmount,
	sharpenAmount = 0,
	onChangeSharpenAmount,
	metalArtifactReduction = false,
	onToggleMetalArtifactReduction,
}) => {
	if (!isOpen) return null;
	const handleSelectPreset = onSelectPreset ?? onSelectClinicalPreset;

	const handleOpenTuner = () => {
		const url = new URL(window.location.href);
		url.searchParams.set("cbct", "tuner");
		window.history.pushState({}, "", url.toString());
		useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
	};

	const isVariableTrough = panoTroughPreset === "variable";
	const handlePanoThicknessSliderChange = (nextMm: number) => {
		if (isVariableTrough) {
			const fixedPreset =
				Math.abs(nextMm - 1.0) <= 0.15
					? "1mm"
					: Math.abs(nextMm - 25.0) <= 0.5
						? "25mm"
						: "12mm";
			onSelectPanoTroughPreset?.(fixedPreset);
		}
		onChangePanoThicknessMm?.(nextMm);
	};

	const handleReset = () => {
		handleSelectPreset?.("standard");
		onChangeWindowWidth?.(4025);
		onChangeWindowLevel?.(525);
		onChangeSlabThicknessMm?.(1.0);
		onChangeSlabMode?.("single");
		if (isVariableTrough) {
			onSelectPanoTroughPreset?.("12mm");
		}
		onChangePanoThicknessMm?.(12.0);
		onChangeGamma?.(1.0);
		onChangeDenoiseAmount?.(0);
		onChangeSharpenAmount?.(0);
		onToggleMetalArtifactReduction?.(false);
	};

	const formatThicknessMm = (mm: number): string =>
		`${String(mm).replace(".", ",")} мм`;

	const controlsBody = (
		<>
			{/* Клинические базовые пресеты (единый SSOT ПК ↔ Мобайл: 8 пресетов) */}
			<div className="flex flex-col gap-1.5">
				<span className="text-xs font-semibold text-[#cbd5e1]">
					Пресеты снимка
				</span>
				<div className="grid grid-cols-2 gap-2">
					{PRIMARY_CLINICAL_RADIOLOGY_PRESETS.map((pr) => {
						const isSelected =
							activePresetId === pr.id ||
							(activePresetId === undefined &&
								Math.abs(windowWidth - pr.windowWidth) <= 50 &&
								Math.abs(windowLevel - pr.windowLevel) <= 30);
						const modeRu = formatSlabModeLabel(pr.slabMode);
						return (
							<DenteButton
								key={pr.id}
								type="button"
								variant="secondary"
								size="sm"
								multiline
								aria-pressed={isSelected}
								onClick={() => {
									handleSelectPreset?.(pr.id);
									onChangeWindowWidth?.(pr.windowWidth);
									onChangeWindowLevel?.(pr.windowLevel);
									onChangeSlabThicknessMm?.(pr.slabThicknessMm);
									onChangeSlabMode?.(pr.slabMode);
									onChangePanoThicknessMm?.(pr.panoThicknessMm);
								}}
								className={`max-md:min-h-[48px] px-3 py-2 rounded-xl text-xs font-medium items-start text-left ${
									isSelected
										? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] [&.dente-ui-btn]:text-[#f1f5f9] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
										: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#f1f5f9] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
								}`}
								title={pr.descriptionRu}
								data-testid={pr.testId}
							>
								<span className="flex flex-col gap-0.5 leading-tight text-left w-full">
									<span className="text-[13px] font-semibold text-[#f1f5f9]">{pr.shortLabel}</span>
									<span className={`text-[11px] font-sans tabular-nums ${isSelected ? "text-[#99f6e4]" : "text-[#cbd5e1]"}`}>
										{formatThicknessMm(pr.slabThicknessMm)} · {modeRu}
									</span>
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Толщина среза (MPR / Slab) */}
			{onChangeSlabThicknessMm && (
				<div className="flex flex-col gap-1.5">
					<div className="flex justify-between items-center text-xs font-semibold text-[#cbd5e1]">
						<span>Толщина среза</span>
						<span className="font-sans tabular-nums text-[#99f6e4] font-semibold">
							{formatThicknessMm(slabThicknessMm)}
						</span>
					</div>
					<div className="grid grid-cols-3 gap-1.5">
						{[0.5, 1.0, 2.0, 3.0, 5.0, 10.0].map((th) => {
							const isCur = Math.abs(slabThicknessMm - th) < 0.05;
							return (
								<DenteButton
									key={th}
									type="button"
									variant="secondary"
									size="sm"
									aria-pressed={isCur}
									onClick={() => onChangeSlabThicknessMm(th)}
									className={`h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] py-0.5 px-2.5 rounded-xl text-center text-xs font-medium font-sans tabular-nums w-full whitespace-nowrap ${
										isCur
											? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
											: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
									}`}
									data-testid={`cbct-header-slab-thickness-${th}`}
									title={`Толщина среза ${formatThicknessMm(th)}`}
								>
									{formatThicknessMm(th)}
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{/* Слайдер слоя ОПТГ панорамы */}
			{onChangePanoThicknessMm && (
				<DenteSlider
					label="Слой панорамы"
					min={1.0}
					max={25.0}
					step={0.5}
					value={panoThicknessMm ?? 12.0}
					unit="мм"
					formatValue={(val) => val.toFixed(1).replace(".", ",")}
					onChange={handlePanoThicknessSliderChange}
					hint={
						isVariableTrough
							? "Сейчас слой подбирается по дуге. Сдвиг задаст общую толщину вручную."
							: undefined
					}
					showMinMax
					testId="cbct-header-slider-pano-thickness"
					ariaLabel="Слой ОПТГ (1,0–25,0 мм)"
				/>
			)}

			{/* Режим среза */}
			{onChangeSlabMode && (
				<div className="flex flex-col gap-1.5">
					<span className="text-xs font-semibold text-[#cbd5e1]">
						Режим среза
					</span>
					<div className="grid grid-cols-2 gap-1.5">
						{SLAB_MODE_OPTIONS.map((m) => {
							const isCur = slabMode === m.id;
							return (
								<DenteButton
									key={m.id}
									type="button"
									variant="secondary"
									size="sm"
									aria-pressed={isCur}
									onClick={() => onChangeSlabMode(m.id)}
									className={`h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] py-1 px-2.5 rounded-xl text-center text-xs font-medium w-full whitespace-nowrap ${
										isCur
											? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
											: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
									}`}
									title={m.title}
									data-testid={`cbct-header-slab-mode-${m.id}`}
								>
									{m.label}
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{/* Слайдеры Window Width / Window Level */}
			<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
				{onChangeWindowScope && (
					<CbctWlScopeToggle
						windowScope={windowScope}
						onChangeWindowScope={onChangeWindowScope}
					/>
				)}
				<DenteSlider
					label="Контраст (ширина окна)"
					min={400}
					max={6000}
					step={50}
					value={windowWidth}
					unit="HU"
					onChange={(val) => onChangeWindowWidth?.(val)}
					showMinMax
					testId="cbct-header-slider-ww"
				/>

				<DenteSlider
					label="Яркость (уровень окна)"
					min={-1000}
					max={3000}
					step={25}
					value={windowLevel}
					unit="HU"
					onChange={(val) => onChangeWindowLevel?.(val)}
					showMinMax
					testId="cbct-header-slider-wl"
				/>
			</div>

			{(onChangeGamma || onChangeDenoiseAmount || onChangeSharpenAmount || onToggleMetalArtifactReduction || _onToggleUnsharp) && (
				<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
					<span className="text-[11px] font-semibold text-[var(--ink-2)]">
						Качество среза
					</span>
					{onChangeGamma && (
						<DenteSlider
							label="Гамма"
							min={0.4}
							max={2.4}
							step={0.05}
							value={gamma}
							formatValue={(val) => val.toFixed(2).replace(".", ",")}
							onChange={onChangeGamma}
							showMinMax
							testId="cbct-header-slider-gamma"
						/>
					)}
					{onChangeDenoiseAmount && (
						<DenteSlider
							label="Шумоподавление"
							min={0}
							max={1}
							step={0.05}
							value={denoiseAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeDenoiseAmount}
							showMinMax
							testId="cbct-header-slider-denoise"
						/>
					)}
					{onChangeSharpenAmount && (
						<DenteSlider
							label="Резкость"
							min={0}
							max={1}
							step={0.05}
							value={sharpenAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeSharpenAmount}
							showMinMax
							testId="cbct-header-slider-sharpen"
						/>
					)}
					{onToggleMetalArtifactReduction && (
						<DenteCheckbox
							checked={metalArtifactReduction}
							onCheckedChange={onToggleMetalArtifactReduction}
							label="Меньше полос от металла"
							data-testid="cbct-header-toggle-metal-reduction"
						/>
					)}
					{!onChangeSharpenAmount && _onToggleUnsharp && (
						<DenteCheckbox
							checked={Boolean(_isUnsharpActive)}
							onCheckedChange={() => _onToggleUnsharp()}
							label="Повысить резкость"
							data-testid="cbct-header-toggle-unsharp"
						/>
					)}
				</div>
			)}
		</>
	);

	if (mobileSheet && typeof document !== "undefined") {
		return createPortal(
			<div
				data-radiology-darkroom="true"
				data-theme="dark"
				style={{ colorScheme: "dark" }}
			>
				<MobileBottomSheet
					isOpen={isOpen}
					onClose={onClose ?? (() => {})}
					title="Яркость и контраст"
					testId="cbct-contrast-sheet"
					footer={
						<div className="flex items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={handleReset}
								className="min-h-[44px] h-11 px-4 rounded-xl flex-1"
							>
								Сбросить
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={() => onClose?.()}
								className="min-h-[44px] h-11 px-4 rounded-xl flex-1"
							>
								Готово
							</DenteButton>
						</div>
					}
				>
					<div
						className="flex flex-col gap-3.5 pb-5 text-[var(--ink)]"
						data-testid="cbct-contrast-controls-popover"
					>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={handleOpenTuner}
							className="min-h-[44px] h-11 px-3 rounded-xl text-sm font-medium [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
							title="Открыть ручную настройку КЛКТ"
							data-testid="cbct-header-tuner-btn"
							leftIcon={<Sliders className="w-4 h-4 text-[#5eead4]" />}
						>
							Ручная настройка
						</DenteButton>
						{controlsBody}
					</div>
				</MobileBottomSheet>
			</div>,
			document.body,
		);
	}

	return (
		<div
			data-radiology-darkroom="true"
			data-theme="dark"
			style={{ colorScheme: "dark" }}
			className="absolute right-0 top-full mt-1.5 w-[calc(100vw-24px)] sm:w-80 max-w-[340px] max-h-[calc(100vh-80px)] overflow-y-auto bg-[#0f1614] border border-[var(--line-strong)] rounded-xl shadow-2xl p-3 z-50 block space-y-2.5 text-[var(--ink)]"
			data-testid="cbct-contrast-controls-popover"
		>
			<div className="flex items-center justify-between text-xs font-bold text-[var(--ink)] border-b border-[var(--line)] pb-1.5">
				<span className="flex items-center gap-1.5">
					<Sliders className="w-3.5 h-3.5 text-[#5eead4]" />
					Настройка яркости и контраста
				</span>
				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenTuner}
						className="h-8 min-h-[32px] px-2.5 py-0.5 text-[11px] font-semibold [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#99f6e4]"
						title="Открыть ручную настройку КЛКТ"
						data-testid="cbct-header-tuner-btn"
					>
						Настройка
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						className="h-8 min-h-[32px] px-2.5 py-0.5 text-[11px] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#e2e8f0]"
						title="Сбросить настройки яркости и контраста к стандартным"
					>
						Сбросить
					</DenteButton>
				</div>
			</div>
			{controlsBody}
		</div>
	);
};
