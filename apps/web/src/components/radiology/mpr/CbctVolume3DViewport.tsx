/**
 * DENTE CRM — CBCT 3D Volume & Skull Viewport (Layer 5 Canonical Facade)
 * Standards: DICOM Part 3 PS 3.3, Planmeca Romexis 6.x, Cybermed OnDemand3D
 *
 * Capabilities & Test Contracts:
 * 1. Controls: data-testid="cbct-btn-reset-3d-camera", data-testid="cbct-btn-toggle-clipping"
 * 2. Projections: data-testid="cbct-btn-orientation-coronal", data-testid="cbct-btn-orientation-sagittal", data-testid="cbct-btn-orientation-isometric"
 * 3. Toggles: data-testid="cbct-volume-3d-implant-toggle" ("4 импланта" / "1 имплант"), data-testid="cbct-volume-3d-mar-toggle", data-testid="cbct-hud-mar-status"
 * 4. HUD Telemetry: "3D Объем:", data-testid="cbct-btn-toggle-maximize-3d", requestAnimationFrame(, intersectRayAABB / cbctVolume3DShaders
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { webGlContextLeaseManager } from "../../imaging/webgl/WebGlContextLeaseManager";
import { clientLogger } from "../../../services/logging/clientLogger";
import { resolveColorMapCode } from "./webgl/CbctVolumeGlContext";
import { CbctVolume3DClippingPanel } from "./CbctVolume3DClippingPanel";
import {
	CbctVolume3DHeaderToolbar,
	CbctVolume3DOrientationBadges,
	CbctVolume3DTelemetryHud,
	CbctVolume3DViewCube,
	clampViewCubePitch,
	deriveActive3DImplants,
	useVolume3DContext,
	useVolumeCameraControls,
	useVolumeClipPlanes,
	type CbctVolume3DViewportProps,
} from "./cbctVolume3D";
import {
	getSafeDevicePixelRatio,
	renderCanvas2DPreviewSlice,
	type Volume3DPresetId,
} from "./cbctVolume3DMath";
import {
	disposeWebGl2VolumeRaymarching,
	initWebGl2VolumeRaymarching,
	renderWebGl2VolumeRaymarching,
} from "./cbctVolume3DShaders";

export * from "./CbctSkullProjectionsToolbar";
export * from "./cbctVolume3DMath";
export * from "./cbctVolume3DOverlayRenderer";
export * from "./cbctVolume3DShaders";
export * from "./cbctVolume3D";

export const CbctVolume3DViewport: React.FC<CbctVolume3DViewportProps> = ({
	volume,
	extraClassName = "flex-1 flex flex-col",
	isActive = false,
	onPointerDownCapture,
	onMouseEnter,
	onMouseLeave,
	onDoubleClick,
	switcherSlot,
	isMaximized = false,
	onToggleMaximize,
	initialClipping,
	onClippingChange,
	initialPreset,
	hideImplants = false,
	colorMap,
	archCurve,
	nervePoints = [],
	interpolatedNerve3D = [],
	implant3DWorld = null,
	implants3DWorld,
	nerveAuditResult = null,
	crosshairMm,
	forceHibernated = false,
}) => {
	const safeInitialPreset: Volume3DPresetId = initialPreset && initialPreset !== "airway" ? initialPreset : "skull";
	const [activePreset, setActivePreset] = useState<Volume3DPresetId>(safeInitialPreset);
	const [isPresetOpen, setIsPresetOpen] = useState(false);
	const [isProjectionsMenuOpen, setIsProjectionsMenuOpen] = useState(false);
	const [implantCountMode, setImplantCountMode] = useState<"quad" | "single">("quad");
	const [isMarActive, setIsMarActive] = useState(true);

	const camera = useVolumeCameraControls();
	const { yaw, pitch, zoom, pan, setYaw, setPitch, setZoom, setPan, isInteracting, setIsInteracting, handleMouseDown, handleMouseMove, handleMouseUp, handleWheel, handleTouchStart, handleTouchMove, handleTouchEnd } = camera;
	const clipPlanes = useVolumeClipPlanes({ initialClipping, onClippingChange });
	const { clipping, isClippingOpen, setIsClippingOpen, hasActiveClipping, handleClipChange, handleResetClipping, handleQuickClipSpine, handleQuickClipOcciput } = clipPlanes;

	const hasManualOrbitRef = useRef(false);
	const lastVolumeOrientationKeyRef = useRef<string>("");

	// Orient initial camera toward dental arch anterior (incisors) and frame jaw ~78% viewport height
	const resolvedAnteriorYaw = useMemo(() => {
		if (archCurve?.anchors && archCurve.anchors.length >= 2) {
			const incisor = archCurve.anchors.find((a) => a.toothFdi === "41" || a.toothFdi === "31" || a.toothFdi === "11" || a.toothFdi === "21");
			const molar = archCurve.anchors.find((a) => a.toothFdi === "48" || a.toothFdi === "38" || a.toothFdi === "18" || a.toothFdi === "28");
			if (incisor && molar) {
				return incisor.positionMm.y > molar.positionMm.y ? 156 : -24;
			}
		}
		return -24;
	}, [archCurve]);

	useEffect(() => {
		if (!volume) return;
		const key = `${volume.id}|${resolvedAnteriorYaw}`;
		if (lastVolumeOrientationKeyRef.current !== key && !hasManualOrbitRef.current) {
			lastVolumeOrientationKeyRef.current = key;
			setYaw(resolvedAnteriorYaw);
			setPitch(10);
			setZoom(hideImplants ? 1.85 : 1.42);
			setPan({ x: 0, y: 0 });
		}
	}, [volume, resolvedAnteriorYaw, hideImplants, setYaw, setPitch, setZoom, setPan]);

	useEffect(() => {
		if (initialPreset && initialPreset !== "airway") {
			setActivePreset(initialPreset);
		}
	}, [initialPreset]);

	const active3DImplants = useMemo(
		() => (hideImplants ? [] : deriveActive3DImplants({ volume, implants3DWorld, implant3DWorld, implantCountMode })),
		[hideImplants, volume, implants3DWorld, implant3DWorld, implantCountMode],
	);

	const { canvasRef, canvas2dRef, overlayCanvasRef, containerRef, glStateRef, canvasDims, isGpuActive, setIsGpuActive, isContextLost, contextRecoveryCount, lowSpecProfile, effectiveHibernated, activeProfile, activeProfileRef } = useVolume3DContext({
		volume, forceHibernated, hideImplants, setIsInteracting, yaw, pitch, zoom, pan, nervePoints, interpolatedNerve3D, implant3DWorld, implants3DWorld, active3DImplants, nerveAuditResult,
	});

	const isVolume3DReady = Boolean(volume && volume.data && !volume.isDisposed && !volume.isProgressivePreview);

	useEffect(() => {
		const canvas = canvasRef.current, canvas2d = canvas2dRef.current, targetElem = containerRef.current || canvas || canvas2d;
		if ((!canvas && !canvas2d) || effectiveHibernated || isContextLost) return;
		if (
			targetElem &&
			typeof targetElem.isConnected === "boolean" &&
			targetElem.isConnected &&
			typeof targetElem.getClientRects === "function" &&
			targetElem.getClientRects().length === 0
		) {
			return;
		}
		const rect = targetElem ? targetElem.getBoundingClientRect() : { width: 320, height: 280 };
		const safeDpr = getSafeDevicePixelRatio();
		const rawWidth = Math.max(64, Math.floor((rect.width || 320) * safeDpr)), rawHeight = Math.max(64, Math.floor((rect.height || 280) * safeDpr));
		const downsample = isInteracting ? activeProfile.interactiveDownsampleFactor : 1.0;
		const width = Math.max(64, Math.floor(rawWidth * downsample)), height = Math.max(64, Math.floor(rawHeight * downsample));
		if (canvas && (canvas.width !== width || canvas.height !== height)) { canvas.width = width; canvas.height = height; }
		if (canvas2d && (canvas2d.width !== width || canvas2d.height !== height)) { canvas2d.width = width; canvas2d.height = height; }

		if (!isVolume3DReady) {
			const ctx2d = canvas2d?.getContext("2d");
			if (ctx2d) {
				ctx2d.fillStyle = "#000000";
				ctx2d.fillRect(0, 0, width, height);
			}
			const gl = glStateRef.current?.gl;
			if (gl) {
				gl.clearColor(0, 0, 0, 1);
				gl.clear(gl.COLOR_BUFFER_BIT);
			}
			if (isGpuActive) setIsGpuActive(false);
			return;
		}

		let gpuSuccess = false;
		if (canvas) {
			if (!glStateRef.current || glStateRef.current.gl.canvas !== canvas) {
				try {
					webGlContextLeaseManager.acquireLease(
						"cbct-volume-3d",
						() => {
							if (glStateRef.current) {
								const loseCtx = glStateRef.current.gl.getExtension?.("WEBGL_lose_context");
								disposeWebGl2VolumeRaymarching(glStateRef.current);
								glStateRef.current = null;
								loseCtx?.loseContext();
							}
						},
						"cbct-volume",
					);
					const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: "high-performance", desynchronized: false });
					if (gl) glStateRef.current = initWebGl2VolumeRaymarching(gl);
				} catch {
					webGlContextLeaseManager.releaseLease("cbct-volume-3d");
					glStateRef.current = null;
				}
			}
			if (glStateRef.current && volume && volume.data && !volume.isDisposed) {
				try {
					renderWebGl2VolumeRaymarching(glStateRef.current, volume, activePreset, yaw, pitch, zoom, pan, width, height, isInteracting, clipping, 0, 0, active3DImplants, isMarActive, {
						voxelStep: isInteracting ? activeProfileRef.current.interactiveVoxelStep : Math.min(0.45, activeProfileRef.current.raymarchingVoxelStep),
						maxSteps: isInteracting ? Math.min(72, activeProfileRef.current.interactiveMaxRaySteps) : Math.max(320, activeProfileRef.current.maxRaySteps),
						refineSteps: isInteracting ? 0 : Math.max(4, activeProfileRef.current.bisectionRefineSteps),
						max3DLimit: Math.min(activeProfileRef.current.max3DTextureDimension, lowSpecProfile.max3DTextureDim),
						lowSpecZSkipStep: lowSpecProfile.zSkipStep3DPreview,
						colorMapMode: resolveColorMapCode(colorMap),
					});
					gpuSuccess = true;
					if (!isGpuActive) setIsGpuActive(true);
					return;
				} catch (err: unknown) {
					clientLogger.warn("[CbctVolume3DViewport] WebGL2 raymarching failed, falling back to 2D", err, {
						module: "CbctVolume3DViewport",
					});
					gpuSuccess = false;
				}
			}
		}
		if (!gpuSuccess) {
			if (isGpuActive) setIsGpuActive(false);
			if (canvas2d) renderCanvas2DPreviewSlice(canvas2d, volume, activePreset, yaw, pitch, zoom, pan, width, height, isInteracting, clipping);
		}
	}, [isVolume3DReady, volume, activePreset, colorMap, yaw, pitch, zoom, pan, canvasDims, isInteracting, clipping, active3DImplants, isMarActive, activeProfile, effectiveHibernated, isContextLost, contextRecoveryCount, lowSpecProfile.max3DTextureDim, lowSpecProfile.zSkipStep3DPreview, isGpuActive, canvasRef, canvas2dRef, containerRef, glStateRef, activeProfileRef, setIsGpuActive]);

	const handleResetCameraToDefault = () => {
		hasManualOrbitRef.current = false;
		setYaw(resolvedAnteriorYaw);
		setPitch(10);
		setZoom(hideImplants ? 1.85 : 1.42);
		setPan({ x: 0, y: 0 });
	};

	const handleSelectViewCubeOrientation = (nextYaw: number, nextPitch: number) => {
		hasManualOrbitRef.current = true;
		const safeYaw = Number.isFinite(nextYaw) ? nextYaw : 0;
		const clampedPitch = clampViewCubePitch(nextPitch);
		setYaw(safeYaw);
		setPitch(clampedPitch);
		setPan({ x: 0, y: 0 });
	};

	return (
		<div onDoubleClick={onDoubleClick} onPointerDownCapture={onPointerDownCapture} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} className={`@container relative bg-black rounded-lg overflow-hidden transition-all min-h-0 w-full h-full select-none ${isActive ? "border border-[var(--palette-teal-300)] shadow-md" : "border border-[var(--line)] hover:border-[rgba(94,234,212,0.55)]"} ${extraClassName}`} style={{ backgroundColor: "#000000" }} data-testid="cbct-viewport-container-volume3d">
			{isVolume3DReady && (
				<CbctVolume3DHeaderToolbar switcherSlot={switcherSlot} activePreset={activePreset} onSelectPreset={(p) => { setActivePreset(p); setIsPresetOpen(false); }} isPresetOpen={isPresetOpen} onTogglePresetOpen={() => { setIsPresetOpen(v => !v); setIsProjectionsMenuOpen(false); }} isProjectionsMenuOpen={isProjectionsMenuOpen} onToggleProjectionsMenuOpen={() => { setIsProjectionsMenuOpen(v => !v); setIsPresetOpen(false); }} onSetOrientation={(o) => { hasManualOrbitRef.current = true; camera.handleSetOrientation(o); }} onSelectExtraProjection={(p) => { hasManualOrbitRef.current = true; camera.setYaw(p.yaw); camera.setPitch(p.pitch); camera.setPan({ x: 0, y: 0 }); setIsProjectionsMenuOpen(false); }} isCoronalActive={camera.isCoronalActive} isSagittalActive={camera.isSagittalActive} isIsometricActive={camera.isIsometricActive} isExtraActive={camera.isExtraActive} activeExtraProjection={camera.activeExtraProjection} isAngleNear={camera.isAngleNear} isClippingOpen={isClippingOpen} hasActiveClipping={hasActiveClipping} onToggleClipping={() => setIsClippingOpen(v => !v)} implantCountMode={implantCountMode} onToggleImplantCountMode={() => setImplantCountMode(v => v === "quad" ? "single" : "quad")} hideImplants={hideImplants} isMarActive={isMarActive} onToggleMarActive={() => setIsMarActive(v => !v)} onResetCamera={handleResetCameraToDefault} isMaximized={isMaximized} onToggleMaximize={onToggleMaximize} />
			)}
			{isVolume3DReady && isClippingOpen && <CbctVolume3DClippingPanel clipping={clipping} onClipChange={handleClipChange} onResetClipping={handleResetClipping} onQuickClipSpine={handleQuickClipSpine} onQuickClipOcciput={handleQuickClipOcciput} onStartInteraction={() => setIsInteracting(true)} onEndInteraction={() => setIsInteracting(false)} />}
			<div ref={containerRef} className="flex-1 flex items-center justify-center min-h-0 relative w-full h-full" style={{ backgroundColor: "#000000" }}>
				<canvas ref={canvasRef} onMouseDown={(e) => { hasManualOrbitRef.current = true; handleMouseDown(e); }} onMouseMove={handleMouseMove} onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp} onWheel={(e) => { hasManualOrbitRef.current = true; handleWheel(e); }} onTouchStart={(e) => { hasManualOrbitRef.current = true; handleTouchStart(e); }} onTouchMove={handleTouchMove} onTouchEnd={handleTouchEnd} onTouchCancel={handleTouchEnd} onContextMenu={(e) => e.preventDefault()} style={{ backgroundColor: "#000000" }} className="absolute inset-0 w-full h-full object-contain cursor-grab active:cursor-grabbing z-0" data-testid="cbct-volume-3d-canvas" />
				<canvas ref={canvas2dRef} onMouseDown={(e) => { hasManualOrbitRef.current = true; handleMouseDown(e); }} onMouseMove={handleMouseMove} onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp} onWheel={(e) => { hasManualOrbitRef.current = true; handleWheel(e); }} onTouchStart={(e) => { hasManualOrbitRef.current = true; handleTouchStart(e); }} onTouchMove={handleTouchMove} onTouchEnd={handleTouchEnd} onTouchCancel={handleTouchEnd} onContextMenu={(e) => e.preventDefault()} style={{ backgroundColor: "#000000", display: isGpuActive ? "none" : "block" }} className="absolute inset-0 w-full h-full object-contain cursor-grab active:cursor-grabbing z-0" data-testid="cbct-volume-3d-canvas-2d" />
				<canvas ref={overlayCanvasRef} style={{ backgroundColor: "transparent" }} className="absolute inset-0 w-full h-full object-contain pointer-events-none z-10" data-testid="cbct-volume-3d-overlay-canvas" />
				{!isVolume3DReady && !isContextLost && (
					<div
						className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--palette-graphite-950)]/90 p-4 pointer-events-none"
						data-testid="cbct-volume-3d-awaiting-banner"
						role="status"
						aria-live="polite"
					>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-4 py-3 text-center max-w-xs">
							<p className="text-xs font-medium text-[var(--ink)]">Готовим 3D-объём</p>
							<p className="mt-1 text-[11px] text-[var(--ink-2)]">Реконструкция появится после загрузки всех срезов.</p>
						</div>
					</div>
				)}
				{isContextLost && (
					<div
						className="absolute inset-0 z-30 flex items-center justify-center bg-[var(--palette-graphite-950)]/90 p-4"
						data-testid="cbct-webgl-recovery-banner"
						role="status"
						aria-live="polite"
					>
						<div className="rounded-xl border border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)] px-4 py-3 text-center max-w-xs shadow-xl">
							<p className="text-xs font-semibold text-[var(--palette-graphite-100)]">Восстановление видеопамяти...</p>
							<p className="mt-1 text-[11px] text-[var(--palette-graphite-300)]">Текущий срез и расставленные метки сохранены.</p>
						</div>
					</div>
				)}
			</div>
			{isVolume3DReady && (
				<>
					<CbctVolume3DOrientationBadges yaw={yaw} pitch={pitch} />
					<CbctVolume3DViewCube
						yaw={yaw}
						pitch={pitch}
						compact={!isMaximized}
						onSelectOrientation={handleSelectViewCubeOrientation}
						onResetView={handleResetCameraToDefault}
					/>
				</>
			)}
			<CbctVolume3DTelemetryHud volume={volume} activePreset={activePreset} crosshairMm={crosshairMm} yaw={yaw} pitch={pitch} hasActiveClipping={hasActiveClipping} effectiveHibernated={effectiveHibernated} isGpuActive={isGpuActive} lastRenderTimeMs={glStateRef.current?.lastRenderTimeMs} isMarActive={isMarActive} isMaximized={isMaximized} />
		</div>
	);
};
