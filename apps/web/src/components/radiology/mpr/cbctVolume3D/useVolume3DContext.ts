/**
 * DENTE CRM — CBCT 3D WebGL Context & Canvas Lifecycle Hook (Layer 3)
 * Standards: DICOM Part 3 PS 3.3, Planmeca Romexis 6.x
 */

import {
	CbctRenderTelemetryCollector,
	deriveAdaptiveRenderProfile,
	detectCbctHardwareCapabilities,
	getDowngradedAdaptiveProfile,
	type CbctAdaptiveRenderProfile,
	type CbctHardwareCapabilities,
} from "@dental/shared";
import { useEffect, useRef, useState } from "react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import type { Implant3DWorldProjection } from "../../implantSafetyEngine";
import type { Volume3DImplantParam } from "../volume3DMath/types";
import {
	disposeWebGl2VolumeRaymarching,
	initWebGl2VolumeRaymarching,
	type WebGlVolume3DState,
} from "../cbctVolume3DShaders";
import { renderVolume3DVectorOverlay } from "./volumeMeasurementOverlay";
import { webGlContextLeaseManager } from "../../../imaging/webgl/WebGlContextLeaseManager";
import { detectIntelUhdOrLowSpecProfile, purgeDicomImageLoader } from "../../cbctMemoryPurge";

export interface UseVolume3DContextParams {
	volume: CbctVoxelVolume | null;
	forceHibernated?: boolean | undefined;
	hideImplants?: boolean | undefined;
	setIsInteracting: (val: boolean) => void;
	yaw: number;
	pitch: number;
	zoom: number;
	pan: { x: number; y: number };
	nervePoints?: readonly Point3D[] | undefined;
	interpolatedNerve3D?: readonly Point3D[] | undefined;
	implant3DWorld?: Implant3DWorldProjection | null | undefined;
	implants3DWorld?: readonly Implant3DWorldProjection[] | undefined;
	active3DImplants?: readonly Volume3DImplantParam[] | undefined;
	nerveAuditResult?:
		| {
				readonly isDangerous: boolean;
				readonly isWarning: boolean;
				readonly netClearanceToCanalWallMm: number;
		  }
		| null
		| undefined;
}

export function resolveEffectiveHibernated(
	isHibernated: boolean,
	forceHibernated?: boolean | undefined,
): boolean {
	return isHibernated || Boolean(forceHibernated);
}

export function createVolumeVisibilityChangeHandler({
	setIsHibernated,
	setIsInteracting,
	getVisibilityState,
}: {
	readonly setIsHibernated: (hidden: boolean) => void;
	readonly setIsInteracting: (interacting: boolean) => void;
	readonly getVisibilityState?: (() => string | undefined) | undefined;
}): () => boolean {
	return () => {
		const visibility = getVisibilityState
			? getVisibilityState()
			: typeof document !== "undefined"
				? document.visibilityState
				: undefined;
		const hidden = visibility === "hidden";
		setIsHibernated(hidden);
		if (hidden) setIsInteracting(false);
		return hidden;
	};
}

export function createConservativeCbctRenderProfile(): CbctAdaptiveRenderProfile {
	return deriveAdaptiveRenderProfile(
		{
			isDiscreteGpu: false,
			max3DTextureSize: 512,
			hardwareConcurrency:
				typeof navigator !== "undefined" && Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency > 0
					? Math.min(4, navigator.hardwareConcurrency)
					: 4,
			deviceMemoryGb: 4,
		},
		"nominal",
		"low",
	);
}

