import React, { useState } from "react";
import {
	CheckCircle2,
	Download,
	HardDrive,
	Monitor,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
} from "../../../../components/ui";
import {
	downloadSanitizedDiagnosticsBundle,
	triggerRestoreDrillNow,
	useItWorkstationsQuery,
	useRestoreDrillRunsQuery,
} from "./itAdminApi";
import { LanHealthWatchdogCard } from "./LanHealthWatchdogCard";
import type { LanHealthWatchdogReport } from "./lanHealthWatchdogEvaluator";

const LOW_SPEC_LABELS: Readonly<Record<string, string>> = {
	auto: "Автоматически",
	force_low_spec: "Облегчённый режим",
	force_full: "Полная графика",
};

const TIER_LABELS: Readonly<Record<string, string>> = {
	potato: "Базовый ПК (4 ГБ)",
	low: "Слабый ПК",
	balanced: "Стандартный ПК (8 ГБ)",
	standard: "Стандартный ПК (8 ГБ)",
	ultra: "Производительный ПК (16+ ГБ)",
	pro: "Производительный ПК (16+ ГБ)",
};

const NODE_ROLE_LABELS: Readonly<Record<string, string>> = {
	solo_local: "Один компьютер",
	server_host: "Главный сервер",
	client_workstation: "Рабочее место",
	warm_standby: "Резервный ПК",
	cloud_saas: "Облако клиники",
	branch_cache: "Облако и локальный резерв",
	kiosk: "Стойка регистрации",
	lounge_display: "Экран ожидания",
	second_monitor: "Второй монитор",
};

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
	electron_win: "Windows",
	electron_mac: "macOS",
	electron_linux: "Linux",
	web_desktop: "Браузер на ПК",
	android_apk: "Android",
	ios_web: "iPad / iPhone",
};

const DRILL_STATUS_LABELS: Readonly<Record<string, string>> = {
	passed: "Пройдена",
	completed: "Пройдена",
	failed: "Ошибка",
	running: "Выполняется",
	deferred: "Отложена",
};

function formatDateTimeRu(iso: string | null | undefined): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export interface ItAdminDiagnosticsTabProps {
	readonly renderRegistryList: () => React.ReactNode;
	readonly onOpenQueuesTab?: (() => void) | undefined;
	readonly initialWatchdogReport?: LanHealthWatchdogReport | null | undefined;
}

