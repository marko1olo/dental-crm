/**
 * CbctSnapshotGalleryBar.tsx — Компактное меню сохранённых кадров (`shots`) для отчёта КЛКТ А4.
 *
 * Открывается через `createPortal` (Modal Depth = 1) из кнопки «Кадры» в шапке студии.
 * Позволяет: сохранить текущий срез, переименовать, включить/исключить из отчёта, менять порядок и удалять.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	ArrowDown,
	ArrowUp,
	Camera,
	FileText,
	Images,
	Trash2,
	X,
} from "lucide-react";
import { DenteButton, DenteCheckbox, DenteInput } from "../../../ui";
import {
	type CbctReportShotItem,
	MAX_REPORT_SNAPSHOTS,
	MAX_SNAPSHOT_LABEL_CHARS,
	formatSnapshotTimestampInClinicTz,
	getViewportLabelRu,
} from "./cbctReportSnapshots";

export interface CbctSnapshotGalleryBarProps {
	readonly shots: readonly CbctReportShotItem[];
	readonly isAnonymized?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onCaptureShot: () => void;
	readonly onRenameShot: (id: string, nextLabel: string) => void;
	readonly onRemoveShot: (id: string) => void;
	readonly onToggleShotIncluded: (id: string) => void;
	readonly onMoveShot: (id: string, direction: "up" | "down") => void;
	readonly onExportPdfReport: () => void;
	readonly initialOpen?: boolean | undefined;
}

interface PopoverPos {
	readonly top: number;
	readonly left: number;
	readonly maxHeight: number;
	readonly width: number;
}

const DEFAULT_WIDTH = 344;

function computePosition(triggerEl: HTMLElement | null): PopoverPos {
	if (typeof window === "undefined" || !triggerEl) {
		return { top: 52, left: 16, maxHeight: 520, width: DEFAULT_WIDTH };
	}
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const pad = 8;
	const width = Math.min(DEFAULT_WIDTH, Math.max(260, vw - pad * 2));
	const rect = triggerEl.getBoundingClientRect();
	const left = Math.max(pad, Math.min(vw - width - pad, rect.right - width));
	const top = Math.max(pad, Math.min(vh - 240, rect.bottom + 6));
	const maxHeight = Math.max(220, Math.min(540, vh - rect.bottom - pad * 2));
	return { top, left, maxHeight, width };
}

export const CbctSnapshotGalleryBar: React.FC<CbctSnapshotGalleryBarProps> = ({
	shots,
	isAnonymized = false,
	clinicTimezone = null,
	onCaptureShot,
	onRenameShot,
	onRemoveShot,
	onToggleShotIncluded,
	onMoveShot,
	onExportPdfReport,
	initialOpen = false,
}) => {
	const [isOpen, setIsOpen] = useState(initialOpen);
	const [pos, setPos] = useState<PopoverPos>({
		top: 52,
		left: 16,
		maxHeight: 520,
		width: DEFAULT_WIDTH,
	});
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	useLayoutEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		const update = () => setPos(computePosition(triggerWrapRef.current));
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
	}, [isOpen]);

	const includedCount = shots.filter((s) => s.included).length;

	const panel = isOpen ? (
		<div
			ref={menuRef}
			role="dialog"
			aria-label="Кадры для отчёта"
			data-testid="cbct-shots-gallery-popover"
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
			className="z-[120] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-3 shadow-2xl text-xs text-[var(--ink)] flex flex-col gap-2.5"
		>
			<div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
				<div className="flex items-center gap-2 min-w-0">
					<span className="font-semibold text-[var(--ink)]">Кадры для отчёта</span>
					<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
						{shots.length}/{MAX_REPORT_SNAPSHOTS}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsOpen(false)}
					aria-label="Закрыть список кадров"
					className="h-7 w-7 min-h-0 px-0 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px] shrink-0"
					leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
				/>
			</div>

			<div className="flex flex-wrap items-center gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCaptureShot}
					className="flex-1 max-md:min-h-[44px]"
					data-testid="cbct-shots-capture-btn"
					leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					<span>Сохранить кадр</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onExportPdfReport();
						setIsOpen(false);
					}}
					className="max-md:min-h-[44px] shrink-0"
					data-testid="cbct-shots-export-report-btn"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					<span>Отчёт А4{includedCount > 0 ? ` (${includedCount})` : ""}</span>
				</DenteButton>
			</div>

			{isAnonymized ? (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ink-muted)] leading-snug">
					Анонимизация включена: ФИО и дата съёмки скроются в отчёте и подписях.
				</div>
			) : null}

			{shots.length === 0 ? (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-3 text-[11px] text-[var(--ink-muted)] leading-relaxed text-center"
					data-testid="cbct-shots-empty-state"
				>
					Сохраните нужные срезы — они попадут на отдельный лист отчёта А4.
				</div>
			) : (
				<ul className="m-0 p-0 list-none flex flex-col gap-2" data-testid="cbct-shots-list">
					{shots.map((shot, idx) => {
						const stamp = isAnonymized
							? "[СКРЫТО]"
							: formatSnapshotTimestampInClinicTz(shot.capturedAtIso, clinicTimezone);
						return (
							<li
								key={shot.id}
								data-testid={`cbct-shot-item-${shot.id}`}
								className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2 flex flex-col gap-1.5"
							>
								<div className="flex items-start gap-2">
									<div className="w-20 h-14 rounded bg-black border border-[var(--line)] overflow-hidden shrink-0 flex items-center justify-center">
										<img
											src={shot.dataUrl}
											alt={shot.labelRu}
											className="w-full h-full object-contain block"
										/>
									</div>
									<div className="min-w-0 flex-1 flex flex-col gap-1">
										<DenteInput
											type="text"
											value={shot.labelRu}
											maxLength={MAX_SNAPSHOT_LABEL_CHARS}
											aria-label="Подпись кадра"
											onChange={(e) => onRenameShot(shot.id, e.target.value)}
											className="h-8 min-h-[32px] max-md:min-h-[44px] text-xs"
										/>
										<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
											<span className="truncate">{getViewportLabelRu(shot.viewport)}</span>
											{stamp ? <span className="font-mono tabular-nums shrink-0">{stamp}</span> : null}
										</div>
									</div>
								</div>
								<div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[var(--line)]/60">
									<DenteCheckbox
										checked={shot.included}
										onCheckedChange={() => onToggleShotIncluded(shot.id)}
										label={<span className="text-xs font-medium">В отчёт</span>}
									/>
									<div className="flex items-center gap-1">
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => onMoveShot(shot.id, "up")}
											disabled={idx === 0}
											aria-label="Поднять кадр выше"
											title="Выше"
											className="h-7 w-7 min-h-0 px-0 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px]"
											leftIcon={<ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										/>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => onMoveShot(shot.id, "down")}
											disabled={idx === shots.length - 1}
											aria-label="Опустить кадр ниже"
											title="Ниже"
											className="h-7 w-7 min-h-0 px-0 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px]"
											leftIcon={<ArrowDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										/>
										<DenteButton
											type="button"
											variant="destructive-ghost"
											size="sm"
											onClick={() => onRemoveShot(shot.id)}
											aria-label="Удалить кадр"
											title="Удалить кадр"
											className="h-7 w-7 min-h-0 px-0 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px]"
											leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										/>
									</div>
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	) : null;

	return (
		<div className="relative flex items-center shrink-0" ref={triggerWrapRef}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsOpen((prev) => !prev)}
				aria-expanded={isOpen}
				aria-haspopup="dialog"
				title="Кадры для отчёта А4"
				data-testid="cbct-header-shots-btn"
				className="max-md:hidden px-2 font-medium gap-1.5 whitespace-nowrap text-[var(--ink)] shadow-none"
				leftIcon={<Images className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
			>
				<span>{includedCount > 0 ? `Кадры ${includedCount}` : "Кадры"}</span>
			</DenteButton>
			{panel && (typeof document !== "undefined" ? createPortal(panel, document.body) : panel)}
		</div>
	);
};
