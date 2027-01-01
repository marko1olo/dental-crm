/**
 * OfflineMutationQueueViewer.tsx — DENTE CRM Unified Outbox Queue Viewer
 *
 * Единая панель просмотра очереди локальных изменений (`dente_clinic_outbox_v1`):
 * - Человекочитаемое отображение пациента, услуги, даты/времени и суммы через `DenteMoney`
 * - Ноль сырых UUID-кодов и ноль `JSON.stringify` дампов
 * - Действия в строках списка строго `Secondary` / `Ghost` («Повторить», «Удалить», «Сверить»)
 * - Построено строго на примитивах `components/ui/`
 */

import React, { useCallback, useState } from "react";
import { CheckCircle2, Download, Layers, RefreshCw, Trash2, GitCompare } from "lucide-react";
import type { CrdtOutboxQueueItem } from "@dental/shared";
import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { useOfflineSync } from "../../hooks/useOfflineSync";
import { useAppStore } from "../../store/appStore";
import { useOfflineStore } from "../../store/offlineStore";
import { resetOfflineMutationForRetry, type OfflineMutation } from "../../services/offline";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	type DenteBadgeTone,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
} from "../ui";

export interface OfflineMutationQueueViewerProps {
	readonly className?: string | undefined;
	readonly maxHeight?: string | undefined;
	readonly hideHeader?: boolean | undefined;
	readonly items?: readonly OfflineMutation[] | undefined;
	/** @deprecated Единый Outbox v5 читает данные из `dente_clinic_outbox_v1`; проп оставлен для обратной совместимости вызовов */
	readonly crdtItems?: readonly CrdtOutboxQueueItem[] | undefined;
	readonly headerActionVariant?: "primary" | "secondary" | undefined;
	readonly onSyncAll?: (() => Promise<void>) | undefined;
	readonly onRetryMutation?: ((mutation: OfflineMutation) => Promise<void>) | undefined;
	readonly onDeleteMutation?: ((mutation: OfflineMutation) => Promise<void>) | undefined;
	readonly onDownloadMutationCopy?: ((mutation: OfflineMutation) => void) | undefined;
	readonly onResolveConflict?: ((mutation: OfflineMutation) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly emptyTitle?: string | undefined;
	readonly emptyDescription?: string | undefined;
}

interface HumanReadableMutationSummary {
	readonly title: string;
	readonly patientName: string | null;
	readonly serviceOrDetail: string | null;
	readonly amountKopecks: number | bigint | null;
	readonly teethLabel: string | null;
	readonly formattedTime: string;
	readonly statusLabel: string;
	readonly statusTone: DenteBadgeTone;
	readonly isConflict: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringField(
	record: Record<string, unknown> | null,
	keys: readonly string[],
): string | null {
	if (!record) return null;
	for (const key of keys) {
		const raw = record[key];
		if (typeof raw === "string" && raw.trim().length > 0) {
			return raw.trim();
		}
	}
	return null;
}

function readKopecksField(
	record: Record<string, unknown> | null,
): number | bigint | null {
	if (!record) return null;
	const keys = [
		"totalKopecks",
		"amountKopecks",
		"priceKopecks",
		"paidKopecks",
		"balanceKopecks",
	];
	for (const key of keys) {
		const val = record[key];
		if (typeof val === "bigint") return val;
		if (typeof val === "number" && Number.isFinite(val)) return val;
	}
	return null;
}

function readTeethLabel(record: Record<string, unknown> | null): string | null {
	if (!record) return null;
	const singleTooth = record.toothNumber ?? record.tooth;
	if (typeof singleTooth === "number" && Number.isFinite(singleTooth)) {
		return `Зуб ${singleTooth}`;
	}
	const list = record.toothNumbers ?? record.teeth ?? record.targetTeeth;
	if (Array.isArray(list) && list.length > 0) {
		const normalized = list
			.map((item) => {
				if (typeof item === "number" || typeof item === "string") return String(item);
				if (isPlainRecord(item) && typeof item.toothNumber === "number") {
					return String(item.toothNumber);
				}
				return null;
			})
			.filter((val): val is string => Boolean(val));
		if (normalized.length > 0) {
			return normalized.length === 1
				? `Зуб ${normalized[0]}`
				: `Зубы: ${normalized.slice(0, 4).join(", ")}${normalized.length > 4 ? " и др." : ""}`;
		}
	}
	return null;
}

function formatRuDateShort(raw: string | null): string | null {
	if (!raw) return null;
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
	if (isoMatch) {
		return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
	}
	return raw;
}

function formatEntityTypeRu(type: string): string {
	switch (type) {
		case "appointment":
		case "APPOINTMENT_BOOKING_DRAFT":
			return "Запись на приём";
		case "odontogram":
		case "odontogram_state":
		case "ODONTOGRAM_STATUS":
			return "Зубная формула";
		case "visit_diary":
		case "RECORD_DIARY_DRAFT":
		case "DIARY_043_DRAFT":
			return "Дневник приёма";
		case "visit":
		case "DOCUMENT_DRAFT":
		case "IMAGING_STUDY_DRAFT":
			return "Приём и карта";
		case "patient":
		case "patient_card_043":
		case "PATIENT_DRAFT":
			return "Карточка пациента";
		case "patient_administrative_profile":
			return "Анкета пациента";
		case "payment":
		case "CASH_RECEIPT_DRAFT":
			return "Оплата и чек";
		case "patient_invoice":
			return "Счёт на оплату";
		case "treatment_plan":
		case "treatment_item":
		case "TREATMENT_PLAN_DRAFT":
			return "План лечения";
		case "clinical_task":
		case "PRESCRIPTION_107_DRAFT":
			return "Назначение врача";
		default:
			return "Клиническая запись";
	}
}

const RAW_UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const RAW_HTTP_PREFIX_RE = /\bHTTP\s+\d{3}\s*:?\s*/gi;

export function formatMutationReasonRu(rawError?: string | null): string {
	if (!rawError || !rawError.trim()) {
		return "Операция ожидает повторной отправки на сервер.";
	}
	const trimmed = rawError.trim();
	const lower = trimmed.toLowerCase();

	if (lower.includes("clinicnamerequired") || lower.includes("наименование клиники")) {
		return "В настройках не указано название клиники. Заполните его и нажмите «Повторить».";
	}
	if (lower.includes("документ уже выдан") || lower.includes("already applied") || lower.includes("already issued")) {
		return "Документ уже сохранён на сервере. Сверьте его в карте или удалите повтор.";
	}
	if (lower.includes("409") || lower.includes("конфликт") || lower.includes("conflict")) {
		return "Запись изменилась на другом рабочем месте. Нажмите «Сверить», чтобы выбрать нужную версию.";
	}
	if (lower.includes("allowed replay endpoint")) {
		return "Не найден адрес для отправки черновика документа. Удалите запись и повторите действие из карты.";
	}
	if (lower.includes("temp_id_dependency_cycle") || lower.includes("cyclic temp")) {
		return "Связанные черновики ссылаются друг на друга. Сверьте записи и удалите лишнюю.";
	}
	if (lower.includes("заблокировано из-за карантина")) {
		return "Операция ждёт, пока исправят или удалят связанную запись в карантине.";
	}
	if (lower.includes("максимальное число попыток")) {
		return "Не удалось отправить запись после нескольких попыток. Проверьте связь и нажмите «Повторить».";
	}
	if (/\b404\b/.test(lower)) {
		return "Связанная карточка или запись не найдена на сервере. Проверьте данные или удалите операцию.";
	}
	if (/\b(400|422)\b/.test(lower)) {
		return "Сервер не принял поля записи. Проверьте данные в карте и нажмите «Повторить».";
	}
	if (/\b(401|403)\b/.test(lower)) {
		return "Не хватает прав или закончилась сессия. Войдите снова и нажмите «Повторить».";
	}

	const sanitized = trimmed
		.replace(RAW_HTTP_PREFIX_RE, "")
		.replace(RAW_UUID_RE, "")
		.replace(/\bDLQ\b/gi, "")
		.replace(/\s{2,}/g, " ")
		.replace(/^[:\-—\s]+|[:\-—\s]+$/g, "");

	return sanitized || "Сервер пока не принял запись. Проверьте данные и нажмите «Повторить».";
}

export function formatStatusBadge(
	mut: OfflineMutation,
): { readonly label: string; readonly tone: DenteBadgeTone; readonly isConflict: boolean } {
	const errText = mut.lastError?.toLowerCase() ?? "";
	const isConflict =
		errText.includes("409") ||
		errText.includes("конфликт") ||
		errText.includes("conflict");
	if (isConflict) {
		return { label: "Нужна сверка", tone: "warning", isConflict: true };
	}
	switch (mut.status) {
		case "syncing":
			return { label: "Отправляется", tone: "info", isConflict: false };
		case "quarantined":
			return { label: "Не удалось отправить автоматически", tone: "danger", isConflict: false };
		case "failed":
			return { label: "Требует повтора", tone: "danger", isConflict: false };
		case "synced":
			return { label: "Синхронизировано", tone: "success", isConflict: false };
		case "pending":
		default:
			return { label: "Ожидает отправки", tone: "warning", isConflict: false };
	}
}

export function extractHumanReadableMutationSummary(
	mut: OfflineMutation,
	clinicTimezone?: string | null,
): HumanReadableMutationSummary {
	const root = isPlainRecord(mut.payload) ? mut.payload : null;
	const body = root && isPlainRecord(root.body) ? root.body : root;
	const doctorSummary =
		root && isPlainRecord(root.summaryForDoctor) ? root.summaryForDoctor : null;
	const diaryData =
		body && isPlainRecord(body.diaryData) ? body.diaryData : null;
	const serviceItem =
		body && isPlainRecord(body.serviceItem) ? body.serviceItem : null;
	const patientObj =
		body && isPlainRecord(body.patient) ? body.patient : null;

	const summaryTitle = readStringField(doctorSummary, ["title"]);
	const serviceTitle =
		readStringField(serviceItem, ["name", "title"]) ??
		readStringField(body, ["serviceTitle", "serviceName", "procedureName", "title"]);
	const title = summaryTitle ?? serviceTitle ?? formatEntityTypeRu(mut.entityType);

	const fullNameFromParts = body
		? [body.lastName, body.firstName, body.middleName]
				.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
				.join(" ")
				.trim()
		: "";

	const patientName =
		readStringField(doctorSummary, ["patientName"]) ??
		readStringField(body, ["patientName", "patientFullName", "fullName"]) ??
		readStringField(patientObj, ["fullName", "name"]) ??
		(fullNameFromParts.length > 0 ? fullNameFromParts : null);

	const dateStr = formatRuDateShort(readStringField(body, ["date", "visitDate"]));
	const startTime = readStringField(body, ["startTime"]);
	const dateTimeDetail =
		dateStr && startTime ? `${dateStr} · ${startTime}` : dateStr ?? startTime;

	const clinicalDetail =
		readStringField(diaryData, ["diagnosis", "complaints", "treatment"]) ??
		readStringField(body, ["diagnosis", "complaints", "notes", "comment", "condition"]);

	const serviceOrDetail =
		(summaryTitle && serviceTitle && summaryTitle !== serviceTitle ? serviceTitle : null) ??
		dateTimeDetail ??
		clinicalDetail;

	const amountKopecks =
		readKopecksField(body) ?? readKopecksField(serviceItem) ?? readKopecksField(root);

	const teethLabel = readTeethLabel(body) ?? readTeethLabel(diaryData);

	const parsedTime = new Date(mut.timestamp || mut.timestampMs);
	const formattedTime = Number.isNaN(parsedTime.getTime())
		? "Недавно"
		: formatInClinicTz(
				parsedTime.getTime(),
				resolveClinicTimeZone(clinicTimezone),
				"DD.MM.YYYY HH:mm",
			).replace(/^(\d{2}\.\d{2})\.\d{4}\s+/, "$1 ");

	const { label, tone, isConflict } = formatStatusBadge(mut);

	return {
		title,
		patientName,
		serviceOrDetail,
		amountKopecks,
		teethLabel,
		formattedTime,
		statusLabel: label,
		statusTone: tone,
		isConflict,
	};
}

export function resolveRetryMutationToast(res: {
	readonly synced: boolean;
	readonly error?: string | undefined;
}): { readonly text: string; readonly type: "success" | "warning" } {
	if (res.synced) {
		return { text: "Запись отправлена на сервер", type: "success" };
	}
	return {
		text: res.error ?? "Сервер пока не принял запись — она осталась в очереди. Нажмите «Повторить».",
		type: "warning",
	};
}

export const OfflineMutationQueueViewer: React.FC<OfflineMutationQueueViewerProps> = ({
	className = "",
	maxHeight = "380px",
	hideHeader = false,
	items,
	headerActionVariant = "primary",
	onSyncAll,
	onRetryMutation,
	onDeleteMutation,
	onDownloadMutationCopy,
	onResolveConflict,
	clinicTimezone,
	emptyTitle = "Очередь пуста",
	emptyDescription = "Все записи приёма, формулы и оплаты синхронизированы с сервером.",
}) => {
	const storeClinicTimezone = useAppStore(
		(state) => state.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const effectiveTimezone = clinicTimezone ?? storeClinicTimezone;
	const {
		pendingMutations: storePendingMutations,
		isSyncing,
		isOnline,
		isLan,
		syncNow,
		refresh,
	} = useOfflineSync({ autoSyncOnReconnect: false, autoRefreshIntervalMs: 0 });
	const pendingMutations = items ?? storePendingMutations;
	const removeMutation = useOfflineStore((state) => state.removeMutation);
	const retryMutation = useOfflineStore((state) => state.retryMutation);

	const [busyItemId, setBusyItemId] = useState<string | null>(null);

	const handleSyncAll = useCallback(async () => {
		if (isSyncing) return;
		if (!isOnline && !isLan) {
			showToast("Нет подключения к сети клиники", "warning");
			return;
		}
		if (pendingMutations.length === 0) {
			showToast("Все клинические данные уже синхронизированы", "info");
			return;
		}
		try {
			if (onSyncAll) {
				await onSyncAll();
				return;
			}
			const result = await syncNow();
			if (result.appliedCount > 0 || result.mergedCount > 0) {
				showToast(
					`Отправлено записей: ${result.appliedCount + result.mergedCount}`,
					"success",
				);
			} else if (result.failedCount > 0 || result.rejectedCount > 0) {
				showToast(
					`Не удалось отправить записей: ${result.failedCount + result.rejectedCount}`,
					"warning",
				);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка сети";
			showToast(`Сбой отправки очереди: ${msg}`, "error");
		}
	}, [isSyncing, isOnline, isLan, pendingMutations.length, onSyncAll, syncNow]);

	const handleRetryOne = useCallback(
		async (mut: OfflineMutation) => {
			if (busyItemId || isSyncing) return;
			if (!isOnline && !isLan && !onRetryMutation) {
				showToast("Нет подключения к сети клиники", "warning");
				return;
			}
			setBusyItemId(mut.mutationId);
			try {
				if (onRetryMutation) {
					await onRetryMutation(mut);
				} else {
					if (mut.status === "quarantined") {
						await resetOfflineMutationForRetry(mut.mutationId);
					}
					const res = await retryMutation(mut.mutationId);
					await refresh();
					const toast = resolveRetryMutationToast(res);
					showToast(toast.text, toast.type);
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : "Ошибка отправки";
				showToast(`Не удалось повторить отправку: ${msg}`, "error");
			} finally {
				setBusyItemId(null);
			}
		},
		[busyItemId, isSyncing, isOnline, isLan, onRetryMutation, retryMutation, refresh],
	);

	const handleDeleteOne = useCallback(
		async (mut: OfflineMutation) => {
			if (busyItemId) return;
			setBusyItemId(mut.mutationId);
			try {
				if (onDeleteMutation) {
					await onDeleteMutation(mut);
				} else {
					await removeMutation(mut.mutationId);
					await refresh();
				}
				showToast("Операция удалена из локальной очереди", "info");
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : "Ошибка удаления";
				showToast(`Не удалось удалить запись: ${msg}`, "error");
			} finally {
				setBusyItemId(null);
			}
		},
		[busyItemId, onDeleteMutation, removeMutation, refresh],
	);

	return (
		<div
			className={`flex flex-col rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden shadow-xs min-w-0 ${className}`}
			data-testid="offline-mutation-queue-viewer"
		>
			{/* Header bar */}
			{!hideHeader ? (
				<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)]">
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="p-2 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] shrink-0">
							<Layers className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						</div>
						<div className="min-w-0">
							<div className="text-sm font-semibold text-[var(--ink)]">
								Очередь отправки записей
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{pendingMutations.length === 0
									? "Все клинические данные синхронизированы"
									: `Ожидают передачи на сервер: ${pendingMutations.length}`}
							</div>
						</div>
					</div>

					<DenteButton
						variant={headerActionVariant}
						size="sm"
						loading={isSyncing}
						leftIcon={<RefreshCw />}
						onClick={() => {
							void handleSyncAll();
						}}
						data-testid="drain-outbox-button"
					>
						{isSyncing ? "Отправляем" : "Отправить сейчас"}
					</DenteButton>
				</div>
			) : null}

			{/* Queue Items List */}
			<div
				className="overflow-y-auto p-3 space-y-2.5 min-w-0"
				style={{ maxHeight }}
			>
				{pendingMutations.length === 0 ? (
					<DenteEmptyState
						icon={<CheckCircle2 className="w-10 h-10 text-[var(--ok-fg)]" strokeWidth={1.5} />}
						title={emptyTitle}
						description={emptyDescription}
					/>
				) : (
					pendingMutations.map((mut) => {
						const summary = extractHumanReadableMutationSummary(mut, effectiveTimezone);
						const isRowBusy = busyItemId === mut.mutationId;

						return (
							<DenteCard
								key={mut.mutationId}
								as="article"
								padding="sm"
								data-testid={`queue-item-${mut.mutationId}`}
							>
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
									<div className="min-w-0 flex-1 space-y-1">
										<div className="flex flex-wrap items-center gap-2 min-w-0">
											<span className="text-sm font-semibold text-[var(--ink)] break-words">
												{summary.title}
											</span>
											<DenteBadge tone={summary.statusTone} dot>
												{summary.statusLabel}
											</DenteBadge>
											{summary.amountKopecks !== null ? (
												<DenteMoney
													kopecks={summary.amountKopecks}
													size="sm"
													className="ml-auto sm:ml-0"
												/>
											) : null}
										</div>

										<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-muted)] min-w-0">
											{summary.patientName ? (
												<span className="font-medium text-[var(--ink-2)] break-words">
													Пациент: {summary.patientName}
												</span>
											) : null}
											{summary.teethLabel ? <span>{summary.teethLabel}</span> : null}
											{summary.serviceOrDetail ? (
												<span className="break-words">{summary.serviceOrDetail}</span>
											) : null}
											<span className="font-mono tabular-nums">{summary.formattedTime}</span>
											{mut.retryCount > 0 ? (
												<span className="font-mono tabular-nums">
													Попыток: {mut.retryCount}
												</span>
											) : null}
										</div>

										{mut.lastError ? (
											<div className="text-xs text-[var(--bad-fg)] break-words">
												{formatMutationReasonRu(mut.lastError)}
											</div>
										) : null}
									</div>

									<div className="flex flex-wrap items-center gap-2 shrink-0">
										{summary.isConflict && onResolveConflict ? (
											<DenteButton
												variant="secondary"
												size="md"
												leftIcon={<GitCompare />}
												onClick={() => onResolveConflict(mut)}
												data-testid={`queue-resolve-btn-${mut.mutationId}`}
											>
												Сверить
											</DenteButton>
										) : null}

										<DenteButton
											variant="secondary"
											size="md"
											loading={isRowBusy}
											leftIcon={<RefreshCw />}
											onClick={() => {
												void handleRetryOne(mut);
											}}
											data-testid={`queue-retry-btn-${mut.mutationId}`}
										>
											{mut.status === "quarantined" ? "Повторить отправку" : "Повторить"}
										</DenteButton>

										{onDownloadMutationCopy ? (
											<DenteButton
												variant="secondary"
												size="md"
												disabled={isRowBusy}
												leftIcon={<Download />}
												onClick={() => onDownloadMutationCopy(mut)}
												data-testid={`queue-download-btn-${mut.mutationId}`}
											>
												Скачать копию
											</DenteButton>
										) : null}

										<DenteButton
											variant="destructive-ghost"
											size="md"
											disabled={isRowBusy}
											leftIcon={<Trash2 />}
											onClick={() => {
												void handleDeleteOne(mut);
											}}
											data-testid={`queue-delete-btn-${mut.mutationId}`}
										>
											Удалить
										</DenteButton>
									</div>
								</div>
							</DenteCard>
						);
					})
				)}
			</div>
		</div>
	);
};

export default OfflineMutationQueueViewer;

