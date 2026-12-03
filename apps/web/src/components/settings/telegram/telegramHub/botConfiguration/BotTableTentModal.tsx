import React from "react";
import { Printer, X } from "lucide-react";
import type { TableTentFormat } from "./botConfigTypes";
import { DenteButton } from "../../../../ui";
import { BotTableTentPreview } from "./BotTableTentPreview";

interface BotTableTentModalProps {
	isOpen: boolean;
	format: TableTentFormat;
	patientBotLink: string;
	botUsername: string;
	onClose: () => void;
	onFormatChange: (fmt: TableTentFormat) => void;
}

export function BotTableTentModal({
	isOpen,
	format,
	patientBotLink,
	botUsername,
	onClose,
	onFormatChange,
}: BotTableTentModalProps) {
	if (!isOpen) return null;

	return (
		<div className="bot-modal-overlay" role="dialog" aria-modal="true" aria-label="Печать тейбл-тента">
			<div className="bot-modal-backdrop" onClick={onClose} aria-hidden="true" />
			<div
				className="bot-modal-container tg-table-tent-sheet"
				style={{ maxWidth: "560px", padding: "24px", position: "relative" }}
			>
				{/* Mobile Drag Handle for Apple HIG Bottom Sheet */}
				<div className="tg-sheet-drag-handle" aria-hidden="true" />

				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<Printer size={20} color="var(--teal)" />
						<h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>Печать тейбл-тента на ресепшен</h3>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="bot-modal-close-btn min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px]"
						onClick={onClose}
						aria-label="Закрыть"
					>
						<X size={18} />
					</DenteButton>
				</div>

				<div className="flex gap-2 mb-4">
					<DenteButton
						type="button"
						variant={format === "a5" ? "secondary" : "ghost"}
						className={`tg-hub-tab-btn min-h-[44px] sm:min-h-[36px] ${format === "a5" ? "active" : ""}`}
						onClick={() => onFormatChange("a5")}
					>
						Формат А5 (148 × 210 мм)
					</DenteButton>
					<DenteButton
						type="button"
						variant={format === "a6" ? "secondary" : "ghost"}
						className={`tg-hub-tab-btn min-h-[44px] sm:min-h-[36px] ${format === "a6" ? "active" : ""}`}
						onClick={() => onFormatChange("a6")}
					>
						Формат А6 (105 × 148 мм)
					</DenteButton>
				</div>

				<BotTableTentPreview format={format} patientBotLink={patientBotLink} botUsername={botUsername} />

				<div className="flex gap-2.5 justify-end mt-5">
					<DenteButton
						type="button"
						variant="secondary"
						className="min-h-[44px] sm:min-h-[36px]"
						onClick={onClose}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						className="min-h-[44px] sm:min-h-[36px]"
						onClick={() => window.print()}
						leftIcon={<Printer size={15} />}
					>
						<span>Отправить на печать</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
