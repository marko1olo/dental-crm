import React, { useMemo } from "react";
import { Sparkles, Eye } from "lucide-react";
import { BeforeAfterSplitSlider } from "../../../components/photography/BeforeAfterSplitSlider";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteBadge } from "../../../components/ui/DenteBadge";
import type { PatientShowcasePhoto, PhotoToothPin } from "./types";

export interface PhotoToothPinOverlayProps {
	readonly photos: readonly PatientShowcasePhoto[];
	readonly selectedTooth: string | null;
	readonly onSelectTooth: (toothNumber: string | null) => void;
	readonly activeStageToothNumbers?: readonly string[] | undefined;
	readonly fallbackToothNumbers?: readonly string[] | undefined;
}

const DEFAULT_PIN_COORDS: Record<string, { readonly x: number; readonly y: number }> = {
	"14": { x: 18, y: 28 },
	"13": { x: 26, y: 27 },
	"12": { x: 36, y: 27 },
	"11": { x: 46, y: 27 },
	"21": { x: 57, y: 27 },
	"22": { x: 68, y: 27 },
	"23": { x: 76, y: 27 },
	"24": { x: 84, y: 28 },
	"44": { x: 18, y: 74 },
	"43": { x: 26, y: 75 },
	"42": { x: 35, y: 76 },
	"41": { x: 46, y: 76 },
	"31": { x: 57, y: 76 },
	"32": { x: 68, y: 76 },
	"33": { x: 76, y: 75 },
	"34": { x: 84, y: 74 },
};

function clampPinPercent(value: number): number {
	if (!Number.isFinite(value)) return 50;
	return Math.min(95, Math.max(5, value));
}

function computeDefaultPinCoords(toothNumber: string, index: number, total: number): { x: number; y: number } {
	const direct = DEFAULT_PIN_COORDS[toothNumber];
	if (direct) return direct;
	const num = Number.parseInt(toothNumber, 10);
	const isLower = Number.isFinite(num) && num >= 31;
	const spread = total <= 1 ? 50 : 24 + (index / Math.max(1, total - 1)) * 52;
	return { x: Math.round(spread), y: isLower ? 74 : 26 };
}

