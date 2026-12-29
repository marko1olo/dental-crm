import { resolveValidIanaTimeZone } from "@dental/shared";
import { CalendarClock } from "lucide-react";
import React, { useMemo } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { minutesLabel } from "../../../utils/dateTimeUtils";
import {
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type { ClipboardItem } from "./clipboardTypes";

function formatCopiedAt(iso: string, timeZone: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		timeZone,
		day: "numeric",
		month: "long",
		hour: "2-digit",
		minute: "2-digit",
	});
}

interface ScheduleClipboardTableProps {
	items: ClipboardItem[];
	busyId: string | null;
	onPasteItem: (item: ClipboardItem) => void;
	onClearItem: (item: ClipboardItem) => void;
}

export const ScheduleClipboardTable: React.FC<ScheduleClipboardTableProps> = ({
	items,
	busyId,
	onPasteItem,
	onClearItem,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const clinicTimezone = resolveValidIanaTimeZone(
		appLogic?.dashboard?.clinicSettings?.profile?.timezone,
		"Europe/Moscow",
	);
	const columns = useMemo<readonly DenteVirtualColumn<ClipboardItem>[]>(
		() => [
			{
				key: "patient",
				header: "Пациент",
				render: (item) => (
					<span className="font-semibold text-[var(--ink)]" data-testid={`clipboard-item-${item.id}`}>
						{item.patientName}
					</span>
				),
			},
			{
				key: "doctor",
				header: "Врач",
				render: (item) => <span>{item.doctorName}</span>,
			},
			{
				key: "service",
				header: "Повод",
				render: (item) => <span>{item.serviceTitle}</span>,
			},
			{
				key: "duration",
				header: "Длительность",
				render: (item) => (
					<span className="tabular-nums">
						{Number.isFinite(item.durationMinutes) && item.durationMinutes > 0
							? minutesLabel(item.durationMinutes)
							: ""}
					</span>
				),
			},
			{
				key: "copiedAt",
				header: "Скопировано",
				render: (item) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{formatCopiedAt(item.copiedAt, clinicTimezone)}
					</span>
				),
			},
			{
				key: "actions",
				header: "Действия",
				render: (item) => {
					const isBusy = busyId === item.id;
					return (
						<div className="flex flex-wrap gap-1.5">
							<DenteButton
								variant="secondary"
								size="sm"
								loading={isBusy}
								clinicalAutonomy
								onClick={() => onPasteItem(item)}
								aria-label={`Вставить приём: ${item.patientName}`}
							>
								{isBusy ? "…" : "Вставить"}
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								loading={isBusy}
								clinicalAutonomy
								onClick={() => onClearItem(item)}
								aria-label={`Убрать из буфера: ${item.patientName}`}
							>
								Убрать
							</DenteButton>
						</div>
					);
				},
			},
		],
		[busyId, clinicTimezone, onClearItem, onPasteItem],
	);

	return (
		<DenteVirtualTable
			rows={items}
			columns={columns}
			getRowKey={(item) => item.id}
			rowHeightPx={56}
			containerHeightPx={360}
			ariaLabel="Скопированные приёмы для вставки"
			emptyState={
				<DenteEmptyState
					icon={<CalendarClock className="w-8 h-8" />}
					title="Буфер пуст"
				/>
			}
			renderMobileCard={(item) => {
				const isBusy = busyId === item.id;
				return (
					<div className="space-y-2" data-testid={`clipboard-item-${item.id}`}>
						<div className="flex items-start justify-between gap-2">
							<div className="font-semibold text-sm text-[var(--ink)]">{item.patientName}</div>
							<span className="text-xs text-[var(--ink-muted)] shrink-0">
								{Number.isFinite(item.durationMinutes) && item.durationMinutes > 0
									? minutesLabel(item.durationMinutes)
									: ""}
							</span>
						</div>
						<div className="text-xs text-[var(--ink-muted)] space-y-0.5">
							{item.doctorName.trim() ? <div>Врач: {item.doctorName}</div> : null}
							<div>Повод: {item.serviceTitle}</div>
							<div>Скопировано: {formatCopiedAt(item.copiedAt, clinicTimezone)}</div>
						</div>
						<div className="flex flex-wrap gap-2 pt-1.5 border-t border-[var(--line)]">
							<DenteButton
								variant="secondary"
								size="sm"
								loading={isBusy}
								clinicalAutonomy
								onClick={() => onPasteItem(item)}
								aria-label={`Вставить приём: ${item.patientName}`}
							>
								{isBusy ? "…" : "Вставить"}
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								loading={isBusy}
								clinicalAutonomy
								onClick={() => onClearItem(item)}
								aria-label={`Убрать из буфера: ${item.patientName}`}
							>
								Убрать
							</DenteButton>
						</div>
					</div>
				);
			}}
		/>
	);
};
