import React from "react";
import { Send } from "lucide-react";
import { DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { formatMoment } from "../deliveryReportNotice.js";
import { channelLabels, statusLabels } from "./constants";
import { DeliveryQueueRow } from "./DeliveryQueueRow";
import { DeliveryStatusBadge } from "./DeliveryStatusBadge";
import type { OutboxItem } from "./types";

export interface DeliveryQueueListProps {
	outbox: OutboxItem[];
	summary: Record<string, number>;
	statusFilter: string;
	setStatusFilter: (filter: string) => void;
	busy: boolean;
	outboxAction: (outboxId: string, action: "cancel" | "retry") => Promise<void>;
}

export function DeliveryQueueList({
	outbox, summary, statusFilter, setStatusFilter, busy, outboxAction,
}: DeliveryQueueListProps) {
	const rows = outbox ?? [];
	const columns: readonly DenteVirtualColumn<OutboxItem>[] = [
		{
			key: "createdAt",
			header: "Создано",
			render: (item) => <span className="font-mono text-xs text-[var(--muted)]">{formatMoment(item.createdAt)}</span>,
		},
		{
			key: "channel",
			header: "Канал",
			render: (item) => <span>{channelLabels[item.channel] ?? item.channel}</span>,
		},
		{
			key: "recipient",
			header: "Получатель",
			render: (item) => <span className="font-medium text-[var(--ink)]">{item.recipientAddress}</span>,
		},
		{
			key: "body",
			header: "Текст",
			widthClass: "max-w-[260px]",
			render: (item) => (
				<span className="block truncate" title={item?.body ?? ""}>
					{(item?.body ?? "").length > 80 ? `${(item?.body ?? "").slice(0, 80)}…` : (item?.body ?? "")}
				</span>
			),
		},
		{
			key: "status",
			header: "Состояние",
			render: (item) => (
				<DeliveryStatusBadge
					status={item.status}
					lastErrorMessage={item.lastErrorMessage}
					attempts={item.attempts}
					maxAttempts={item.maxAttempts}
				/>
			),
		},
		{
			key: "actions",
			header: "Действие",
			align: "right",
			render: (item) => <DeliveryQueueRow item={item} busy={busy} outboxAction={outboxAction} />,
		},
	];

	return (
		<>
			<h3 className="ops-section-title">Журнал отправки</h3>
			<fieldset className="quick-chips-row p-0 m-0 border-0 flex flex-wrap gap-1.5">
				<legend className="sr-only">Фильтр по состоянию</legend>
				<DenteButton
					type="button"
					variant={statusFilter === "" ? "secondary" : "ghost"}
					size="sm"
					className={statusFilter === "" ? "!bg-[var(--teal-surface)] !text-[var(--primary-text,var(--accent-text))] !border-[var(--primary)]" : ""}
					aria-pressed={statusFilter === ""}
					onClick={() => setStatusFilter("")}
				>
					Все
				</DenteButton>
				{Object.entries(statusLabels).map(([code, label]) => (
					<DenteButton
						key={code}
						type="button"
						variant={statusFilter === code ? "secondary" : "ghost"}
						size="sm"
						className={statusFilter === code ? "!bg-[var(--teal-surface)] !text-[var(--primary-text,var(--accent-text))] !border-[var(--primary)]" : ""}
						aria-pressed={statusFilter === code}
						onClick={() => setStatusFilter(code)}
					>
						{label}
						{summary?.[code] ? ` · ${summary[code]}` : ""}
					</DenteButton>
				))}
			</fieldset>

			{rows.length === 0 ? (
				<DenteEmptyState
					icon={<Send className="w-10 h-10 stroke-1" />}
					title="Сообщений с такими условиями нет"
					description="Попробуйте выбрать другой статус фильтрации."
				/>
			) : (
				<DenteVirtualTable
					rows={rows}
					columns={columns}
					getRowKey={(item) => item.id}
					rowHeightPx={56}
					containerHeightPx={440}
					ariaLabel="Журнал отправки сообщений"
					renderMobileCard={(item) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 text-xs">
							<div className="flex items-start justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">{item.recipientAddress}</span>
								<DeliveryStatusBadge
									status={item.status}
									lastErrorMessage={item.lastErrorMessage}
									attempts={item.attempts}
									maxAttempts={item.maxAttempts}
								/>
							</div>
							<div className="text-[var(--muted)] line-clamp-2">{item?.body ?? ""}</div>
							<div className="flex items-center justify-between gap-2 pt-1">
								<span className="font-mono text-[var(--muted)]">{channelLabels[item.channel] ?? item.channel} · {formatMoment(item.createdAt)}</span>
								<DeliveryQueueRow item={item} busy={busy} outboxAction={outboxAction} />
							</div>
						</div>
					)}
				/>
			)}
		</>
	);
}