export const PhotoToothPinOverlay: React.FC<PhotoToothPinOverlayProps> = ({
	photos,
	selectedTooth,
	onSelectTooth,
	activeStageToothNumbers,
	fallbackToothNumbers,
}) => {
	const beforePhoto = useMemo(
		() => photos.find((p) => p.stage === "before") ?? photos[0] ?? null,
		[photos],
	);
	const afterPhoto = useMemo(
		() => photos.find((p) => p.stage === "after") ?? photos.find((p) => p.stage === "dsd") ?? null,
		[photos],
	);

	const pins = useMemo<PhotoToothPin[]>(() => {
		const explicitPins: PhotoToothPin[] = [];
		const collectedTeeth: string[] = [];

		for (const p of photos) {
			if (p.pins && p.pins.length > 0) {
				for (const pin of p.pins) {
					if (!explicitPins.some((e) => e.toothNumber === pin.toothNumber)) {
						explicitPins.push(pin);
					}
				}
			}
			for (const t of p.toothNumbers) {
				if (t && !collectedTeeth.includes(t)) {
					collectedTeeth.push(t);
				}
			}
		}

		if (activeStageToothNumbers) {
			for (const t of activeStageToothNumbers) {
				if (t && !collectedTeeth.includes(t)) {
					collectedTeeth.push(t);
				}
			}
		}

		if (collectedTeeth.length === 0 && fallbackToothNumbers) {
			for (const t of fallbackToothNumbers) {
				if (t && !collectedTeeth.includes(t)) {
					collectedTeeth.push(t);
				}
			}
		}

		if (explicitPins.length > 0) return explicitPins;

		const sortedTeeth = [...collectedTeeth].sort(
			(a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10),
		);

		return sortedTeeth.slice(0, 12).map((toothNumber, idx) => {
			const coords = computeDefaultPinCoords(toothNumber, idx, Math.min(sortedTeeth.length, 12));
			return {
				id: `pin-${toothNumber}`,
				toothNumber,
				xPercent: coords.x,
				yPercent: coords.y,
			};
		});
	}, [activeStageToothNumbers, fallbackToothNumbers, photos]);

	const hasDualSlider = Boolean(beforePhoto?.imageUrl && afterPhoto?.imageUrl);
	const singlePhoto = beforePhoto ?? afterPhoto;

	if (!singlePhoto && pins.length === 0) {
		return null;
	}

	const pinsOverlayNode =
		pins.length > 0 ? (
			<div className="pointer-events-none absolute inset-0 z-20">
				{pins.map((pin) => {
					const isActive = selectedTooth === pin.toothNumber;
					const safeLeft = clampPinPercent(pin.xPercent);
					const safeTop = clampPinPercent(pin.yPercent);
					const chipStyle = isActive
						? "bg-[var(--brand-primary,var(--primary))] text-white border-white scale-110"
						: "bg-[var(--paper)]/95 text-[var(--ink)] border-[var(--line)]";
					return (
						<React.Fragment key={pin.id}>
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								onClick={() => onSelectTooth(isActive ? null : pin.toothNumber)}
								style={{ left: `${safeLeft}%`, top: `${safeTop}%` }}
								aria-label={`Зуб ${pin.toothNumber}`}
								aria-pressed={isActive}
								className={`max-md:hidden inline-flex items-center justify-center absolute z-10 pointer-events-auto -translate-x-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] px-2 rounded-full text-xs font-mono font-semibold shadow-sm border transition-transform hover:scale-105 ${chipStyle}`}
							>
								{pin.toothNumber}
							</DenteButton>
							<span
								aria-hidden="true"
								style={{ left: `${safeLeft}%`, top: `${safeTop}%` }}
								className={`md:hidden inline-flex items-center justify-center absolute z-10 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full text-[11px] font-mono font-semibold shadow-sm border ${chipStyle}`}
							>
								{pin.toothNumber}
							</span>
						</React.Fragment>
					);
				})}
			</div>
		) : null;

	if (!hasDualSlider && !singlePhoto) {
		return (
			<section
				data-testid="showcase-photo-tooth-overlay"
				className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
			>
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5 shrink-0">
						<Eye className="w-3.5 h-3.5 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
						Зубы в плане лечения:
					</span>
					<div className="flex flex-wrap items-center gap-1.5">
						{pins.map((pin) => {
							const isActive = selectedTooth === pin.toothNumber;
							return (
								<DenteButton
									key={`chip-${pin.id}`}
									variant="secondary"
									size="sm"
									className={`rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums max-md:min-h-[44px] ${
										isActive
											? "border-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] bg-[var(--primary-soft)] text-[var(--accent-text)] font-semibold"
											: ""
									}`}
									onClick={() => onSelectTooth(isActive ? null : pin.toothNumber)}
								>
									{`Зуб ${pin.toothNumber}`}
								</DenteButton>
							);
						})}
					</div>
				</div>
				{selectedTooth && (
					<DenteButton variant="ghost" size="sm" onClick={() => onSelectTooth(null)}>
						Сбросить ({selectedTooth})
					</DenteButton>
				)}
			</section>
		);
	}

	return (
		<section
			data-testid="showcase-photo-tooth-overlay"
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-2 sm:p-3 space-y-1.5"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Eye className="w-4 h-4 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] shrink-0" />
					<h3 className="text-sm sm:text-base font-semibold text-[var(--ink)]">
						Визуализация и карта зубов
					</h3>
				</div>
				{selectedTooth && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onSelectTooth(null)}
					>
						Показать все этапы ({selectedTooth})
					</DenteButton>
				)}
			</div>

			<div
				className={
					pins.length > 0 && (hasDualSlider || singlePhoto)
						? "grid grid-cols-1 lg:grid-cols-12 gap-2 sm:gap-3.5 items-stretch"
						: "space-y-3"
				}
			>
				{hasDualSlider && beforePhoto && afterPhoto ? (
					<div
						className={`relative rounded-xl overflow-hidden border border-[var(--line)] p-1.5 sm:p-2 bg-[var(--paper-soft)]/50 min-w-0 ${
							pins.length > 0 ? "lg:col-span-8" : ""
						}`}
					>
						<BeforeAfterSplitSlider
							beforeImageUrl={beforePhoto.imageUrl}
							afterImageUrl={afterPhoto.imageUrl}
							beforeLabel={
								beforePhoto.label && beforePhoto.label.trim().length <= 16
									? beforePhoto.label.trim()
									: "До лечения"
							}
							afterLabel={
								afterPhoto.label && afterPhoto.label.trim().length <= 20
									? afterPhoto.label.trim()
									: "Прогноз результата"
							}
							compact
							overlaySlot={pinsOverlayNode}
						/>
					</div>
				) : singlePhoto ? (
					<div
						className={`relative rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--paper-soft)] max-h-[340px] flex items-center justify-center min-w-0 ${
							pins.length > 0 ? "lg:col-span-8" : ""
						}`}
					>
						<img
							src={singlePhoto.imageUrl}
							alt={singlePhoto.label}
							className="w-full h-full max-h-[340px] object-cover object-center"
						/>
						<div className="absolute top-2.5 left-2.5">
							<DenteBadge tone="neutral">{singlePhoto.label}</DenteBadge>
						</div>
						{pinsOverlayNode}
					</div>
				) : null}

				{pins.length > 0 && (
					<div
						className={`${
							hasDualSlider || singlePhoto
								? "lg:col-span-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-2.5 sm:p-3.5 flex flex-col justify-start gap-2.5"
								: "flex flex-wrap items-center gap-2 pt-1"
						}`}
					>
						<div className="space-y-2">
							<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
								<Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
								Выберите зуб для фильтрации этапов:
							</span>
							<div className="flex flex-wrap items-center gap-2">
								{pins.map((pin) => {
									const isActive = selectedTooth === pin.toothNumber;
									return (
										<DenteButton
											key={`chip-${pin.id}`}
											variant="secondary"
											size="sm"
											className={`rounded-full px-3 py-1 text-xs font-medium tabular-nums max-md:min-h-[44px] ${
												isActive
													? "border-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] bg-[var(--brand-soft-bg,var(--paper))] text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] font-semibold"
													: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
											}`}
											onClick={() => onSelectTooth(isActive ? null : pin.toothNumber)}
										>
											{`Зуб ${pin.toothNumber}`}
										</DenteButton>
									);
								})}
							</div>
						</div>
						{(hasDualSlider || singlePhoto) && (
							<p className="hidden lg:block text-xs text-[var(--ink-muted)] leading-relaxed m-0">
								Передвигайте шторку по снимку, чтобы сравнить исходное состояние и прогноз, или нажмите на зуб.
							</p>
						)}
					</div>
				)}
			</div>
		</section>
	);
};
