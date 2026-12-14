/**
 * apps/web/src/components/odontogram/WheelerToothArch.tsx
 *
 * Каноническая анатомическая одонтограмма Wheeler 2.5D DENTE CRM.
 * Поддерживает режим исторической панорамы анамнеза (PatientCard) и клинического интерактивного осмотра.
 * Мандаты 8ar, 8as, 8e (Автономия врача), 8b (Sweet spot <= 300 строк).
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { buildPerspectiveArchRows, type OdontogramPerspective } from "@dental/shared";
import type { ToothData, ToothState } from "./ToothChart";
import { AnatomicalGate0Row } from "./anatomicalDualArch/AnatomicalGate0Row";
import {
	OdontogramGlobalSharedDefs,
	OdontogramIdPrefixContext,
	OdontogramSharedDefsContext,
} from "./gate0/OdontogramSharedDefsContext";
import {
	preloadOdontogram3dSprites,
	useOdontogram3dDisplayStore,
	type OdontogramRenderMode,
} from "./gate0/hybrid3d";
import { ToothHistoryChronicle } from "./ToothHistoryChronicle";
import { History } from "lucide-react";

export interface WheelerToothArchProps {
	readonly patientId?: string | undefined;
	readonly teethData?: readonly ToothData[] | undefined;
	readonly teethDataMap?: Map<number, ToothData> | undefined;
	readonly selectedTeeth?: number[] | undefined;
	readonly mode?: "clinical" | "history" | "interactive" | "patient_portal" | "compact_preview" | undefined;
	readonly perspective?: OdontogramPerspective | undefined;
	readonly onPerspectiveChange?: ((perspective: OdontogramPerspective) => void) | undefined;
	readonly hidePerspectiveSwitcher?: boolean | undefined;
	readonly onToothClick?: ((e: React.MouseEvent<HTMLElement> | number, toothNumber?: number) => void) | undefined;
	readonly onQuickStateChange?: ((targets: number[], state: ToothState, surfaces?: readonly string[]) => void) | undefined;
	readonly activeStamp?: ToothState | null | undefined;
	readonly isDark?: boolean | undefined;
	readonly zoom?: number | undefined;
	readonly showWisdomTeeth?: boolean | undefined;
	readonly dentitionMode?: "adult" | "pediatric" | "mixed" | undefined;
	readonly isPediatric?: boolean | undefined;
	readonly isMixed?: boolean | undefined;
	readonly pediatricMode?: boolean | undefined;
	readonly mixedDentition?: boolean | undefined;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly onRenderModeChange?: ((mode: OdontogramRenderMode) => void) | undefined;
	readonly showGingivalMargin?: boolean | undefined;
	readonly onShowGingivalMarginChange?: ((show: boolean) => void) | undefined;
	readonly hideRenderModeSwitcher?: boolean | undefined;
	readonly className?: string | undefined;
	readonly showHistoryChronicleOnSelect?: boolean | undefined;
}

export const WheelerToothArch: React.FC<WheelerToothArchProps> = React.memo(({
	patientId,
	teethData = [],
	teethDataMap,
	selectedTeeth = [],
	mode = "history",
	perspective: perspectiveProp,
	onPerspectiveChange,
	hidePerspectiveSwitcher = false,
	onToothClick,
	onQuickStateChange,
	activeStamp,
	isDark,
	zoom = 0.76,
	showWisdomTeeth = true,
	dentitionMode = "adult",
	isPediatric,
	isMixed,
	pediatricMode,
	mixedDentition,
	renderMode: renderModeProp,
	onRenderModeChange,
	showGingivalMargin: showGingivalMarginProp,
	onShowGingivalMarginChange,
	hideRenderModeSwitcher = false,
	className,
	showHistoryChronicleOnSelect = true,
}) => {
	const [activeHistoryTooth, setActiveHistoryTooth] = useState<number | null>(null);
	const [internalPerspective, setInternalPerspective] = useState<OdontogramPerspective>("doctor");
	const effectivePerspective: OdontogramPerspective = perspectiveProp ?? internalPerspective;
	const handleSelectPerspective = useCallback(
		(nextPerspective: OdontogramPerspective) => {
			if (onPerspectiveChange) {
				onPerspectiveChange(nextPerspective);
			} else {
				setInternalPerspective(nextPerspective);
			}
		},
		[onPerspectiveChange],
	);
	const rawArchId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const archPrefix = `w-${rawArchId}`;

	const storeRenderMode = useOdontogram3dDisplayStore((s) => s.renderMode);
	const setStoreRenderMode = useOdontogram3dDisplayStore((s) => s.setRenderMode);
	const storeShowGingivalMargin = useOdontogram3dDisplayStore((s) => s.showGingivalMargin);
	const setStoreShowGingivalMargin = useOdontogram3dDisplayStore((s) => s.setShowGingivalMargin);

	const effectiveRenderMode: OdontogramRenderMode = renderModeProp ?? storeRenderMode;
	const effectiveShowGingivalMargin: boolean = showGingivalMarginProp ?? storeShowGingivalMargin;

	const handleSelectRenderMode = useCallback(
		(nextMode: OdontogramRenderMode) => {
			if (onRenderModeChange) {
				onRenderModeChange(nextMode);
			} else {
				setStoreRenderMode(nextMode);
			}
		},
		[onRenderModeChange, setStoreRenderMode],
	);

	const handleToggleGingivalMargin = useCallback(() => {
		const next = !effectiveShowGingivalMargin;
		if (onShowGingivalMarginChange) {
			onShowGingivalMarginChange(next);
		} else {
			setStoreShowGingivalMargin(next);
		}
	}, [effectiveShowGingivalMargin, onShowGingivalMarginChange, setStoreShowGingivalMargin]);

	const map = useMemo(() => {
		if (teethDataMap) return teethDataMap;
		const m = new Map<number, ToothData>();
		for (const t of teethData) {
			m.set(t.toothNumber, t);
		}
		return m;
	}, [teethData, teethDataMap]);

	const dark = isDark ?? (typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
	const archScrollRef = useRef<HTMLDivElement | null>(null);
	const didCenterMobileScrollRef = useRef(false);
	const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
		() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches,
	);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia("(max-width: 767px)");
		const sync = () => setIsMobileViewport(mq.matches);
		sync();
		mq.addEventListener("change", sync);
		return () => mq.removeEventListener("change", sync);
	}, []);
	const effectiveZoom = isMobileViewport
		? Math.min(zoom, mode === "compact_preview" ? 0.42 : 0.48)
		: mode === "compact_preview"
			? Math.min(zoom, 0.62)
			: zoom;

	const handleToothClickInternal = useCallback(
		(e: React.MouseEvent<HTMLElement>, num: number) => {
			if (activeStamp && onQuickStateChange) {
				onQuickStateChange([num], activeStamp, []);
				return;
			}
			if (onToothClick) {
				onToothClick(e, num);
			}
			if (showHistoryChronicleOnSelect && patientId) {
				setActiveHistoryTooth(num);
			}
		},
		[activeStamp, onQuickStateChange, onToothClick, showHistoryChronicleOnSelect, patientId],
	);

	const effectiveMode = dentitionMode ?? (
		(isPediatric || pediatricMode) ? "pediatric" :
		(isMixed || mixedDentition) ? "mixed" :
		"adult"
	);

	useEffect(() => {
		if (effectiveRenderMode === "raster3d") {
			void preloadOdontogram3dSprites();
		}
	}, [effectiveRenderMode]);

	const effectiveTeethList = useMemo(() => {
		if (teethData.length > 0) return teethData;
		if (teethDataMap && teethDataMap.size > 0) return Array.from(teethDataMap.values());
		return teethData;
	}, [teethData, teethDataMap]);

	const {
		upperLeft: q1,
		upperRight: q2,
		lowerLeft: q4,
		lowerRight: q3,
		leftSideLabel,
		rightSideLabel,
		dualPairs,
	} = useMemo(
		() =>
			buildPerspectiveArchRows({
				dentitionMode: effectiveMode,
				perspective: effectivePerspective,
				showWisdomTeeth,
				teethData: effectiveTeethList,
			}),
		[effectiveMode, effectivePerspective, showWisdomTeeth, effectiveTeethList],
	);

	useEffect(() => {
		if (!isMobileViewport) {
			didCenterMobileScrollRef.current = false;
			return;
		}
		const el = archScrollRef.current;
		if (!el || didCenterMobileScrollRef.current) return;
		const maxScroll = el.scrollWidth - el.clientWidth;
		if (maxScroll > 8) {
			el.scrollLeft = Math.round(maxScroll * 0.5);
			didCenterMobileScrollRef.current = true;
		}
	}, [isMobileViewport, effectiveRenderMode, q1.length]);

	const upperArchTitle = useMemo(() => {
		if (effectiveMode === "pediatric") return "Верхняя молочная челюсть (55–65)";
		if (effectiveMode === "mixed") return "Верхняя челюсть (сменный прикус)";
		return "Верхняя челюсть (18–28)";
	}, [effectiveMode]);

	const lowerArchTitle = useMemo(() => {
		if (effectiveMode === "pediatric") return "Нижняя молочная челюсть (85–75)";
		if (effectiveMode === "mixed") return "Нижняя челюсть (сменный прикус)";
		return "Нижняя челюсть (48–38)";
	}, [effectiveMode]);

	return (
		<div
			dir="ltr"
			className={`wheeler-tooth-arch-container w-full flex flex-col items-center select-none ${className ?? ""}`}
			data-testid="wheeler-tooth-arch"
			data-mode={mode}
			data-perspective={effectivePerspective}
			data-dentition-mode={effectiveMode}
			data-render-mode={effectiveRenderMode}
			data-gingival-margin={effectiveShowGingivalMargin ? "on" : "off"}
		>
			{mode === "history" && (
				<div className="hidden md:flex w-full items-center justify-between px-2 py-1 mb-1 border-b border-[var(--line)] text-xs text-[var(--ink-muted)]">
					<div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
						<History className="w-4 h-4 text-[var(--primary)]" />
						<span>
							{effectiveMode === "pediatric"
								? "Историческая панорама Wheeler 2.5D (молочный прикус)"
								: effectiveMode === "mixed"
								? "Историческая панорама Wheeler 2.5D (сменный прикус)"
								: "Историческая панорама Wheeler 2.5D"}
						</span>
					</div>
					<div className="flex items-center gap-3 text-[11px]">
						<span className="flex items-center gap-1">
							<span className="w-2.5 h-2.5 rounded-full bg-[var(--paper)] border border-[var(--line)] shadow-2xs inline-block" />
							<span>Интактные (эмаль)</span>
						</span>
						<span className="flex items-center gap-1">
							<span className="w-2.5 h-2.5 rounded-full bg-[var(--primary)]/70 border border-[var(--primary)] inline-block" />
							<span>Пролеченные (анамнез)</span>
						</span>
						<span className="flex items-center gap-1">
							<span className="w-2.5 h-2.5 rounded-sm border border-dashed border-[var(--line-strong,var(--line))] inline-block" />
							<span>Отсутствующие</span>
						</span>
					</div>
				</div>
			)}

			<OdontogramIdPrefixContext.Provider value={archPrefix}>
				<OdontogramSharedDefsContext.Provider value={true}>
					<OdontogramGlobalSharedDefs idPrefix={archPrefix} />
					<div className="md:hidden w-full flex items-center justify-between px-2 py-0 mb-1 text-[11px] leading-[1.25] text-[var(--ink-muted)]">
						<span>← Листайте зубную дугу →</span>
						<span className="font-medium">18–28 / 48–38</span>
					</div>
					<div className="relative w-full max-w-[1000px] mx-auto">
						<div
							ref={archScrollRef}
							className="w-full flex flex-col items-start md:items-center justify-center gap-0.5 max-md:gap-0 py-0.5 max-md:py-0 overflow-x-auto touch-pan-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
						>
							<AnatomicalGate0Row
								isUpper={true}
								leftTeeth={q1}
								rightTeeth={q2}
								teethDataMap={map}
								selectedTeeth={selectedTeeth}
								isDark={dark}
								zoom={effectiveZoom}
								renderMode={effectiveRenderMode}
								showGingivalMargin={effectiveShowGingivalMargin}
								onToothClick={handleToothClickInternal}
								archTitle={upperArchTitle}
								dualPairs={dualPairs}
								perspective={effectivePerspective}
								mode={mode}
							/>

							{/* Окклюзионная плоскость смыкания + компактный переключатель 3D / Вектор, ракурса и десны */}
							<div className="relative z-20 w-full max-w-4xl max-md:sticky max-md:left-0 max-md:w-[min(calc(100vw-2rem),100%)] flex flex-wrap items-center justify-center gap-2 sm:gap-3 my-1 max-md:my-0 order-2" title="Окклюзионная плоскость смыкания">
								<span className="hidden md:inline text-[11px] font-medium text-[var(--ink-muted)] select-none shrink-0" data-testid="arch-side-left-label">
									{leftSideLabel}
								</span>
								<div className="flex-1 h-px bg-[var(--line)] opacity-80 min-w-[16px]" />
								<span className="hidden sm:inline text-xs font-medium tracking-wide text-[var(--ink-muted)] select-none shrink-0">
									{mode === "patient_portal" ? "Ваша зубная карта" : "Окклюзионная линия"}
								</span>
								{!hidePerspectiveSwitcher && mode !== "compact_preview" && (
									<div
										role="tablist"
										aria-label="Ракурс зубной формулы"
										data-testid="odontogram-perspective-switcher"
										className="dente-segmented-bar inline-flex items-center p-0.5 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] shrink-0"
									>
										<button
											type="button"
											role="tab"
											aria-selected={effectivePerspective === "doctor"}
											data-active={effectivePerspective === "doctor" ? "true" : "false"}
											data-testid="btn-perspective-doctor"
											onClick={() => handleSelectPerspective("doctor")}
											className={`dente-segmented-item h-6 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-lg text-[11px] font-medium border border-transparent transition-colors cursor-pointer ${
												effectivePerspective === "doctor"
													? "active"
													: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
											}`}
										>
											Врач
										</button>
										<button
											type="button"
											role="tab"
											aria-selected={effectivePerspective === "patient"}
											data-active={effectivePerspective === "patient" ? "true" : "false"}
											data-testid="btn-perspective-patient"
											onClick={() => handleSelectPerspective("patient")}
											className={`dente-segmented-item h-6 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-lg text-[11px] font-medium border border-transparent transition-colors cursor-pointer ${
												effectivePerspective === "patient"
													? "active"
													: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
											}`}
										>
											Пациент
										</button>
									</div>
								)}
								{!hideRenderModeSwitcher && mode !== "compact_preview" && (
									<div
										className="inline-flex items-center gap-1.5 shrink-0"
										data-testid="odontogram-render-mode-controls"
									>
										<div
											role="tablist"
											aria-label="Стиль отображения зубов"
											data-testid="odontogram-render-mode-switcher"
											className="dente-segmented-bar inline-flex items-center p-0.5 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]"
										>
											<button
												type="button"
												role="tab"
												aria-selected={effectiveRenderMode === "raster3d"}
												data-active={effectiveRenderMode === "raster3d" ? "true" : "false"}
												data-testid="btn-render-mode-raster3d"
												onClick={() => handleSelectRenderMode("raster3d")}
												className={`dente-segmented-item h-6 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-lg text-[11px] font-medium border border-transparent transition-colors cursor-pointer ${
													effectiveRenderMode === "raster3d"
														? "active"
														: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
												}`}
											>
												3D-вид
											</button>
											<button
												type="button"
												role="tab"
												aria-selected={effectiveRenderMode === "vector25d"}
												data-active={effectiveRenderMode === "vector25d" ? "true" : "false"}
												data-testid="btn-render-mode-vector25d"
												onClick={() => handleSelectRenderMode("vector25d")}
												className={`dente-segmented-item h-6 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-lg text-[11px] font-medium border border-transparent transition-colors cursor-pointer ${
													effectiveRenderMode === "vector25d"
														? "active"
														: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
												}`}
											>
												Вектор
											</button>
										</div>
										<button
											type="button"
											aria-pressed={effectiveShowGingivalMargin}
											data-testid="btn-arch-gingival-toggle"
											onClick={handleToggleGingivalMargin}
											title="Показать или скрыть линию десны"
											className={`inline-flex items-center gap-1.5 h-7 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
												effectiveShowGingivalMargin
													? "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)]"
													: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
											}`}
										>
											<span
												className={`w-1.5 h-1.5 rounded-full shrink-0 ${
													effectiveShowGingivalMargin ? "bg-[var(--primary)]" : "bg-[var(--ink-muted)]/40"
												}`}
												aria-hidden="true"
											/>
											<span>Десна</span>
										</button>
									</div>
								)}
								<div className="flex-1 h-px bg-[var(--line)] opacity-80 min-w-[16px]" />
								<span className="hidden md:inline text-[11px] font-medium text-[var(--ink-muted)] select-none shrink-0" data-testid="arch-side-right-label">
									{rightSideLabel}
								</span>
							</div>

							<AnatomicalGate0Row
								isUpper={false}
								leftTeeth={q4}
								rightTeeth={q3}
								teethDataMap={map}
								selectedTeeth={selectedTeeth}
								isDark={dark}
								zoom={effectiveZoom}
								renderMode={effectiveRenderMode}
								showGingivalMargin={effectiveShowGingivalMargin}
								onToothClick={handleToothClickInternal}
								archTitle={lowerArchTitle}
								dualPairs={dualPairs}
								perspective={effectivePerspective}
								mode={mode}
							/>
						</div>
						<div className="md:hidden pointer-events-none absolute right-0 top-0 bottom-0 w-px bg-[var(--line)]/70" aria-hidden="true" />
					</div>
				</OdontogramSharedDefsContext.Provider>
			</OdontogramIdPrefixContext.Provider>

			{/* Контекстная шторка истории зуба при клике в режиме панорамы */}
			{activeHistoryTooth !== null && patientId && (
				<ToothHistoryChronicle
					patientId={patientId}
					toothNumber={activeHistoryTooth}
					onClose={() => setActiveHistoryTooth(null)}
				/>
			)}
		</div>
	);
});

WheelerToothArch.displayName = "WheelerToothArch";
export default WheelerToothArch;
