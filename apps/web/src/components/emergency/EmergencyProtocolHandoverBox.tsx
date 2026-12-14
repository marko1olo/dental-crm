import React from "react";
import { Check, Copy, FileText, Printer, PackageCheck } from "lucide-react";
import { DenteButton, DenteTextarea } from "../ui";

export interface EmergencyProtocolHandoverBoxProps {
	activeProtocolTab: "act" | "cheatsheet";
	setActiveProtocolTab: (tab: "act" | "cheatsheet") => void;
	completedStepsCount: number;
	totalStepsCount: number;
	generatedActText: string;
	generatedCheatSheetText: string;
	onApplyToDiary?: ((actText: string) => void) | undefined;
	isCopiedAct: boolean;
	isCopiedCheatSheet: boolean;
	onApplyToForm043: () => void;
	onCopyAct: () => void;
	onPrintEmergencyAct: () => void;
	onCopyRelativeNotice: () => void;
	onCopyCheatSheet: () => void;
	onWriteoffAntishockKit?: (() => void) | undefined;
	isWritingOffKit?: boolean | undefined;
	isKitWrittenOff?: boolean | undefined;
}

export function EmergencyProtocolHandoverBox({
	activeProtocolTab,
	setActiveProtocolTab,
	completedStepsCount,
	totalStepsCount,
	generatedActText,
	generatedCheatSheetText,
	onApplyToDiary,
	isCopiedAct,
	isCopiedCheatSheet,
	onApplyToForm043,
	onCopyAct,
	onPrintEmergencyAct,
	onCopyRelativeNotice,
	onCopyCheatSheet,
	onWriteoffAntishockKit,
	isWritingOffKit,
	isKitWrittenOff,
}: EmergencyProtocolHandoverBoxProps) {
	return (
		<div className="emergency-protocol-box">
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", minWidth: 0 }}>
				<div style={{ display: "flex", gap: "0.5rem" }}>
					<DenteButton type="button" variant="secondary" size="sm" className={`emergency-protocol-tab-btn ${activeProtocolTab === "act" ? "active-act" : ""}`} onClick={() => setActiveProtocolTab("act")}>
						Акт в медкарту
					</DenteButton>
					<DenteButton type="button" variant="secondary" size="sm" className={`emergency-protocol-tab-btn ${activeProtocolTab === "cheatsheet" ? "active-cheatsheet" : ""}`} onClick={() => setActiveProtocolTab("cheatsheet")}>
						Шпаргалка 112
					</DenteButton>
				</div>
				<span className="truncate min-w-0 text-right" style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
					Шагов выполнено: {completedStepsCount} из {totalStepsCount}
				</span>
			</div>

			<DenteTextarea readOnly className="emergency-protocol-textarea" value={activeProtocolTab === "act" ? generatedActText : generatedCheatSheetText} />

			<div className="emergency-protocol-actions">
				{activeProtocolTab === "act" ? (
					<>
						<div className="emergency-protocol-action-row primary-actions">
							{onApplyToDiary ? (
								<DenteButton type="button" variant="secondary" size="md" className="emergency-copy-act-btn teal" onClick={onApplyToForm043} title="Вставить протокол оказания экстренной помощи в дневник медкарты" leftIcon={<FileText size={16} />}>
									<span>Вставить в медкарту</span>
								</DenteButton>
							) : (
								<DenteButton type="button" variant="secondary" size="md" className="emergency-copy-act-btn" onClick={onCopyAct} leftIcon={isCopiedAct ? <Check size={16} /> : <Copy size={16} />}>
									<span>{isCopiedAct ? "Скопировано!" : "Копировать Акт"}</span>
								</DenteButton>
							)}
							<DenteButton type="button" variant="primary" size="md" clinicalAutonomy className="emergency-copy-act-btn primary" onClick={onPrintEmergencyAct} data-testid="emergency-print-act-btn" title="Распечатать Акт оказания экстренной помощи для передачи бригаде СМП (А4)" leftIcon={<Printer size={16} />}>
								<span>Печать Акта (СМП)</span>
							</DenteButton>
						</div>

						<div className="emergency-protocol-action-row secondary-actions">
							{onApplyToDiary && (
								<DenteButton type="button" variant="secondary" size="md" className="emergency-copy-act-btn secondary" onClick={onCopyAct} title="Скопировать текст Акта в буфер обмена" leftIcon={isCopiedAct ? <Check size={16} /> : <Copy size={16} />}>
									<span>{isCopiedAct ? "Скопировано!" : "Копировать Акт"}</span>
								</DenteButton>
							)}
							<DenteButton type="button" variant="secondary" size="md" className="emergency-copy-act-btn surface" onClick={onCopyRelativeNotice} data-testid="emergency-copy-relative-notice-btn" title="Скопировать экстренное извещение для родственников в WhatsApp/Telegram" leftIcon={<Copy size={16} />}>
								<span>Извещение родственникам</span>
							</DenteButton>
						</div>

						{onWriteoffAntishockKit && (
							<div className="emergency-protocol-action-row tertiary-actions" style={{ gridTemplateColumns: "1fr" }}>
								<DenteButton type="button" variant="secondary" size="md" className={`emergency-copy-act-btn ${isKitWrittenOff ? "teal" : "surface"}`} onClick={onWriteoffAntishockKit} data-testid="emergency-handover-writeoff-btn" title="Списание экстренной аптечки «Антишок» со склада (мягкий овердрафт)" leftIcon={isKitWrittenOff ? <Check size={16} /> : <PackageCheck size={16} />}>
									<span>{isWritingOffKit ? "Списание со склада..." : isKitWrittenOff ? "Укладка «Антишок» списана со склада" : "Списать укладку «Антишок» (Склад)"}</span>
								</DenteButton>
							</div>
						)}
					</>
				) : (
					<DenteButton type="button" variant="destructive" size="md" className="emergency-copy-act-btn danger" onClick={onCopyCheatSheet} data-testid="emergency-copy-cheatsheet-btn" leftIcon={isCopiedCheatSheet ? <Check size={16} /> : <Copy size={16} />}>
						<span>{isCopiedCheatSheet ? "Скопировано для звонка!" : "Копировать шпаргалку 112"}</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}
