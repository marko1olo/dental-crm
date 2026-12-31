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
				className="min-h-[44px] h-11 px-3 rounded-xl bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-750)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] text-xs font-semibold gap-1.5 shadow-none"
				data-testid="btn-open-mobile-studies-sheet"
				aria-label="Открыть список всех снимков пациента"
				title="Все снимки пациента"
			>
				<span className={`inline-block align-middle w-2 h-2 rounded-full shrink-0 ${activeStudiesCount > 0 ? "bg-[var(--palette-teal-500)]" : "bg-[var(--palette-graphite-300)]"}`} />
				<span>Снимки</span>
				<span className="px-1.5 py-0.5 rounded-full bg-[var(--palette-graphite-800)] text-[var(--palette-teal-200)] font-mono text-xs font-bold shrink-0">
					{activeStudiesCount}
				</span>
			</DenteButton>

			<div className="mobile-radiology-topbar-title min-w-0 flex-1 px-1 overflow-hidden">
				{activeStudiesCount > 0 && toothBadge && (
					<div className="flex items-center justify-center">
						<span
							className="px-2.5 py-0.5 rounded-full text-xs font-bold font-mono bg-[var(--palette-teal-900)] text-[var(--palette-teal-200)] border border-[var(--palette-teal-700)] truncate"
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
						className="mobile-radiology-showcase-btn rounded-xl font-semibold bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-750)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] gap-1 px-2.5 min-h-[44px] h-11 shadow-none"
						title="Режим демонстрации пациенту (До/После и протокол приёма)"
						leftIcon={<FileText size={14} className="text-[var(--palette-teal-300)] shrink-0" />}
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
					className="mobile-radiology-icon-btn min-w-[44px] min-h-[44px] h-11 w-11 rounded-xl px-0 bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-750)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-200)] shadow-none"
					data-testid="btn-mobile-reset-transform"
					aria-label="Сбросить масштаб и положение"
					title="Сброс (1:1)"
				>
					<RefreshCw size={15} className="text-current shrink-0" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCaptureCamera}
					className="mobile-radiology-icon-btn min-w-[44px] min-h-[44px] h-11 w-11 rounded-xl px-0 bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-750)] border-[var(--palette-graphite-750)] text-[var(--palette-teal-300)] shadow-none"
					data-testid="btn-mobile-camera-capture"
					aria-label="Сделать снимок с камеры смартфона"
					title="Снимок с камеры"
				>
					<Camera size={16} className="text-current shrink-0" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						if (onClose) onClose();
						else navigateClinicHash({ view: "visit", preserveParams: true });
					}}
					className="mobile-radiology-icon-btn min-w-[44px] min-h-[44px] h-11 w-11 rounded-xl px-0 bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-750)] border-[var(--palette-graphite-750)] text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)] shadow-none"
					data-testid="btn-mobile-close-viewer"
					aria-label="Закрыть просмотрщик"
					title="Закрыть (к визиту)"
				>
					<X size={16} className="text-current shrink-0" />
				</DenteButton>
			</div>
		</header>
	);
};
