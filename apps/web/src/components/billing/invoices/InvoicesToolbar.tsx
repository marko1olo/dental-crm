/**
 * apps/web/src/components/billing/invoices/InvoicesToolbar.tsx
 *
 * 1-line dense toolbar (32–36px on desktop, >=44px touch targets on mobile).
 */

import React from "react";
import { Clock, FileCheck2, MoreHorizontal, Plus, Printer, Receipt, Search, ShieldCheck, Wallet, X } from "lucide-react";
import { DenteButton, DenteInput, DentePopover, DenteSegmented } from "../../ui";
import type { BillingInvoice, InvoiceFilterTab } from "../invoiceTypes.js";

interface InvoicesToolbarProps {
	readonly invoices: BillingInvoice[];
	readonly filterTab: InvoiceFilterTab;
	readonly setFilterTab: (tab: InvoiceFilterTab) => void;
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly onOpenCreate: () => void;
	readonly onOpenCashDrawer: () => void;
	readonly onOpenShift: () => void;
	readonly onOpenInstallments: () => void;
	readonly onOpenFiscalControl?: (() => void) | undefined;
	readonly isToolbarMenuOpen: boolean;
	readonly setIsToolbarMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
	readonly toolbarMenuRef: React.RefObject<HTMLDivElement | null>;
	readonly onPrintRegistry: () => void;
	readonly onClose?: (() => void) | undefined;
}

export interface InvoicesToolbarMoreMenuProps {
	readonly onOpenShift: () => void;
	readonly onOpenFiscalControl?: (() => void) | undefined;
	readonly onOpenInstallments: () => void;
	readonly onPrintRegistry: () => void;
	readonly onClose: () => void;
}

export const InvoicesToolbarMoreMenu: React.FC<InvoicesToolbarMoreMenuProps> = ({
	onOpenShift,
	onOpenFiscalControl,
	onOpenInstallments,
	onPrintRegistry,
	onClose,
}) => (
	<div className="flex flex-col gap-1" data-testid="invoices-toolbar-menu-dropdown">
		<DenteButton
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onOpenShift();
			}}
			clinicalAutonomy
			className="md:hidden w-full justify-start max-md:min-h-[44px]"
			data-testid="btn-invoices-open-shift-mobile"
			leftIcon={<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			Смена
		</DenteButton>
		{onOpenFiscalControl && (
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => {
					onClose();
					onOpenFiscalControl();
				}}
				clinicalAutonomy
				className="md:hidden w-full justify-start max-md:min-h-[44px]"
				data-testid="btn-invoices-open-fiscal-control-mobile"
				leftIcon={<FileCheck2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
			>
				Сверка и чеки
			</DenteButton>
		)}
		<DenteButton
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onOpenInstallments();
			}}
			clinicalAutonomy
			className="md:hidden w-full justify-start max-md:min-h-[44px]"
			data-testid="btn-invoices-open-installments-mobile"
			leftIcon={<Clock className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			Рассрочки
		</DenteButton>
		<DenteButton
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onPrintRegistry();
			}}
			clinicalAutonomy
			className="w-full justify-start max-md:min-h-[44px]"
			data-testid="btn-print-invoices-registry"
			leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			Печать реестра
		</DenteButton>
	</div>
);

