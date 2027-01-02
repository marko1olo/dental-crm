/**
 * apps/web/src/components/help/illustrations/AnnotatedScreenIllustration.tsx
 *
 * Интерактивная иллюстрация реального экрана DENTE CRM (Wave W82, 08T §3.1):
 * - Показывает чёткий WebP-скриншот (1280×800) в текущей теме Light или Dark (`/kb-screens/<id>_{light,dark}.webp`).
 * - Отслеживает переключение темы через MutationObserver на document.documentElement (`data-theme` / `class`).
 * - Поверх экрана рендерит аккуратные круглые кликабельные выноски ① ② ③ ④ (`.dente-kb-pin`),
 *   которые не раздуваются в 44×44 квадраты на 390px и не срезают цифры на 1440px (D1).
 * - Режим увеличения (Zoom) реализован как встроенное полноразмерное раскрытие внутри текущего окна
 *   (Modal Depth = 1, 0 двойных модалок, 1 кнопка [Свернуть] / Esc — D4).
 * - При ошибке загрузки изображения (onError / jsdom) бесшовно откатывается на валидный SVG без height="auto" (VC-13).
 */

import React, { useEffect, useMemo, useState } from "react";
import { Minimize2, ZoomIn } from "lucide-react";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../../hooks/useOverlayEscapeStack";
import { DenteButton } from "../../ui";
import {
	KnowledgeIllustration,
	type KnowledgeIllustrationId,
} from "./KnowledgeIllustrations";

export type KnowledgeScreenAssetId = KnowledgeIllustrationId | "sanpin_cycle";

export interface KnowledgeScreenCallout {
	readonly number: number;
	readonly xPct: number;
	readonly yPct: number;
	readonly label: string;
	readonly hint?: string | undefined;
}

export interface AnnotatedScreenIllustrationProps {
	readonly screenId: KnowledgeScreenAssetId;
	readonly fallbackIllustrationId?: KnowledgeIllustrationId | undefined;
	readonly alt: string;
	readonly callouts: readonly KnowledgeScreenCallout[];
	readonly activeStepNumber?: number | null | undefined;
	readonly onSelectStep?: ((stepNumber: number) => void) | undefined;
	readonly enableZoom?: boolean | undefined;
	readonly hideActiveCaption?: boolean | undefined;
	readonly onExpandedChange?: ((expanded: boolean) => void) | undefined;
	readonly preferSvgIllustration?: boolean | undefined;
	readonly forceSvgFallback?: boolean | undefined;
	readonly className?: string | undefined;
}

const DARK_THEME_NAMES = new Set([
	"dark",
	"night",
	"midnight",
	"cyber_xray",
	"contrast_dark",
]);

function readDocumentThemeVariant(): "light" | "dark" {
	if (typeof document === "undefined") {
		return "light";
	}
	const attr = document.documentElement.getAttribute("data-theme")?.trim().toLowerCase() ?? "";
	if (DARK_THEME_NAMES.has(attr) || document.documentElement.classList.contains("dark")) {
		return "dark";
	}
	return "light";
}

export function buildKnowledgeScreenUrl(
	screenId: KnowledgeScreenAssetId,
	theme: "light" | "dark",
): string {
	return `/kb-screens/${screenId}_${theme}.webp`;
}

const INSTALL_WINDOWS_MOBILE_CARDS: ReadonlyArray<{
	readonly number: 1 | 2 | 3;
	readonly title: string;
	readonly highlight: string;
	readonly detail: string;
	readonly toneClass: string;
	readonly highlightClass: string;
}> = [
	{
		number: 1,
		title: "Установка Windows 10/11",
		highlight: "Установщик или папка без установки",
		detail: "SmartScreen: «Подробнее → Выполнить в любом случае». Открывает снимки .dcm и резервные копии .dentalbackup (и прежние .dente).",
		toneClass: "bg-[var(--warn-bg)] border-[var(--warn-fg)]/40",
		highlightClass: "text-[var(--warn-fg)]",
	},
	{
		number: 2,
		title: "4 ГБ ОЗУ и база клиники",
		highlight: "База pgdata сохраняется при удалении",
		detail: "Экономичный режим бережёт кассу. Копия перед обновлением лежит в backups/pre-update/, откат — 60 сек.",
		toneClass: "bg-[var(--ok-bg)] border-[var(--ok-fg)]/40",
		highlightClass: "text-[var(--ok-fg)]",
	},
	{
		number: 3,
		title: "Сеть и поддержка",
		highlight: "https://dente.local:4443",
		detail: "Пакет диагностики в Настройках и скриншот Win+Shift+S без данных пациентов.",
		toneClass: "bg-[var(--primary-soft)] border-[var(--primary-text)]/40",
		highlightClass: "text-[var(--primary-text)]",
	},
];

