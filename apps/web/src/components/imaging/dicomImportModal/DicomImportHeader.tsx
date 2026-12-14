/**
 * DicomImportHeader.tsx — Шапка модального окна импорта DICOM (Мандат 8b <= 120 строк).
 */

import React from "react";
import { FolderSearch, RefreshCw, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface DicomImportHeaderProps {
	isScanning: boolean;
	onScanNow: () => void;
	onClose: () => void;
}

export const DicomImportHeader: React.FC<DicomImportHeaderProps> = ({
	isScanning,
	onScanNow,
	onClose,
}) => {
	return (
		<div
			className="flex items-center justify-between px-6 py-4 border-b select-none"
			style={{ background: "var(--paper, #ffffff)", borderColor: "var(--line, #e2e8f0)" }}
		>
			<div className="flex items-center gap-3">
				<div
					className="p-2 rounded-xl"
					style={{ background: "var(--accent-soft, rgba(13, 148, 136, 0.12))", color: "var(--accent, #0d9488)" }}
				>
					<FolderSearch className="w-5 h-5" />
				</div>
				<div>
					<h2 className="text-base font-bold tracking-tight">Автодетект КТ и очередей томографов</h2>
					<p className="text-xs opacity-65">Мониторинг папок Vatech, Planmeca, Sidexis, KaVo с автопривязкой к карте</p>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					loading={isScanning}
					onClick={onScanNow}
					data-testid="btn-dicom-daemon-scan-now"
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isScanning ? "animate-spin" : ""}`} />}
				>
					{isScanning ? "Сканирование..." : "Сканировать сейчас"}
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		</div>
	);
};
