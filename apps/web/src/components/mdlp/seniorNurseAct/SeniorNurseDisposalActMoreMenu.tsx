import { Copy, Download } from "lucide-react";
import React from "react";
import { DenteButton, copyToClinicClipboard } from "../../ui";
import { showToast } from "../../GlobalToast.js";

export interface SeniorNurseDisposalActMoreMenuProps {
	readonly actNumber: string;
	readonly onDownloadHtml: () => void;
	readonly onCloseMenu: () => void;
}

export const SeniorNurseDisposalActMoreMenu: React.FC<SeniorNurseDisposalActMoreMenuProps> = ({
	actNumber,
	onDownloadHtml,
	onCloseMenu,
}) => {
	const handleCopy = () => {
		void copyToClinicClipboard(actNumber).then((ok) => {
			if (ok) {
				showToast(`Номер акта ${actNumber} скопирован`, "success");
			} else {
				showToast("Не удалось скопировать номер акта", "warning");
			}
		});
	};

	return (
		<div
			className="absolute bottom-full right-0 mb-2 w-48 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-xl p-1.5 z-50 flex flex-col gap-1"
			onClick={onCloseMenu}
		>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				onClick={onDownloadHtml}
				leftIcon={<Download className="w-3.5 h-3.5 text-[var(--primary)]" />}
			>
				Скачать HTML
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				onClick={handleCopy}
				leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary)]" />}
			>
				Копировать № акта
			</DenteButton>
		</div>
	);
};

export default SeniorNurseDisposalActMoreMenu;
