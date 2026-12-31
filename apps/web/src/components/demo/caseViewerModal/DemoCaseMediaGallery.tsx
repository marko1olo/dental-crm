/**
 * @file DemoCaseMediaGallery.tsx
 * @description Галерея До/После: КТ срезы со сплиттером, фотопротокол, радиовизиограммы и 3D STL сканы.
 * Layer 4: Презентационный компонент мультимедиа (МАНДАТ 8y, МАНДАТ 8n).
 */

import React, { useState } from "react";
import {
	Camera,
	Columns,
	Eye,
	Layers,
	Maximize2,
	Sliders,
	Split,
	ZoomIn,
} from "lucide-react";
import type { DemoCaseMediaItem } from "./types.js";
import { DenteButton, DenteSlider } from "../../ui";

export interface DemoCaseMediaGalleryProps {
	readonly media: DemoCaseMediaItem[];
}

export const DemoCaseMediaGallery: React.FC<DemoCaseMediaGalleryProps> = ({ media }) => {
	const [activeMediaId, setActiveMediaId] = useState<string>(media[0]?.id || "");
	const [splitPercent, setSplitPercent] = useState<number>(50);
	const [currentSlice, setCurrentSlice] = useState<number>(32);
	const [viewMode, setViewMode] = useState<"split" | "side" | "toggle">("split");
	const [showAfterOnly, setShowAfterOnly] = useState<boolean>(false);
	const [contrastWindow, setContrastWindow] = useState<"bone" | "soft" | "implant">("bone");

	const activeItem = media.find((m) => m.id === activeMediaId) || media[0];

	if (!activeItem) {
		return (
			<div
				data-testid="demo-media-gallery"
				style={{
					padding: "24px",
					textAlign: "center",
					color: "var(--muted)",
				}}
			>
				Снимки и фото для этого кейса пока не добавлены.
			</div>
		);
	}

	return (
		<div
			data-testid="demo-media-gallery"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "14px",
			}}
		>
			{/* Переключатель вкладок медиа-файлов кейса */}
			<div className="flex gap-2 flex-wrap items-center justify-between">
				<div className="flex gap-1.5 flex-wrap">
					{media.map((item) => {
						const isSelected = item.id === activeItem.id;
						return (
							<DenteButton
								key={item.id}
								type="button"
								variant={isSelected ? "secondary" : "ghost"}
								size="sm"
								onClick={() => {
									setActiveMediaId(item.id);
									if (item.currentSlice) {
										setCurrentSlice(item.currentSlice);
									}
								}}
								className={
									isSelected
										? "!bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text)] font-semibold"
										: "border border-[var(--line)]"
								}
								leftIcon={
									item.type === "ct_slice"
										? <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										: item.type === "photo_before_after"
											? <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											: item.type === "xray_visio"
												? <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
												: item.type === "stl_3d"
													? <Maximize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
													: undefined
								}
							>
								{item.title}
							</DenteButton>
						);
					})}
				</div>

				{/* Панель режимов сравнения */}
				<div className="flex gap-1 items-center">
					<DenteButton
						type="button"
						variant={viewMode === "split" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setViewMode("split")}
						title="Сплит-шторка"
						className={viewMode === "split" ? "!bg-[var(--teal-surface)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}
						leftIcon={<Split className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						Сплит
					</DenteButton>

					<DenteButton
						type="button"
						variant={viewMode === "side" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setViewMode("side")}
						title="Бок о бок"
						className={viewMode === "side" ? "!bg-[var(--teal-surface)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}
						leftIcon={<Columns className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						Бок о бок
					</DenteButton>

					<DenteButton
						type="button"
						variant={viewMode === "toggle" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => {
							setViewMode("toggle");
							setShowAfterOnly(!showAfterOnly);
						}}
						title="Переключение До и После"
						className={viewMode === "toggle" ? "!bg-[var(--teal-surface)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}
					>
						{showAfterOnly ? "После" : "До"}
					</DenteButton>
				</div>
			</div>

			{/* Интерактивный экран сравнения */}
			<div
				data-testid="demo-photo-compare"
				style={{
					background: "var(--paper-strong)",
					border: "1px solid var(--line)",
					borderRadius: "10px",
					padding: "16px",
					display: "flex",
					flexDirection: "column",
					gap: "12px",
				}}
			>
				{/* Режим 1: Сплит-шторка со слайдером */}
				{viewMode === "split" && (
					<div data-testid="demo-ct-split">
						<div
							style={{
								position: "relative",
								height: "260px",
								borderRadius: "8px",
								overflow: "hidden",
								background: "var(--paper-strong)",
								color: "var(--ink)",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
							}}
						>
							{/* Левая сторона (До) */}
							<div
								style={{
									position: "absolute",
									inset: 0,
									width: `${splitPercent}%`,
									overflow: "hidden",
									borderRight: "2px solid var(--primary)",
									background: "var(--paper-soft)",
									padding: "16px",
									display: "flex",
									flexDirection: "column",
									justifyContent: "space-between",
									boxSizing: "border-box",
									zIndex: 1,
								}}
							>
								<div
									style={{
										background: "var(--bad-bg)",
										border: "1px solid var(--bad-line)",
										color: "var(--bad-fg)",
										padding: "3px 8px",
										borderRadius: "4px",
										fontSize: "11px",
										fontWeight: 700,
										alignSelf: "flex-start",
									}}
								>
									ДО: {activeItem.beforeLabel}
								</div>
								<div style={{ fontSize: "12px", color: "var(--muted)" }}>
									{activeItem.beforeDesc}
								</div>
							</div>

							{/* Правая сторона (После) */}
							<div
								style={{
									position: "absolute",
									inset: 0,
									background: "var(--ok-bg)",
									padding: "16px",
									display: "flex",
									flexDirection: "column",
									justifyContent: "space-between",
									boxSizing: "border-box",
									paddingLeft: `calc(${splitPercent}% + 16px)`,
								}}
							>
								<div
									style={{
										background: "var(--paper)",
										border: "1px solid var(--ok-border)",
										color: "var(--ok-fg)",
										padding: "3px 8px",
										borderRadius: "4px",
										fontSize: "11px",
										fontWeight: 700,
										alignSelf: "flex-start",
									}}
								>
									ПОСЛЕ: {activeItem.afterLabel}
								</div>
								<div style={{ fontSize: "12px", color: "var(--ink)" }}>
									{activeItem.afterDesc}
								</div>
							</div>

							{/* Интерактивная разделительная метка */}
							<div
								style={{
									position: "absolute",
									left: `${splitPercent}%`,
									top: "50%",
									transform: "translate(-50%, -50%)",
									width: "28px",
									height: "28px",
									borderRadius: "50%",
									background: "var(--primary)",
									color: "var(--primary-fg)",
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									zIndex: 10,
									boxShadow: "0 0 0 2px var(--paper), var(--shadow-2)",
									pointerEvents: "none",
								}}
							>
								<Split size={14} className="text-current shrink-0" aria-hidden="true" />
							</div>
						</div>

						{/* Слайдер сплиттера */}
						<div
							style={{
								display: "flex",
								alignItems: "center",
								gap: "10px",
								marginTop: "10px",
							}}
						>
							<span style={{ fontSize: "11px", color: "var(--muted)" }}>
								До (0%)
							</span>
							<DenteSlider
								min={5}
								max={95}
								value={splitPercent}
								onChange={setSplitPercent}
								showValueBadge={false}
								ariaLabel="Разделение До и После"
								className="flex-1"
							/>
							<span style={{ fontSize: "11px", color: "var(--muted)" }}>
								После (100%)
							</span>
						</div>
					</div>
				)}

				{/* Режим 2: Бок о бок (Side by side) */}
				{viewMode === "side" && (
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "1fr 1fr",
							gap: "12px",
						}}
					>
						<div
							style={{
								padding: "16px",
								borderRadius: "8px",
								background: "var(--paper-soft)",
								color: "var(--ink)",
								border: "1px solid var(--line)",
								display: "flex",
								flexDirection: "column",
								gap: "10px",
								minHeight: "180px",
							}}
						>
							<div
								style={{
									background: "var(--bad-bg)",
									border: "1px solid var(--bad-line)",
									color: "var(--bad-fg)",
									padding: "2px 8px",
									borderRadius: "4px",
									fontSize: "11px",
									fontWeight: 700,
									alignSelf: "flex-start",
								}}
							>
								ДО: {activeItem.beforeLabel}
							</div>
							<div style={{ fontSize: "12px", color: "var(--muted)" }}>
								{activeItem.beforeDesc}
							</div>
						</div>

						<div
							style={{
								padding: "16px",
								borderRadius: "8px",
								background: "var(--ok-bg)",
								color: "var(--ink)",
								border: "1px solid var(--line)",
								display: "flex",
								flexDirection: "column",
								gap: "10px",
								minHeight: "180px",
							}}
						>
							<div
								style={{
									background: "var(--paper)",
									border: "1px solid var(--ok-border)",
									color: "var(--ok-fg)",
									padding: "2px 8px",
									borderRadius: "4px",
									fontSize: "11px",
									fontWeight: 700,
									alignSelf: "flex-start",
								}}
							>
								ПОСЛЕ: {activeItem.afterLabel}
							</div>
							<div style={{ fontSize: "12px", color: "var(--ink)" }}>
								{activeItem.afterDesc}
							</div>
						</div>
					</div>
				)}

				{/* Режим 3: Быстрое переключение До / После */}
				{viewMode === "toggle" && (
					<div
						style={{
							padding: "20px",
							borderRadius: "8px",
							background: showAfterOnly
								? "var(--ok-bg)"
								: "var(--paper-soft)",
							color: "var(--ink)",
							border: "1px solid var(--line)",
							minHeight: "180px",
							display: "flex",
							flexDirection: "column",
							justifyContent: "space-between",
						}}
					>
						<div
							style={{
								background: showAfterOnly
									? "var(--paper)"
									: "var(--bad-bg)",
								border: `1px solid ${showAfterOnly ? "var(--ok-border)" : "var(--bad-line)"}`,
								color: showAfterOnly ? "var(--ok-fg)" : "var(--bad-fg)",
								padding: "4px 10px",
								borderRadius: "4px",
								fontSize: "12px",
								fontWeight: 700,
								alignSelf: "flex-start",
							}}
						>
							{showAfterOnly ? `ПОСЛЕ: ${activeItem.afterLabel}` : `ДО: ${activeItem.beforeLabel}`}
						</div>
						<div style={{ fontSize: "13px", marginTop: "12px" }}>
							{showAfterOnly ? activeItem.afterDesc : activeItem.beforeDesc}
						</div>
					</div>
				)}

				{/* Контролы КТ срезов (если КЛКТ) */}
				{activeItem.type === "ct_slice" && (
					<div
						data-testid="demo-slice-slider"
						style={{
							padding: "10px 14px",
							background: "var(--paper)",
							borderRadius: "8px",
							border: "1px solid var(--line)",
							display: "flex",
							flexDirection: "column",
							gap: "8px",
						}}
					>
						<div
							style={{
								display: "flex",
								justifyContent: "space-between",
								alignItems: "center",
								fontSize: "12px",
							}}
						>
							<span style={{ fontWeight: 600 }}>
								КЛКТ навигация: Срез {currentSlice} из {activeItem.totalSlices || 64}
							</span>
							<div style={{ display: "flex", gap: "6px" }}>
								<span
									style={{
										fontSize: "11px",
										background: "var(--teal-surface)",
										color: "var(--teal-text)",
										padding: "2px 6px",
										borderRadius: "4px",
										fontWeight: 600,
									}}
								>
									Плотность: {activeItem.boneDensityHounsfield || 720} HU
								</span>
								<span
									style={{
										fontSize: "11px",
										background: "var(--paper-soft)",
										color: "var(--muted)",
										padding: "2px 6px",
										borderRadius: "4px",
									}}
								>
									{activeItem.scanResolution || "0.15 мм"}
								</span>
							</div>
						</div>

						<DenteSlider
							min={1}
							max={activeItem.totalSlices || 64}
							value={currentSlice}
							onChange={setCurrentSlice}
							ariaLabel="Срез КТ"
						/>
					</div>
				)}
			</div>
		</div>
	);
};
