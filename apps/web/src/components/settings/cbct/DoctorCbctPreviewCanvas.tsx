import { Activity, Layers, Scan } from "lucide-react";
import React from "react";
import type { CbctVoxelVolume } from "../../radiology/cbctMprMath";
import { CBCT_QUICK_TISSUE_PRESETS } from "./cbctPreferencesTypes";
import { DenteButton, DenteSlider } from "../../ui";

interface DoctorCbctPreviewCanvasProps {
	previewTab: "axial" | "pano";
	onSelectTab: (tab: "axial" | "pano") => void;
	volume: CbctVoxelVolume | null;
	isLoading: boolean;
	loadStatus: string | null;
	axialCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	panoCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	onAxialWheel: (e: React.WheelEvent<HTMLCanvasElement>) => void;
	sliceZIndex: number;
	onSliceZChange: (z: number) => void;
	mprThicknessMm: number;
	panoThicknessMm: number;
	onApplyPreset: (ww: number, wl: number, g: number, air: number) => void;
}

export function DoctorCbctPreviewCanvas({
	previewTab, onSelectTab, volume, isLoading, loadStatus,
	axialCanvasRef, panoCanvasRef, onAxialWheel, sliceZIndex,
	onSliceZChange, mprThicknessMm, panoThicknessMm, onApplyPreset,
}: DoctorCbctPreviewCanvasProps) {
	return (
		<div className="lg:col-span-5 flex flex-col space-y-3">
			<div className="flex items-center justify-between bg-[var(--palette-graphite-900)] p-1 rounded-xl border border-[rgba(150,180,172,0.28)]">
				<div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--palette-graphite-950)] border border-[rgba(150,180,172,0.2)]">
					<DenteButton
						type="button"
						size="sm"
						variant={previewTab === "axial" ? "secondary" : "ghost"}
						onClick={() => onSelectTab("axial")}
						className={
							previewTab === "axial"
								? "!bg-[var(--palette-graphite-750)] hover:!bg-[var(--palette-graphite-750)] !border-[rgba(150,180,172,0.28)] shadow-xs !text-[var(--palette-graphite-100)]"
								: "!text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-850)]"
						}
						leftIcon={<Scan size={13} />}
					>
						<span>Аксиальный срез</span>
					</DenteButton>
					<DenteButton
						type="button"
						size="sm"
						variant={previewTab === "pano" ? "secondary" : "ghost"}
						onClick={() => onSelectTab("pano")}
						className={
							previewTab === "pano"
								? "!bg-[var(--palette-graphite-750)] hover:!bg-[var(--palette-graphite-750)] !border-[rgba(150,180,172,0.28)] shadow-xs !text-[var(--palette-graphite-100)]"
								: "!text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-850)]"
						}
						leftIcon={<Layers size={13} />}
					>
						<span>Панорама (ОПТГ)</span>
					</DenteButton>
				</div>
				<span className="text-[10px] text-[var(--palette-graphite-200)] font-mono px-2">
					{volume ? `${volume.dimensions.width}×${volume.dimensions.height}` : "Демо"}
				</span>
			</div>

			<div className="relative aspect-square w-full rounded-xl bg-black border border-[rgba(150,180,172,0.28)] overflow-hidden flex items-center justify-center">
				{isLoading && (
					<div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 backdrop-blur-xs text-xs text-[var(--palette-graphite-100)]">
						<Activity size={24} className="text-[var(--palette-teal-300)] animate-spin mb-2" />
						<span>{loadStatus || "Загружаем срезы КЛКТ"}</span>
					</div>
				)}
				<canvas
					ref={axialCanvasRef} width={320} height={320} onWheel={onAxialWheel}
					className={`w-full h-full object-contain cursor-ns-resize ${previewTab === "axial" ? "block" : "hidden"}`}
					title="Крутите колесо мыши для перемещения по Z-срезам"
				/>
				<canvas
					ref={panoCanvasRef} width={320} height={320}
					className={`w-full h-full object-contain ${previewTab === "pano" ? "block" : "hidden"}`}
				/>
				<div className="absolute top-2 left-2 z-10 pointer-events-none px-2 py-0.5 rounded bg-black/70 border border-[rgba(150,180,172,0.28)] text-[10px] font-mono text-[var(--palette-teal-200)]">
					{previewTab === "axial" ? `Z: ${sliceZIndex + 1} / ${volume?.dimensions.depth ?? 312} | Срез: ${mprThicknessMm.toFixed(1)} мм` : `ОПТГ Слой: ${panoThicknessMm.toFixed(1)} мм`}
				</div>
			</div>

			{previewTab === "axial" && volume && (
				<div className="space-y-1 bg-[var(--palette-graphite-900)] p-2.5 rounded-xl border border-[rgba(150,180,172,0.28)]">
					<div className="flex items-center justify-between text-[11px] text-[var(--palette-graphite-200)]">
						<span>Уровень среза (Z-ось):</span>
						<span className="font-mono text-[var(--palette-teal-200)] font-bold">#{sliceZIndex + 1} / {volume.dimensions.depth}</span>
					</div>
					<DenteSlider
						ariaLabel="Уровень среза Z"
						showValueBadge={false}
						min={0}
						max={Math.max(1, volume.dimensions.depth - 1)}
						step={1}
						value={sliceZIndex}
						onChange={onSliceZChange}
					/>
				</div>
			)}

			<div className="space-y-1.5 pt-1">
				<span className="text-[11px] font-semibold text-[var(--palette-graphite-200)] block">Быстрые пресеты тканей:</span>
				<div className="grid grid-cols-2 gap-1.5">
					{CBCT_QUICK_TISSUE_PRESETS.map((p) => (
						<DenteButton
							key={p.title}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onApplyPreset(p.ww, p.wl, p.gamma, p.air)}
							className="h-auto py-1.5 px-2 flex-col items-start text-left !bg-[var(--palette-graphite-900)] hover:!bg-[var(--palette-graphite-800)] !text-[var(--palette-graphite-100)] !border-[rgba(150,180,172,0.28)]"
						>
							<span className={`font-bold block ${p.colorClass}`}>{p.title}</span>
							<span className="text-[9px] text-[var(--palette-graphite-200)] font-normal">{p.subtitle}</span>
						</DenteButton>
					))}
				</div>
			</div>
		</div>
	);
}
