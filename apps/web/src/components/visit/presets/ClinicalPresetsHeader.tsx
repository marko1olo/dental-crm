import { BookOpen, ChevronDown, ChevronUp, PlusCircle, Zap } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import {
	formatClinicalCatalogButtonLabel,
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
} from "../clinicalCatalog/clinicalProtocolsCatalog";

export interface ClinicalPresetsHeaderProps {
	readonly currentTooth: number | null;
	readonly isCollapsed: boolean;
	readonly onToggleCollapse: () => void;
	readonly onOpenTemplatesModal?: (() => void) | undefined;
	readonly onOpenPriceSearch?: (() => void) | undefined;
	readonly protocolsCount?: number | undefined;
	readonly rightNode?: React.ReactNode | undefined;
}

export const ClinicalPresetsHeader: React.FC<ClinicalPresetsHeaderProps> = ({
	currentTooth,
	isCollapsed,
	onToggleCollapse,
	onOpenTemplatesModal,
	onOpenPriceSearch,
	protocolsCount = 10,
	rightNode,
}) => {
	const catalogCount = getClinicalProtocolsCount();
	const registryButtonLabel = formatClinicalCatalogButtonLabel("Реестр протоколов", catalogCount);
	const registryButtonTitle =
		catalogCount > 0
			? `Полный реестр клинических протоколов Минздрава РФ (${formatClinicalProtocolsLabel(catalogCount)})`
			: "Полный реестр клинических протоколов Минздрава РФ";
	return (
		<div className="flex items-center justify-between gap-2 min-w-0 h-8 sm:h-9">
			<div className="flex items-center gap-2 min-w-0 shrink-0">
				<div className="w-6 h-6 rounded-md bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
					<Zap size={14} />
				</div>
				<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] tracking-tight whitespace-nowrap">
					Клинические протоколы
				</h4>
				{currentTooth && (
					<span className="text-xs font-bold px-2 py-0.5 rounded-md border border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)]" data-testid="badge-collapsed-active-tooth">
						Зуб {currentTooth}
					</span>
				)}
				<span className="text-[11px] font-medium text-[var(--muted)] hidden sm:inline">
					({protocolsCount} протоколов)
				</span>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 ml-auto">
				{rightNode}
				{onOpenTemplatesModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenTemplatesModal}
						className="font-bold hover:border-[var(--teal-border)]"
						data-testid="btn-open-soap-templates-modal-bar"
						title={registryButtonTitle}
						leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
					>
						<span className="hidden md:inline">{registryButtonLabel}</span>
					</DenteButton>
				)}
				{onOpenPriceSearch && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenPriceSearch}
						className="font-bold hover:border-[var(--teal-border)]"
						data-testid="btn-quick-add-from-pricelist"
						title="Каталог услуг"
						leftIcon={<PlusCircle className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />}
					>
						<span className="hidden md:inline">Каталог услуг</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleCollapse}
					className="font-bold hover:border-[var(--teal-border)]"
					data-testid="btn-toggle-presets-bar-collapse"
					title={isCollapsed ? "Развернуть клинические протоколы" : "Свернуть панель протоколов"}
					leftIcon={isCollapsed ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" /> : <ChevronUp className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />}
				>
					<span className="hidden sm:inline">{isCollapsed ? "Развернуть" : "Свернуть"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
