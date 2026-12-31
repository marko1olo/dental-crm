/**
 * CbctTools3DMenu.tsx — Компактное выпадающее меню 3D-инструментов КЛКТ (createPortal).
 *
 * 0px стены кнопок на 1-м слое: одна Secondary-кнопка «Инструменты 3D».
 * Все 3D-инструменты подключаются напрямую к `cbctTools3DActions.ts` (без дублей и заглушек).
 * Кнопки никогда не блокируются: при отсутствии КТ или малом поле
 * врач получает спокойное объяснение.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	Activity,
	Box,
	Contrast,
	Download,
	FileBox,
	GitCompareArrows,
	Layers,
	Move3d,
	RotateCw,
	Ruler,
	ScanLine,
	Upload,
	X,
} from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton, DenteFileDropzone } from "../../ui";
import { classifyNiftiFileName } from "./cbctNiftiIo";
import { MAX_SCAN_MESH_BYTES, isSupportedScanMeshFileName } from "./cbctScanMeshLoader";
import {
	MAX_COMPARE_VOLUME_BYTES,
	type CbctToolFeedback,
	downloadCbctBinaryArtifact,
	formatBytesRu,
	runAutoContrastPreset,
	runBoneStlExport,
	runCompareVolumeBufferAsync,
	runHeadMidlineCheck,
	runMandibleDraftIsolation,
	runNiftiVolumeExport,
	runScanMeshImport,
	runTmjCondyleCheck,
	runToothAxisCheck,
} from "./cbctTools3DActions";

export interface CbctTools3DMenuProps {
	readonly volume: CbctVoxelVolume | null;
	readonly crosshairMm?: Point3D | null | undefined;
	readonly onApplyWindowPreset?: ((windowWidth: number, windowLevel: number) => void) | undefined;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly initialOpen?: boolean | undefined;
	readonly isOpen?: boolean | undefined;
	readonly onOpenChange?: ((next: boolean) => void) | undefined;
	readonly hideTriggerOnMobile?: boolean | undefined;
}

type ToolActionKey =
	| "stl_export"
	| "volume_export"
	| "head_midline"
	| "tooth_axis"
	| "tmj_check"
	| "mandible_mask"
	| "auto_contrast"
	| "scan_import"
	| "compare_import";

interface MenuPosition {
	readonly top: number;
	readonly left: number;
	readonly maxHeight: number;
	readonly width: number;
}

const DEFAULT_MENU_WIDTH = 312;

function computePortalPosition(triggerEl: HTMLElement | null): MenuPosition {
	if (typeof window === "undefined" || !triggerEl) {
		return { top: 56, left: 16, maxHeight: 520, width: DEFAULT_MENU_WIDTH };
	}
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const padding = 8;
	const width = Math.min(DEFAULT_MENU_WIDTH, Math.max(240, vw - padding * 2));
	const rect = triggerEl.getBoundingClientRect();
	const preferredLeft = rect.right - width;
	const left = Math.max(padding, Math.min(vw - width - padding, preferredLeft));
	const spaceBelow = vh - rect.bottom - padding * 2;
	const top = Math.max(padding, Math.min(vh - 220, rect.bottom + 6));
	const maxHeight = Math.max(200, Math.min(560, spaceBelow));
	return { top, left, maxHeight, width };
}

function getFeedbackToneClasses(tone: CbctToolFeedback["tone"]): string {
	if (tone === "error") return "border-[var(--bad-fg)]/45 bg-[var(--bad-bg)] text-[var(--ink)]";
	if (tone === "warning") return "border-[var(--warn-fg)]/45 bg-[var(--warn-bg)] text-[var(--ink)]";
	if (tone === "success") return "border-[var(--ok-fg)]/45 bg-[var(--ok-bg)] text-[var(--ink)]";
	return "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)]";
}

export const CbctTools3DMenu: React.FC<CbctTools3DMenuProps> = ({
	volume,
	crosshairMm,
	onApplyWindowPreset,
	onChangeWindowWidth,
	onChangeWindowLevel,
	studyId,
	initialOpen = false,
	isOpen: controlledIsOpen,
	onOpenChange,
	hideTriggerOnMobile = false,
}) => {
	const [uncontrolledIsOpen, setUncontrolledIsOpen] = useState(initialOpen);
	const isOpen = controlledIsOpen ?? uncontrolledIsOpen;
	const setIsOpen = useCallback(
		(next: boolean | ((prev: boolean) => boolean)) => {
			const resolved = typeof next === "function" ? next(isOpen) : next;
			if (controlledIsOpen === undefined) {
				setUncontrolledIsOpen(resolved);
			}
			onOpenChange?.(resolved);
		},
		[controlledIsOpen, isOpen, onOpenChange],
	);
	const [busyAction, setBusyAction] = useState<ToolActionKey | null>(null);
	const [feedback, setFeedback] = useState<CbctToolFeedback | null>(null);
	const [lastActionKey, setLastActionKey] = useState<Exclude<ToolActionKey, "scan_import" | "compare_import"> | null>(null);
	const [menuPos, setMenuPos] = useState<MenuPosition>({
		top: 56,
		left: 16,
		maxHeight: 520,
		width: DEFAULT_MENU_WIDTH,
	});

	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const fileDropzoneWrapRef = useRef<HTMLDivElement | null>(null);
	const compareDropzoneWrapRef = useRef<HTMLDivElement | null>(null);
	const abortControllerRef = useRef<AbortController | null>(null);
	const rafIdRef = useRef<number | null>(null);
	const requestSeqRef = useRef(0);

	const volumeKey = volume?.id ?? studyId ?? null;

	const cancelActiveWork = useCallback(() => {
		requestSeqRef.current += 1;
		if (rafIdRef.current !== null && typeof window !== "undefined") {
			window.cancelAnimationFrame(rafIdRef.current);
			rafIdRef.current = null;
		}
		if (abortControllerRef.current) {
			abortControllerRef.current.abort();
			abortControllerRef.current = null;
		}
		setBusyAction(null);
	}, []);

	const handleCancelClick = useCallback(() => {
		cancelActiveWork();
		setFeedback({
			ok: false,
			tone: "info",
			titleRu: "Действие отменено",
			detailRu: "Вы можете выбрать другой файл или запустить расчёт снова.",
		});
	}, [cancelActiveWork]);

	useEffect(() => {
		return () => {
			cancelActiveWork();
		};
	}, [cancelActiveWork]);

	useLayoutEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		const updatePosition = () => {
			setMenuPos(computePortalPosition(triggerWrapRef.current));
		};
		updatePosition();
		window.addEventListener("resize", updatePosition);
		window.addEventListener("scroll", updatePosition, true);
		return () => {
			window.removeEventListener("resize", updatePosition);
			window.removeEventListener("scroll", updatePosition, true);
		};
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen || typeof document === "undefined") return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setIsOpen(false);
			}
		};
		const onPointerDown = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (triggerWrapRef.current?.contains(target) || menuRef.current?.contains(target)) {
				return;
			}
			setIsOpen(false);
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("mousedown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("mousedown", onPointerDown);
		};
	}, [isOpen]);

	const scheduleTask = useCallback(
		(
			actionKey: Exclude<ToolActionKey, "scan_import" | "compare_import">,
			run: (signal: AbortSignal) => CbctToolFeedback,
		) => {
			cancelActiveWork();
			setLastActionKey(actionKey);
			setBusyAction(actionKey);
			setFeedback({
				ok: true,
				tone: "info",
				titleRu: "Считаю",
				detailRu: "Подождите, обрабатываю снимок…",
			});

			const controller = new AbortController();
			abortControllerRef.current = controller;

			const execute = () => {
				rafIdRef.current = null;
				if (controller.signal.aborted) return;
				try {
					const next = run(controller.signal);
					if (controller.signal.aborted) return;
					setFeedback(next);
					showToast(
						next.detailRu ? `${next.titleRu}. ${next.detailRu}` : next.titleRu,
						next.tone,
					);
				} catch (err: unknown) {
					clientLogger.warn("[CbctTools3DMenu] Tool execution failed", { actionKey, err });
					const failFeedback: CbctToolFeedback = {
						ok: false,
						tone: "error",
						titleRu: "Не удалось посчитать",
						detailRu: "Повторите действие или проверьте загрузку снимка.",
						retryable: true,
					};
					setFeedback(failFeedback);
					showToast(failFeedback.titleRu, "error");
				} finally {
					if (abortControllerRef.current === controller) {
						abortControllerRef.current = null;
					}
					setBusyAction(null);
				}
			};

			if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
				rafIdRef.current = window.requestAnimationFrame(execute);
			} else {
				execute();
			}
		},
		[cancelActiveWork],
	);

	const applyWindow = useCallback(
		(windowWidth: number, windowLevel: number) => {
			if (onApplyWindowPreset) {
				onApplyWindowPreset(windowWidth, windowLevel);
				return;
			}
			onChangeWindowWidth?.(windowWidth);
			onChangeWindowLevel?.(windowLevel);
		},
		[onApplyWindowPreset, onChangeWindowWidth, onChangeWindowLevel],
	);

	const handleBoneStlExport = useCallback(() => {
		scheduleTask("stl_export", () => {
			const res = runBoneStlExport(volume, studyId);
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu: "3D-модель не готова",
					detailRu: res.messageRu,
					retryable: res.code !== "INVALID_VOLUME",
				};
			}
			downloadCbctBinaryArtifact(res.buffer, res.filename, "model/stl");
			return {
				ok: true,
				tone: "success",
				titleRu: "3D-модель для печати скачана",
				detailRu: res.summaryRu,
			};
		});
	}, [scheduleTask, volume, studyId]);

	const handleNiftiExport = useCallback(() => {
		scheduleTask("volume_export", () => {
			const res = runNiftiVolumeExport(volume, studyId);
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "INVALID_VOLUME" ? "info" : "error",
					titleRu: "Экспорт не выполнен",
					detailRu: res.messageRu,
					retryable: res.code !== "INVALID_VOLUME",
				};
			}
			downloadCbctBinaryArtifact(res.buffer, res.filename, "application/octet-stream");
			return {
				ok: true,
				tone: "success",
				titleRu: "3D-объём скачан",
				detailRu: res.summaryRu,
			};
		});
	}, [scheduleTask, volume, studyId]);

	const handleHeadMidline = useCallback(() => {
		scheduleTask("head_midline", () => {
			const res = runHeadMidlineCheck(volume);
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu: "Не удалось проверить положение головы",
					detailRu: res.messageRu,
				};
			}
			return {
				ok: true,
				tone: res.isLevel ? "success" : "warning",
				titleRu: res.titleRu,
				detailRu: res.detailRu,
			};
		});
	}, [scheduleTask, volume]);

	const handleToothAxis = useCallback(() => {
		scheduleTask("tooth_axis", (signal) => {
			const res = runToothAxisCheck(volume, crosshairMm, { volumeKey, signal });
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "ABORTED" || res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu:
						res.code === "ABORTED"
							? "Расчёт отменён"
							: res.code === "SEED_IN_METAL"
								? "Обнаружен металл"
								: "Ось зуба не найдена",
					detailRu: res.messageRu,
					retryable: res.code !== "ABORTED" && res.code !== "INVALID_VOLUME",
				};
			}
			const hasNotice = Boolean(
				res.hasMetalArtifact || res.qualityWarningRu || res.structureHintRu || res.hasUnusualTilt,
			);
			return {
				ok: true,
				tone: hasNotice ? "warning" : "success",
				titleRu: res.titleRu,
				detailRu: res.detailRu,
			};
		});
	}, [scheduleTask, volume, crosshairMm, volumeKey]);

	const handleTmjCheck = useCallback(() => {
		scheduleTask("tmj_check", () => {
			const res = runTmjCondyleCheck(volume, crosshairMm, volumeKey);
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu: "Сустав ВНЧС не измерен",
					detailRu: res.messageRu,
				};
			}
			return {
				ok: true,
				tone: "success",
				titleRu: res.titleRu,
				detailRu: res.detailRu,
			};
		});
	}, [scheduleTask, volume, crosshairMm, volumeKey]);

	const handleMandibleIsolation = useCallback(() => {
		scheduleTask("mandible_mask", (signal) => {
			const res = runMandibleDraftIsolation(volume, { signal });
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "ABORTED" || res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu: res.code === "ABORTED" ? "Расчёт отменён" : "Нижняя челюсть не выделена",
					detailRu: res.messageRu,
					retryable: res.code !== "ABORTED" && res.code !== "INVALID_VOLUME",
				};
			}
			return {
				ok: true,
				tone: res.touchesBoundary ? "warning" : "success",
				titleRu: res.titleRu,
				detailRu: res.detailRu,
			};
		});
	}, [scheduleTask, volume]);

	const handleAutoContrast = useCallback(() => {
		scheduleTask("auto_contrast", () => {
			const res = runAutoContrastPreset(volume);
			if (!res.ok) {
				return {
					ok: false,
					tone: res.code === "INVALID_VOLUME" ? "info" : "warning",
					titleRu: "Контраст не изменён",
					detailRu: res.messageRu,
				};
			}
			applyWindow(res.windowWidth, res.windowLevel);
			return {
				ok: true,
				tone: "success",
				titleRu: res.titleRu,
				detailRu: res.detailRu,
			};
		});
	}, [scheduleTask, volume, applyWindow]);

	const handleRetryLast = useCallback(() => {
		if (lastActionKey === "stl_export") handleBoneStlExport();
		else if (lastActionKey === "volume_export") handleNiftiExport();
		else if (lastActionKey === "head_midline") handleHeadMidline();
		else if (lastActionKey === "tooth_axis") handleToothAxis();
		else if (lastActionKey === "tmj_check") handleTmjCheck();
		else if (lastActionKey === "mandible_mask") handleMandibleIsolation();
		else if (lastActionKey === "auto_contrast") handleAutoContrast();
	}, [
		lastActionKey,
		handleBoneStlExport,
		handleNiftiExport,
		handleHeadMidline,
		handleToothAxis,
		handleTmjCheck,
		handleMandibleIsolation,
		handleAutoContrast,
	]);

	const handleScanFileRejected = useCallback(
		(reason: string) => {
			cancelActiveWork();
			const limitLabel = formatBytesRu(MAX_SCAN_MESH_BYTES).replace(",00", "");
			const next: CbctToolFeedback = {
				ok: false,
				tone: "warning",
				titleRu: "Не удалось выбрать файл скана",
				detailRu: `${reason} Выберите файл .stl или .ply до ${limitLabel}.`,
			};
			setFeedback(next);
			showToast(`${next.titleRu}. ${next.detailRu}`, next.tone);
		},
		[cancelActiveWork],
	);

	const handleScanFileSelected = useCallback(
		async (files: File[]) => {
			const file = files[0];
			if (!file) return;
			cancelActiveWork();
			if (file.size === 0) {
				const emptyFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Файл пуст",
					detailRu: "Выбранный файл скана пуст. Выгрузите скан челюсти ещё раз и выберите файл .stl или .ply.",
				};
				setFeedback(emptyFeedback);
				showToast(`${emptyFeedback.titleRu}. ${emptyFeedback.detailRu}`, emptyFeedback.tone);
				return;
			}
			if (file.size > MAX_SCAN_MESH_BYTES) {
				const sizeLabel = formatBytesRu(file.size).replace(",00", "");
				const limitLabel = formatBytesRu(MAX_SCAN_MESH_BYTES).replace(",00", "");
				const tooLargeFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Файл слишком большой",
					detailRu: `Файл «${file.name}» занимает ${sizeLabel}, а для открытия в браузере доступно до ${limitLabel}. Упростите модель скана или сохраните её в более компактном файле STL или PLY.`,
				};
				setFeedback(tooLargeFeedback);
				showToast(`${tooLargeFeedback.titleRu}. ${tooLargeFeedback.detailRu}`, tooLargeFeedback.tone);
				return;
			}
			if (!isSupportedScanMeshFileName(file.name)) {
				const badFormatFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Неподдерживаемый формат файла",
					detailRu: "Выберите файл скана челюсти (.stl или .ply).",
				};
				setFeedback(badFormatFeedback);
				showToast(`${badFormatFeedback.titleRu}. ${badFormatFeedback.detailRu}`, badFormatFeedback.tone);
				return;
			}
			const seq = requestSeqRef.current;
			const controller = new AbortController();
			abortControllerRef.current = controller;
			setBusyAction("scan_import");
			setFeedback({
				ok: true,
				tone: "info",
				titleRu: "Читаю файл скана",
				detailRu: "Подождите, проверяю геометрию…",
			});
			try {
				const buffer = await file.arrayBuffer();
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				const res = runScanMeshImport(buffer, volume);
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				const next: CbctToolFeedback = res.ok
					? {
							ok: true,
							tone: res.alignedWithCt ? "success" : "info",
							titleRu: res.titleRu,
							detailRu: res.detailRu,
						}
					: {
							ok: false,
							tone: "error",
							titleRu: "Не удалось открыть скан",
							detailRu: res.messageRu,
						};
				setFeedback(next);
				showToast(`${next.titleRu}. ${next.detailRu}`, next.tone);
			} catch (err: unknown) {
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				clientLogger.warn("[CbctTools3DMenu] Failed to read scan file", err);
				const failFeedback: CbctToolFeedback = {
					ok: false,
					tone: "error",
					titleRu: "Не удалось прочитать файл скана",
					detailRu: "Выберите другой файл STL или PLY и попробуйте снова.",
				};
				setFeedback(failFeedback);
				showToast(failFeedback.titleRu, "error");
			} finally {
				if (abortControllerRef.current === controller) {
					abortControllerRef.current = null;
				}
				if (requestSeqRef.current === seq) {
					setBusyAction(null);
				}
			}
		},
		[cancelActiveWork, volume],
	);

	const handleCompareFileRejected = useCallback(
		(reason: string) => {
			cancelActiveWork();
			const limitLabel = formatBytesRu(MAX_COMPARE_VOLUME_BYTES).replace(",00", "");
			const next: CbctToolFeedback = {
				ok: false,
				tone: "warning",
				titleRu: "Не удалось выбрать второй снимок",
				detailRu: `${reason} Выберите файл .nii или .nii.gz до ${limitLabel}.`,
			};
			setFeedback(next);
			showToast(`${next.titleRu}. ${next.detailRu}`, next.tone);
		},
		[cancelActiveWork],
	);

	const handleCompareFileSelected = useCallback(
		async (files: File[]) => {
			const file = files[0];
			if (!file) return;
			cancelActiveWork();
			if (file.size === 0) {
				const emptyFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Файл пуст",
					detailRu: "Выбранный файл исследования пуст. Выгрузите КТ ещё раз и выберите файл .nii или .nii.gz.",
				};
				setFeedback(emptyFeedback);
				showToast(`${emptyFeedback.titleRu}. ${emptyFeedback.detailRu}`, emptyFeedback.tone);
				return;
			}
			const fileKind = classifyNiftiFileName(file.name);
			if (file.size > MAX_COMPARE_VOLUME_BYTES) {
				const sizeLabel = formatBytesRu(file.size).replace(",00", "");
				const limitLabel = formatBytesRu(MAX_COMPARE_VOLUME_BYTES).replace(",00", "");
				const hintRu =
					fileKind === "nifti_gzip"
						? "Выберите исследование меньшего размера."
						: "Выберите исследование меньшего размера или сжатый файл .nii.gz.";
				const tooLargeFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Файл слишком большой",
					detailRu: `Файл «${file.name}» занимает ${sizeLabel}, а для сравнения в браузере доступно до ${limitLabel}. ${hintRu}`,
				};
				setFeedback(tooLargeFeedback);
				showToast(`${tooLargeFeedback.titleRu}. ${tooLargeFeedback.detailRu}`, tooLargeFeedback.tone);
				return;
			}
			if (fileKind !== "nifti" && fileKind !== "nifti_gzip") {
				const badFormatFeedback: CbctToolFeedback = {
					ok: false,
					tone: "warning",
					titleRu: "Неподдерживаемый формат файла",
					detailRu: "Выберите обезличенный файл 3D-объёма (.nii или .nii.gz), выгруженный из этой студии.",
				};
				setFeedback(badFormatFeedback);
				showToast(`${badFormatFeedback.titleRu}. ${badFormatFeedback.detailRu}`, badFormatFeedback.tone);
				return;
			}
			const seq = requestSeqRef.current;
			const controller = new AbortController();
			abortControllerRef.current = controller;
			setBusyAction("compare_import");
			setFeedback({
				ok: true,
				tone: "info",
				titleRu: "Сравниваю снимки",
				detailRu: "Читаю файл и совмещаю костные поверхности…",
			});
			try {
				const buffer = await file.arrayBuffer();
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				const res = await runCompareVolumeBufferAsync(
					volume,
					buffer,
					file.name,
					controller.signal,
				);
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				if (!res.ok && res.code === "ABORTED") return;
				const next: CbctToolFeedback = res.ok
					? {
							ok: true,
							tone: res.warningRu ? "warning" : "success",
							titleRu: res.titleRu,
							detailRu: res.detailRu,
						}
					: {
							ok: false,
							tone: res.code === "INVALID_BASE_VOLUME" ? "info" : "warning",
							titleRu: "Не удалось сравнить снимки",
							detailRu: res.messageRu,
						};
				setFeedback(next);
				showToast(`${next.titleRu}. ${next.detailRu}`, next.tone);
			} catch (err: unknown) {
				if (controller.signal.aborted || requestSeqRef.current !== seq) return;
				clientLogger.warn("[CbctTools3DMenu] Failed to read compare volume file", err);
				const failFeedback: CbctToolFeedback = {
					ok: false,
					tone: "error",
					titleRu: "Не удалось прочитать второй снимок",
					detailRu: "Выберите обезличенный файл 3D-объёма (.nii или .nii.gz) и попробуйте снова.",
				};
				setFeedback(failFeedback);
				showToast(failFeedback.titleRu, "error");
			} finally {
				if (abortControllerRef.current === controller) {
					abortControllerRef.current = null;
				}
				if (requestSeqRef.current === seq) {
					setBusyAction(null);
				}
			}
		},
		[cancelActiveWork, volume],
	);

	const menuBody = isOpen ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Инструменты 3D"
			data-radiology-darkroom="true"
			data-testid="cbct-tools-3d-popover"
			style={
				typeof document !== "undefined"
					? {
							position: "fixed",
							top: menuPos.top,
							left: menuPos.left,
							width: menuPos.width,
							maxHeight: menuPos.maxHeight,
						}
					: undefined
			}
			className="z-[120] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-2 shadow-2xl text-xs text-[var(--ink)] flex flex-col gap-2"
		>
			<div className="flex items-center justify-between gap-2 px-1.5 pb-1.5 border-b border-[var(--line)]">
				<span className="font-semibold text-[var(--ink)]">Инструменты 3D</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsOpen(false)}
					aria-label="Закрыть меню инструментов 3D"
					className="h-7 w-7 min-h-0 px-0 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:min-w-[44px]"
					leftIcon={<X className="w-4 h-4 shrink-0" />}
				/>
			</div>

			{!volume && (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-2 text-[11px] text-[var(--ink-muted)] leading-snug"
					data-testid="cbct-tools-3d-no-volume-hint"
				>
					Снимок КТ ещё не загружен. Открыть файл скана челюсти можно уже сейчас, остальные инструменты заработают после загрузки снимка.
				</div>
			)}

			<div className="flex flex-col gap-1">
				<div className="px-1.5 text-[11px] font-medium text-[var(--ink-muted)]">Файлы и экспорт</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleBoneStlExport}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-bone-stl-btn"
					leftIcon={<Download className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Скачать 3D-модель для печати</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Файл для 3D-принтера и лаборатории (STL)</span>
					</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleNiftiExport}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-volume-export-btn"
					leftIcon={<FileBox className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Экспорт 3D-объёма</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Обезличенный файл исследования</span>
					</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => fileDropzoneWrapRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click()}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-scan-import-btn"
					leftIcon={<Upload className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Открыть скан челюсти (STL / PLY)</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Проверит файл и совместит со снимком</span>
					</span>
				</DenteButton>
			</div>

			<div className="h-px bg-[var(--line)]" />

			<div className="flex flex-col gap-1">
				<div className="px-1.5 text-[11px] font-medium text-[var(--ink-muted)]">Анализ по снимку</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleAutoContrast}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-auto-contrast-btn"
					leftIcon={<Contrast className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Как в аппарате</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Подобрать контраст по снимку</span>
					</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleHeadMidline}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-head-midline-btn"
					leftIcon={<Move3d className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="text-[var(--ink)] font-medium">Проверить положение головы</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleToothAxis}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-tooth-axis-btn"
					leftIcon={<Ruler className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="text-[var(--ink)] font-medium">Ось зуба в точке курсора</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleTmjCheck}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-tmj-btn"
					leftIcon={<Activity className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="text-[var(--ink)] font-medium">Сустав ВНЧС в точке курсора</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleMandibleIsolation}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-mandible-mask-btn"
					leftIcon={<Layers className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Выделить нижнюю челюсть</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Черновая маска и объём кости</span>
					</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => compareDropzoneWrapRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click()}
					className="w-full justify-start text-left min-h-[36px] max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 py-1.5 gap-2"
					data-testid="cbct-tool-compare-volumes-btn"
					leftIcon={<GitCompareArrows className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span className="flex flex-col leading-tight">
						<span className="text-[var(--ink)] font-medium">Сравнить два КТ (до и после)</span>
						<span className="text-[11px] text-[var(--ink-muted)] font-normal">Совместит со снимком (.nii или .nii.gz)</span>
					</span>
				</DenteButton>
			</div>

			{feedback && (
				<div
					role="status"
					data-testid="cbct-tools-3d-feedback"
					className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug flex flex-col gap-1.5 ${getFeedbackToneClasses(feedback.tone)}`}
				>
					<div className="font-semibold flex items-center gap-1.5">
						<ScanLine className="w-3.5 h-3.5 shrink-0 text-current" />
						<span>{feedback.titleRu}</span>
					</div>
					<div className="text-[var(--ink-2)]">{feedback.detailRu}</div>
					<div className="flex items-center gap-1.5">
						{busyAction && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleCancelClick}
								className="h-7 min-h-0 px-2 text-[11px]"
								data-testid="cbct-tools-3d-cancel-btn"
							>
								<span>Отменить</span>
							</DenteButton>
						)}
						{!busyAction && feedback.retryable && lastActionKey && (
							<div className="rounded-lg bg-[var(--paper)] shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handleRetryLast}
									className="h-7 min-h-0 px-2 text-[11px] gap-1"
									data-testid="cbct-tools-3d-retry-btn"
									leftIcon={<RotateCw className="w-3 h-3 shrink-0" />}
								>
									<span>Повторить</span>
								</DenteButton>
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	) : null;

	return (
		<div className={`relative items-center shrink-0 ${hideTriggerOnMobile ? "hidden md:flex" : "flex"}`} ref={triggerWrapRef}>
			<div ref={fileDropzoneWrapRef} className="hidden" aria-hidden="true">
				<DenteFileDropzone
					compact
					accept=".stl,.ply"
					maxBytes={MAX_SCAN_MESH_BYTES}
					selectLabel="Выбрать файл скана челюсти"
					testId="cbct-tools-3d-file-input"
					onReject={handleScanFileRejected}
					onFilesSelected={(files) => {
						void handleScanFileSelected(files);
					}}
				/>
			</div>
			<div ref={compareDropzoneWrapRef} className="hidden" aria-hidden="true">
				<DenteFileDropzone
					compact
					accept=".nii,.nii.gz"
					maxBytes={MAX_COMPARE_VOLUME_BYTES}
					selectLabel="Выбрать второй файл КТ для сравнения"
					testId="cbct-tools-3d-compare-input"
					onReject={handleCompareFileRejected}
					onFilesSelected={(files) => {
						void handleCompareFileSelected(files);
					}}
				/>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsOpen((prev) => !prev)}
				aria-expanded={isOpen}
				aria-haspopup="menu"
				aria-label="Инструменты 3D"
				title="Инструменты 3D"
				data-testid="cbct-tools-3d-trigger-btn"
				className="h-8 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:min-w-[44px] max-md:[&.dente-ui-btn]:min-h-[44px] max-lg:px-0 max-lg:gap-0 lg:px-2.5 text-xs gap-1.5 shadow-none whitespace-nowrap"
				leftIcon={<Box className="w-4 h-4 shrink-0" />}
			>
				<span className="hidden lg:inline">Инструменты 3D</span>
			</DenteButton>

			{menuBody && (typeof document !== "undefined" ? createPortal(menuBody, document.body) : menuBody)}
		</div>
	);
};
