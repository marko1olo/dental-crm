/**
 * CbctEmbedded2DComparePane.tsx — Компактный встроенный просмотр 2D-рентгена
 * (RVG / ОПТГ / ТРГ) сбоку от живого MPR КЛКТ без закрытия 3D-студии.
 *
 * Переиспользует:
 * - `useImagingPreviewBlob` из `../../../imaging/useImagingPreviewBlob` (AbortController + ObjectURL cleanup + auth headers)
 * - `DenteBadge`, `DenteButton`, `DenteSlider` из `../../../ui`
 * - `cbctLinksHelpers.ts` (даты строго в `clinicTimezone`, доза в `мкЗв`)
 */

import React, { useEffect, useState } from "react";
import {
	Contrast,
	ImageOff,
	Loader2,
	RefreshCw,
	RotateCcw,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import { useImagingPreviewBlob } from "../../../imaging/useImagingPreviewBlob";
import { DenteBadge, DenteButton, DenteSlider } from "../../../ui";
import {
	formatDoseMicroSv,
	formatStudyDateInClinicTz,
	getStudyDoseMicroSv,
	getStudyShortTypeLabel,
	normalizeToothFdiToken,
	resolveSyncStaticPreviewUrl,
} from "./cbctLinksHelpers";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const DEFAULT_BRIGHTNESS = 100;
const DEFAULT_CONTRAST = 100;

export interface CbctEmbedded2DComparePaneProps {
	readonly study: ImagingStudy;
	readonly clinicTimezone?: string | undefined;
	/** Готовый безопасный URL изображения (если вызывающая сторона уже разрешила доступ). */
	readonly resolvedImageUrl?: string | null | undefined;
	/** Начальное состояние ошибки загрузки (например, при ручном пробросе сбоя). */
	readonly initialError?: boolean | undefined;
	/** Отключить автоматический fetch `/api/imaging/studies/:id/preview.svg` (для тестов/автономного режима). */
	readonly disableAutoFetch?: boolean | undefined;
	readonly onClose: () => void;
	readonly className?: string | undefined;
}

interface ComparePaneImageBodyProps {
	readonly study: ImagingStudy;
	readonly resolvedImageUrl?: string | null | undefined;
	readonly disableAutoFetch: boolean;
	readonly zoom: number;
	readonly inverted: boolean;
	readonly brightness: number;
	readonly contrast: number;
	readonly initialError: boolean;
	readonly onRetry: () => void;
}

const ComparePaneImageBody: React.FC<ComparePaneImageBodyProps> = ({
	study,
	resolvedImageUrl,
	disableAutoFetch,
	zoom,
	inverted,
	brightness,
	contrast,
	initialError,
	onRetry,
}) => {
	const [imgError, setImgError] = useState(initialError);

	useEffect(() => {
		setImgError(initialError);
	}, [initialError, study.id, resolvedImageUrl]);

	const syncUrl =
		typeof resolvedImageUrl === "string" && resolvedImageUrl.trim().length > 0
			? resolvedImageUrl.trim()
			: resolveSyncStaticPreviewUrl(study);

	const shouldUseBlobHook = !syncUrl && !disableAutoFetch && !initialError;

	const { effectivePreviewUrl, isPreviewLoading, previewLoadError } =
		useImagingPreviewBlob({
			selectedImagingStudy: shouldUseBlobHook ? study : null,
		});

	const finalSrc = syncUrl ?? effectivePreviewUrl;
	const hasExplicitError = imgError || previewLoadError || initialError;
	const isWaitingForBlob = shouldUseBlobHook && !finalSrc && !hasExplicitError;
	const showLoading = (isPreviewLoading || isWaitingForBlob) && !finalSrc && !hasExplicitError;
	const hasError = hasExplicitError || (!finalSrc && !showLoading);

	if (showLoading) {
		return (
			<div
				className="flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--ink-muted)]"
				data-testid="cbct-2d-compare-loading"
			>
				<Loader2 className="w-5 h-5 animate-spin shrink-0" strokeWidth={1.75} aria-hidden="true" />
				<span>Загружаем снимок</span>
			</div>
		);
	}

	if (hasError || !finalSrc) {
		const isMissingSource = !syncUrl && !previewLoadError && !imgError && disableAutoFetch;
		return (
			<div
				className="flex flex-col items-center justify-center gap-2.5 p-5 text-center max-w-xs"
				data-testid="cbct-2d-compare-error"
			>
				<ImageOff
					className="w-7 h-7 text-[var(--ink-muted)] shrink-0"
					strokeWidth={1.5}
					aria-hidden="true"
				/>
				<p className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]">
					{isMissingSource
						? "Файл снимка не прикреплён к записи исследования."
						: "Не удалось загрузить изображение снимка. Проверьте связь с архивом и нажмите «Повторить»."}
				</p>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onRetry}
					data-testid="cbct-2d-compare-retry-btn"
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					Повторить
				</DenteButton>
			</div>
		);
	}

	const filterValue = [
		`brightness(${brightness}%)`,
		`contrast(${contrast}%)`,
		inverted ? "invert(1)" : "",
	]
		.filter(Boolean)
		.join(" ");

	return (
		<img
			src={finalSrc}
			alt={study.title || "2D-рентгенограмма"}
			decoding="async"
			onError={() => setImgError(true)}
			data-testid="cbct-2d-compare-image"
			className="max-w-full max-h-full object-contain select-none transition-transform duration-150"
			style={{
				transform: `scale(${zoom})`,
				filter: filterValue,
			}}
		/>
	);
};

