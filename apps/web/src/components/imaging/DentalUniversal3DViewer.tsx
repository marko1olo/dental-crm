/**
 * apps/web/src/components/imaging/DentalUniversal3DViewer.tsx
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * UNIVERSAL DENTAL 3D INTRAORAL SCAN VIEWER (БОЕВОЙ 3D ПРОСМОТРЩИК ЧЕЛЮСТЕЙ)
 * ═══════════════════════════════════════════════════════════════════════════
 * TrueColor 24-bit PLY/STL/OBJ, Dual-Arch Occlusion Matrix Kinematics,
 * Dynamic Occlusion Distance Heatmap (<50um, 50-150um, 150-350um),
 * Preparation Undercut Inspection, 3D Micrometer Caliper, Instant Drag & Drop
 * ZIP extraction, and Direct Laboratory Order integration.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { UploadCloud, AlertCircle, Loader2, Box, X, Save, History } from "lucide-react";
import { DenteButton } from "../ui/DenteButton.js";
import { showToast } from "../GlobalToast.js";
import { isLowSpecDevice } from "../../lib/hardwareCapabilities/domAdapter.js";
import {
	fetchScanSessionManifestApi,
	listPatientScanSessionsApi,
	uploadIntraoralScanSessionApi,
	type IntraoralScanSessionSummary,
} from "../../services/imagingApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { openImagingFilePicker } from "./imagingFilePicker.js";
import { DARKROOM_TOKEN_SCOPE } from "./darkroomTokens.js";
import type {
	DentalArchLayer,
	DentalMaterialMode,
	DentalUniversal3DViewerProps,
	LayerVisibilityState,
	CaliperMeasurement,
	OcclusionContactStats,
} from "./dental3d/dental3dTypes.js";
import { Dental3DSceneEngine } from "./dental3d/dental3dSceneEngine.js";
import { extractDentalScansFromZip } from "./dental3d/dental3dMath.js";
import { Dental3dToolbar } from "./dental3d/Dental3dToolbar.js";
import { OcclusionLegendHud } from "./dental3d/OcclusionLegendHud.js";

export * from "./dental3d/dental3dTypes.js";
export * from "./dental3d/dental3dMath.js";

function inferMeshFormat(fileNameOrUrl: string, fallback: "ply" | "stl" | "obj" = "stl"): "ply" | "stl" | "obj" {
	const clean = (fileNameOrUrl.split("?")[0] ?? fileNameOrUrl).toLowerCase();
	if (clean.endsWith(".ply")) return "ply";
	if (clean.endsWith(".obj")) return "obj";
	if (clean.endsWith(".stl")) return "stl";
	return fallback;
}

export const DentalUniversal3DViewer: React.FC<DentalUniversal3DViewerProps> = ({
	sessionId,
	patientId,
	modelUrl,
	modelFormat,
	upperArchUrl,
	lowerArchUrl,
	biteRegistrationUrl,
	prepUrl,
	scanbodyUrl,
	occlusionMatrix,
	patientName,
	toothCode,
	activeTeeth,
	onOpenLabOrder,
	onPopout,
	onClose,
	initialMaterialMode = "truecolor",
	className = "",
	style,
	isStandalone = false,
	defaultIsDragOver = false,
}) => {
	const canvasContainerRef = useRef<HTMLDivElement | null>(null);
	const engineRef = useRef<Dental3DSceneEngine | null>(null);

	const [isLoading, setIsLoading] = useState(false);
	const [loadingMessage, setLoadingMessage] = useState("Инициализация 3D сцены...");
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [isDragOver, setIsDragOver] = useState(defaultIsDragOver);
	const [isFullscreen, setIsFullscreen] = useState(false);
	const [hasModelsLoaded, setHasModelsLoaded] = useState(false);
	const [activeSessionId, setActiveSessionId] = useState<string | undefined>(sessionId);
	const [patientSessions, setPatientSessions] = useState<readonly IntraoralScanSessionSummary[]>([]);
	const [sessionsLoading, setSessionsLoading] = useState(false);
	const [sessionsError, setSessionsError] = useState<string | null>(null);
	const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
	const [isUploadingSession, setIsUploadingSession] = useState(false);
	const isLowSpec = isLowSpecDevice();

	useEffect(() => {
		setActiveSessionId(sessionId);
	}, [sessionId]);

	const loadPatientSessions = useCallback(
		async (signal?: AbortSignal) => {
			if (!patientId || typeof fetch === "undefined") return;
			setSessionsLoading(true);
			setSessionsError(null);
			try {
				const list = await listPatientScanSessionsApi(
					patientId,
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				setPatientSessions(list);
			} catch (err: unknown) {
				if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) return;
				clientLogger.warn("[DentalUniversal3DViewer] Failed to load patient 3D scan sessions", err);
				setSessionsError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить сохранённые 3D-сканы пациента.",
				);
			} finally {
				if (!signal?.aborted) setSessionsLoading(false);
			}
		},
		[patientId],
	);

	useEffect(() => {
		if (!patientId) {
			setPatientSessions([]);
			return;
		}
		const controller = new AbortController();
		void loadPatientSessions(controller.signal);
		return () => controller.abort();
	}, [patientId, loadPatientSessions]);

	// Viewer Controls State
	const [materialMode, setMaterialMode] = useState<DentalMaterialMode>(initialMaterialMode);
	const [isBiteClosed, setIsBiteClosed] = useState(true);
	const [isCaliperActive, setIsCaliperActive] = useState(false);
	const [caliperMeasurement, setCaliperMeasurement] = useState<CaliperMeasurement | null>(null);
	const [occlusionStats, setOcclusionStats] = useState<OcclusionContactStats | null>(null);
	const [layerVisibility, setLayerVisibility] = useState<LayerVisibilityState>({
		upper: true,
		lower: true,
		bite: true,
		prep: true,
		scanbody: true,
	});

	// Detect current theme (dark by default in dental 3D viewports)
	const [theme, setTheme] = useState<"light" | "dark">(() => {
		if (typeof document !== "undefined") {
			return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
		}
		return "dark";
	});

	// Track theme attribute mutations
	useEffect(() => {
		if (typeof MutationObserver === "undefined") return;
		const observer = new MutationObserver(() => {
			const current = document.documentElement.getAttribute("data-theme");
			const nextTheme = current === "light" ? "light" : "dark";
			setTheme(nextTheme);
			if (engineRef.current) {
				engineRef.current.updateThemeBackground(nextTheme);
			}
		});
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		return () => observer.disconnect();
	}, []);

	// Initialize Three.js Engine
	useEffect(() => {
		const container = canvasContainerRef.current;
		if (!container) return;

		const engine = new Dental3DSceneEngine(container, {
			theme,
			onCaliperMeasured: (m) => setCaliperMeasurement(m),
			onOcclusionStatsUpdated: (stats) => setOcclusionStats(stats),
		});
		engineRef.current = engine;

		const handleResize = () => engine.handleResize();
		window.addEventListener("resize", handleResize);

		return () => {
			window.removeEventListener("resize", handleResize);
			engine.dispose();
			engineRef.current = null;
		};
	}, []);

	useEffect(() => {
		const engine = engineRef.current;
		const container = canvasContainerRef.current;
		if (!engine || !container) return;
		engine.reattachToContainer(container);
		const resizeObserver =
			typeof ResizeObserver !== "undefined"
				? new ResizeObserver(() => engine.reattachToContainer(container))
				: null;
		resizeObserver?.observe(container);
		const rafId = requestAnimationFrame(() => engine.reattachToContainer(container));
		const timerId = setTimeout(() => engine.reattachToContainer(container), 60);
		return () => {
			resizeObserver?.disconnect();
			cancelAnimationFrame(rafId);
			clearTimeout(timerId);
		};
	}, [isFullscreen]);

	// Apply initial or updated occlusion matrix
	useEffect(() => {
		if (engineRef.current) {
			engineRef.current.setOcclusionMatrix(occlusionMatrix);
		}
	}, [occlusionMatrix]);

	// Load Initial Arch URLs if provided, or default procedural realistic arches
	useEffect(() => {
		const engine = engineRef.current;
		if (!engine) return;

		let isCancelled = false;
		const abortController = new AbortController();

		const loadInitialModels = async () => {
			setIsLoading(true);
			setErrorMessage(null);
			try {
				let loadedAny = false;

				// 1. If backend sessionId is provided, fetch scan session
				if (activeSessionId && typeof fetch !== "undefined") {
					try {
						setLoadingMessage("Загрузка сессии интраорального сканирования...");
						const session = await fetchScanSessionManifestApi(activeSessionId, {
							signal: abortController.signal,
						});
						if (!abortController.signal.aborted) {
							if (session.occlusionMatrix && session.occlusionMatrix.length === 16) {
								engine.setOcclusionMatrix([...session.occlusionMatrix]);
							}
							for (const f of session.files) {
								const ext = inferMeshFormat(f.fileName, "ply");
								if (f.role.includes("upper")) {
									await engine.loadFromUrl(f.url, ext, "upper");
									loadedAny = true;
								} else if (f.role.includes("lower") || f.role.includes("mandible")) {
									await engine.loadFromUrl(f.url, ext, "lower");
									loadedAny = true;
								} else if (f.role.includes("bite")) {
									await engine.loadFromUrl(f.url, ext, "bite");
									loadedAny = true;
								} else if (f.role.includes("prep")) {
									await engine.loadFromUrl(f.url, ext, "prep");
									loadedAny = true;
								} else if (f.role.includes("scanbody")) {
									await engine.loadFromUrl(f.url, ext, "scanbody");
									loadedAny = true;
								}
							}
						}
					} catch (manifestErr) {
						// Non-fatal, fallback to direct URLs or empty state
						clientLogger.warn("[DentalUniversal3DViewer] Study manifest fallback", manifestErr);
					}
				}

				// Determine effective URLs supporting single modelUrl fallback
				const isMandible = Boolean(
					modelUrl && (modelUrl.toLowerCase().includes("mandible") || modelUrl.toLowerCase().includes("lower")),
				);
				const effectiveUpperUrl = upperArchUrl ?? (!isMandible ? modelUrl : undefined);
				const effectiveLowerUrl = lowerArchUrl ?? (isMandible ? modelUrl : undefined);

				if (effectiveUpperUrl) {
					setLoadingMessage("Загрузка верхнего зубного ряда...");
					const ext = modelFormat ?? inferMeshFormat(effectiveUpperUrl, "stl");
					await engine.loadFromUrl(effectiveUpperUrl, ext, "upper");
					loadedAny = true;
				}

				if (effectiveLowerUrl) {
					setLoadingMessage("Загрузка нижнего зубного ряда...");
					const ext = modelFormat ?? inferMeshFormat(effectiveLowerUrl, "stl");
					await engine.loadFromUrl(effectiveLowerUrl, ext, "lower");
					loadedAny = true;
				}

				if (biteRegistrationUrl) {
					const ext = inferMeshFormat(biteRegistrationUrl, "stl");
					await engine.loadFromUrl(biteRegistrationUrl, ext, "bite");
					loadedAny = true;
				}

				if (prepUrl) {
					const ext = inferMeshFormat(prepUrl, "stl");
					await engine.loadFromUrl(prepUrl, ext, "prep");
					loadedAny = true;
				}

				if (scanbodyUrl) {
					const ext = inferMeshFormat(scanbodyUrl, "stl");
					await engine.loadFromUrl(scanbodyUrl, ext, "scanbody");
					loadedAny = true;
				}

				if (loadedAny) {
					setHasModelsLoaded(true);
				} else {
					setHasModelsLoaded(false);
				}
			} catch (err: unknown) {
				if (!isCancelled && !abortController.signal.aborted && !(err instanceof Error && err.name === "AbortError")) {
					const msg = err instanceof Error ? err.message : "Не удалось загрузить 3D модель";
					setErrorMessage(`Ошибка загрузки: ${msg}`);
				}
			} finally {
				if (!isCancelled && !abortController.signal.aborted) {
					setIsLoading(false);
				}
			}
		};

		loadInitialModels();

		return () => {
			isCancelled = true;
			abortController.abort();
		};
	}, [activeSessionId, modelUrl, modelFormat, upperArchUrl, lowerArchUrl, biteRegistrationUrl, prepUrl, scanbodyUrl]);

	// Handlers for Toolbar
	const handleToggleLayer = useCallback((layer: DentalArchLayer) => {
		if (!engineRef.current) return;
		const nextVis = engineRef.current.toggleLayer(layer);
		setLayerVisibility((prev) => ({ ...prev, [layer]: nextVis }));
	}, []);

	const handleChangeMaterialMode = useCallback((mode: DentalMaterialMode) => {
		setMaterialMode(mode);
		if (engineRef.current) {
			engineRef.current.setMaterialMode(mode);
		}
	}, []);

	const handleToggleBite = useCallback(() => {
		if (!engineRef.current) return;
		engineRef.current.toggleBiteClosed();
		setIsBiteClosed(engineRef.current.isBiteCurrentlyClosed());
	}, []);

	const handleToggleCaliper = useCallback(() => {
		if (!engineRef.current) return;
		const nextActive = engineRef.current.toggleCaliper();
		setIsCaliperActive(nextActive);
		if (!nextActive) {
			setCaliperMeasurement(null);
		}
	}, []);

	const handleClearCaliper = useCallback(() => {
		if (engineRef.current) {
			engineRef.current.clearCaliper();
		}
		setCaliperMeasurement(null);
	}, []);

	const handleResetCamera = useCallback(() => {
		if (engineRef.current) {
			engineRef.current.resetCamera();
		}
	}, []);

	// Laboratory work order trigger
	const handleOpenLabOrder = useCallback(() => {
		const teethList = activeTeeth || (toothCode ? [String(toothCode)] : []);
		if (onOpenLabOrder) {
			onOpenLabOrder({
				teeth: teethList,
				scanSummary: `Интраоральный скан: режим ${materialMode}, челюсти в прикусе`,
			});
		}
	}, [activeTeeth, toothCode, materialMode, onOpenLabOrder]);

	// Save loaded local scan file to patient EMR session on backend
	const handleSaveScanToPatientCard = useCallback(async () => {
		if (!patientId || !pendingUploadFile) return;
		setIsUploadingSession(true);
		setErrorMessage(null);
		try {
			const formData = new FormData();
			formData.append("file", pendingUploadFile, pendingUploadFile.name);
			formData.append("patientId", patientId);
			formData.append("vendor", "manual_upload");
			const saved = await uploadIntraoralScanSessionApi(formData);
			setPatientSessions((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
			setActiveSessionId(saved.id);
			setPendingUploadFile(null);
			showToast("3D-скан сохранён в карту пациента", "success");
		} catch (err: unknown) {
			clientLogger.warn("[DentalUniversal3DViewer] Failed to upload 3D scan session", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить 3D-скан в карту пациента. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsUploadingSession(false);
		}
	}, [patientId, pendingUploadFile]);

	// Drag & Drop File Ingestion (PLY, STL, OBJ, ZIP)
	const processFile = useCallback(async (file: File) => {
		const engine = engineRef.current;
		if (!engine) return;

		setIsLoading(true);
		setErrorMessage(null);
		const lowerName = file.name.toLowerCase();

		try {
			if (lowerName.endsWith(".zip")) {
				setLoadingMessage(`Распаковка архива 3D скана: ${file.name}...`);
				const zipBuffer = await file.arrayBuffer();
				const extracted = extractDentalScansFromZip(zipBuffer);
				if (extracted.length === 0) {
					throw new Error("В ZIP-архиве не найдено поддерживаемых 3D моделей (.ply, .stl, .obj)");
				}
				for (const item of extracted) {
					await engine.loadGeometryFromBuffer(item.buffer, item.format, item.layer, item.name);
				}
				setHasModelsLoaded(true);
				if (patientId) setPendingUploadFile(file);
			} else {
				setLoadingMessage(`Чтение 3D скана: ${file.name}...`);
				await engine.loadArchFromFile(file);
				setHasModelsLoaded(true);
				if (patientId) setPendingUploadFile(file);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось прочитать файл";
			setErrorMessage(msg);
		} finally {
			setIsLoading(false);
		}
	}, [patientId]);

	const handleDrop = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			setIsDragOver(false);
			const files = e.dataTransfer.files;
			if (files && files.length > 0) {
				for (let i = 0; i < files.length; i++) {
					const f = files[i];
					if (f) processFile(f);
				}
			}
		},
		[processFile],
	);

	const handleOpenScanFilePicker = useCallback(() => {
		openImagingFilePicker({
			accept: ".ply,.stl,.obj,.zip",
			multiple: true,
			onFilesSelected: (files) => {
				for (const f of files) {
					void processFile(f);
				}
			},
		});
	}, [processFile]);

	const viewerContent = (
		<div
			data-radiology-darkroom="true"
			data-theme="dark"
			className={
				isFullscreen
					? `fixed inset-0 z-[var(--z-studio,100)] w-screen h-screen flex flex-col rounded-none overflow-hidden bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] select-none ${className}`
					: `relative w-full h-full min-h-[460px] flex flex-col rounded-xl overflow-hidden bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] border border-[var(--palette-graphite-750)] select-none ${className}`
			}
			style={{
				...style,
				...DARKROOM_TOKEN_SCOPE,
			}}
			onDragOver={(e) => {
				e.preventDefault();
				setIsDragOver(true);
			}}
			onDragLeave={(e) => {
				e.preventDefault();
				setIsDragOver(false);
			}}
			onDrop={handleDrop}
			data-testid="dental-universal-3d-viewer"
		>
			{/* Main Interactive Toolbar */}
			<Dental3dToolbar
				patientName={patientName}
				toothCode={toothCode}
				activeTeeth={activeTeeth}
				layerVisibility={layerVisibility}
				onToggleLayer={handleToggleLayer}
				materialMode={materialMode}
				onChangeMaterialMode={handleChangeMaterialMode}
				isBiteClosed={isBiteClosed}
				onToggleBite={handleToggleBite}
				isCaliperActive={isCaliperActive}
				onToggleCaliper={handleToggleCaliper}
				caliperMeasurement={caliperMeasurement}
				onClearCaliper={handleClearCaliper}
				onResetCamera={handleResetCamera}
				onOpenFilePicker={handleOpenScanFilePicker}
				onOpenLabOrder={onOpenLabOrder ? handleOpenLabOrder : undefined}
				onPopout={onPopout}
				onClose={onClose}
				isFullscreen={isFullscreen}
				onToggleFullscreen={() => setIsFullscreen(!isFullscreen)}
				isStandalone={isStandalone}
			/>

			{/* WebGL Canvas Viewport */}
			<div
				ref={canvasContainerRef}
				className="w-full h-full flex-1 relative cursor-grab active:cursor-grabbing outline-hidden"
				tabIndex={0}
				data-testid="webgl-canvas-viewport"
			/>

			{/* Occlusion Heatmap Legend HUD */}
			<OcclusionLegendHud
				visible={materialMode === "occlusion"}
				stats={occlusionStats}
			/>

			{/* Честный пустой стейт при отсутствии реального файла скана */}
			{!hasModelsLoaded && !isLoading && (
				<div
					className={`absolute inset-0 z-20 flex flex-col items-center justify-center p-6 text-center select-text ${
						isLowSpec ? "bg-slate-950" : "bg-slate-950/90 backdrop-blur-xs"
					}`}
					data-testid="3d-viewer-empty-state"
				>
					<div className="w-14 h-14 rounded-2xl bg-[rgba(45,212,191,0.12)] border border-[rgba(94,234,212,0.3)] flex items-center justify-center text-[var(--palette-teal-300)] mb-3 shadow-inner">
						<Box className="w-7 h-7" />
					</div>
					<h4 className="text-base font-semibold text-[var(--palette-graphite-100)] tracking-tight">
						Интраоральный 3D-скан отсутствует
					</h4>
					<p className="text-xs text-[var(--palette-graphite-300)] mt-1 max-w-md leading-relaxed">
						Загрузите файлы сканирования челюстей (.stl, .ply, .obj) с интраорального 3D-сканера или перетащите их в это окно
					</p>
					<div className="mt-4 flex items-center gap-2.5 flex-wrap justify-center">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={handleOpenScanFilePicker}
							data-testid="load-3d-scan-file-btn"
							leftIcon={<UploadCloud className="w-4 h-4" />}
						>
							Загрузить скан (.stl / .ply)
						</DenteButton>
					</div>
					{patientId && (patientSessions.length > 0 || sessionsLoading || sessionsError) ? (
						<div
							className="mt-4 w-full max-w-md rounded-xl border border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)]/95 p-3 text-left space-y-2"
							data-testid="viewer3d-patient-sessions-list"
						>
							<div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--palette-graphite-200)]">
								<span className="inline-flex items-center gap-1.5">
									<History className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" aria-hidden="true" />
									<span>Сохранённые 3D-сканы пациента</span>
								</span>
								{sessionsLoading ? <span className="text-[var(--palette-graphite-300)] font-normal">Загрузка</span> : null}
							</div>
							{sessionsError ? (
								<div className="flex items-center justify-between gap-2 text-xs text-amber-300">
									<span>{sessionsError}</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => void loadPatientSessions()}
									>
										Повторить
									</DenteButton>
								</div>
							) : (
								<div className="flex flex-wrap gap-1.5">
									{patientSessions.slice(0, 6).map((session, idx) => (
										<DenteButton
											key={session.id}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setActiveSessionId(session.id)}
											data-testid={`viewer3d-session-btn-${session.id}`}
										>
											{session.scannerModel || session.vendor || `Скан №${idx + 1}`}
										</DenteButton>
									))}
								</div>
							)}
						</div>
					) : null}
				</div>
			)}

			{hasModelsLoaded && patientId && pendingUploadFile ? (
				<div
					className="absolute bottom-4 left-4 z-30 flex items-center gap-2 rounded-xl border border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-900)]/95 px-3 py-2 shadow-xl"
					data-testid="viewer3d-save-session-bar"
				>
					<span className="text-xs text-[var(--palette-graphite-200)] truncate max-w-[200px]">
						{pendingUploadFile.name}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isUploadingSession}
						onClick={() => void handleSaveScanToPatientCard()}
						data-testid="btn-save-3d-scan-session"
						leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						Сохранить в карту
					</DenteButton>
				</div>
			) : null}

			{/* Loading Spinner Indicator */}
			{isLoading && (
				<div
					className={`absolute inset-0 z-40 flex flex-col items-center justify-center ${
						isLowSpec ? "bg-black/80" : "bg-black/70 backdrop-blur-xs"
					}`}
					data-testid="viewer3d-loader"
				>
					<div className="p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xl flex flex-col items-center gap-2.5 max-w-[280px] text-center">
						<Loader2 className="w-8 h-8 text-[var(--palette-teal-300)] animate-spin" />
						<p className="text-xs font-semibold text-[var(--ink)]">{loadingMessage}</p>
					</div>
				</div>
			)}

			{/* Error Banner */}
			{errorMessage && (
				<div
					className="absolute bottom-4 right-4 z-40 p-3 rounded-xl bg-red-950/90 border border-red-500/50 shadow-xl max-w-[340px] text-red-200 text-xs flex items-start gap-2.5 animate-in fade-in slide-in-from-bottom-2"
					data-testid="viewer3d-error-banner"
				>
					<AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
					<div className="flex-1">
						<p className="font-semibold text-red-300">Ошибка 3D-модуля</p>
						<p className="mt-0.5 leading-snug text-red-200/90">{errorMessage}</p>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setErrorMessage(null)}
						aria-label="Скрыть ошибку"
						className="text-red-400 hover:text-red-200"
						leftIcon={<X className="w-4 h-4" />}
					/>
				</div>
			)}

			{/* Drag & Drop Visual Overlay */}
			{isDragOver && (
				<div
					className={`absolute inset-0 z-50 flex flex-col items-center justify-center border-2 border-dashed border-[var(--palette-teal-400)] p-6 text-center animate-in fade-in duration-150 ${
						isLowSpec ? "bg-[var(--palette-teal-900)]" : "bg-[rgba(19,78,74,0.88)] backdrop-blur-sm"
					}`}
					data-testid="drag-drop-overlay"
				>
					<UploadCloud className="w-12 h-12 text-[var(--palette-teal-300)] shrink-0 mb-3" aria-hidden="true" />
					<h4 className="text-base font-bold text-white tracking-tight">
						Отпустите файл для загрузки
					</h4>
					<p className="text-xs text-[var(--palette-teal-100)] mt-1 max-w-sm">
						Поддерживаются файлы оптических 3D-сканеров (.ply, .stl, .obj или .zip)
					</p>
				</div>
			)}
		</div>
	);

	if (isFullscreen && typeof document !== "undefined") {
		return createPortal(viewerContent, document.body);
	}

	return viewerContent;
};
