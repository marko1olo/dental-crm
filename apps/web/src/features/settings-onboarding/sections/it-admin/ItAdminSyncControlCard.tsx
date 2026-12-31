import React, { useEffect, useRef, useState } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	CheckCircle2,
	GitMerge,
	History,
	RefreshCw,
	RotateCw,
} from "lucide-react";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
} from "../../../../components/ui";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { resolveActiveOfflineOrgScope } from "../../../../lib/orgScope";
import { getPendingOfflineMutations } from "../../../../services/offline/sync/syncStorageBridge";
import { mapToSyncAction, mapToSyncEntityKind } from "../../../../services/offline/sync/syncConflictResolver";
import type { MutationEntityType } from "../../../../services/offline/types";
import { syncEngine } from "../../../../services/sync/syncEngine";
import {
	reconcileOfflineSyncBatch,
	useRecoverStaleSyncMutation,
	useReplaySyncJobMutation,
	useSyncAdminStatsQuery,
	useSyncDeadLetterQuery,
	useSyncEntityVectorsQuery,
	type SyncReconcileEntityKind,
	type SyncReconcileMutationInput,
} from "./syncAdminApi";

const ENTITY_KIND_LABELS_RU: Readonly<Record<string, string>> = {
	patient: "Карта пациента",
	visit: "Приём",
	visit_diary: "Дневник приёма",
	odontogram_state: "Зубная формула",
	treatment_plan: "План лечения",
	patient_invoice: "Счёт",
	payment: "Оплата",
	refund: "Возврат",
};

function formatSyncTimeRu(
	iso: string | null | undefined,
	clinicTimeZone: string = DEFAULT_CLINIC_TIMEZONE,
): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return formatInClinicTz(d, resolveClinicTimeZone(clinicTimeZone), "DD.MM.YYYY HH:mm");
}

function toReconcileEntityKind(rawEntityType: MutationEntityType): SyncReconcileEntityKind | null {
	if (rawEntityType === "treatment_plan") {
		return rawEntityType;
	}
	const mapped = mapToSyncEntityKind(rawEntityType);
	switch (mapped) {
		case "patient":
		case "visit":
		case "visit_diary":
		case "odontogram_state":
		case "patient_invoice":
		case "payment":
			return mapped;
		default:
			return null;
	}
}

