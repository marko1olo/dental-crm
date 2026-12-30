import { Calculator, FileText, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface VisitHeaderMoreActionsPrintFinanceItemsProps {
	onCloseMenu: () => void;
	handlePrintCompletedActFast: () => void;
	handlePrintEstimateFast: () => void;
	setIsWarrantyModalOpen?: ((open: boolean) => void) | undefined;
}

export function VisitHeaderMoreActionsPrintFinanceItems({
	onCloseMenu,
	handlePrintCompletedActFast,
	handlePrintEstimateFast,
	setIsWarrantyModalOpen,
}: VisitHeaderMoreActionsPrintFinanceItemsProps) {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					handlePrintCompletedActFast();
				}}
				data-testid="visit-more-action-print-act"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<FileText className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Печать акта выполненных работ</span>
					<span className="text-[10px] font-normal text-[var(--muted)]">Реестр оказанных медицинских услуг</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					handlePrintEstimateFast();
				}}
				data-testid="visit-more-action-print-estimate"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Calculator className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Печать сметы и плана лечения</span>
					<span className="text-[10px] font-normal text-[var(--muted)]">Финансовый расчёт и гарантийные сроки</span>
				</span>
			</DenteButton>
			{setIsWarrantyModalOpen && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => {
						onCloseMenu();
						setIsWarrantyModalOpen(true);
					}}
					data-testid="visit-more-action-warranty-passport"
					className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
					role="menuitem"
					leftIcon={<ShieldCheck className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
				>
					<span className="flex flex-col">
						<span className="font-semibold">Гарантийный паспорт</span>
						<span className="text-[10px] font-normal text-[var(--muted)]">Оформить гарантию на лечение</span>
					</span>
				</DenteButton>
			)}
		</>
	);
}
