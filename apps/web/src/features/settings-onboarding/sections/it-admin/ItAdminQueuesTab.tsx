import React, { useState } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { Activity, RefreshCw, RotateCw, Webhook } from "lucide-react";
import { useAppStore } from "../../../../store/appStore";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteSegmented,
} from "../../../../components/ui";
import { formatAlertDomainRu } from "../../../../components/notifications/patientReplyAlerts";
import {
	useOpsQueuesQuery,
	useOutboundWebhooksQuery,
	useRetryOpsQueueMutation,
	testOutboundWebhook,
	type OpsQueueDomain,
} from "./itAdminApi";
import { ItAdminSyncControlCard } from "./ItAdminSyncControlCard";

const DOMAIN_LABELS_RU: Readonly<Record<OpsQueueDomain, string>> = {
	background_jobs: "Фоновые задачи",
	fiscal: "Касса и чеки",
	egisz: "ЕГИСЗ",
	mdlp: "Маркировка",
	communications: "Рассылки",
};

function formatShortTime(
	iso: string,
	clinicTimeZone: string = DEFAULT_CLINIC_TIMEZONE,
): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return formatInClinicTz(d, resolveClinicTimeZone(clinicTimeZone), "DD.MM.YYYY HH:mm");
}

export const ItAdminQueuesTab: React.FC = () => {
	const clinicTimeZone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? DEFAULT_CLINIC_TIMEZONE,
	);
	const [domainFilter, setDomainFilter] = useState<"all" | OpsQueueDomain>("all");
	const [retryingId, setRetryingId] = useState<string | null>(null);
	const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);

	const queuesQuery = useOpsQueuesQuery(domainFilter);
	const webhooksQuery = useOutboundWebhooksQuery();
	const retryMutation = useRetryOpsQueueMutation();

	const handleRetry = async (domain: OpsQueueDomain, id: string) => {
		setRetryingId(id);
		try {
			await retryMutation.mutateAsync({ domain, id });
			showToast("Задача возвращена в очередь на повторную обработку", "success");
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Не удалось перезапустить задачу";
			showToast(msg, "error");
		} finally {
			setRetryingId(null);
		}
	};

	const handleTestWebhook = async (webhookId: string) => {
		setTestingWebhookId(webhookId);
		try {
			await testOutboundWebhook(webhookId);
			showToast("Тестовое событие отправлено на адрес вебхука", "success");
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Ошибка отправки тестового вебхука";
			showToast(msg, "error");
		} finally {
			setTestingWebhookId(null);
		}
	};

	const summaries = queuesQuery.data?.summaries ?? [];
	const items = queuesQuery.data?.items ?? [];
	const webhooks = webhooksQuery.data ?? [];
	const proactiveAlertEntries = Object.entries(
		queuesQuery.data?.proactiveAlertsByDomain ?? {},
	).filter(([, count]) => count > 0);

	return (
		<div className="space-y-4" data-testid="it-admin-queues-tab">
			<ItAdminSyncControlCard />

			<DenteCard
				title="Очереди задач и отложенных отправок"
				subtitle="Контроль фоновых процессов, чеков, госсистем и повторный запуск зависших задач."
				headerActions={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={queuesQuery.isFetching}
						onClick={() => void queuesQuery.refetch()}
						data-testid="btn-refresh-ops-queues"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Обновить
					</DenteButton>
				}
			>
				<div className="space-y-4">
					{queuesQuery.isError ? (
						<div
							className="p-4 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-3"
							role="alert"
						>
							<span className="text-sm text-[var(--bad-fg)]">
								{queuesQuery.error instanceof Error
									? queuesQuery.error.message
									: "Не удалось загрузить состояние очередей."}
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void queuesQuery.refetch()}
								data-testid="btn-retry-load-queues"
							>
								Повторить
							</DenteButton>
						</div>
					) : (
						<>
							<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
								{summaries.map((sum) => (
									<div
										key={sum.domain}
										className="rounded-xl bg-[var(--paper-soft)]/70 p-3 space-y-1.5"
									>
										<div className="text-xs font-semibold text-[var(--ink)]">
											{DOMAIN_LABELS_RU[sum.domain]}
										</div>
										<div className="flex items-center justify-between gap-2 text-xs">
											<span className="text-[var(--ink-muted)]">В очереди:</span>
											<DenteBadge tone="neutral">{sum.pendingCount}</DenteBadge>
										</div>
										<div className="flex items-center justify-between gap-2 text-xs">
											<span className="text-[var(--ink-muted)]">Ошибки:</span>
											<DenteBadge
												tone={sum.failedOrDlqCount > 0 ? "danger" : "success"}
											>
												{sum.failedOrDlqCount}
											</DenteBadge>
										</div>
									</div>
								))}
							</div>

							{proactiveAlertEntries.length > 0 && (
								<div
									className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3 space-y-2"
									data-testid="it-admin-proactive-alerts-summary"
								>
									<div className="text-xs font-semibold text-[var(--ink)]">
										Оперативные сигналы
									</div>
									<div className="flex flex-wrap gap-2">
										{proactiveAlertEntries.map(([domain, count]) => (
											<DenteBadge
												key={domain}
												tone={domain === "patient_reply_urgent_pain" ? "danger" : "warning"}
											>
												{formatAlertDomainRu(domain)}: {count}
											</DenteBadge>
										))}
									</div>
								</div>
							)}

							<div className="max-w-full dente-settings-subtabs-wrap">
								<DenteSegmented
									size="sm"
									ariaLabel="Фильтр очередей по домену"
									value={domainFilter}
									onChange={(val) => setDomainFilter(val)}
									options={[
										{ value: "all", label: "Все очереди", shortLabel: "Все", testId: "queue-filter-all" },
										{ value: "fiscal", label: "Касса", testId: "queue-filter-fiscal" },
										{ value: "egisz", label: "Данные ЕГИСЗ", testId: "queue-filter-egisz" },
										{ value: "mdlp", label: "Маркировка", testId: "queue-filter-mdlp" },
										{ value: "communications", label: "Рассылки", testId: "queue-filter-comms" },
										{ value: "background_jobs", label: "Фон", testId: "queue-filter-bg" },
									]}
								/>
							</div>

							{queuesQuery.isLoading ? (
								<div className="py-6 text-sm text-[var(--ink-muted)] text-center">
									Загрузка задач очередей...
								</div>
							) : items.length === 0 ? (
								<DenteEmptyState
									icon={<Activity className="w-10 h-10" />}
									title="Очередь пуста"
									description="Задач в обработке или с ошибками в выбранном разделе нет."
								/>
							) : (
								<div className="space-y-2.5" data-testid="it-admin-queue-items-list">
									{items.map((item) => {
										const isFailed =
											item.status.includes("fail") ||
											item.status.includes("dead") ||
											item.status === "dlq" ||
											item.status === "rejected_by_remd" ||
											item.status === "hardware_offline";
										return (
											<div
												key={`${item.domain}-${item.id}`}
												className="rounded-xl bg-[var(--paper-soft)]/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
											>
												<div className="min-w-0 space-y-1">
													<div className="flex flex-wrap items-center gap-2">
														<span className="text-sm font-medium text-[var(--ink)]">
															{item.title}
														</span>
														<DenteBadge tone={isFailed ? "danger" : "warning"}>
															{item.status}
														</DenteBadge>
														<DenteBadge tone="neutral">
															{DOMAIN_LABELS_RU[item.domain]}
														</DenteBadge>
													</div>
													<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
														<span>Попыток: {item.attempts}</span>
														<span>• Создано: {formatShortTime(item.createdAt, clinicTimeZone)}</span>
														{item.lastError ? (
															<span className="text-[var(--bad-fg)] break-words">
																• {item.lastError}
															</span>
														) : null}
													</div>
												</div>

												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={retryingId === item.id}
													onClick={() => void handleRetry(item.domain, item.id)}
													data-testid={`btn-retry-queue-${item.id}`}
													leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" />}
												>
													Повторить
												</DenteButton>
											</div>
										);
									})}
								</div>
							)}
						</>
					)}
				</div>
			</DenteCard>

			<DenteCard
				title="Исходящие вебхуки"
				subtitle="Подписки внешних интеграций на события клиники с тестовой отправкой."
			>
				{webhooksQuery.isError ? (
					<div
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
					>
						<span className="text-xs text-[var(--bad-fg)]">
							{webhooksQuery.error instanceof Error
								? webhooksQuery.error.message
								: "Не удалось загрузить подписки вебхуков."}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void webhooksQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : webhooks.length === 0 ? (
					<DenteEmptyState
						icon={<Webhook className="w-10 h-10" />}
						title="Исходящие вебхуки не настроены"
						description="После подключения внешних систем здесь появятся адреса доставки событий."
					/>
				) : (
					<div className="space-y-2.5" data-testid="it-admin-webhooks-list">
						{webhooks.map((wh) => (
							<div
								key={wh.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
							>
								<div className="min-w-0 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-xs font-mono font-medium text-[var(--ink)] break-all">
											{wh.targetUrl}
										</span>
										<DenteBadge tone={wh.isActive ? "success" : "neutral"}>
											{wh.isActive ? "Активен" : "Отключён"}
										</DenteBadge>
									</div>
									{wh.description ? (
										<p className="m-0 text-xs text-[var(--ink-muted)]">
											{wh.description}
										</p>
									) : null}
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={testingWebhookId === wh.id}
									onClick={() => void handleTestWebhook(wh.id)}
									data-testid={`btn-test-webhook-${wh.id}`}
								>
									Проверить
								</DenteButton>
							</div>
						))}
					</div>
				)}
			</DenteCard>
		</div>
	);
};