export const ItAdminSyncControlCard: React.FC = () => {
	const clinicTimeZone = useEffectiveClinicTimezone();
	const [showVectorsAudit, setShowVectorsAudit] = useState(false);
	const [replayingJobId, setReplayingJobId] = useState<string | null>(null);
	const [isReconciling, setIsReconciling] = useState(false);
	const isMountedRef = useRef(true);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	const statsQuery = useSyncAdminStatsQuery();
	const deadLetterQuery = useSyncDeadLetterQuery();
	const vectorsQuery = useSyncEntityVectorsQuery(showVectorsAudit);
	const replayMutation = useReplaySyncJobMutation();
	const recoverStaleMutation = useRecoverStaleSyncMutation();

	const handleRefreshAll = async () => {
		const tasks: Promise<unknown>[] = [
			statsQuery.refetch(),
			deadLetterQuery.refetch(),
		];
		if (showVectorsAudit) {
			tasks.push(vectorsQuery.refetch());
		}
		await Promise.all(tasks);
	};

	const handleRecoverStale = async () => {
		if (recoverStaleMutation.isPending) return;
		try {
			const res = await recoverStaleMutation.mutateAsync(undefined);
			showToast(
				res.recovered > 0 || res.deadLettered > 0
					? `Возвращено в работу: ${res.recovered}, перенесено в ошибки: ${res.deadLettered}`
					: "Зависших задач синхронизации не обнаружено",
				"success",
			);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось вернуть зависшие задачи синхронизации";
			showToast(msg, "error");
		}
	};

	const handleReplayJob = async (jobId: string) => {
		if (replayingJobId !== null) return;
		setReplayingJobId(jobId);
		try {
			await replayMutation.mutateAsync(jobId);
			showToast("Запись возвращена в очередь синхронизации", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось перезапустить задачу синхронизации";
			showToast(msg, "error");
		} finally {
			if (isMountedRef.current) {
				setReplayingJobId(null);
			}
		}
	};

	const handleReconcileState = async () => {
		if (isReconciling) return;
		setIsReconciling(true);
		try {
			const pending = await getPendingOfflineMutations({
				organizationId: resolveActiveOfflineOrgScope(),
			});
			const batch: SyncReconcileMutationInput[] = [];
			for (const item of pending.slice(0, 200)) {
				const entityKind = toReconcileEntityKind(item.entityType);
				if (!entityKind) continue;
				batch.push({
					mutationId: item.mutationId,
					idempotencyKey: item.idempotencyKey ?? item.mutationId,
					entityKind,
					entityId: item.entityId,
					action: mapToSyncAction(item.action),
					payload: isPlainRecord(item.payload) ? item.payload : {},
					...(Array.isArray(item.dependsOnTempIds) && item.dependsOnTempIds.length > 0
						? { dependsOnTempIds: item.dependsOnTempIds }
						: {}),
				});
			}

			if (batch.length > 0) {
				const report = await reconcileOfflineSyncBatch(batch);
				const applied = report.appliedCount ?? 0;
				const merged = report.mergedCount ?? 0;
				showToast(
					`Сверка локальной очереди завершена: применено ${applied}, объединено ${merged}`,
					"success",
				);
			} else {
				await syncEngine.syncBidirectional();
				showToast("Сверка состояния выполнена — локальных неотправленных изменений нет", "success");
			}
			await handleRefreshAll();
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сверить состояние синхронизации";
			showToast(msg, "error");
		} finally {
			if (isMountedRef.current) {
				setIsReconciling(false);
			}
		}
	};

	const stats = statsQuery.data;
	const deadLetterJobs = deadLetterQuery.data?.deadLetterJobs ?? [];
	const rejectedCount = deadLetterQuery.data?.rejectedIdempotencyRecords.length ?? 0;
	const vectors = vectorsQuery.data?.vectors ?? [];
	const isBusyRefreshing =
		statsQuery.isFetching ||
		deadLetterQuery.isFetching ||
		(showVectorsAudit && vectorsQuery.isFetching);

	return (
		<DenteCard
			title="Очередь синхронизации"
			subtitle="Контроль обмена данными между кабинетами, разбор неотправленных записей и сверка версий."
			data-testid="it-admin-sync-control-card"
			headerActions={
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={recoverStaleMutation.isPending}
						onClick={() => void handleRecoverStale()}
						data-testid="btn-sync-recover-stale"
						className="min-h-[44px] sm:min-h-[32px]"
						leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Повторить зависшие
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isReconciling}
						onClick={() => void handleReconcileState()}
						data-testid="btn-sync-reconcile"
						className="min-h-[44px] sm:min-h-[32px]"
						leftIcon={<GitMerge className="w-3.5 h-3.5 shrink-0" />}
					>
						Сверить состояние
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={isBusyRefreshing}
						onClick={() => void handleRefreshAll()}
						data-testid="btn-sync-refresh-stats"
						className="min-h-[44px] sm:min-h-[32px]"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Обновить
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				{statsQuery.isError ? (
					<div
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
						data-testid="sync-stats-error"
					>
						<span className="text-xs text-[var(--bad-fg)]">
							{statsQuery.error instanceof Error
								? statsQuery.error.message
								: "Не удалось загрузить состояние очереди синхронизации."}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void handleRefreshAll()}
							data-testid="btn-retry-sync-stats"
						>
							Повторить
						</DenteButton>
					</div>
				) : (
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
						<div className="rounded-xl bg-[var(--paper-soft)]/70 p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">В очереди</div>
							<div className="text-base font-semibold font-mono tabular-nums text-[var(--ink)]">
								{(stats?.persistentJobs.pending ?? 0) + (stats?.memoryBuffer.pendingCount ?? 0)}
							</div>
						</div>
						<div className="rounded-xl bg-[var(--paper-soft)]/70 p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">В обработке</div>
							<div className="text-base font-semibold font-mono tabular-nums text-[var(--ink)]">
								{(stats?.persistentJobs.processing ?? 0) + (stats?.memoryBuffer.processingCount ?? 0)}
							</div>
						</div>
						<div className="rounded-xl bg-[var(--paper-soft)]/70 p-3 space-y-1 min-w-0">
							<div className="text-xs text-[var(--ink-muted)]">Неотправленные записи</div>
							<div className="flex flex-wrap items-center gap-2 min-w-0">
								<span className="text-base font-semibold font-mono tabular-nums text-[var(--ink)]">
									{(stats?.persistentJobs.deadLetter ?? 0) + (stats?.persistentJobs.failed ?? 0)}
								</span>
								{(stats?.persistentJobs.deadLetter ?? 0) + (stats?.persistentJobs.failed ?? 0) > 0 ? (
									<DenteBadge tone="danger" className="w-fit max-w-full px-2.5">
										Требуют разбора
									</DenteBadge>
								) : null}
							</div>
						</div>
						<div className="rounded-xl bg-[var(--paper-soft)]/70 p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Активные версии записей</div>
							<div className="text-base font-semibold font-mono tabular-nums text-[var(--ink)]">
								{stats?.activeEntityVectorsCount ?? 0}
							</div>
						</div>
					</div>
				)}

				<div className="space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Неотправленные записи ({deadLetterJobs.length}
							{rejectedCount > 0 ? `, отклонено: ${rejectedCount}` : ""})
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowVectorsAudit((prev) => !prev)}
							data-testid="btn-toggle-sync-vectors"
							className="min-h-[44px] sm:min-h-[32px]"
							leftIcon={<History className="w-3.5 h-3.5 shrink-0" />}
						>
							{showVectorsAudit ? "Скрыть журнал версий" : "Показать журнал версий"}
						</DenteButton>
					</div>

					{deadLetterQuery.isError ? (
						<div
							className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
							role="alert"
							data-testid="sync-dlq-error"
						>
							<span className="text-xs text-[var(--bad-fg)]">
								{deadLetterQuery.error instanceof Error
									? deadLetterQuery.error.message
									: "Не удалось загрузить неотправленные записи."}
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void deadLetterQuery.refetch()}
							>
								Повторить
							</DenteButton>
						</div>
					) : deadLetterJobs.length === 0 ? (
						<DenteEmptyState
							compact
							icon={<CheckCircle2 className="w-7 h-7" />}
							title="Неотправленных записей нет"
							description="Все изменения из кабинетов доставлены на сервер. Если запись остановится с ошибкой, она появится здесь для повторной отправки."
						/>
					) : (
						<div className="space-y-2" data-testid="sync-dead-letter-list">
							{deadLetterJobs.map((job) => (
								<div
									key={job.id}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-xs font-semibold text-[var(--ink)]">
												Пакет синхронизации
											</span>
											<DenteBadge tone="danger">Ошибка отправки</DenteBadge>
											<span className="text-xs text-[var(--ink-muted)]">
												Попыток: {job.attempts}
											</span>
											<span className="text-xs text-[var(--ink-muted)]">
												· {formatSyncTimeRu(job.updatedAt ?? job.createdAt, clinicTimeZone)}
											</span>
										</div>
										{job.lastError ? (
											<p className="m-0 text-xs text-[var(--bad-fg)] break-words">
												{job.lastError}
											</p>
										) : null}
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={replayingJobId === job.id}
										onClick={() => void handleReplayJob(job.id)}
										data-testid={`btn-replay-sync-job-${job.id}`}
										leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" />}
									>
										Перезапустить ошибочную
									</DenteButton>
								</div>
							))}
						</div>
					)}
				</div>

				{showVectorsAudit ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 space-y-2"
						data-testid="sync-vectors-audit-panel"
					>
						<div className="text-xs font-semibold text-[var(--ink)]">
							Последние версии синхронизированных записей ({vectors.length})
						</div>
						{vectorsQuery.isError ? (
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]">
								<span>
									{vectorsQuery.error instanceof Error
										? vectorsQuery.error.message
										: "Не удалось загрузить журнал версий."}
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void vectorsQuery.refetch()}
								>
									Повторить
								</DenteButton>
							</div>
						) : vectors.length === 0 ? (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Журнал версий пока пуст — записи появятся после первых изменений с рабочих станций.
							</p>
						) : (
							<div className="space-y-1.5">
								{vectors.map((vec) => (
									<div
										key={vec.id}
										className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 border-b border-[var(--line)] last:border-b-0"
									>
										<div className="flex items-center gap-2 min-w-0">
											<DenteBadge tone="neutral">
												{ENTITY_KIND_LABELS_RU[vec.entityKind] ?? vec.entityKind}
											</DenteBadge>
											<span className="font-mono text-[var(--ink-muted)] truncate">
												Версия {vec.currentVersion}
											</span>
										</div>
										<span className="text-[var(--ink-muted)] font-mono tabular-nums">
											{formatSyncTimeRu(vec.updatedAt, clinicTimeZone)}
										</span>
									</div>
								))}
							</div>
						)}
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