export const InvoicesToolbar: React.FC<InvoicesToolbarProps> = ({
	invoices,
	filterTab,
	setFilterTab,
	searchQuery,
	setSearchQuery,
	onOpenCreate,
	onOpenCashDrawer,
	onOpenShift,
	onOpenInstallments,
	onOpenFiscalControl,
	isToolbarMenuOpen,
	setIsToolbarMenuOpen,
	toolbarMenuRef,
	onPrintRegistry,
	onClose,
}) => {
	const pendingCount = invoices.filter(
		(i) => i && (i.status === "issued" || i.status === "draft" || i.status === "partially_paid"),
	).length;
	const paidCount = invoices.filter((i) => i && i.status === "paid").length;
	const warrantyCount = invoices.filter((i) => i && i.status === "warranty_100").length;

	return (
		<div
			className="px-3 py-2.5 bg-[var(--paper)] border-b border-[var(--line)] flex flex-col gap-2 shrink-0 select-none"
			role="toolbar"
			aria-label="Панель счетов и актов"
		>
			<div className="flex items-center justify-between gap-2 min-w-0">
				<div className="flex items-center gap-2 font-semibold text-sm text-[var(--ink)] shrink-0 whitespace-nowrap">
					<Receipt size={16} className="text-[var(--primary-text)] shrink-0" />
					<span>Счета и акты</span>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					<DenteButton
						variant="primary"
						size="md"
						onClick={onOpenCreate}
						clinicalAutonomy
						data-testid="btn-create-invoice-open"
						title="Новый счёт"
						leftIcon={<Plus className="w-4 h-4" />}
					>
						<span className="hidden sm:inline">Новый счёт</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenCashDrawer}
						clinicalAutonomy
						data-testid="btn-invoices-open-cash-drawer"
						title="Касса"
						leftIcon={<Wallet className="w-4 h-4 text-[var(--primary-text)]" />}
					>
						<span className="hidden sm:inline">Касса</span>
					</DenteButton>

					<div className="hidden md:flex items-center gap-1.5 shrink-0">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onOpenShift}
							clinicalAutonomy
							data-testid="btn-invoices-open-shift-modal"
							leftIcon={<ShieldCheck className="w-4 h-4 text-[var(--primary-text)]" />}
						>
							Смена
						</DenteButton>
						{onOpenFiscalControl && (
							<DenteButton
								variant="secondary"
								size="md"
								onClick={onOpenFiscalControl}
								clinicalAutonomy
								data-testid="btn-invoices-open-fiscal-control"
								leftIcon={<FileCheck2 className="w-4 h-4 text-[var(--primary-text)]" />}
							>
								Сверка и чеки
							</DenteButton>
						)}
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onOpenInstallments}
							clinicalAutonomy
							data-testid="btn-invoices-open-installments"
							leftIcon={<Clock className="w-4 h-4 text-[var(--primary-text)]" />}
						>
							Рассрочки
						</DenteButton>
					</div>

					<div className="relative" ref={toolbarMenuRef}>
						<DentePopover
							open={isToolbarMenuOpen}
							onOpenChange={setIsToolbarMenuOpen}
							align="end"
							side="bottom"
							widthPx={208}
							trigger={
								<DenteButton
									variant="secondary"
									size="md"
									onClick={() => setIsToolbarMenuOpen((prev) => !prev)}
									clinicalAutonomy
									className="w-9 px-0"
									data-testid="invoices-toolbar-options-btn"
									aria-label="Опции реестра"
									leftIcon={<MoreHorizontal className="w-4 h-4" />}
								/>
							}
						>
							{(close) => (
								<InvoicesToolbarMoreMenu
									onOpenShift={onOpenShift}
									onOpenFiscalControl={onOpenFiscalControl}
									onOpenInstallments={onOpenInstallments}
									onPrintRegistry={onPrintRegistry}
									onClose={close}
								/>
							)}
						</DentePopover>
					</div>

					{onClose && (
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onClose}
							clinicalAutonomy
							className="w-9 px-0"
							aria-label="Закрыть реестр счетов"
							data-testid="btn-invoices-close"
							leftIcon={<X className="w-4 h-4" />}
						/>
					)}
				</div>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
				<DenteSegmented
					options={[
						{ value: "all", label: "Все", count: invoices.length, testId: "filter-invoices-all" },
						{ value: "pending", label: "К оплате", count: pendingCount, testId: "filter-invoices-pending" },
						{ value: "paid", label: "Оплачено", count: paidCount, testId: "filter-invoices-paid" },
						{ value: "warranty", label: "Гарантия", count: warrantyCount, testId: "filter-invoices-warranty" },
					]}
					value={filterTab}
					onChange={setFilterTab}
					size="sm"
					ariaLabel="Фильтры счетов"
					className="max-sm:flex max-sm:flex-wrap max-sm:w-full max-sm:overflow-visible [&_[role=tab]]:max-sm:flex-1 [&_[role=tab]]:max-sm:min-w-[calc(50%-4px)]"
				/>

				<div className="dente-search-wrap w-full sm:w-64 shrink-0">
					<Search size={14} className="dente-search-icon" />
					<DenteInput
						type="text"
						containerClassName="min-w-0"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Поиск по пациенту или № счета..."
						className="dente-search-input"
						data-testid="input-search-invoices"
					/>
					{searchQuery && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setSearchQuery("")}
							clinicalAutonomy
							className="dente-search-clear h-6 w-6 px-0"
							aria-label="Очистить поиск"
							leftIcon={<X className="w-3.5 h-3.5" />}
						/>
					)}
				</div>
			</div>
		</div>
	);
};
