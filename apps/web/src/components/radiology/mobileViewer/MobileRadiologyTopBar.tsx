import { Camera, FileText, RefreshCw, X } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteButton } from "../../ui";

export interface MobileRadiologyTopBarProps {
	activeStudiesCount: number;
	toothBadge: string;
	studyDateStr: string;
	modalityTitle: string;
	onOpenStudiesSheet: () => void;
	onOpenShowcase: () => void;
	onResetTransform: () => void;
	onCaptureCamera?: (() => void) | undefined;
	onClose?: (() => void) | undefined;
}

export const MobileRadiologyTopBar: React.FC<MobileRadiologyTopBarProps> = ({
	activeStudiesCount,
	toothBadge,
	studyDateStr,
	modalityTitle,
	onOpenStudiesSheet,
	onOpenShowcase,
	onResetTransform,
	onCaptureCamera,
	onClose,
}) => {
	return (
		<header
			className="mobile-radiology-topbar"
			data-testid="mobile-radiology-topbar"
		>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onOpenStudiesSheet}
				className="h-10 px-3 rounded-xl bg-[#141c19] hover:bg-[#1c2623] border-[#293732] text-[#f1f5f9] text-xs font-semibold gap-1.5 shadow-none"
				data-testid="btn-open-mobile-studies-sheet"
				aria-label="Открыть список всех снимков пациента"
				title="Все снимки пациента"
			>
				<span className={`inline-block align-middle w-2 h-2 rounded-full shrink-0 ${activeStudiesCount > 0 ? "bg-[#14b8a6]" : "bg-[#64748b]"}`} />
				<span>Снимки</span>
				<span className="px-1.5 py-0.5 rounded-full bg-[#1b2b27] text-[#99f6e4] font-mono text-xs font-bold shrink-0">
					{activeStudiesCount}
				</span>
			</DenteButton>

			<div className="mobile-radiology-topbar-title min-w-0 flex-1 px-1 overflow-hidden">
				{activeStudiesCount > 0 && toothBadge && (
					<div className="flex items-center justify-center">
						<span
							className="px-2.5 py-0.5 rounded-full text-xs font-bold font-mono bg-[#142925] text-[#99f6e4] border border-[#22453e] truncate"
							title={toothBadge}
						>
							{toothBadge}
						</span>
					</div>
				)}
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				{activeStudiesCount > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenShowcase}
						data-testid="btn-open-mobile-showcase"
						className="mobile-radiology-showcase-btn rounded-xl font-semibold bg-[#141c19] hover:bg-[#1c2623] border-[#293732] text-[#f1f5f9] gap-1 px-2.5 h-10 shadow-none"
						title="Режим демонстрации пациенту (До/После и протокол приёма)"
						leftIcon={<FileText size={14} className="text-[#5eead4] shrink-0" />}
					>
						<span className="text-xs font-medium">Пациенту</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetTransform}
					style={{ display: "none" }}
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[#141c19] hover:bg-[#1c2623] border-[#293732] text-[#cbd5e1] shadow-none"
					data-testid="btn-mobile-reset-transform"
					aria-label="Сбросить масштаб и положение"
					title="Сброс (1:1)"
				>
					<RefreshCw size={15} />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCaptureCamera}
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[#141c19] hover:bg-[#1c2623] border-[#293732] text-[#5eead4] shadow-none"
					data-testid="btn-mobile-camera-capture"
					aria-label="Сделать снимок с камеры смартфона"
					title="Снимок с камеры"
				>
					<Camera size={16} />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						if (onClose) onClose();
						else navigateClinicHash({ view: "visit", preserveParams: true });
					}}
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[#141c19] hover:bg-[#1c2623] border-[#293732] text-[#cbd5e1] hover:text-[#ffffff] shadow-none"
					data-testid="btn-mobile-close-viewer"
					aria-label="Закрыть просмотрщик"
					title="Закрыть (к визиту)"
				>
					<X size={16} />
				</DenteButton>
			</div>
		</header>
	);
};
