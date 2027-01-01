import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Copy, Download, Maximize2, Minimize2, Printer } from "lucide-react";
import { DenteButton } from "../../ui";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../../hooks/useOverlayEscapeStack";

export interface RecordHeaderMoreMenuProps {
	readonly copiedToast: boolean;
	readonly onExportXml: () => void;
	readonly onExportJson: () => void;
	readonly onCopyText: () => void;
	readonly zoomScale?: number | undefined;
	readonly onZoomChange?: ((nextScale: number) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly onToggleFullscreen?: (() => void) | undefined;
	readonly isFullscreen?: boolean | undefined;
}

/**
 * Portal dropdown menu for secondary EMR actions so horizontal-scroll headers never clip items.
 */
export const RecordHeaderMoreMenu: React.FC<RecordHeaderMoreMenuProps> = React.memo(
	function RecordHeaderMoreMenu({
		copiedToast,
		onExportXml,
		onExportJson,
		onCopyText,
		zoomScale,
		onZoomChange,
		onPrint,
		onToggleFullscreen,
		isFullscreen = false,
	}) {
		const [isOpen, setIsOpen] = useState(false);
		const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 56, right: 16 });
		const containerRef = useRef<HTMLDivElement>(null);
		const buttonRef = useRef<HTMLButtonElement>(null);
		const dropdownRef = useRef<HTMLDivElement>(null);

		useOverlayEscapeStack({
			id: "emr-record-header-more-menu",
			isOpen,
			priority: OVERLAY_PRIORITY.MENU,
			onClose: () => setIsOpen(false),
		});

		useEffect(() => {
			if (!isOpen) return;
			const handleClickOutside = (e: MouseEvent) => {
				if (!(e.target instanceof Node)) return;
				if (!containerRef.current?.contains(e.target) && !dropdownRef.current?.contains(e.target)) {
					setIsOpen(false);
				}
			};
			const handleResize = () => setIsOpen(false);
			document.addEventListener("mousedown", handleClickOutside);
			window.addEventListener("resize", handleResize);
			return () => {
				document.removeEventListener("mousedown", handleClickOutside);
				window.removeEventListener("resize", handleResize);
			};
		}, [isOpen]);

		const handleToggle = () => {
			const rect = buttonRef.current?.getBoundingClientRect();
			if (rect) {
				setMenuPos({
					top: Math.round(rect.bottom + 6),
					right: Math.max(8, Math.round(window.innerWidth - rect.right)),
				});
			}
			setIsOpen((prev) => !prev);
		};

		return (
			<div className="relative inline-flex items-center" ref={containerRef}>
				<DenteButton
					ref={buttonRef}
					type="button"
					variant="secondary"
					size="sm"
					className="dente-btn dente-btn-secondary emr-studio-btn emr-studio-btn-secondary"
					onClick={handleToggle}
					aria-expanded={isOpen}
					aria-haspopup="menu"
					title="Дополнительные действия"
					aria-label="Дополнительные действия"
					data-testid="btn-emr-more-actions"
					rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0 text-current" />}
				>
					Ещё
				</DenteButton>
				{isOpen && typeof document !== "undefined" && document.body &&
					createPortal(
						<div
							ref={dropdownRef}
							role="menu"
							data-testid="emr-more-actions-menu"
							style={{ top: `${menuPos.top}px`, right: `${menuPos.right}px` }}
							className="fixed w-56 bg-[var(--paper-strong)] border border-[var(--line)] rounded-lg shadow-xl z-[140] py-1 text-xs text-[var(--ink)] min-w-[210px]"
						>
							{onPrint ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									role="menuitem"
									className="!justify-start px-3 py-2 rounded-none border-b border-[var(--line)] max-md:min-h-[44px]"
									onClick={() => {
										onPrint();
										setIsOpen(false);
									}}
									leftIcon={<Printer className="w-3.5 h-3.5 text-current shrink-0" />}
								>
									<span>Печать A4</span>
								</DenteButton>
							) : null}
							{onZoomChange && zoomScale !== undefined ? (
								<div className="flex items-center justify-between gap-1 px-3 py-1.5 border-b border-[var(--line)]">
									<span className="text-xs text-[var(--ink-muted)]">Масштаб</span>
									<div className="inline-flex items-center gap-1">
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="h-7 min-h-0 px-2"
											onClick={() => onZoomChange(Math.max(0.5, Number((zoomScale - 0.1).toFixed(1))))}
											aria-label="Уменьшить масштаб"
										>
											−
										</DenteButton>
										<span className="text-xs font-semibold tabular-nums min-w-9 text-center">
											{Math.round(zoomScale * 100)}%
										</span>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="h-7 min-h-0 px-2"
											onClick={() => onZoomChange(Math.min(1.5, Number((zoomScale + 0.1).toFixed(1))))}
											aria-label="Увеличить масштаб"
										>
											+
										</DenteButton>
									</div>
								</div>
							) : null}
							{onToggleFullscreen ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									role="menuitem"
									className="!justify-start px-3 py-2 rounded-none border-b border-[var(--line)]"
									onClick={() => {
										onToggleFullscreen();
										setIsOpen(false);
									}}
									leftIcon={
										isFullscreen ? (
											<Minimize2 className="w-3.5 h-3.5 text-current shrink-0" />
										) : (
											<Maximize2 className="w-3.5 h-3.5 text-current shrink-0" />
										)
									}
								>
									<span>{isFullscreen ? "Обычный размер окна" : "На весь экран"}</span>
								</DenteButton>
							) : null}
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								role="menuitem"
								title="Экспорт в XML для электронной медкарты"
								className="!justify-start px-3 py-2 rounded-none"
								onClick={() => {
									onExportXml();
									setIsOpen(false);
								}}
								leftIcon={<Download className="w-3.5 h-3.5 text-current shrink-0" />}
							>
								<span>Электронная медкарта (XML)</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								role="menuitem"
								className="!justify-start px-3 py-2 rounded-none"
								onClick={() => {
									onExportJson();
									setIsOpen(false);
								}}
								leftIcon={<Download className="w-3.5 h-3.5 text-current shrink-0" />}
							>
								<span>Экспорт в JSON</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								role="menuitem"
								className="!justify-start px-3 py-2 rounded-none border-t border-[var(--line)]"
								onClick={() => {
									onCopyText();
									setIsOpen(false);
								}}
								leftIcon={
									copiedToast ? (
										<Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
									) : (
										<Copy className="w-3.5 h-3.5 text-current shrink-0" />
									)
								}
							>
								<span>{copiedToast ? "Скопировано!" : "Копировать текст карты"}</span>
							</DenteButton>
						</div>,
						document.body,
					)}
			</div>
		);
	},
);
