/**
 * apps/web/src/components/billing/installments/InstallmentsScheduleTable.tsx
 *
 * Installment schedule tranches table on DenteVirtualTable + mobile cards.
 */

import React, { useMemo } from "react";
import { Check, CheckCircle2, Receipt } from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore.js";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type { InstallmentPlan, InternalInstallmentScheduleItem } from "../installmentsEngine.js";

export function formatInstallmentDateInClinicTz(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY");
}

interface InstallmentsScheduleTableProps {
	readonly plan: InstallmentPlan;
	readonly onInitiateQuickPay: (itemId?: string) => void;
	readonly clinicTimezone?: string | null | undefined;
}

function getStatusMeta(item: InternalInstallmentScheduleItem) {
	const isPaid = item.paidKopecks >= item.amountKopecks;
	if (isPaid) {
		return { isPaid: true, label: "Оплачен", tone: "success" as const };
	}
	if (item.status === "overdue") {
		return { isPaid: false, label: "Просрочен", tone: "danger" as const };
	}
	if (item.status === "due") {
		return { isPaid: false, label: "Ожидает оплаты", tone: "warning" as const };
	}
	return { isPaid: false, label: "По графику", tone: "info" as const };
}

export const InstallmentsScheduleTable: React.FC<InstallmentsScheduleTableProps> = ({
	plan,
	onInitiateQuickPay,
	clinicTimezone: propClinicTimezone,
}) => {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedTz = resolveClinicTimeZone(propClinicTimezone ?? storeClinicTimezone);

	const columns = useMemo<readonly DenteVirtualColumn<InternalInstallmentScheduleItem>[]>(
		() => [
			{
				key: "title",
				header: "Назначение платежа",
				render: (item) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{item.title}</div>
						{item.paymentNumber === 0 && (
							<div className="text-[11px] text-[var(--ink-muted)]">
								Обязательный взнос в день оформления
							</div>
						)}
					</div>
				),
			},
			{
				key: "dueDate",
				header: "Срок оплаты",
				render: (item) => (
					<span className="font-mono text-xs text-[var(--ink-muted)]">
						{formatInstallmentDateInClinicTz(item.dueDateIso, resolvedTz)}
					</span>
				),
			},
			{
				key: "amount",
				header: "Сумма",
				align: "right",
				render: (item) => <DenteMoney kopecks={item.amountKopecks} showKopecks size="xs" className="font-bold" />,
			},
			{
				key: "paid",
				header: "Оплачено",
				align: "right",
				render: (item) => (
					<DenteMoney kopecks={item.paidKopecks} showKopecks size="xs" emphasize="positive" className="font-bold" />
				),
			},
			{
				key: "status",
				header: "Статус",
				align: "center",
				render: (item) => {
					const meta = getStatusMeta(item);
					return <DenteBadge tone={meta.tone}>{meta.label}</DenteBadge>;
				},
			},
			{
				key: "receipt",
				header: "Чек и оплата",
				render: (item) =>
					item.fiscalReceiptNumber ? (
						<div className="flex items-center gap-1 font-mono text-xs text-[var(--primary-text)]">
							<Receipt className="w-3.5 h-3.5 shrink-0" />
							<span>{item.fiscalReceiptNumber}</span>
							{item.paidAtIso && (
								<span className="text-[11px] text-[var(--ink-muted)]">
									({formatInstallmentDateInClinicTz(item.paidAtIso, resolvedTz)})
								</span>
							)}
						</div>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "action",
				header: "Действие",
				align: "right",
				render: (item) => {
					const isPaid = item.paidKopecks >= item.amountKopecks;
					if (isPaid) {
						return (
							<span className="text-xs text-[var(--ok-fg)] font-semibold inline-flex items-center gap-1">
								<CheckCircle2 className="w-3.5 h-3.5" />
								<span>Закрыт</span>
							</span>
						);
					}
					return (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onInitiateQuickPay(item.id)}
							clinicalAutonomy
							data-testid={`btn-pay-item-${item.paymentNumber}`}
							title="Принять взнос и пробить чек"
							leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
						>
							Оплатить
						</DenteButton>
					);
				},
			},
		],
		[onInitiateQuickPay, resolvedTz],
	);

	return (
		<div className="patient-installments-table-container" data-testid="table-installments-schedule">
			<DenteVirtualTable
				rows={plan.schedule}
				columns={columns}
				getRowKey={(item) => item.id}
				rowHeightPx={56}
				containerHeightPx={360}
				ariaLabel="График платежей рассрочки"
				emptyState={
					<DenteEmptyState
						icon={<Receipt className="w-8 h-8" />}
						title="График платежей пуст"
					/>
				}
				renderMobileCard={(item) => {
					const meta = getStatusMeta(item);
					return (
						<div className="space-y-2" data-testid={`schedule-row-${item.paymentNumber}`}>
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="font-semibold text-xs text-[var(--ink)] truncate">{item.title}</div>
									<div className="text-[11px] font-mono text-[var(--ink-muted)]">
										Срок: {formatInstallmentDateInClinicTz(item.dueDateIso, resolvedTz)}
									</div>
								</div>
								<DenteBadge tone={meta.tone}>{meta.label}</DenteBadge>
							</div>
							<div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
								<div className="flex items-center gap-3 text-xs">
									<span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
										Сумма: <DenteMoney kopecks={item.amountKopecks} showKopecks size="xs" />
									</span>
									<span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
										Опл.: <DenteMoney kopecks={item.paidKopecks} showKopecks size="xs" emphasize="positive" />
									</span>
								</div>
								{!meta.isPaid && (
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onInitiateQuickPay(item.id)}
										clinicalAutonomy
										data-testid={`btn-pay-item-${item.paymentNumber}`}
										leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
									>
										Оплатить
									</DenteButton>
								)}
							</div>
						</div>
					);
				}}
			/>
		</div>
	);
};
