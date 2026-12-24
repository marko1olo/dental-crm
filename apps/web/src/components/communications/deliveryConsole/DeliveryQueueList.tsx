import React from "react";
import { Send } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { DenteEmptyState, DenteSegmented, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { formatMoment } from "../deliveryReportNotice.js";
import { channelLabels } from "./constants";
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
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const rows = outbox ?? [];
	const columns: readonly DenteVirtualColumn<OutboxItem>[] = [
		{
			key: "createdAt",
			header: "Создано",
			render: (item) => <span className="font-mono text-xs text-[var(--muted)]">{formatMoment(item.createdAt, clinicTimezone)}</span>,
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
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="ops-section-title m-0">Журнал отправки</h3>
				<DenteSegmented
					size="sm"
					ariaLabel="Фильтр по состоянию"
					value={statusFilter}
					onChange={setStatusFilter}
					className="max-w-full overflow-x-auto"
					options={[
						{ value: "", label: "Все" },
						{ value: "queued", label: summary?.queued ? `В очереди (${summary.queued})` : "В очереди" },
						{ value: "sent", label: summary?.sent ? `Отправлено (${summary.sent})` : "Отправлено" },
						{ value: "delivered", label: summary?.delivered ? `Доставлено (${summary.delivered})` : "Доставлено" },
						{ value: "failed", label: summary?.failed ? `Сбои (${summary.failed})` : "Сбои" },
					]}
				/>
			</div>

			{rows.length === 0 ? (
				<DenteEmptyState
					icon={<Send className="w-10 h-10 stroke-1" />}
					title={statusFilter ? "Сообщений с таким статусом нет" : "Отправленных сообщений пока нет"}
					description={
						statusFilter
							? "Выберите другой статус выше или нажмите «Все», чтобы увидеть весь журнал."
							: "Подтверждения записей, напоминания и статусы доставки появятся здесь после первой отправки."
					}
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
								<span className="font-mono text-[var(--muted)]">{channelLabels[item.channel] ?? item.channel} · {formatMoment(item.createdAt, clinicTimezone)}</span>
								<DeliveryQueueRow item={item} busy={busy} outboxAction={outboxAction} />
							</div>
						</div>
					)}
				/>
			)}
		</>
	);
}
