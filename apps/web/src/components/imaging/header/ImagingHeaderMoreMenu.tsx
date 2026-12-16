/**
 * ImagingHeaderMoreMenu.tsx — Выпадающее меню дополнительных клинических модулей (Мандат 8b <= 120 строк).
 */

import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Columns2, Download, ExternalLink, FileText, Layers, Scan, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface Props {
	isOpen: boolean;
	onClose: () => void;
	onOpenRvgCapture?: (() => void) | undefined;
	onOpenCtSelector?: (() => void) | undefined;
	onOpenPopoutStudio?: (() => void) | undefined;
	onOpenPanoramic: () => void;
	onOpenRadiologyModule: () => void;
	onOpenComparison?: (() => void) | undefined;
	onOpenExport?: (() => void) | undefined;
	onPickFolder?: (() => void) | undefined;
	onCaptureCamera?: (() => void) | undefined;
	isBrowserImagingFolderPicking?: boolean | undefined;
	isCapturingCameraPhoto?: boolean | undefined;
	/** Якорь-триггер («Ещё») для позиционирования портала мандата 8d. */
	anchorRef?: React.RefObject<HTMLElement | null>;
}

export const ImagingHeaderMoreMenu: React.FC<Props> = ({
	isOpen, onClose, onOpenRvgCapture, onOpenCtSelector, onOpenPopoutStudio,
	onOpenPanoramic, onOpenRadiologyModule, onOpenComparison, onOpenExport,
	onPickFolder, onCaptureCamera, isBrowserImagingFolderPicking, isCapturingCameraPhoto, anchorRef,
}) => {
	const menuRef = useRef<HTMLDivElement>(null);
	const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 0, right: 8 });

	useLayoutEffect(() => {
		if (!isOpen) return;
		const anchor = anchorRef?.current ?? menuRef.current;
		const rect = anchor?.getBoundingClientRect();
		if (rect) {
			setMenuPos({
				top: Math.round(rect.bottom + 6),
				right: Math.max(8, Math.round(window.innerWidth - rect.right)),
			});
		}
	}, [isOpen, anchorRef]);

	const act = (fn?: () => void) => {
		onClose();
		fn?.();
	};

	if (!isOpen || typeof document === "undefined" || !document.body) return null;

	return createPortal(
		<div
			ref={menuRef}
			style={{ top: `${menuPos.top}px`, right: `${menuPos.right}px` }}
			className="fixed w-64 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xl p-1.5 z-[140] flex flex-col gap-0.5 animate-in fade-in slide-in-from-top-1 duration-150"
			role="menu"
			data-imaging-more-menu="true"
			aria-label="Дополнительные модули снимков"
		>
			{onCaptureCamera && (
				<DenteButton
					variant="ghost"
					size="sm"
					className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold"
					type="button"
					role="menuitem"
					data-testid="imaging-camera-capture-btn"
					onClick={() => act(onCaptureCamera)}
					disabled={isCapturingCameraPhoto}
					leftIcon={<Camera aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}
				>
					<div className="flex flex-col text-left">
						<span>Камера</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">{isCapturingCameraPhoto ? "Загрузка..." : "Снимок с камеры / смартфона"}</span>
					</div>
				</DenteButton>
			)}
			{onPickFolder && (
				<DenteButton
					variant="ghost"
					size="sm"
					className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold"
					type="button"
					role="menuitem"
					data-testid="imaging-pick-dicom-folder"
					onClick={() => act(onPickFolder)}
					disabled={isBrowserImagingFolderPicking}
					leftIcon={<FileText aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}
				>
					<div className="flex flex-col text-left">
						<span>Папка КТ</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">{isBrowserImagingFolderPicking ? "Сканирую..." : "Выбрать папку DICOM / КТ"}</span>
					</div>
				</DenteButton>
			)}
			{onOpenRvgCapture && (
				<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="btn-open-rvg-capture" onClick={() => act(onOpenRvgCapture)} leftIcon={<Scan aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
					<div className="flex flex-col text-left">
						<span>Захват RVG (Визиограф)</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">Прямой захват / Hot Folder</span>
					</div>
				</DenteButton>
			)}
			{onOpenCtSelector && (
				<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="btn-open-ct-selector" onClick={() => act(onOpenCtSelector)} leftIcon={<Scan aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
					<div className="flex flex-col text-left">
						<span>КТ / Снимки</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">Внешний просмотрщик и архивы КТ</span>
					</div>
				</DenteButton>
			)}
			{onOpenPopoutStudio && (
				<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="ct-popout-open-btn" onClick={() => act(onOpenPopoutStudio)} leftIcon={<ExternalLink aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
					<div className="flex flex-col text-left">
						<span>В отдельное окно</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">Для второго монитора</span>
					</div>
				</DenteButton>
			)}
			<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="imaging-open-panoramic" onClick={() => act(onOpenPanoramic)} leftIcon={<Sparkles aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
				<div className="flex flex-col text-left">
					<span>Панорама (ОПТГ)</span>
					<span className="text-[10px] text-[var(--ink-muted)] font-normal">Ортопантомограмма</span>
				</div>
			</DenteButton>
			<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="imaging-open-radiology-module" onClick={() => act(onOpenRadiologyModule)} leftIcon={<Layers aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
				<div className="flex flex-col text-left">
					<span>Рентген-кабинет</span>
					<span className="text-[10px] text-[var(--ink-muted)] font-normal">Направления и дозиметрия</span>
				</div>
			</DenteButton>
			{onOpenComparison && (
				<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold" type="button" role="menuitem" data-testid="imaging-open-comparison-btn" onClick={() => act(onOpenComparison)} leftIcon={<Columns2 aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
					<div className="flex flex-col text-left">
						<span>Сравнение «До / После»</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">Сплит-визиограф</span>
					</div>
				</DenteButton>
			)}
			{onOpenExport && (
				<DenteButton variant="ghost" size="sm" className="w-full !justify-start px-2.5 py-2 h-auto rounded-lg text-xs font-semibold border-t border-[var(--line-subtle)] mt-1 pt-2" type="button" role="menuitem" data-testid="imaging-open-export-btn" onClick={() => act(onOpenExport)} leftIcon={<Download aria-hidden="true" size={16} className="text-[var(--primary)] shrink-0" />}>
					<div className="flex flex-col text-left">
						<span>Экспорт снимков</span>
						<span className="text-[10px] text-[var(--ink-muted)] font-normal">Флешка / Telegram / Архив</span>
					</div>
				</DenteButton>
			)}
		</div>,
		document.body,
	);
};
