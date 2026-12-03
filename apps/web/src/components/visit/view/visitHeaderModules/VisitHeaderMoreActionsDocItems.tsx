import { Printer, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface VisitHeaderMoreActionsDocItemsProps {
	onCloseMenu: () => void;
	handlePrintForm043uFast: () => void;
	handlePrintInformedConsentFast: () => void;
}

export function VisitHeaderMoreActionsDocItems({
	onCloseMenu,
	handlePrintForm043uFast,
	handlePrintInformedConsentFast,
}: VisitHeaderMoreActionsDocItemsProps) {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onCloseMenu();
					handlePrintForm043uFast();
				}}
				data-testid="visit-more-action-print-medical-card"
				data-legacy-testid="visit-more-action-print-043u"
				className="group w-full h-auto justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Printer className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Печать дневника приёма</span>
					<span className="text-[10px] font-normal text-[var(--muted)]">Медицинская карта приёма, статус, зубная формула</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onCloseMenu();
					handlePrintInformedConsentFast();
				}}
				data-testid="visit-more-action-print-consent"
				className="group w-full h-auto justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<ShieldCheck className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="font-semibold">Печать согласия</span>
			</DenteButton>
		</>
	);
}
