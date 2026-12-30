import React, { useState, useRef, useEffect } from "react";
import {
	Box, Camera, ChevronDown, Compass, Filter, FolderDown, FolderInput,
	Layers, Plus, Printer, Scan, ShieldCheck, SplitSquareHorizontal, X,
} from "lucide-react";
import { DenteButton } from "../../ui";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";

export interface RadiologyModuleToolbarProps {
	patientName: string;
	cardNum: string;
	activeView: "archive" | "hub";
	setActiveView: (view: "archive" | "hub") => void;
	isProtocolsOpen?: boolean | undefined;
	onToggleProtocols?: (() => void) | undefined;
	onOpenTactileSearch: () => void;
	onOpenReferral: () => void;
	onOpen3dStudio: () => void;
	onOpenCtSelector: () => void;
	onOpenDicomViewer: () => void;
	onOpenConsultation: () => void;
	onOpenReportStudio: () => void;
	onOpenRvgCapture: () => void;
	onOpenDoseSheet: () => void;
	onOpenHotFolder: () => void;
	onOpenImplant: () => void;
	onClose?: (() => void) | undefined;
}

export function RadiologyModuleToolbar({
	patientName, cardNum, activeView, setActiveView,
	isProtocolsOpen = false, onToggleProtocols,
	onOpenTactileSearch, onOpenReferral, onOpen3dStudio, onOpenCtSelector,
	onOpenDicomViewer, onOpenConsultation, onOpenReportStudio, onOpenRvgCapture,
	onOpenDoseSheet, onOpenHotFolder, onOpenImplant, onClose,
}: RadiologyModuleToolbarProps) {
	const [isToolsOpen, setIsToolsOpen] = useState(false);
	const toolsMenuRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!isToolsOpen) return;
		const handleOutside = (e: MouseEvent) => {
			if (toolsMenuRef.current && e.target instanceof Node && !toolsMenuRef.current.contains(e.target)) {
				setIsToolsOpen(false);
			}
		};
		document.addEventListener("mousedown", handleOutside);
		return () => document.removeEventListener("mousedown", handleOutside);
	}, [isToolsOpen]);

	return (
		<div className="flex flex-col gap-2.5 px-4 sm:px-5 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
			<div className="flex items-start sm:items-center justify-between gap-3">
				<div className="flex items-center gap-3 min-w-0">
					<div className="flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--teal-surface)] border border-[var(--teal-soft)] text-[var(--primary-text)] shrink-0">
						<Scan className="w-5 h-5" />
					</div>
					<div className="min-w-0">
						<h3 className="text-sm font-bold text-[var(--ink)] truncate">Цифровая рентгенология и КЛКТ</h3>
						<p className="text-xs text-[var(--muted)] leading-snug">
							{patientName.trim() ? <strong className="text-[var(--ink)]">{patientName.trim()}</strong> : null}
							{patientName.trim() && cardNum.trim() ? " · " : null}
							{cardNum.trim()}
						</p>
					</div>
				</div>

				{onClose && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть"
						title="Закрыть"
						className="w-9 h-9 max-sm:w-11 max-sm:h-11 p-0 rounded-xl shrink-0"
						data-testid="btn-close-radiology-module"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				)}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="dente-segmented-bar flex-wrap sm:flex-nowrap max-w-full">
					<DenteButton variant="ghost" size="sm" onClick={() => setActiveView("archive")} className={`dente-segmented-item whitespace-nowrap ${activeView === "archive" ? "active" : ""}`} data-testid="tab-radiology-archive" leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}>
						<span>Архив снимков</span>
					</DenteButton>
					<DenteButton variant="ghost" size="sm" onClick={() => setActiveView("hub")} className={`dente-segmented-item whitespace-nowrap ${activeView === "hub" ? "active" : ""}`} data-testid="tab-radiology-hub" leftIcon={<Scan className="w-3.5 h-3.5 shrink-0" />}>
						<span>Протоколы</span>
					</DenteButton>
				</div>

				<div className="flex items-center gap-2 flex-wrap max-w-full">
					<DenteButton variant="primary" onClick={onOpen3dStudio} className="primary-button px-3.5 text-xs font-medium rounded-xl shadow-xs gap-1.5 shrink-0" data-testid="btn-open-3d-cbct-studio" title="Открыть 3D MPR КЛКТ" leftIcon={<Box className="w-3.5 h-3.5 shrink-0" />}>
						<span>3D КЛКТ Студия</span>
					</DenteButton>
					<DenteButton variant="secondary" onClick={onOpenReferral} className="secondary-button px-3 text-xs font-medium rounded-xl shadow-xs gap-1.5 shrink-0" data-testid="btn-open-referral-modal" title="Сформировать направление на КЛКТ" leftIcon={<Plus className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
						<span>Направление</span>
					</DenteButton>
					<CopilotContextActionButton
						variant="secondary"
						size="md"
						label="Описать снимок"
						shortLabel="Ассистент"
						iconOnlyOnMobile
						title="Спросить ассистента по снимкам и непривязанным исследованиям"
						prompt={
							patientName.trim()
								? `Помоги описать снимок и проверить непривязанные исследования пациента ${patientName.trim()}${cardNum.trim() ? ` (${cardNum.trim()})` : ""}.`
								: `Помоги описать снимок и проверить непривязанные исследования${cardNum.trim() ? ` (${cardNum.trim()})` : ""}.`
						}
						sourceView="imaging"
						focusedEntity={{
							kind: "imaging",
							id: cardNum.trim() || null,
							label: patientName.trim() ? `Снимки: ${patientName.trim()}` : "Снимки",
							summary: `${cardNum.trim() ? `Карта ${cardNum.trim()}, ` : ""}режим: ${activeView === "archive" ? "архив" : "протоколы"}`,
						}}
						data-testid="btn-radiology-ask-copilot"
					/>
					{activeView === "archive" && onToggleProtocols && (
						<DenteButton
							variant="secondary"
							onClick={onToggleProtocols}
							className={`secondary-button px-3 text-xs font-medium rounded-xl shadow-xs gap-1.5 shrink-0 ${isProtocolsOpen ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}`}
							data-testid="btn-toggle-radiology-protocols"
							aria-expanded={isProtocolsOpen}
						>
							<span>Протокол в карту</span>
						</DenteButton>
					)}

					<div className="relative shrink-0" ref={toolsMenuRef}>
						<DenteButton
							variant="secondary"
							onClick={() => setIsToolsOpen((prev) => !prev)}
							className="secondary-button px-2.5 text-xs font-medium rounded-xl shadow-xs gap-1"
							data-testid="btn-radiology-tools-menu"
							title="Дополнительные инструменты"
							rightIcon={<ChevronDown className={`w-3.5 h-3.5 text-[var(--muted)] shrink-0 transition-transform duration-150 ${isToolsOpen ? "rotate-180" : ""}`} />}
						>
							<span>Инструменты</span>
						</DenteButton>

						<div
							className={
								isToolsOpen
									? "absolute right-0 top-full mt-1.5 p-1.5 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-xl z-50 flex flex-col gap-0.5 min-w-[210px] animate-in fade-in zoom-in-95 duration-100"
									: "hidden"
							}
						>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenTactileSearch(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-tactile-matrix-modal" leftIcon={<Filter className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Поиск по зубам</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenCtSelector(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-radiology-ct-selector" leftIcon={<FolderDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Селектор КТ</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenDicomViewer(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-dicom-viewer" leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Визиограф и DICOM</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenConsultation(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-consultation-split" leftIcon={<SplitSquareHorizontal className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Консультация (Сплит)</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenReportStudio(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-report-studio" leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Отчёт и печать</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenRvgCapture(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-rvg-capture" leftIcon={<Camera className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Снимок с датчика</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenDoseSheet(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-dose-sheet" leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Архив доз</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenHotFolder(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-hot-folder" leftIcon={<FolderInput className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Папка снимков</span>
							</DenteButton>
							<DenteButton variant="ghost" size="sm" onClick={() => { onOpenImplant(); setIsToolsOpen(false); }} className="w-full justify-start text-left px-2.5 py-1.5 text-xs rounded-lg gap-2" data-testid="btn-open-implant-modal" leftIcon={<Compass className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}>
								<span>Имплантаты</span>
							</DenteButton>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
