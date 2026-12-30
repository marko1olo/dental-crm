/**
 * apps/web/src/components/schedule/DayConfirmationsTable.tsx
 * Table view for day confirmations call sheet on DenteVirtualTable.
 */

import React, { useMemo } from "react";
import { sanitizeTelHref } from "@dental/shared";
import { CalendarCheck2, Check, PhoneCall, X } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import {
	type ConfirmationRow,
	type DayConfirmations,
	appointmentStatusLabels,
	formatTime,
	reminderPresentation,
} from "./dayConfirmationsTypes";

export interface DayConfirmationsTableProps {
	data: DayConfirmations;
	visibleRows: ConfirmationRow[];
	handled: Set<string>;
	statusUpdatingId: string | null;
	onStatusChange: (row: ConfirmationRow, newStatus: "confirmed" | "cancelled") => void;
	onToggleHandled: (row: ConfirmationRow) => void;
}

function mapReminderTone(tone: string): "success" | "warning" | "danger" | "neutral" | "info" {
	switch (tone) {
		case "ok":
			return "success";
		case "warn":
			return "warning";
		case "bad":
			return "danger";
		default:
			return "neutral";
	}
}

export const DayConfirmationsTable: React.FC<DayConfirmationsTableProps> = ({
	data,
	visibleRows,
	handled,
	statusUpdatingId,
	onStatusChange,
	onToggleHandled,
}) => {
	const renderRowActions = (row: ConfirmationRow, isHandled: boolean) => {
		const isUpdating = statusUpdatingId === row.appointmentId;
		return (
			<div className="flex items-center gap-1.5 flex-wrap">
				{row.status !== "confirmed" && row.status !== "completed" ? (
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isUpdating}
						clinicalAutonomy
						title="Подтвердить явку пациента на приём"
						aria-label={`Подтвердить приём ${row.patientName}`}
						data-testid={`btn-confirm-appt-${row.appointmentId}`}
						leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
						onClick={() => {
							if (!isUpdating) onStatusChange(row, "confirmed");
						}}
					>
						Подтверждён
					</DenteButton>
				) : null}
				{row.status !== "cancelled" ? (
					<DenteButton
						variant="destructive-ghost"
						size="sm"
						loading={isUpdating}
						clinicalAutonomy
						title="Отменить приём и сразу открыть лист ожидания для заполнения окна"
						aria-label={`Отменить приём ${row.patientName} и освободить слот`}
						data-testid={`btn-cancel-appt-${row.appointmentId}`}
						leftIcon={<X className="w-3.5 h-3.5" />}
						onClick={() => {
							if (!isUpdating) onStatusChange(row, "cancelled");
						}}
					>
						В лист ожидания
					</DenteButton>
				) : null}
				{row.needsCall ? (
					<DenteButton
						variant={isHandled ? "ghost" : "secondary"}
						size="sm"
						aria-pressed={isHandled}
						leftIcon={<PhoneCall className="w-3.5 h-3.5" />}
						onClick={() => onToggleHandled(row)}
					>
						{isHandled ? "Вернуть" : "Позвонил"}
					</DenteButton>
				) : (
					<span className="text-xs text-[var(--ink-muted)]">не требуется</span>
				)}
			</div>
		);
	};

	const columns = useMemo<readonly DenteVirtualColumn<ConfirmationRow>[]>(
		() => [
			{
				key: "time",
				header: "Время",
				render: (row) => (
					<span className="font-mono font-semibold tabular-nums">
						{formatTime(row.startsAt, data.timeZone)}
					</span>
				),
			},
			{
				key: "patient",
				header: "Пациент",
				render: (row) => <span className="font-semibold text-[var(--ink)]">{row.patientName}</span>,
			},
			{
				key: "phone",
				header: "Телефон",
				render: (row) => {
					const telHref = sanitizeTelHref(row.phone);
					return telHref ? (
						<a href={telHref}>{row.phone}</a>
					) : row.phone ? (
						<span>{row.phone}</span>
					) : (
						<DenteBadge tone="danger">телефона нет</DenteBadge>
					);
				},
			},
			{
				key: "doctor",
				header: "Врач",
				render: (row) => <span>{row.doctorName ?? "—"}</span>,
			},
			{
				key: "status",
				header: "Запись",
				render: (row) => (
					<div className="space-y-0.5">
						<DenteBadge tone={row.status === "confirmed" ? "success" : row.status === "cancelled" ? "danger" : "info"}>
							{appointmentStatusLabels[row.status] ?? row.status}
						</DenteBadge>
						{row.patientClickedAt ? (
							<div className="text-[11px] text-[var(--ink-muted)]">ответил сам</div>
						) : null}
					</div>
				),
			},
			{
				key: "reminder",
				header: "Напоминание",
				render: (row) => {
					const reminder = reminderPresentation[row?.reminder?.state] ?? {
						label: "неизвестно",
						tone: "muted",
					};
					return (
						<div className="space-y-0.5">
							<DenteBadge tone={mapReminderTone(reminder.tone)}>{reminder.label}</DenteBadge>
							{row.reminder.detail ? (
								<div className="text-[11px] text-[var(--ink-muted)]">{row.reminder.detail}</div>
							) : null}
						</div>
					);
				},
			},
			{
				key: "actions",
				header: "Обзвон",
				render: (row) => renderRowActions(row, handled.has(row.appointmentId)),
			},
		],
		[data.timeZone, handled, onStatusChange, onToggleHandled, statusUpdatingId],
	);

	return (
		<DenteVirtualTable
			rows={visibleRows}
			columns={columns}
			getRowKey={(row) => row.appointmentId}
			rowHeightPx={68}
			containerHeightPx={480}
			ariaLabel={`Приёмы на ${data.date}`}
			emptyState={
				<DenteEmptyState
					icon={<CalendarCheck2 className="w-8 h-8" />}
					title="Приёмов для обзвона нет"
				/>
			}
			renderMobileCard={(row) => {
				const isHandled = handled.has(row.appointmentId);
				const reminder = reminderPresentation[row?.reminder?.state] ?? {
					label: "неизвестно",
					tone: "muted",
				};
				const rowTelHref = sanitizeTelHref(row.phone);
				return (
					<div className={`space-y-2 ${isHandled ? "opacity-65" : ""}`}>
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0">
								<div className="font-semibold text-sm text-[var(--ink)] truncate">
									{formatTime(row.startsAt, data.timeZone)} · {row.patientName}
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{row.doctorName ?? "Врач не указан"} ·{" "}
									{rowTelHref ? (
										<a href={rowTelHref}>{row.phone}</a>
									) : row.phone ? (
										<span>{row.phone}</span>
									) : (
										"телефона нет"
									)}
								</div>
							</div>
							<DenteBadge tone={mapReminderTone(reminder.tone)}>{reminder.label}</DenteBadge>
						</div>
						<div className="pt-1.5 border-t border-[var(--line)]">
							{renderRowActions(row, isHandled)}
						</div>
					</div>
				);
			}}
		/>
	);
};