export const ItAdminDiagnosticsTab: React.FC<ItAdminDiagnosticsTabProps> = ({
	renderRegistryList,
	onOpenQueuesTab,
	initialWatchdogReport = null,
}) => {
	const [isDownloadingBundle, setIsDownloadingBundle] = useState(false);
	const [isRunningDrill, setIsRunningDrill] = useState(false);
	const [bundleError, setBundleError] = useState<string | null>(null);

	const workstationsQuery = useItWorkstationsQuery();
	const drillRunsQuery = useRestoreDrillRunsQuery();

	const handleDownloadBundle = async () => {
		setIsDownloadingBundle(true);
		setBundleError(null);
		try {
			await downloadSanitizedDiagnosticsBundle();
			showToast(
				"Пакет диагностики скачан (персональные данные и секреты очищены)",
				"success",
			);
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Не удалось скачать пакет диагностики";
			setBundleError(msg);
			showToast(msg, "error");
		} finally {
			setIsDownloadingBundle(false);
		}
	};

	const handleRunRestoreDrill = async () => {
		setIsRunningDrill(true);
		try {
			const res = await triggerRestoreDrillNow();
			await drillRunsQuery.refetch();
			showToast(
				res.message,
				res.deferred ? "warning" : "success",
			);
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить восстановление";
			showToast(msg, "error");
		} finally {
			setIsRunningDrill(false);
		}
	};

	const workstations = workstationsQuery.data ?? [];
	const drillRuns = drillRunsQuery.data ?? [];
	const latestDrill = drillRuns[0];

	return (
		<div className="space-y-4" data-testid="it-admin-diagnostics-tab">
			<LanHealthWatchdogCard
				initialReport={initialWatchdogReport}
				onNavigateTab={(tab) => {
					if (tab === "queues" && onOpenQueuesTab) {
						onOpenQueuesTab();
					}
				}}
			/>

			<DenteCard
				title="Диагностика для техподдержки"
				subtitle="Выгрузка состояния базы данных, очередей и ошибок без персональных данных пациентов и ключей."
			>
				<div className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="text-xs text-[var(--ink-muted)] max-w-xl">
							Архив содержит только обезличенные метрики здоровья сервера, сводку очередей и
							очищенные сообщения об ошибках.
						</div>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							loading={isDownloadingBundle}
							onClick={() => void handleDownloadBundle()}
							data-testid="btn-download-diagnostics-bundle"
							leftIcon={<Download className="w-4 h-4 shrink-0" />}
						>
							Скачать пакет диагностики
						</DenteButton>
					</div>

					{bundleError ? (
						<div
							className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
							role="alert"
						>
							<span className="text-xs text-[var(--bad-fg)]">{bundleError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleDownloadBundle()}
							>
								Повторить
							</DenteButton>
						</div>
					) : null}
				</div>
			</DenteCard>

			<DenteCard
				title="Проверка восстановления резервных копий"
				subtitle="Регулярная верификация целостности архивов базы данных во временной изолированной схеме."
				headerActions={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isRunningDrill}
						onClick={() => void handleRunRestoreDrill()}
						data-testid="btn-run-restore-drill"
						leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
					>
						Проверить сейчас
					</DenteButton>
				}
			>
				{drillRunsQuery.isError ? (
					<div
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
					>
						<span className="text-xs text-[var(--bad-fg)]">
							{drillRunsQuery.error instanceof Error
								? drillRunsQuery.error.message
								: "Не удалось загрузить статус проверок восстановления."}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void drillRunsQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : !latestDrill ? (
					<DenteEmptyState
						icon={<HardDrive className="w-10 h-10" />}
						title="Автоматических проверок ещё не было"
						description="Запустите тестовое восстановление из последнего архива, чтобы убедиться в готовности резервной копии."
					/>
				) : (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
						data-testid="restore-drill-latest-card"
					>
						<div className="space-y-1 min-w-0">
							<div className="flex flex-wrap items-center gap-2">
								<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span className="text-sm font-medium text-[var(--ink)]">
									Последняя проверка: {formatDateTimeRu(latestDrill.finishedAt ?? latestDrill.startedAt)}
								</span>
								<DenteBadge
									tone={
										latestDrill.status === "passed" || latestDrill.status === "completed"
											? "success"
											: latestDrill.status === "failed"
												? "danger"
												: "neutral"
									}
								>
									{DRILL_STATUS_LABELS[latestDrill.status] ?? latestDrill.status}
								</DenteBadge>
							</div>
							<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
								{latestDrill.verifiedTableCount !== null &&
								latestDrill.verifiedTableCount !== undefined ? (
									<span>
										Проверено таблиц: {latestDrill.verifiedTableCount}
										{latestDrill.totalTableCount ? `/${latestDrill.totalTableCount}` : ""}
									</span>
								) : null}
								{latestDrill.authTagVerified !== null &&
								latestDrill.authTagVerified !== undefined ? (
									<span>
										• Целостность подписи:{" "}
										{latestDrill.authTagVerified ? "подтверждена" : "не пройдена"}
									</span>
								) : null}
								{latestDrill.errorMessage ? (
									<span className="text-[var(--bad-fg)]">• {latestDrill.errorMessage}</span>
								) : null}
							</div>
						</div>
					</div>
				)}
			</DenteCard>

			<DenteCard
				title="Паспорта рабочих мест и режим производительности"
				subtitle="Компьютеры, планшеты и киоски клиники, зарегистрированные на сервере."
				headerActions={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={workstationsQuery.isFetching}
						onClick={() => void workstationsQuery.refetch()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Обновить
					</DenteButton>
				}
			>
				{workstationsQuery.isError ? (
					<div
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
					>
						<span className="text-xs text-[var(--bad-fg)]">
							{workstationsQuery.error instanceof Error
								? workstationsQuery.error.message
								: "Не удалось загрузить рабочие места."}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void workstationsQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : workstations.length === 0 ? (
					<DenteEmptyState
						icon={<Monitor className="w-10 h-10" />}
						title="Рабочие места ещё не зарегистрированы"
						description="Станции появятся автоматически после входа сотрудников с рабочих компьютеров."
					/>
				) : (
					<div className="space-y-2.5" data-testid="it-admin-workstations-list">
						{workstations.map((ws) => (
							<div
								key={ws.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
							>
								<div className="min-w-0 space-y-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-sm font-semibold text-[var(--ink)]">
											{ws.displayName}
										</span>
										<DenteBadge tone="neutral">
											{NODE_ROLE_LABELS[ws.nodeRole] ?? ws.nodeRole}
										</DenteBadge>
										<DenteBadge
											tone={ws.lowSpecOverride === "force_low_spec" ? "warning" : "accent"}
										>
											{LOW_SPEC_LABELS[ws.lowSpecOverride] ?? ws.lowSpecOverride}
										</DenteBadge>
									</div>
									<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
										<span>{TIER_LABELS[ws.hardwareTier] ?? ws.hardwareTier}</span>
										<span>• Система: {PLATFORM_LABELS[ws.platform] ?? ws.platform}</span>
										{ws.lanIp ? <span>• Сеть: {ws.lanIp}</span> : null}
										{ws.appVersion ? <span>• Версия: {ws.appVersion}</span> : null}
										<span>• В сети: {formatDateTimeRu(ws.lastSeenAt)}</span>
									</div>
								</div>
								<DenteBadge tone={ws.isActive ? "success" : "neutral"}>
									{ws.isActive ? "Активен" : "Отключён"}
								</DenteBadge>
							</div>
						))}
					</div>
				)}
			</DenteCard>

			{renderRegistryList()}
		</div>
	);
};
