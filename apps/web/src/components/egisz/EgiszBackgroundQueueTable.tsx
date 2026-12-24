import React from "react";
import { AlertCircle, CheckCircle, Clock, Download, RefreshCw, Send } from "lucide-react";
import type { RemdDocumentRecord } from "./egiszJournalData";
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../ui";

export interface EgiszBackgroundQueueTableProps {
	readonly records: readonly RemdDocumentRecord[];
	readonly onRetryRecord?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onDownloadZip?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onRefresh?: (() => void) | undefined;
	readonly onBatchSendShift?: (() => void) | undefined;
}

type RemdQueueRecordView = RemdDocumentRecord & {
	readonly docTitle?: string | undefined;
	readonly semdDocCode?: string | undefined;
	readonly patientFullName?: string | undefined;
};

const getDocTitle = (r: RemdQueueRecordView): string =>
	r.docTitle || r.docTypeName || `СЭМД ${r.semdDocCode || r.docTypeCode || "105"}`;
const getPatientName = (r: RemdQueueRecordView): string =>
	r.patientFullName?.trim() || r.patient?.fullName?.trim() || "—";

export const EgiszBackgroundQueueTable: React.FC<EgiszBackgroundQueueTableProps> = ({
	records,
	onRetryRecord,
	onDownloadZip,
	onRefresh,
	onBatchSendShift,
}) => {
	const renderBadge = (status: string) => {
		if (status === "registered" || status === "accepted_by_egisz" || status === "sent") {
			return (
				<DenteBadge tone="success" icon={<CheckCircle className="w-3.5 h-3.5" strokeWidth={1.75} />}>
					Отправлен
				</DenteBadge>
			);
		}
		if (status === "error" || status === "rejected_by_egisz") {
			return (
				<DenteBadge tone="danger" icon={<AlertCircle className="w-3.5 h-3.5" strokeWidth={1.75} />}>
					Ошибка
				</DenteBadge>
			);
		}
		return (
			<DenteBadge tone="warning" icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}>
				В очереди
			</DenteBadge>
		);
	};

	const pendingCount = records.filter(
		(r) => r.status !== "registered" && r.status !== "accepted_by_egisz" && r.status !== "sent",
	).length;

	const renderRowActions = (r: RemdQueueRecordView) => {
		const canRetry = (r.status === "error" || r.status === "rejected_by_egisz" || r.status === "draft") && onRetryRecord;
		return (
			<div className="flex items-center justify-end gap-2">
				{canRetry ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onRetryRecord(r)}
						title="Повторить отправку"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Повторить
					</DenteButton>
				) : null}
				{onDownloadZip ? (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onDownloadZip(r)}
						title="Скачать архив документов"
						leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						ZIP
					</DenteButton>
				) : null}
			</div>
		);
	};

	const columns: readonly DenteVirtualColumn<RemdQueueRecordView>[] = [
		{
			key: "document",
			header: "Документ",
			render: (r) => <span className="font-semibold text-[var(--ink)]">{getDocTitle(r)}</span>,
		},
		{
			key: "patient",
			header: "Пациент",
			render: (r) => <span className="text-[var(--ink)]">{getPatientName(r)}</span>,
		},
		{
			key: "time",
			header: "Время",
			widthClass: "w-[96px]",
			render: (r) => (
				<span className="text-[var(--ink-muted)] font-mono tabular-nums">
					{r.createdAt ? new Date(r.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "—"}
				</span>
			),
		},
		{
			key: "status",
			header: "Статус",
			widthClass: "w-[140px]",
			render: (r) => renderBadge(r.status),
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			render: (r) => renderRowActions(r),
		},
	];

	return (
		<div className="egisz-queue-wrap space-y-4" data-testid="egisz-queue-table">
			<div className="egisz-queue-header-row flex flex-wrap items-center justify-between gap-3">
				<div>
					<h3 className="m-0 text-base font-semibold text-[var(--ink)]">Фоновый журнал пакетов ЕГИСЗ</h3>
					<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
						Асинхронная очередь отправки документов без блокировки приёма
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{onBatchSendShift ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onBatchSendShift}
							data-testid="batch-send-shift-btn"
							leftIcon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
						>
							Отправить пакет смены ({pendingCount})
						</DenteButton>
					) : null}
					{onRefresh ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onRefresh}
							aria-label="Обновить журнал"
							leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
						>
							Обновить
						</DenteButton>
					) : null}
				</div>
			</div>

			{records.length === 0 ? (
				<div className="egisz-empty-box" data-testid="egisz-queue-empty">
					<DenteEmptyState
						icon={<CheckCircle className="w-10 h-10 text-[var(--primary)]" strokeWidth={1.5} />}
						title="Фоновая очередь чиста"
						description="Все медицинские протоколы и справки успешно переданы в ЕГИСЗ."
					/>
				</div>
			) : (
				<DenteVirtualTable<RemdQueueRecordView>
					rows={[...records]}
					columns={columns}
					getRowKey={(r) => r.id}
					rowHeightPx={56}
					containerHeightPx={420}
					renderMobileCard={(r) => (
						<div className="space-y-3" data-testid={`queue-card-${r.id}`}>
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="text-sm font-semibold text-[var(--ink)] truncate">{getDocTitle(r)}</div>
									<div className="text-xs text-[var(--ink-muted)] mt-0.5 truncate">{getPatientName(r)}</div>
								</div>
								{renderBadge(r.status)}
							</div>
							{renderRowActions(r)}
						</div>
					)}
				/>
			)}
		</div>
	);
};