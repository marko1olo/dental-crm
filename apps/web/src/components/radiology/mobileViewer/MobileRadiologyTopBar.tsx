import { Camera, FileText, RefreshCw, X } from "lucide-react";
import React from "react";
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
				className="h-10 px-3 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-xs font-semibold gap-1.5 shadow-none"
				data-testid="btn-open-mobile-studies-sheet"
				aria-label="Открыть список всех снимков пациента"
				title="Все снимки пациента"
			>
				<span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse shrink-0" />
				<span>Снимки</span>
				<span className="px-1.5 py-0.2 rounded-full bg-[var(--teal-surface)] text-[var(--ink)] font-mono text-[10px] font-bold shrink-0">
					{activeStudiesCount}
				</span>
			</DenteButton>

			<div className="mobile-radiology-topbar-title min-w-0 flex-1 px-1 overflow-hidden">
				<div className="flex items-center justify-center">
					<span
						className="px-2.5 py-0.5 rounded-full text-xs font-bold font-mono bg-[var(--teal-surface)] text-[var(--ink)] border border-[var(--line)] truncate"
						title={toothBadge}
					>
						{toothBadge}
					</span>
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenShowcase}
					data-testid="btn-open-mobile-showcase"
					className="mobile-radiology-showcase-btn rounded-xl font-semibold bg-[var(--paper-soft)] hover:bg-[var(--paper)] gap-1 px-2.5 h-10 shadow-none"
					title="Режим демонстрации пациенту (До/После и протокол приёма)"
					leftIcon={<FileText size={14} className="text-[var(--primary)] shrink-0" />}
				>
					<span className="text-xs font-medium">Пациенту</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetTransform}
					style={{ display: "none" }}
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--muted)] shadow-none"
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
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--primary)] shadow-none"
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
						else window.location.hash = "visit";
					}}
					className="mobile-radiology-icon-btn rounded-xl px-0 bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)] shadow-none"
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
