/**
 * CbctHeaderFileMenu.tsx — Unified structured `Файл ▾` portal dropdown menu for the CBCT studio header.
 *
 * Groups only live, working actions (zero dead buttons, zero ellipses, zero dev jargon):
 * - Открытие: папка КТ, архив ZIP
 * - Вместе с этой КТ: вторая КТ для сравнения
 * - Экспорт: снимок окна PNG, снимки для заключения, 3D-модель кости (STL), отчёт А4, копия КТ без имени
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	Box,
	Camera,
	ChevronDown,
	Download,
	FileArchive,
	FileText,
	FolderOpen,
	GitCompareArrows,
	Images,
	ShieldCheck,
	X,
} from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctHeaderFileMenuProps {
	readonly hasVolume?: boolean | undefined;
	readonly onOpenDicomFolder?: (() => void) | undefined;
	readonly onOpenDicomZip?: (() => void) | undefined;
	readonly onOpenComparisonSplit?: (() => void) | undefined;
	readonly onCopySnapshotToClipboard?: (() => void) | undefined;
	readonly onCaptureReportShot?: (() => void) | undefined;
	readonly onExportBoneStl?: (() => void) | undefined;
	readonly onExportNiftiVolume?: (() => void) | undefined;
	readonly onExportPdfReport?: (() => void) | undefined;
	readonly onExportAnonymizedCopy?: (() => void) | undefined;
	readonly initialOpen?: boolean | undefined;
	readonly isOpen?: boolean | undefined;
	readonly onOpenChange?: ((next: boolean) => void) | undefined;
	readonly hideTriggerOnMobile?: boolean | undefined;
}

interface MenuPosition {
	readonly top: number;
	readonly left: number;
	readonly maxHeight: number;
	readonly width: number;
}

const DEFAULT_WIDTH = 288;

function computePortalPosition(triggerEl: HTMLElement | null): MenuPosition {
	if (typeof window === "undefined" || !triggerEl) {
		return { top: 52, left: 16, maxHeight: 520, width: DEFAULT_WIDTH };
	}
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const pad = 8;
	const width = Math.min(DEFAULT_WIDTH, Math.max(240, vw - pad * 2));
	const rect = triggerEl.getBoundingClientRect();
	const left = Math.max(pad, Math.min(vw - width - pad, rect.right - width));
	const top = Math.max(pad, Math.min(vh - 220, rect.bottom + 6));
	const maxHeight = Math.max(200, Math.min(540, vh - rect.bottom - pad * 2));
	return { top, left, maxHeight, width };
}

export const CbctHeaderFileMenu: React.FC<CbctHeaderFileMenuProps> = ({
	hasVolume = false,
	onOpenDicomFolder,
	onOpenDicomZip,
	onOpenComparisonSplit,
	onCopySnapshotToClipboard,
	onCaptureReportShot,
	onExportBoneStl,
	onExportNiftiVolume,
	onExportPdfReport,
	onExportAnonymizedCopy,
	initialOpen = false,
	isOpen: controlledOpen,
	onOpenChange,
	hideTriggerOnMobile = false,
}) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(initialOpen);
	const isOpen = controlledOpen ?? uncontrolledOpen;
	const setIsOpen = useCallback(
		(next: boolean) => {
			if (controlledOpen === undefined) setUncontrolledOpen(next);
			onOpenChange?.(next);
		},
		[controlledOpen, onOpenChange],
	);

	const [pos, setPos] = useState<MenuPosition>({
		top: 52,
		left: 16,
		maxHeight: 520,
		width: DEFAULT_WIDTH,
	});
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	useLayoutEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		const update = () => setPos(computePortalPosition(triggerWrapRef.current));
		update();
		window.addEventListener("resize", update);
		window.addEventListener("scroll", update, true);
		return () => {
			window.removeEventListener("resize", update);
			window.removeEventListener("scroll", update, true);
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
	}, [isOpen, setIsOpen]);

	const hasOpenSection = Boolean(onOpenDicomFolder || onOpenDicomZip);
	const hasWithThisCtSection = Boolean(onOpenComparisonSplit);
	const hasExportSection = Boolean(
		onCopySnapshotToClipboard ||
			onCaptureReportShot ||
			onExportBoneStl ||
			onExportNiftiVolume ||
			onExportPdfReport ||
			onExportAnonymizedCopy,
	);

	if (!hasOpenSection && !hasWithThisCtSection && !hasExportSection) {
		return null;
	}

	const runAndClose = (cb: () => void) => {
		setIsOpen(false);
		cb();
	};

	const itemCls =
		"w-full justify-start text-left [&.dente-ui-btn]:min-h-[34px] max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 px-2.5 py-1.5 gap-2 rounded-lg text-xs text-[var(--ink)]";

	const menuBody = isOpen ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Файл"
			data-testid="cbct-header-file-menu-popover"
			data-radiology-darkroom="true"
			data-theme="dark"
			style={
				typeof document !== "undefined"
					? {
							position: "fixed",
							top: pos.top,
							left: pos.left,
							width: pos.width,
							maxHeight: pos.maxHeight,
						}
					: undefined
			}
			className="z-[120] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-2 shadow-2xl text-xs text-[var(--ink)] flex flex-col gap-1.5"
		>
			<div className="flex items-center justify-between gap-2 px-1.5 pb-1.5 border-b border-[var(--line)]">
				<span className="font-semibold text-[var(--ink)]">Файл</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsOpen(false)}
					aria-label="Закрыть меню файл"
					data-testid="cbct-header-file-menu-close-btn"
					className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:p-0 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:min-w-[44px]"
					leftIcon={<X className="w-4 h-4 shrink-0" />}
				/>
			</div>

			{hasOpenSection && (
				<div className="flex flex-col gap-0.5">
					{onOpenDicomFolder && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onOpenDicomFolder)}
							data-testid="cbct-file-open-folder-btn"
							className={itemCls}
							leftIcon={<FolderOpen className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Открыть папку КТ
						</DenteButton>
					)}
					{onOpenDicomZip && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onOpenDicomZip)}
							data-testid="cbct-file-open-zip-btn"
							className={itemCls}
							leftIcon={<FileArchive className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Открыть архив ZIP
						</DenteButton>
					)}
				</div>
			)}

			{hasOpenSection && hasWithThisCtSection && <div className="h-px bg-[var(--line)]" />}

			{hasWithThisCtSection && (
				<div className="flex flex-col gap-0.5">
					<div className="px-2 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
						Вместе с этой КТ
					</div>
					{onOpenComparisonSplit && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onOpenComparisonSplit)}
							data-testid="cbct-file-compare-btn"
							className={itemCls}
							leftIcon={<GitCompareArrows className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Вторая КТ для сравнения
						</DenteButton>
					)}
				</div>
			)}

			{(hasOpenSection || hasWithThisCtSection) && hasExportSection && (
				<div className="h-px bg-[var(--line)]" />
			)}

			{hasExportSection && (
				<div className="flex flex-col gap-0.5">
					<div className="px-2 pt-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
						Экспорт
					</div>
					{onCopySnapshotToClipboard && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onCopySnapshotToClipboard)}
							data-testid="cbct-file-export-png-btn"
							className={itemCls}
							leftIcon={<Camera className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Снимок окна в PNG
						</DenteButton>
					)}
					{onCaptureReportShot && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onCaptureReportShot)}
							data-testid="cbct-file-capture-shot-btn"
							className={itemCls}
							leftIcon={<Images className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Снимки для заключения
						</DenteButton>
					)}
					{onExportBoneStl && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onExportBoneStl)}
							data-testid="cbct-file-export-stl-btn"
							className={itemCls}
							leftIcon={<Download className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Модель кости в STL
						</DenteButton>
					)}
					{onExportNiftiVolume && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onExportNiftiVolume)}
							data-testid="cbct-file-export-nifti-btn"
							className={itemCls}
							leftIcon={<Box className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Объём в NIfTI (.nii)
						</DenteButton>
					)}
					{onExportPdfReport && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onExportPdfReport)}
							data-testid="cbct-file-export-pdf-btn"
							className={itemCls}
							leftIcon={<FileText className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Отчёт А4 для печати
						</DenteButton>
					)}
					{onExportAnonymizedCopy && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							onClick={() => runAndClose(onExportAnonymizedCopy)}
							data-testid="cbct-file-export-anonymized-btn"
							className={itemCls}
							leftIcon={<ShieldCheck className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
						>
							Копия КТ без имени
						</DenteButton>
					)}
					{!hasVolume && (
						<div className="px-2 pt-1 text-[11px] text-[var(--ink-muted)] leading-snug">
							Снимок КТ ещё не загружен — выгрузка объёма и 3D-модели заработает после открытия файла.
						</div>
					)}
				</div>
			)}
		</div>
	) : null;

	return (
		<div
			ref={triggerWrapRef}
			className={`relative items-center shrink-0 ${hideTriggerOnMobile ? "hidden md:flex" : "flex"}`}
		>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsOpen(!isOpen)}
				aria-expanded={isOpen}
				aria-haspopup="menu"
				aria-label="Файл"
				title="Файл: открытие и экспорт КТ"
				data-testid="cbct-header-file-menu-btn"
				className="h-8 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:min-h-[44px] px-2.5 text-xs gap-1 shadow-none whitespace-nowrap text-[var(--ink)]"
				rightIcon={
					<ChevronDown
						className={`w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)] transition-transform ${
							isOpen ? "rotate-180" : ""
						}`}
					/>
				}
			>
				<span>Файл</span>
			</DenteButton>
			{menuBody && (typeof document !== "undefined" ? createPortal(menuBody, document.body) : menuBody)}
		</div>
	);
};
