import { ArrowLeft, BookOpen, X } from "lucide-react";
import { DenteButton } from "../../../ui";
import { formatClinicalProtocolsLabel } from "../clinicalProtocolsCatalog";

export interface ClinicalCatalogModalHeaderProps {
	activeTooth?: number | null;
	onClose: () => void;
	embedded?: boolean;
	totalProtocolsCount?: number | undefined;
}

export function ClinicalCatalogModalHeader({
	activeTooth,
	onClose,
	embedded = false,
	totalProtocolsCount = 0,
}: ClinicalCatalogModalHeaderProps) {
	const countBadge =
		totalProtocolsCount > 0 ? formatClinicalProtocolsLabel(totalProtocolsCount) : null;
	return (
		<div className="flex items-start sm:items-center justify-between gap-2.5 px-4 py-3 border-b border-[var(--glass-border)] bg-[var(--paper-soft)] shrink-0">
			<div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
				<div className="hidden md:flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-soft)] shadow-2xs shrink-0">
					<BookOpen size={18} />
				</div>
				<div className="min-w-0 flex-1">
					{embedded && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onClose}
							data-testid="btn-catalog-back-to-protocol"
							className="md:hidden mb-2 h-9 px-3 dark:bg-white/5"
							leftIcon={<ArrowLeft className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Назад к протоколу</span>
						</DenteButton>
					)}
					<div className="flex items-center gap-1.5 flex-wrap">
						<h3 className="text-sm sm:text-base font-extrabold text-[var(--ink)] leading-tight">
							Каталог клинических протоколов
						</h3>
						{countBadge && (
							<span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-soft)] shrink-0">
								{countBadge}
							</span>
						)}
						{activeTooth && (
							<span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] shrink-0">
								{`Зуб ${activeTooth}`}
							</span>
						)}
					</div>
					<p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Заполнение карты и дневника приёма: жалобы • анамнез • объективно • лечение • рекомендации
					</p>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onClose}
				className="w-8 px-0 dark:bg-white/5 text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
				aria-label="Закрыть"
				data-testid="btn-close-protocols-catalog-modal"
			>
				<X className="w-4 h-4 shrink-0" />
			</DenteButton>
		</div>
	);
}
