import React, { useMemo } from "react";
import { Receipt } from "lucide-react";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	ResponsiveModalSurface,
	type DenteVirtualColumn,
} from "../../components/ui";
import {
	formatAttributionChannelRu,
	formatDateTimeRu,
	type AttributedPaymentItemDto,
	type AttributedPaymentsReportDto,
} from "./revenueAutopilotContracts";

export interface AttributedPaymentsModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly report: AttributedPaymentsReportDto;
}

export const AttributedPaymentsModal: React.FC<AttributedPaymentsModalProps> = ({
	open,
	onClose,
	report,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<AttributedPaymentItemDto>[]>(
		() => [
			{
				key: "date",
				header: "Дата оплаты",
				render: (row) => (
					<span className="text-xs text-[var(--ink-muted)] whitespace-nowrap">
						{formatDateTimeRu(row.attributedAt)}
					</span>
				),
			},
			{
				key: "channel",
				header: "Источник автопилота",
				render: (row) => (
					<span className="text-sm font-medium text-[var(--ink)]">
						{formatAttributionChannelRu(row.sourceChannel)}
					</span>
				),
			},
			{
				key: "gross",
				header: "Начислено",
				align: "right",
				render: (row) => <DenteMoney kopecks={row.grossAmountKopecks} size="sm" />,
			},
			{
				key: "refunded",
				header: "Возврат",
				align: "right",
				render: (row) =>
					row.refundedKopecks > 0 ? (
						<DenteMoney kopecks={row.refundedKopecks} size="sm" emphasize="debt" />
					) : (
						<span className="text-xs text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "net",
				header: "Чистая касса",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.netKopecks}
						size="sm"
						emphasize={row.netKopecks > 0 ? "positive" : "default"}
					/>
				),
			},
		],
		[],
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={onClose}
			title="Реестр оплаченных чеков автопилота"
			subtitle="Каждый платёж привязан к конкретному визиту без двойного учёта"
			size="lg"
			testId="attributed-payments-modal"
		>
			<div className="space-y-4">
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<div className="text-xs text-[var(--ink-muted)]">Оплачено всего</div>
						<DenteMoney
							kopecks={report.summary.totalGrossKopecks}
							size="md"
							align="left"
							className="mt-1 block"
						/>
					</div>
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<div className="text-xs text-[var(--ink-muted)]">Возвраты</div>
						<DenteMoney
							kopecks={report.summary.totalRefundedKopecks}
							size="md"
							align="left"
							emphasize={report.summary.totalRefundedKopecks > 0 ? "debt" : "muted"}
							className="mt-1 block"
						/>
					</div>
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
						<div className="text-xs text-[var(--ink-muted)]">Чистый итог в кассе</div>
						<DenteMoney
							kopecks={report.summary.netAttributedKopecks}
							size="md"
							align="left"
							emphasize={report.summary.netAttributedKopecks > 0 ? "positive" : "default"}
							className="mt-1 block"
						/>
					</div>
				</div>

				{report.summary.channels.length > 0 && (
					<div className="flex flex-wrap items-center gap-2">
						{report.summary.channels.map((ch) => (
							<DenteBadge key={ch.channel} tone="info">
								<span>{formatAttributionChannelRu(ch.channel)}:</span>
								<span>{ch.count} ·</span>
								<DenteMoney kopecks={ch.netKopecks} size="xs" align="left" />
							</DenteBadge>
						))}
					</div>
				)}

				<DenteVirtualTable<AttributedPaymentItemDto>
					rows={report.items}
					columns={columns}
					getRowKey={(row) => row.id}
					rowHeightPx={48}
					containerHeightPx={340}
					ariaLabel="Реестр подтверждённых оплат автопилота"
					emptyState={
						<DenteEmptyState
							compact
							icon={<Receipt className="w-8 h-8" />}
							title="Оплаченных чеков за период пока нет"
							description="Как только пациент после касания автопилота оплатит визит в кассе, чек появится здесь автоматически."
						/>
					}
					renderMobileCard={(row) => (
						<div className="space-y-1.5">
							<div className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold text-[var(--ink)]">
									{formatAttributionChannelRu(row.sourceChannel)}
								</span>
								<DenteMoney
									kopecks={row.netKopecks}
									size="sm"
									emphasize={row.netKopecks > 0 ? "positive" : "default"}
								/>
							</div>
							<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
								<span>{formatDateTimeRu(row.attributedAt)}</span>
								{row.refundedKopecks > 0 ? (
									<span>
										Возврат: <DenteMoney kopecks={row.refundedKopecks} size="xs" emphasize="debt" />
									</span>
								) : null}
							</div>
						</div>
					)}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};