export function useVolume3DContext({
	volume,
	forceHibernated = false,
	hideImplants = false,
	setIsInteracting,
	yaw,
	pitch,
	zoom,
	pan,
	nervePoints = [],
	interpolatedNerve3D = [],
	implant3DWorld = null,
	implants3DWorld,
	active3DImplants,
	nerveAuditResult = null,
}: UseVolume3DContextParams) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const canvas2dRef = useRef<HTMLCanvasElement | null>(null);
	const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const glStateRef = useRef<WebGlVolume3DState | null>(null);
	const hwCapsRef = useRef<CbctHardwareCapabilities | null>(null);
	const telemetryRef = useRef(new CbctRenderTelemetryCollector());

	const [isHibernated, setIsHibernated] = useState(false);
	const [isContextLost, setIsContextLost] = useState(false);
	const [contextRecoveryCount, setContextRecoveryCount] = useState(0);
	const [canvasDims, setCanvasDims] = useState({ width: 0, height: 0 });
	const [isGpuActive, setIsGpuActive] = useState(false);
	const effectiveHibernated = resolveEffectiveHibernated(isHibernated, forceHibernated);
	const lowSpecProfile = detectIntelUhdOrLowSpecProfile({
		max3DTextureSize: hwCapsRef.current?.max3DTextureSize,
	});

	const [activeProfile, setActiveProfile] = useState<CbctAdaptiveRenderProfile>(() =>
		createConservativeCbctRenderProfile(),
	);
	const activeProfileRef = useRef(activeProfile);
	activeProfileRef.current = activeProfile;

	useEffect(() => {
		const target = containerRef.current || canvasRef.current;
		if (!target || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const { width, height } = entry.contentRect;
				if (width > 0 && height > 0) {
					setCanvasDims({ width: Math.floor(width), height: Math.floor(height) });
				}
			}
		});
		ro.observe(target);
		return () => ro.disconnect();
	}, []);

	useEffect(() => {
		const onVis = createVolumeVisibilityChangeHandler({
			setIsHibernated,
			setIsInteracting,
		});
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", onVis);
		}
		return () => {
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVis);
			}
		};
	}, [setIsInteracting]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const onLost = (e: Event) => {
			e.preventDefault();
			setIsContextLost(true);
			setIsInteracting(false);
			if (glStateRef.current) {
				disposeWebGl2VolumeRaymarching(glStateRef.current);
				glStateRef.current = null;
			}
			purgeDicomImageLoader();
			setActiveProfile((prev) => {
				const dw = getDowngradedAdaptiveProfile(prev, "elevated");
				activeProfileRef.current = dw;
				return dw;
			});
			setIsGpuActive(false);
		};
		const onRestored = () => {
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
				const gl = canvas.getContext("webgl2", {
					alpha: true,
					antialias: false,
					depth: false,
					preserveDrawingBuffer: true,
					powerPreference: "high-performance",
					desynchronized: false,
				});
				if (gl) {
					glStateRef.current = initWebGl2VolumeRaymarching(gl);
					if (glStateRef.current) {
						setIsGpuActive(true);
						setIsContextLost(false);
						setContextRecoveryCount((c) => c + 1);
					}
				}
			} catch {
				webGlContextLeaseManager.releaseLease("cbct-volume-3d");
				glStateRef.current = null;
				setIsGpuActive(false);
				setIsContextLost(false);
			}
		};
		canvas.addEventListener("webglcontextlost", onLost);
		canvas.addEventListener("webglcontextrestored", onRestored);
		return () => {
			canvas.removeEventListener("webglcontextlost", onLost);
			canvas.removeEventListener("webglcontextrestored", onRestored);
			if (glStateRef.current) {
				const loseCtx = glStateRef.current.gl.getExtension?.("WEBGL_lose_context");
				disposeWebGl2VolumeRaymarching(glStateRef.current);
				glStateRef.current = null;
				loseCtx?.loseContext();
			}
			// Release 2D/WebGL backing buffers immediately on 4 GB RAM workstations
			for (const c of [canvas, canvas2dRef.current, overlayCanvasRef.current]) {
				if (c) {
					c.width = 0;
					c.height = 0;
				}
			}
			webGlContextLeaseManager.releaseLease("cbct-volume-3d");
		};
	}, []);

	useEffect(() => {
		const canvas = overlayCanvasRef.current;
		if (!canvas || effectiveHibernated) return;
		const width = canvasDims.width || canvas.clientWidth || 320;
		const height = canvasDims.height || canvas.clientHeight || 280;
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.clearRect(0, 0, width, height);
		if (volume && !volume.isDisposed && !volume.isProgressivePreview) {
			renderVolume3DVectorOverlay(ctx, {
				volume,
				yaw,
				pitch,
				zoom,
				pan,
				width,
				height,
				nervePoints: hideImplants ? [] : nervePoints,
				interpolatedNerve3D: hideImplants ? [] : interpolatedNerve3D,
				implant3DWorld: hideImplants ? null : implant3DWorld,
				implantsList: hideImplants ? [] : (implants3DWorld ?? (implant3DWorld ? [implant3DWorld] : [])),
				nerveAuditResult: hideImplants ? null : nerveAuditResult,
			});
		}
	}, [
		volume,
		yaw,
		pitch,
		zoom,
		pan,
		canvasDims,
		nervePoints,
		interpolatedNerve3D,
		implant3DWorld,
		implants3DWorld,
		nerveAuditResult,
		active3DImplants,
		hideImplants,
		effectiveHibernated,
	]);

	return {
		canvasRef,
		canvas2dRef,
		overlayCanvasRef,
		containerRef,
		glStateRef,
		canvasDims,
		isGpuActive,
		setIsGpuActive,
		isContextLost,
		contextRecoveryCount,
		lowSpecProfile,
		effectiveHibernated,
		activeProfile,
		activeProfileRef,
		telemetryRef,
		hwCapsRef,
	};
}
