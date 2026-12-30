import React, { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { FolderSync, Wifi, X } from "lucide-react";
import { showToast } from "../GlobalToast";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";
import { DenteButton } from "../ui";
import type { HotFolderIntakeModalProps } from "./hotFolderTypes";
import { HotFolderImageCanvas } from "./HotFolderImageCanvas";
import {
	HotFolderDirectoryConfig, HotFolderIncomingQueueList,
	HotFolderIntakeFooterActions, HotFolderPatientMatcher, useHotFolderIntakeLogic,
} from "./hotFolderIntake/index";
if (typeof document !== "undefined") { import("./hotFolderIntake.css"); }

export * from "./hotFolderTypes";
export * from "./hotFolderIntake/index";
// Architectural invariant: В папке пока нет новых снимков (Honest empty state when folder contains 0 files)

export const HotFolderIntakeModal: React.FC<HotFolderIntakeModalProps> = ({
	isOpen, onClose, patientId = "", patientName = "",
	patientCardNumber = "", doctorName = "",
	activeToothFdi, onAttachToEmr, onExportDicom, onSendToLab,
}) => {
	const hasRealPatient = Boolean(patientName && patientName !== "Пациент" && patientName !== "Пациент клиники");
	const hasRealDoctor = Boolean(doctorName && doctorName !== "Лечащий врач");
	const modalId = useId();
	const [flipV, setFlipV] = useState<boolean>(false);
	const logic = useHotFolderIntakeLogic({
		patientId, patientName, patientCardNumber, doctorName, activeToothFdi, flipV, setFlipV, onAttachToEmr,
	});

	useEffect(() => {
		if (!isOpen) return;
		const handlePaste = (e: ClipboardEvent) => {
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
			const items = e.clipboardData?.items;
			if (!items) return;
			for (let i = 0; i < items.length; i++) {
				const item = items[i];
				if (item && item.kind === "file") {
					const file = item.getAsFile();
					if (file) {
						e.preventDefault();
						logic.handleDropFile(file);
						showToast("Снимок вставлен из буфера обмена (Ctrl+V)", "success");
						break;
					}
				}
			}
		};
		window.addEventListener("paste", handlePaste);
		return () => window.removeEventListener("paste", handlePaste);
	}, [isOpen, logic.handleDropFile]);

	if (!isOpen) return null;

	const modalContent = (
		<div
			className="hfi-modal-overlay fixed inset-0 z-50 bg-[var(--palette-graphite-950)] flex flex-col overflow-hidden p-0" role="dialog" aria-modal="true" aria-labelledby={`${modalId}-title`}
			data-fullscreen-backdrop="true" data-radiology-darkroom="true" data-theme="dark"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			data-testid="hotfolder-intake-modal-overlay" onMouseMove={logic.handleMouseMoveCanvas} onMouseUp={logic.handleMouseUpCanvas}
		>
			<div className="hfi-modal-shell flex-1 min-h-0 flex flex-col w-full h-full max-w-none rounded-none border-0" data-testid="hotfolder-intake-modal">
				<header className="hfi-modal-header">
					<div className="hfi-header-left">
						<div className="hfi-header-icon-box"><FolderSync className="w-5 h-5" /></div>
						<div className="hfi-header-info">
							<div className="hfi-header-title-row">
								<h2 id={`${modalId}-title`} className="hfi-header-title">Папка автозахвата снимков</h2>
								<span className="hfi-header-badge" title="Работает параллельно с внешними программами визиографов без конфликта за USB" data-testid="hfi-non-conflicting-badge">
									<Wifi className="w-3 h-3 text-emerald-400" />
									<span>Мониторинг папки</span>
								</span>
							</div>
							<p className="hfi-header-subtitle">
								<span>Пациент: <strong className="text-[var(--ink)]">{hasRealPatient ? patientName : "Не привязан"}</strong></span>
								{patientCardNumber ? <> · <span>Карта: <strong className="text-[var(--ink)]">{patientCardNumber}</strong></span></> : null}
								{hasRealDoctor ? <> · <span>Врач: {doctorName}</span></> : null}
							</p>
						</div>
					</div>
					<div className="hfi-header-actions">
						<DenteButton type="button" variant="ghost" size="sm" onClick={onClose} className="hfi-close-btn px-0" data-testid="hfi-close-modal-btn" aria-label="Закрыть модальное окно">
							<X className="w-5 h-5" />
						</DenteButton>
					</div>
				</header>

				<div className="hfi-modal-body">
					<aside className="hfi-left-panel">
						<HotFolderDirectoryConfig
							filteredItemsCount={logic.filteredItems.length} totalItemsCount={logic.hotFolderItems.length} activeSourceFilter={logic.activeSourceFilter}
							isScanning={logic.isScanning} onSourceFilterChange={logic.setActiveSourceFilter} onRescanFolder={logic.handleRescanFolder} freshCount={logic.filteredItems.filter((i) => i.isFresh).length}
						/>
						<HotFolderIncomingQueueList items={logic.filteredItems} activeItemId={logic.activeItem?.id} onSelectItem={logic.setSelectedItemId} onDropFile={logic.handleDropFile} isDragOver={logic.isDragOver} setIsDragOver={logic.setIsDragOver} />
					</aside>

					<HotFolderImageCanvas
						activeItem={logic.activeItem} doseInfo={logic.doseInfo} pan={logic.pan} zoom={logic.zoom} rotation={logic.rotation} flipH={logic.flipH} flipV={flipV}
						brightness={logic.brightness} contrast={logic.contrast} invert={logic.invert} sharpness={logic.sharpness} enamelHighPass={logic.enamelHighPass} pdlSharpening={logic.pdlSharpening}
						activePreset={logic.activePreset} isDragOver={logic.isDragOver} onMouseDownCanvas={logic.handleMouseDownCanvas} onApplyPreset={logic.handleApplyPreset}
						setBrightness={logic.setBrightness} setContrast={logic.setContrast} setInvert={logic.setInvert} setSharpness={logic.setSharpness} setEnamelHighPass={logic.setEnamelHighPass}
						setPdlSharpening={logic.setPdlSharpening} setRotation={logic.setRotation} setFlipH={logic.setFlipH} setFlipV={setFlipV} setZoom={logic.setZoom} onResetView={() => { setFlipV(false); logic.handleResetView(); }}
						onDragOverViewport={(e) => { e.preventDefault(); e.stopPropagation(); logic.setIsDragOver(true); }} onDragLeaveViewport={(e) => { e.preventDefault(); e.stopPropagation(); logic.setIsDragOver(false); }}
						onDropViewport={(e) => { e.preventDefault(); e.stopPropagation(); logic.setIsDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) logic.handleDropFile(f); }}
					/>

					<aside className="hfi-right-panel" data-testid="hfi-right-panel">
						<HotFolderPatientMatcher
							selectedTeeth={logic.selectedTeeth} clinicalPurpose={logic.clinicalPurpose} protocolNote={logic.protocolNote} activeItem={logic.activeItem} patientName={patientName} patientCardNumber={patientCardNumber}
							onToggleTooth={logic.handleToggleTooth} onSelectAllTeeth={logic.handleSelectAllTeeth} onSelectUpperArch={logic.handleSelectUpperArch} onSelectLowerArch={logic.handleSelectLowerArch}
							onSelectFrontal={logic.handleSelectFrontal} onSelectRightMolar={logic.handleSelectRightMolar} onSelectLeftMolar={logic.handleSelectLeftMolar} onSelectTeethBatch={logic.handleSelectTeethBatch} onClinicalPurposeChange={logic.setClinicalPurpose} onProtocolNoteChange={logic.setProtocolNote}
						/>
						<HotFolderIntakeFooterActions activeItem={logic.activeItem} protocolNote={logic.protocolNote} onAttachToEmr={logic.handleAttachToEmr} onExportDicom={onExportDicom} onSendToLab={onSendToLab} />
					</aside>
				</div>
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

