/**
 * EgiszRemdModalHeader.tsx — Statutory modal header & document type switcher.
 * Mandate 8b compliant (<= 120 lines). Apple HIG touch-friendly.
 */

import React from "react";
import { ShieldCheck, X } from "lucide-react";
import type { EgiszDentalSemdCode } from "../egiszRemdEngine";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "./modalTypes";
import { DenteBadge, DenteButton } from "../../ui";

export interface EgiszRemdModalHeaderProps {
	activeDocType: EgiszHubActiveDocType;
	semdDocCode: EgiszDentalSemdCode;
	onSelectDocType: (type: EgiszHubActiveDocType, semdCode?: EgiszDentalSemdCode, tab?: EgiszHubModalTab) => void;
	onClose: () => void;
}

export const EgiszRemdModalHeader: React.FC<EgiszRemdModalHeaderProps> = ({
	activeDocType,
	semdDocCode,
	onSelectDocType,
	onClose,
}) => {
	const filterBtnClass = (active: boolean) =>
		active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : "";

	return (
		<header className="egisz-modal-header">
			<div className="egisz-mobile-drag-handle" aria-hidden="true" />
			<div className="egisz-header-top-row">
				<div className="egisz-header-left">
					<div className="egisz-header-icon-badge teal">
						<ShieldCheck className="w-5 h-5" strokeWidth={1.75} />
					</div>
					<div className="egisz-header-title-group">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="egisz-modal-title text-base font-semibold m-0">
								<span className="hidden sm:inline">Государственная отчётность и справки</span>
								<span className="sm:hidden">Отчётность РЭМД</span>
							</h2>
							<DenteBadge tone="accent">Минздрав РФ</DenteBadge>
						</div>
						<div className="egisz-modal-subtitle text-xs m-0">
							<span className="hidden sm:inline">Электронные медицинские карты и справки на налоговый вычет</span>
							<span className="sm:hidden">ЭМК, РЭМД и справки на вычет</span>
						</div>
					</div>
				</div>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть модальное окно"
					leftIcon={<X className="w-4 h-4" strokeWidth={1.75} />}
				/>
			</div>

			<div className="egisz-header-toolbar-row">
				<div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Фильтр видов документов">
					<DenteButton
						variant={activeDocType === "cda_semd" && semdDocCode === "302" ? "secondary" : "ghost"}
						size="sm"
						data-testid="doc-type-btn-302"
						className={filterBtnClass(activeDocType === "cda_semd" && semdDocCode === "302")}
						onClick={() => onSelectDocType("cda_semd", "302", "clinical")}
					>
						<span className="hidden sm:inline">Консультация</span>
						<span className="sm:hidden">Осмотр</span>
					</DenteButton>
					<DenteButton
						variant={activeDocType === "cda_semd" && semdDocCode === "303" ? "secondary" : "ghost"}
						size="sm"
						data-testid="doc-type-btn-303"
						className={filterBtnClass(activeDocType === "cda_semd" && semdDocCode === "303")}
						onClick={() => onSelectDocType("cda_semd", "303", "clinical")}
					>
						<span className="hidden sm:inline">Вмешательство</span>
						<span className="sm:hidden">Лечение</span>
					</DenteButton>
					<DenteButton
						variant={activeDocType === "cda_semd" && semdDocCode === "105" ? "secondary" : "ghost"}
						size="sm"
						className={filterBtnClass(activeDocType === "cda_semd" && semdDocCode === "105")}
						onClick={() => onSelectDocType("cda_semd", "105", "clinical")}
					>
						Медкарта
					</DenteButton>
					<DenteButton
						variant={activeDocType === "fns_tax" ? "secondary" : "ghost"}
						size="sm"
						className={filterBtnClass(activeDocType === "fns_tax")}
						onClick={() => onSelectDocType("fns_tax", undefined, "tax_deduction")}
					>
						<span className="hidden sm:inline">Справка для налогового вычета</span>
						<span className="sm:hidden">Вычет</span>
					</DenteButton>
				</div>
			</div>
		</header>
	);
};
