import React from "react";
import { Award, Coins, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { PediatricServiceItem } from "./types";

export interface PediatricProtocolDesktopActionBarProps {
	readonly onInsertToClinicalNote?: () => void;
	readonly onAddServicesToInvoice: () => void;
	readonly onOpenMemoModal: () => void;
	readonly onOpenDiplomaModal: () => void;
	readonly servicesCount: number;
	readonly diagnosisIcd10: string;
	readonly primaryService?: PediatricServiceItem | undefined;
}

export const PediatricProtocolDesktopActionBar: React.FC<PediatricProtocolDesktopActionBarProps> = ({
	onInsertToClinicalNote,
	onAddServicesToInvoice,
	onOpenMemoModal,
	onOpenDiplomaModal,
	servicesCount,
	diagnosisIcd10,
	primaryService,
}) => {
	const handleApply = onInsertToClinicalNote || (() => {});

	return (
		<div className="hidden md:flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-[var(--line)] min-w-0">
			<div className="flex flex-wrap items-center gap-2">
				{/* Ровно ОДНА Primary CTA кнопка (Мандат 8am): h-9 rounded-lg Desktop Standard, bg-[var(--primary)] */}
				<DenteButton
					variant="primary"
					size="md"
					onClick={handleApply}
					leftIcon={<FileText className="h-4 w-4 shrink-0 text-[var(--primary-fg)]" />}
					className="select-none"
					data-testid="pediatric-btn-apply-clinical-note"
					title="Внести протокол в медицинскую карту приёма"
					aria-label="Внести в дневник визита"
				>
					Внести в карту
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onAddServicesToInvoice}
					leftIcon={<Coins className="h-4 w-4 text-[var(--primary-text)] shrink-0" />}
					className="select-none"
					data-testid="pediatric-btn-add-invoice"
					title="Добавить услуги протокола в смету"
				>
					В смету ({servicesCount})
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onOpenMemoModal}
					leftIcon={<Printer className="h-4 w-4 text-[var(--ink-muted)] shrink-0" />}
					className="select-none"
					data-testid="pediatric-btn-open-memo"
					title="Печать памятки родителям по уходу"
				>
					Памятка родителям
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onOpenDiplomaModal}
					leftIcon={<Award className="h-4 w-4 text-[var(--ink-muted)] shrink-0" />}
					className="select-none"
					data-testid="pediatric-btn-open-diploma"
					title="Печать диплома за храбрость маленькому пациенту"
				>
					Диплом за храбрость
				</DenteButton>
			</div>

			<div className="text-right min-w-0">
				<div className="text-xs font-mono font-bold text-[var(--ink)] truncate">
					{diagnosisIcd10}
				</div>
				<div className="text-[11px] text-[var(--ink-muted)] truncate max-w-[260px]">
					{primaryService?.code} • {primaryService?.nameRu}
				</div>
			</div>
		</div>
	);
};
