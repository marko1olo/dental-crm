import React from "react";
import {
	TrendingUp,
	FileText,
	FileCheck,
	Banknote,
	ShieldCheck,
	PlusCircle,
	Calendar,
	Lock,
	Coins,
	Users,
	UploadCloud,
	FileSpreadsheet,
	ArrowLeftRight,
} from "lucide-react";
import type { StaffRole } from "@dental/shared";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { DenteButton } from "../../ui";
import type { FinanceToolbarMenuProps } from "./FinanceToolbarMenu";

const PNL_ALLOWED_ROLES: ReadonlySet<StaffRole> = new Set([
	"owner",
	"manager",
	"head_doctor",
	"accountant",
]);

const ACCOUNTING_ALLOWED_ROLES: ReadonlySet<StaffRole> = new Set([
	"owner",
	"manager",
	"accountant",
]);

const TIMESHEET_ALLOWED_ROLES: ReadonlySet<StaffRole> = new Set([
	"owner",
	"admin",
	"manager",
	"head_doctor",
	"accountant",
	"senior_admin",
]);

function MenuSectionLabel({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
	return (
		<div
			aria-hidden="true"
			className="text-[11px] font-medium text-[var(--ink-muted)] px-3 py-1 select-none"
		>
			{children}
		</div>
	);
}

function MenuItemBtn({ onClick, icon, label, testId, isDanger }: {
	readonly onClick: () => void;
	readonly icon: React.ReactNode;
	readonly label: string;
	readonly testId?: string | undefined;
	readonly isDanger?: boolean | undefined;
}): React.JSX.Element {
	const textCls = isDanger ? "text-[var(--danger-ink)] font-semibold" : "text-[var(--ink)] font-medium";
	return (
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			onClick={onClick}
			leftIcon={icon}
			className={`w-full justify-start px-3 py-2 gap-2.5 text-xs ${textCls}`}
			role="menuitem"
			data-testid={testId}
		>
			{label}
		</DenteButton>
	);
}

export function FinanceToolbarMenuItems(
	p: FinanceToolbarMenuProps & {
		readonly onTriggerBankStatementUpload?: () => void;
		readonly onOpenAccountingPeriods?: () => void;
	},
): React.JSX.Element {
	const wrap = (fn: () => void) => () => { p.onCloseFinanceOptions(); fn(); };
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const rawClinicMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const clinicMode = resolveClinicMode(rawClinicMode);
	const featureFlags = useWorkspaceProfile();
	const clinicLocale = useClinicLocale();
	const isRubClinic = clinicLocale.currencyCode === "RUB";
	const isSoloMode = clinicMode === "solo_doctor";
	const effectiveRole = p.userRole ?? selectedWorkspaceRole;
	const canViewPnl = PNL_ALLOWED_ROLES.has(effectiveRole);
	const canManageAccounting = ACCOUNTING_ALLOWED_ROLES.has(effectiveRole);
	const canManageCashboxExpenses = canManageAccounting || effectiveRole === "senior_admin" || effectiveRole === "admin";
	const canViewTimesheet =
		TIMESHEET_ALLOWED_ROLES.has(effectiveRole) && !isSoloMode && featureFlags.hasPayrollModule !== false;

	return (
		<>
			<MenuSectionLabel>Финансы и отчёты</MenuSectionLabel>
			{p.onOpenInvoices && (
				<MenuItemBtn onClick={wrap(p.onOpenInvoices)} icon={<FileText className="w-4 h-4 shrink-0 text-current" />} label="Счета и акты" testId="menuitem-finance-invoices" />
			)}
			{canManageCashboxExpenses && p.onOpenQuickExpense && (
				<MenuItemBtn
					onClick={wrap(p.onOpenQuickExpense)}
					icon={<PlusCircle className="w-4 h-4 shrink-0 text-current" />}
					label="Оформить расход"
					testId="menuitem-quick-expense"
					isDanger
				/>
			)}
			{canViewPnl && (
				<MenuItemBtn onClick={wrap(p.onOpenPnl)} icon={<TrendingUp className="w-4 h-4 shrink-0 text-current" />} label="Доходы и расходы" />
			)}
			{canManageAccounting && p.onOpenAccountingExport && (
				<MenuItemBtn
					onClick={wrap(p.onOpenAccountingExport)}
					icon={<FileSpreadsheet className="w-4 h-4 shrink-0 text-current" />}
					label="Выгрузка в 1С"
					testId="menuitem-accounting-export"
				/>
			)}
			{canManageAccounting && p.onOpenAccountingPeriods && (
				<MenuItemBtn
					onClick={() => {
						p.onOpenAccountingPeriods?.();
						p.onCloseFinanceOptions();
					}}
					icon={<Lock className="w-4 h-4 shrink-0 text-current" />}
					label="Отчётные периоды"
					testId="menuitem-accounting-periods"
				/>
			)}
			{canManageAccounting && p.onTriggerBankStatementUpload && (
				<MenuItemBtn
					onClick={() => {
						p.onTriggerBankStatementUpload?.();
						p.onCloseFinanceOptions();
					}}
					icon={<UploadCloud className="w-4 h-4 shrink-0 text-current" />}
					label="Загрузить выписку 1С"
					testId="menuitem-upload-bank-statement"
				/>
			)}
			<div className="border-t border-[var(--line-subtle)] pt-1.5 mt-1.5 flex flex-col gap-0.5">
				<MenuSectionLabel>Документы</MenuSectionLabel>
				<MenuItemBtn onClick={wrap(p.onGoToDocuments)} icon={<FileText className="w-4 h-4 shrink-0 text-current" />} label="Все документы" />
				<MenuItemBtn onClick={wrap(() => p.onOpenBillingAct?.())} icon={<FileCheck className="w-4 h-4 shrink-0 text-current" />} label="Акт работ и гарантия" testId="btn-finance-open-billing-act" />
				{isRubClinic && p.onOpenTaxCertificate && (
					<MenuItemBtn onClick={wrap(p.onOpenTaxCertificate)} icon={<FileText className="w-4 h-4 shrink-0 text-current" />} label="Справка для вычета (13%)" testId="btn-finance-open-tax-cert" />
				)}
				{canViewTimesheet && p.onOpenT13Timesheet && (
					<MenuItemBtn onClick={wrap(p.onOpenT13Timesheet)} icon={<Calendar className="w-4 h-4 shrink-0 text-current" />} label="Табель рабочего времени" testId="btn-finance-open-timesheet-t13" />
				)}
			</div>
			<div className="border-t border-[var(--line-subtle)] pt-1.5 mt-1.5 flex flex-col gap-0.5">
				<MenuSectionLabel>Касса и оплата</MenuSectionLabel>
				<MenuItemBtn onClick={wrap(p.onOpenCashbox)} icon={<Banknote className="w-4 h-4 shrink-0 text-current" />} label="Открыть кассу" testId="btn-finance-open-cashbox" />
				{p.onOpenCashFlow && (
					<MenuItemBtn onClick={wrap(p.onOpenCashFlow)} icon={<ArrowLeftRight className="w-4 h-4 shrink-0 text-current" />} label="Кассовый ордер и перевод" testId="menuitem-cash-flow" />
				)}
				{p.onOpenSplitPayment && (
					<MenuItemBtn onClick={wrap(p.onOpenSplitPayment)} icon={<Coins className="w-4 h-4 shrink-0 text-current" />} label="Смешанная оплата" testId="menuitem-split-payment" />
				)}
				{p.onOpenFamilyBilling && (
					<MenuItemBtn onClick={wrap(p.onOpenFamilyBilling)} icon={<Users className="w-4 h-4 shrink-0 text-current" />} label="Семейный баланс" testId="menuitem-family-billing" />
				)}
				<MenuItemBtn onClick={wrap(p.onToggleCashShift)} icon={<ShieldCheck className="w-4 h-4 shrink-0 text-current" />} label={p.isCashShiftOpen ? "Скрыть кассовую смену" : "Кассовая смена"} testId="menuitem-toggle-cash-shift" />
			</div>
		</>
	);
}