export const AnnotatedScreenIllustration: React.FC<AnnotatedScreenIllustrationProps> = React.memo(({
	screenId,
	fallbackIllustrationId,
	alt,
	callouts,
	activeStepNumber = null,
	onSelectStep,
	enableZoom = true,
	hideActiveCaption = false,
	onExpandedChange,
	preferSvgIllustration = false,
	forceSvgFallback = false,
	className = "",
}) => {
	const [themeVariant, setThemeVariant] = useState<"light" | "dark">(() =>
		readDocumentThemeVariant(),
	);
	const [imageFailed, setImageFailed] = useState(false);
	const [isExpanded, setIsExpanded] = useState(false);

	useEffect(() => {
		if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
			return;
		}
		const syncTheme = () => {
			setThemeVariant(readDocumentThemeVariant());
		};
		syncTheme();
		const observer = new MutationObserver(syncTheme);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme", "class"],
		});
		return () => {
			observer.disconnect();
		};
	}, []);

	useEffect(() => {
		setImageFailed(false);
		setIsExpanded(false);
	}, [screenId, themeVariant]);

	useEffect(() => {
		onExpandedChange?.(isExpanded);
	}, [isExpanded, onExpandedChange]);

	useOverlayEscapeStack({
		id: `kb-screen-zoom-${screenId}`,
		isOpen: isExpanded,
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => {
			setIsExpanded(false);
		},
	});

	const resolvedFallbackId: KnowledgeIllustrationId =
		fallbackIllustrationId ?? (screenId === "sanpin_cycle" ? "warehouse_sanpin" : screenId);

	const activeCallout = useMemo(() => {
		if (activeStepNumber !== null && activeStepNumber !== undefined) {
			const exact = callouts.find((item) => item.number === activeStepNumber);
			if (exact) return exact;
		}
		return callouts[0] ?? null;
	}, [callouts, activeStepNumber]);

	const imageSrc = buildKnowledgeScreenUrl(screenId, themeVariant);
	const showFallbackSvg = forceSvgFallback || preferSvgIllustration || imageFailed;

	return (
		<figure
			className={`m-0 space-y-2 ${className}`.trim()}
			data-testid={`annotated-screen-${screenId}`}
			data-expanded={isExpanded ? "true" : "false"}
		>
			<div
				className={[
					"relative w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] transition-all",
					isExpanded ? "max-w-[920px] mx-auto ring-2 ring-[var(--primary)]/40 shadow-lg" : "",
				]
					.filter(Boolean)
					.join(" ")}
				data-testid={`kb-screen-frame-${screenId}`}
			>
				{enableZoom && !showFallbackSvg ? (
					<div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)] bg-[var(--paper)]">
						<span className="text-xs font-medium text-[var(--ink-muted)] min-w-0 leading-snug">
							{isExpanded
								? "Увеличенный просмотр · Esc чтобы свернуть"
								: "Нажимайте на цифры 1, 2, 3 на схеме"}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={
								isExpanded ? (
									<Minimize2 className="w-3.5 h-3.5 shrink-0" />
								) : (
									<ZoomIn className="w-3.5 h-3.5 shrink-0" />
								)
							}
							onClick={() => setIsExpanded((prev) => !prev)}
							aria-label={isExpanded ? "Свернуть скриншот" : "Увеличить скриншот экрана"}
							title={isExpanded ? "Свернуть скриншот (Esc)" : "Увеличить скриншот"}
							data-testid={`kb-screen-zoom-btn-${screenId}`}
							className="shrink-0 max-md:min-h-[36px] max-md:h-9 max-md:min-w-[36px] max-md:px-2"
						>
							<span className="hidden sm:inline">{isExpanded ? "Свернуть" : "Увеличить"}</span>
						</DenteButton>
					</div>
				) : null}

				<div className="relative w-full overflow-hidden">
					{showFallbackSvg ? (
						resolvedFallbackId === "install_windows" ? (
							<>
								<div className="hidden sm:block">
									<KnowledgeIllustration
										id={resolvedFallbackId}
										activeStepNumber={activeStepNumber}
										className="border-0 rounded-none"
									/>
								</div>
								<div
									className="sm:hidden p-3 space-y-2.5 bg-[var(--paper-soft)]"
									data-testid="install-windows-mobile-cards"
								>
									{INSTALL_WINDOWS_MOBILE_CARDS.map((card) => {
										const isActive = activeCallout?.number === card.number;
										return (
											<DenteButton
												key={card.number}
												type="button"
												variant={isActive ? "secondary" : "ghost"}
												size="md"
												multiline
												fullWidth
												onClick={() => onSelectStep?.(card.number)}
												aria-pressed={isActive}
												data-testid={`install-windows-mobile-card-${card.number}`}
												className={[
													"justify-start rounded-xl border p-3 transition-colors bg-[var(--paper)]",
													isActive
														? "border-[var(--primary-text)] ring-2 ring-[var(--primary-text)]/25"
														: "border-[var(--line)]",
												].join(" ")}
											>
												<span className="flex w-full flex-col items-start gap-1.5 text-left">
													<span className="flex items-center gap-2">
														<span className="w-6 h-6 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] inline-flex items-center justify-center text-xs font-bold shrink-0">
															{card.number}
														</span>
														<span className="text-sm font-semibold text-[var(--ink)] leading-snug">
															{card.title}
														</span>
													</span>
													<span
														className={[
															"w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold leading-snug",
															card.toneClass,
															card.highlightClass,
														].join(" ")}
													>
														{card.highlight}
													</span>
													<span className="text-xs font-normal text-[var(--ink-muted)] leading-relaxed">
														{card.detail}
													</span>
												</span>
											</DenteButton>
										);
									})}
								</div>
							</>
						) : (
							<KnowledgeIllustration
								id={resolvedFallbackId}
								activeStepNumber={activeStepNumber}
								className="border-0 rounded-none"
							/>
						)
					) : (
						<img
							src={imageSrc}
							alt={alt}
							loading={isExpanded ? "eager" : "lazy"}
							decoding="async"
							onError={() => setImageFailed(true)}
							onClick={() => {
								if (enableZoom) {
									setIsExpanded((prev) => !prev);
								}
							}}
							data-testid={`kb-screen-img-${screenId}`}
							className={[
								"block w-full h-auto select-none",
								enableZoom ? (isExpanded ? "cursor-zoom-out" : "cursor-zoom-in") : "",
							]
								.filter(Boolean)
								.join(" ")}
						/>
					)}

					{/* Интерактивный векторный слой аккуратных круглых выносок 1, 2, 3 поверх реального экрана */}
					{!showFallbackSvg && callouts.length > 0 ? (
						<div
							className="pointer-events-none absolute inset-0 overflow-hidden"
							aria-label="Метки областей на экране"
						>
							{callouts.map((callout) => {
								const isActive = activeCallout?.number === callout.number;
								const clampedLeftPct = Math.min(92, Math.max(8, callout.xPct));
								const clampedTopPct = Math.min(86, Math.max(14, callout.yPct));
								return (
									<DenteButton
										key={callout.number}
										type="button"
										variant="ghost"
										size="sm"
										shape="pin"
										aria-label={`Шаг ${callout.number}: ${callout.label}`}
										aria-pressed={isActive}
										data-testid={`kb-screen-pin-${screenId}-${callout.number}`}
										style={{
											left: `${clampedLeftPct}%`,
											top: `${clampedTopPct}%`,
										}}
										onClick={(event) => {
											event.stopPropagation();
											onSelectStep?.(callout.number);
										}}
										onMouseEnter={() => {
											onSelectStep?.(callout.number);
										}}
										onFocus={() => {
											onSelectStep?.(callout.number);
										}}
										className={[
											"pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2",
											isActive ? "z-20" : "z-10",
										].join(" ")}
									>
										<span
											data-testid={`kb-screen-pin-dot-${screenId}-${callout.number}`}
											className={[
												"w-6 h-6 sm:w-7 sm:h-7 rounded-full inline-flex items-center justify-center text-xs font-bold leading-none shadow-md transition-transform duration-150",
												isActive
													? "bg-[var(--primary)] text-[var(--primary-fg)] border-2 border-[var(--paper)] scale-110 ring-4 ring-[var(--primary)]/30"
													: "bg-[var(--paper)] text-[var(--primary-text)] border-2 border-[var(--primary)] hover:scale-105",
											].join(" ")}
										>
											{callout.number}
										</span>
									</DenteButton>
								);
							})}
						</div>
					) : null}
				</div>
			</div>

			{!hideActiveCaption && activeCallout ? (
				<figcaption
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 flex items-start gap-2.5 text-xs"
					data-testid={`kb-screen-caption-${screenId}`}
				>
					<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] inline-flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5">
						{activeCallout.number}
					</span>
					<div className="min-w-0 flex-1 flex flex-col gap-1">
						<span className="font-semibold text-[var(--ink)] leading-snug break-words">{activeCallout.label}</span>
						{activeCallout.hint ? (
							<span className="text-[var(--ink-muted)] leading-snug break-words">{activeCallout.hint}</span>
						) : null}
					</div>
				</figcaption>
			) : null}
		</figure>
	);
});

AnnotatedScreenIllustration.displayName = "AnnotatedScreenIllustration";
