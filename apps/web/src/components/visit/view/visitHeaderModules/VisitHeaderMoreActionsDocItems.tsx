import { ClipboardCheck, Printer, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface VisitHeaderMoreActionsDocItemsProps {
	onCloseMenu: () => void;
	handlePrintForm043uFast: () => void;
	handlePrintInformedConsentFast: () => void;
	setIsVisitSummaryModalOpen?: ((open: boolean) => void) | undefined;
}

export function VisitHeaderMoreActionsDocItems({
	onCloseMenu,
	handlePrintForm043uFast,
	handlePrintInformedConsentFast,
	setIsVisitSummaryModalOpen,
}: VisitHeaderMoreActionsDocItemsProps) {
	return (
		<>
			{setIsVisitSummaryModalOpen ? (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => {
						onCloseMenu();
						setIsVisitSummaryModalOpen(true);
					}}
					data-testid="visit-more-action-visit-summary"
					className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
					role="menuitem"
					leftIcon={<ClipboardCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
				>
					<span className="flex flex-col">
						<span className="font-semibold">Сводка приёма и памятка</span>
						<span className="text-[10px] font-normal text-[var(--muted)]">Дневник, неучтённые позиции, памятка, оплата</span>
					</span>
				</DenteButton>
			) : null}
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					handlePrintForm043uFast();
				}}
				data-testid="visit-more-action-print-medical-card"
				data-legacy-testid="visit-more-action-print-043u"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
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
