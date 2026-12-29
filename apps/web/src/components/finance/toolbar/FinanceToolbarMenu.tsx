import React, { useState } from "react";
import type { StaffRole } from "@dental/shared";
import { MoreHorizontal } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import { AccountingPeriodsModal } from "./AccountingPeriodsModal.js";
import { BankStatementsModalContent } from "./BankStatementsModalContent.js";
import { FinanceToolbarMenuItems } from "./FinanceToolbarMenuItems.js";

export interface FinanceToolbarMenuProps {
	readonly isFinanceOptionsOpen: boolean;
	readonly onToggleFinanceOptions: () => void;
	readonly onCloseFinanceOptions: () => void;
	readonly onOpenPnl: () => void;
	readonly onGoToDocuments: () => void;
	readonly onOpenCashbox: () => void;
	readonly onOpenBillingAct?: (() => void) | undefined;
	readonly onOpenQuickExpense?: (() => void) | undefined;
	readonly onOpenTaxCertificate?: (() => void) | undefined;
	readonly onOpenT13Timesheet?: (() => void) | undefined;
	readonly onOpenFamilyBilling?: (() => void) | undefined;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly onOpenCashFlow?: (() => void) | undefined;
	readonly onOpenAccountingExport?: (() => void) | undefined;
	readonly isCashShiftOpen: boolean;
	readonly onToggleCashShift: () => void;
	readonly onOpenInvoices?: (() => void) | undefined;
	readonly userRole?: StaffRole | undefined;
}

export function FinanceToolbarMenu(p: FinanceToolbarMenuProps): React.JSX.Element {
	const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
	const [isAccountingPeriodsOpen, setIsAccountingPeriodsOpen] = useState(false);

	return (
		<div className="relative shrink-0">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={p.onToggleFinanceOptions}
				data-testid="finance-toolbar-options-btn"
				className="px-2 lg:px-2.5 max-[769px]:min-w-[44px] max-[769px]:w-11 max-[769px]:min-h-[44px] max-[769px]:h-11"
				title="Дополнительные финансовые отчёты и документы"
				aria-label="Ещё"
				aria-expanded={p.isFinanceOptionsOpen}
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			>
				<span className="hidden lg:inline whitespace-nowrap">Ещё</span>
			</DenteButton>
			{p.isFinanceOptionsOpen && (
				<div
					className="absolute right-0 top-full mt-1 w-max min-w-[260px] max-w-[320px] py-1.5 px-1 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-lg z-50 flex flex-col gap-1 text-left"
					role="menu"
				>
					<FinanceToolbarMenuItems
						{...p}
						onTriggerBankStatementUpload={() => setIsUploadModalOpen(true)}
						onOpenAccountingPeriods={() => setIsAccountingPeriodsOpen(true)}
					/>
				</div>
			)}
			<ResponsiveModalSurface
				open={isUploadModalOpen}
				onClose={() => setIsUploadModalOpen(false)}
				title="Банковские выписки 1С"
				subtitle="Загрузка, история и сверка операций по расчётному счёту"
				size="lg"
				testId="bank-statement-upload-modal"
			>
				<BankStatementsModalContent open={isUploadModalOpen} />
			</ResponsiveModalSurface>
			<AccountingPeriodsModal
				open={isAccountingPeriodsOpen}
				onClose={() => setIsAccountingPeriodsOpen(false)}
			/>
		</div>
	);
}