export const CbctEmbedded2DComparePane: React.FC<CbctEmbedded2DComparePaneProps> = ({
	study,
	clinicTimezone,
	resolvedImageUrl,
	initialError = false,
	disableAutoFetch = false,
	onClose,
	className = "",
}) => {
	const [zoom, setZoom] = useState(1);
	const [inverted, setInverted] = useState(false);
	const [brightness, setBrightness] = useState(DEFAULT_BRIGHTNESS);
	const [contrast, setContrast] = useState(DEFAULT_CONTRAST);
	const [retryNonce, setRetryNonce] = useState(0);

	useEffect(() => {
		setZoom(1);
		setInverted(false);
		setBrightness(DEFAULT_BRIGHTNESS);
		setContrast(DEFAULT_CONTRAST);
	}, [study.id]);

	const typeLabel = getStudyShortTypeLabel(study);
	const dateLabel = formatStudyDateInClinicTz(study, clinicTimezone, "DD.MM.YYYY");
	const doseMicroSv = getStudyDoseMicroSv(study);
	const toothFdi = normalizeToothFdiToken(study.toothCode);
	const zoomPercent = Math.round(zoom * 100);

	const handleReset = () => {
		setZoom(1);
		setInverted(false);
		setBrightness(DEFAULT_BRIGHTNESS);
		setContrast(DEFAULT_CONTRAST);
	};

	return (
		<aside
			aria-label="Сравнение с 2D-снимком"
			data-testid="cbct-2d-compare-pane"
			className={[
				"flex flex-col min-w-0 min-h-0 h-full rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			{/* Шапка панели */}
			<header className="flex items-start justify-between gap-2 px-3 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
				<div className="min-w-0 flex flex-col gap-1">
					<div className="flex items-center gap-1.5 flex-wrap">
						<DenteBadge tone="info">{typeLabel}</DenteBadge>
						{toothFdi ? (
							<span data-testid="cbct-2d-compare-tooth">
								<DenteBadge tone="accent">Зуб #{toothFdi}</DenteBadge>
							</span>
						) : null}
						{doseMicroSv !== null ? (
							<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
								{formatDoseMicroSv(doseMicroSv)}
							</span>
						) : null}
					</div>
					<div className="text-xs font-semibold text-[var(--ink)] truncate" title={study.title}>
						{study.title || "2D-рентгенограмма"}
					</div>
					<div
						className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]"
						data-testid="cbct-2d-compare-date"
					>
						{dateLabel ?? "Дата не указана"}
					</div>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть 2D-сравнение"
					title="Закрыть 2D-сравнение"
					data-testid="cbct-2d-compare-close-btn"
					className="shrink-0"
					leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
				/>
			</header>

			{/* Панель инструментов */}
			<div className="flex flex-col gap-2 px-3 py-2 border-b border-[var(--line)] bg-[var(--paper)] shrink-0">
				<div className="flex items-center justify-between gap-1.5 flex-wrap">
					<div className="flex items-center gap-1">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
							aria-label="Уменьшить снимок"
							title="Уменьшить"
							data-testid="cbct-2d-compare-zoom-out-btn"
							leftIcon={<ZoomOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						/>
						<span
							className="min-w-[44px] text-center text-xs font-mono tabular-nums text-[var(--ink)]"
							data-testid="cbct-2d-compare-zoom-value"
						>
							{`${zoomPercent}%`}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
							aria-label="Увеличить снимок"
							title="Увеличить"
							data-testid="cbct-2d-compare-zoom-in-btn"
							leftIcon={<ZoomIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						/>
					</div>

					<div className="flex items-center gap-1">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={inverted}
							onClick={() => setInverted((prev) => !prev)}
							data-testid="cbct-2d-compare-invert-btn"
							className={
								inverted
									? "border-[var(--palette-teal-300)] bg-[var(--teal-surface)] text-[var(--palette-teal-200)]"
									: ""
							}
							leftIcon={<Contrast className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Инверсия
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleReset}
							data-testid="cbct-2d-compare-reset-btn"
							leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Сброс
						</DenteButton>
					</div>
				</div>

				<div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
					<DenteSlider
						label="Яркость"
						value={brightness}
						min={50}
						max={150}
						step={5}
						unit="%"
						onChange={setBrightness}
						testId="cbct-2d-compare-brightness-slider"
					/>
					<DenteSlider
						label="Контраст"
						value={contrast}
						min={50}
						max={150}
						step={5}
						unit="%"
						onChange={setContrast}
						testId="cbct-2d-compare-contrast-slider"
					/>
				</div>
			</div>

			{/* Область изображения */}
			<div className="relative flex-1 min-h-[200px] bg-black flex items-center justify-center overflow-hidden p-2">
				<ComparePaneImageBody
					key={`${study.id}-${retryNonce}`}
					study={study}
					resolvedImageUrl={resolvedImageUrl}
					disableAutoFetch={disableAutoFetch}
					zoom={zoom}
					inverted={inverted}
					brightness={brightness}
					contrast={contrast}
					initialError={initialError}
					onRetry={() => setRetryNonce((n) => n + 1)}
				/>
			</div>
		</aside>
	);
};

export default CbctEmbedded2DComparePane;
