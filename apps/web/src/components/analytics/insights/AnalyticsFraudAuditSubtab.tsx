/**
 * AnalyticsFraudAuditSubtab.tsx — Контроль финансовых расхождений и аномалий клиники.
 * Подключает:
 * - GET /api/analytics/fraud-audit/alerts
 * - POST /api/analytics/fraud-audit/scan
 * - PATCH /api/analytics/fraud-audit/alerts/:id/resolve
 * Доступ строго при `showFinancialTab === true`.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	AlertCircle,
	ArrowUpRight,
	CheckCircle2,
	Clock,
	FileText,
	RefreshCw,
	ShieldAlert,
	ShieldCheck,
	Sparkles,
	Stethoscope,
	User,
} from "lucide-react";
import { formatDateTimeRu, formatKopecksToRub } from "@dental/shared";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import {
	fetchFraudAuditAlertsApi,
	resolveFraudAuditAlertApi,
	runFraudAuditScanApi,
	type FraudAuditAlert,
} from "../../../services/analyticsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
	type DenteBadgeTone,
} from "../../ui";
import {
	buildFraudAlertCopilotPrompt,
	resolveFraudAlertNavigationAction,
} from "../fraudAuditAccess";
import { resolveClinicCalendarTimeZone } from "../periodMapping";

type AlertStatusFilter = "open" | "all";

const RULE_TITLES_RU: Readonly<Record<string, string>> = {
	ghost_visit_with_clinical_trace: "Отменённый приём со следами в медкарте",
	completed_visit_zero_billing: "Завершённый визит без выставленного счёта",
	cash_refund_spike: "Всплеск наличных возвратов за 7 дней",
	unattributed_implant_writeoff: "Списание импланта без привязки к счёту",
	off_hours_financial_mutation: "Оплата или возврат в нерабочие часы",
	ledger_drift_detected: "Расхождение итогов счёта и оплат",
	price_override_abuse: "Крупная скидка или занижение цены услуги",
	shift_cash_discrepancy: "Расхождение наличных при закрытии смены",
	acquiring_zreport_mismatch: "Расхождение терминала эквайринга и кассы",
};

const SEVERITY_META: Readonly<Record<string, { readonly label: string; readonly tone: DenteBadgeTone }>> = {
	critical: { label: "Критично", tone: "danger" },
	high: { label: "Высокий риск", tone: "warning" },
	medium: { label: "Внимание", tone: "info" },
};

const STATUS_LABELS_RU: Readonly<Record<string, string>> = {
	open: "Открыт",
	acknowledged: "В работе",
	resolved: "Решён",
	false_positive: "Ложный сигнал",
};

export interface AnalyticsFraudAuditSubtabProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly initialAlerts?: readonly FraudAuditAlert[] | undefined;
}

export const AnalyticsFraudAuditSubtab: React.FC<AnalyticsFraudAuditSubtabProps> = ({
	clinicTimezone,
	initialAlerts,
}) => {
	const [statusFilter, setStatusFilter] = useState<AlertStatusFilter>("open");
	const [loading, setLoading] = useState<boolean>(() => initialAlerts === undefined);
	const [scanning, setScanning] = useState<boolean>(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [alerts, setAlerts] = useState<FraudAuditAlert[]>(() =>
		initialAlerts ? [...initialAlerts] : [],
	);
	const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null);
	const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
	const resolvedTimezone = resolveClinicCalendarTimeZone(clinicTimezone);

	const loadAlerts = useCallback(
		async (signal?: AbortSignal) => {
			setLoading(true);
			setLoadError(null);
			try {
				const list = await fetchFraudAuditAlertsApi(
					{
						...(statusFilter === "open" ? { status: "open" as const } : {}),
						limit: 100,
					},
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				setAlerts(list);
			} catch (err: unknown) {
				if (signal?.aborted) return;
				clientLogger.warn("Не удалось загрузить журнал сигналов контроля", {
					module: "AnalyticsFraudAuditSubtab",
					error: err instanceof Error ? err.message : String(err),
				});
				setLoadError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить сигналы контроля — нет связи с сервером. Нажмите «Повторить».",
				);
			} finally {
				if (!signal?.aborted) setLoading(false);
			}
		},
		[statusFilter],
	);

	useEffect(() => {
		if (initialAlerts !== undefined) {
			setAlerts([...initialAlerts]);
			setLoading(false);
			return;
		}
		const controller = new AbortController();
		void loadAlerts(controller.signal);
		return () => controller.abort();
	}, [initialAlerts, loadAlerts]);

	const handleRunScan = useCallback(async () => {
		setScanning(true);
		try {
			const res = await runFraudAuditScanApi({ lookbackDays: 30 });
			showToast(
				`Проверка завершена (${res.scannedRules} правил): обнаружено ${res.alertsDetected}, новых ${res.alertsInserted}`,
				"success",
			);
			await loadAlerts();
		} catch (err: unknown) {
			clientLogger.warn("Ошибка запуска проверки финансовых аномалий", {
				module: "AnalyticsFraudAuditSubtab",
				error: err instanceof Error ? err.message : String(err),
			});
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Не удалось запустить проверку расхождений. Повторите попытку.",
				"error",
			);
		} finally {
			setScanning(false);
		}
	}, [loadAlerts]);

	const handleResolveAlert = useCallback(
		async (alertId: string, status: "resolved" | "false_positive") => {
			const rawNote = (resolutionNotes[alertId] ?? "").trim();
			const note =
				rawNote.length >= 2
					? rawNote
					: status === "resolved"
						? "Проверено руководителем, расхождение устранено"
						: "Проверено руководителем, операция подтверждена";

			setResolvingAlertId(alertId);
			try {
				await resolveFraudAuditAlertApi(alertId, {
					status,
					resolutionNote: note,
				});
				showToast(
					status === "resolved" ? "Сигнал отмечен как решённый" : "Сигнал закрыт как ложный",
					"success",
				);
				setResolutionNotes((prev) => {
					const next = { ...prev };
					delete next[alertId];
					return next;
				});
				await loadAlerts();
			} catch (err: unknown) {
				clientLogger.warn("Не удалось закрыть сигнал контроля", {
					module: "AnalyticsFraudAuditSubtab",
					alertId,
					error: err instanceof Error ? err.message : String(err),
				});
				showToast(
					err instanceof Error && err.message
						? err.message
						: "Не удалось обновить статус сигнала. Повторите попытку.",
					"error",
				);
			} finally {
				setResolvingAlertId(null);
			}
		},
		[loadAlerts, resolutionNotes],
	);

	return (
		<div className="space-y-4" data-testid="analytics-fraud-audit-subtab">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Контроль кассы, скидок и незавершённых счетов
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						Автоматическая сверка 9 правил по оплатам, возвратам, сменам и списаниям за 30 дней
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteSegmented
						ariaLabel="Фильтр сигналов контроля"
						size="sm"
						value={statusFilter}
						onChange={setStatusFilter}
						options={[
							{ value: "open", label: "Открытые" },
							{ value: "all", label: "Все сигналы" },
						]}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						loading={scanning}
						leftIcon={<ShieldAlert className="w-4 h-4" />}
						onClick={() => void handleRunScan()}
						data-testid="analytics-fraud-scan-btn"
					>
						Запустить проверку
					</DenteButton>
				</div>
			</div>

			{loadError && !loading && (
				<div
					className="p-3.5 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)] flex flex-wrap items-center justify-between gap-3 text-sm"
					role="alert"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{loadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						onClick={() => void loadAlerts()}
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{!loading && alerts.length === 0 ? (
				<DenteCard padding="md">
					<DenteEmptyState
						icon={<ShieldCheck className="w-10 h-10 text-[var(--success)]" />}
						title="Открытых расхождений нет"
						description="Новые сигналы появятся после проверки, если найдутся расхождения по кассе, возвратам или приёмам без счёта."
						actionLabel="Обновить список"
						onAction={() => void loadAlerts()}
						actionIcon={<RefreshCw className="w-4 h-4" />}
					/>
				</DenteCard>
			) : (
				<div className="space-y-3">
					{alerts.map((alert) => {
						const sev = SEVERITY_META[alert.severity] ?? {
							label: "Внимание",
							tone: "neutral" as const,
						};
						const isOpen = alert.status === "open" || alert.status === "acknowledged";
						const isBusy = resolvingAlertId === alert.id;
						const navAction = resolveFraudAlertNavigationAction(alert);
						const occurredTimestamp = alert.occurredAt ?? alert.detectedAt ?? null;
						const occurredLabel = occurredTimestamp
							? formatDateTimeRu(occurredTimestamp, resolvedTimezone)
							: null;
						return (
							<DenteCard
								key={alert.id}
								padding="md"
								className="space-y-3"
								data-testid={`fraud-alert-card-${alert.id}`}
							>
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div className="space-y-1.5 min-w-0 flex-1">
										<div className="flex flex-wrap items-center gap-2">
											<DenteBadge tone={sev.tone}>{sev.label}</DenteBadge>
											<DenteBadge tone={isOpen ? "warning" : "success"}>
												{STATUS_LABELS_RU[alert.status] ?? alert.status}
											</DenteBadge>
											<span className="text-sm font-semibold text-[var(--ink)]">
												{RULE_TITLES_RU[alert.ruleCode] ?? "Финансовое расхождение"}
											</span>
										</div>

										<div
											className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[var(--ink-muted)]"
											data-testid={`fraud-alert-context-${alert.id}`}
										>
											{alert.patientName && (
												<span className="inline-flex items-center gap-1 text-[var(--ink)] font-medium">
													<User className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
													<span>{alert.patientName}</span>
												</span>
											)}
											{alert.doctorName && (
												<span className="inline-flex items-center gap-1">
													<Stethoscope className="w-3.5 h-3.5 shrink-0" />
													<span>{alert.doctorName}</span>
												</span>
											)}
											{alert.entityTitle && (
												<span className="inline-flex items-center gap-1">
													<FileText className="w-3.5 h-3.5 shrink-0" />
													<span>{alert.entityTitle}</span>
												</span>
											)}
											{occurredLabel && occurredLabel !== "—" && (
												<span className="inline-flex items-center gap-1 font-mono tabular-nums">
													<Clock className="w-3.5 h-3.5 shrink-0" />
													<span>{occurredLabel}</span>
												</span>
											)}
										</div>

										{alert.resolutionNote && (
											<p className="text-xs text-[var(--ink-muted)] m-0">
												Итог разбора: {alert.resolutionNote}
											</p>
										)}
									</div>

									<div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 shrink-0 max-sm:w-full">
										<div className="flex items-center justify-between gap-2 sm:contents">
											<div className="text-right max-sm:text-left">
												<div className="text-[11px] text-[var(--ink-muted)]">Оценка риска</div>
												<div className="dente-money font-mono tabular-nums font-semibold text-sm text-[var(--ink)]">
													{formatKopecksToRub(alert.estimatedExposureKopecks)}
												</div>
											</div>
											{navAction && (
												<DenteButton
													variant="secondary"
													size="sm"
													clinicalAutonomy
													className="sm:order-3 max-sm:min-h-[44px]"
													rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
													onClick={() => navigateClinicHash(navAction.target)}
													data-testid={`fraud-alert-nav-btn-${alert.id}`}
												>
													{navAction.label}
												</DenteButton>
											)}
										</div>
										<DenteButton
											variant="ghost"
											size="sm"
											clinicalAutonomy
											className="sm:order-2 max-sm:w-full max-sm:min-h-[44px]"
											leftIcon={<Sparkles className="w-3.5 h-3.5" />}
											onClick={() => {
												const prompt = buildFraudAlertCopilotPrompt({
													alert,
													ruleTitle: RULE_TITLES_RU[alert.ruleCode] ?? "Финансовое расхождение",
													formattedExposure: formatKopecksToRub(alert.estimatedExposureKopecks),
													formattedOccurredAt: occurredLabel,
												});
												emitClinicEvent("copilot:open", {
													tab: "dialog",
													prompt,
													...(alert.patientId ? { patientId: alert.patientId } : {}),
													...(alert.patientName ? { patientName: alert.patientName } : {}),
												});
											}}
											data-testid={`fraud-alert-copilot-btn-${alert.id}`}
										>
											Разобрать с ассистентом
										</DenteButton>
									</div>
								</div>

								{isOpen && (
									<div className="pt-2 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-end gap-2">
										<div className="flex-1 min-w-0">
											<DenteInput
												label="Комментарий разбора"
												placeholder="Итог проверки по сигналу"
												value={resolutionNotes[alert.id] ?? ""}
												onChange={(e) =>
													setResolutionNotes((prev) => ({
														...prev,
														[alert.id]: e.target.value,
													}))
												}
											/>
										</div>
										<div className="flex items-center gap-2 shrink-0 max-sm:w-full">
											<DenteButton
												variant="secondary"
												size="sm"
												clinicalAutonomy
												loading={isBusy}
												className="max-sm:flex-1 max-sm:min-h-[44px]"
												leftIcon={<CheckCircle2 className="w-4 h-4" />}
												onClick={() => void handleResolveAlert(alert.id, "resolved")}
											>
												Решено
											</DenteButton>
											<DenteButton
												variant="ghost"
												size="sm"
												clinicalAutonomy
												loading={isBusy}
												className="max-sm:flex-1 max-sm:min-h-[44px]"
												onClick={() =>
													void handleResolveAlert(alert.id, "false_positive")
												}
											>
												Ложный сигнал
											</DenteButton>
										</div>
									</div>
								)}
							</DenteCard>
						);
					})}
				</div>
			)}
		</div>
	);
};
