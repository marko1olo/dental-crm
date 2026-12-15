import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	Activity,
	AlertTriangle,
	CheckCircle2,
	Cpu,
	Database,
	Download,
	HardDrive,
	Printer,
	RefreshCw,
	ShieldCheck,
	Trash2,
	Wrench,
} from "lucide-react";
import type { SelfHealAction, TriggerSelfHealResponse } from "@dental/shared";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteStatusBanner,
	type DenteBadgeTone,
} from "../../../../components/ui";
import { triggerWorkstationSelfHeal } from "../../../../hooks/useHardwareSettings";
import { getDesktopNativeApi } from "../../../../native/desktop/platformDetection";
import type { DesktopSelfHealOutcome } from "../../../../native/desktop/types";
import {
	canAccessWorkstationPassportInfra,
	extractCachedStaffRole,
	type WorkstationInfraVisibilityInput,
} from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import { getCachedActiveStaffUser } from "../../../../lib/offlineStorage";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { triggerBrowserBlobDownload } from "../../../../services/settingsApi";
import {
	clearFrictionEvents,
	exportScrubbedFrictionSnapshot,
	getFrictionSummary72h,
	recordKktComDisconnect,
	type FrictionSummary72h,
} from "../../../../services/telemetry/zeroPhiFrictionTracker";
import { useSettingsStore } from "../../../../store/settingsStore";
import { useConnectionTestersStatus } from "../../shared/connectionTesterApi";
import type { SettingsVisibilityContext } from "../../shell/types";
import { downloadSanitizedDiagnosticsBundle } from "../it-admin/itAdminApi";

export interface ClinicDiagnosticsPanelProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly workstationId?: string | null | undefined;
	readonly compact?: boolean | undefined;
	readonly initialFrictionSummary?: FrictionSummary72h | undefined;
}

const DEFAULT_SELF_HEAL_ACTIONS: readonly SelfHealAction[] = [
	"rebind_usb_com",
	"restart_print_spooler",
	"rotate_kkt_shift",
	"repair_lan_firewall",
	"restart_dicom_scp",
];

const SELF_HEAL_ACTION_TITLES: Readonly<Record<string, string>> = {
	rebind_usb_com: "Порты кассы и сканера",
	restart_print_spooler: "Очередь печати",
	rotate_kkt_shift: "Кассовая смена",
	repair_lan_firewall: "Локальная сеть клиники",
	restart_dicom_scp: "Приёмник рентген-снимков",
	cleanup_temp_cache: "Временные файлы кэша",
};

const HIDDEN_CLINICAL_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"assistant",
	"registrar",
	"receptionist",
	"curator",
	"nurse",
	"senior_nurse",
	"marketer",
	"call_center_operator",
	"dental_technician",
	"lab_technician",
	"accountant",
	"manager",
]);

export function canAccessClinicDiagnosticsPanel(
	visibility?: SettingsVisibilityContext | WorkstationInfraVisibilityInput | undefined,
): boolean {
	if (!visibility) return true;
	const isSolo = visibility.isSoloDoctor === true || visibility.clinicMode === "solo_doctor";
	if (isSolo) return true;
	const normalizedRole = (visibility.role ?? "").trim().toLowerCase();
	if (normalizedRole && HIDDEN_CLINICAL_ROLES.has(normalizedRole)) {
		return false;
	}
	return canAccessWorkstationPassportInfra(visibility);
}

interface HealthLightCardData {
	readonly id: string;
	readonly title: string;
	readonly statusLabel: string;
	readonly tone: DenteBadgeTone;
	readonly detail: string;
	readonly icon: React.ReactNode;
}

function decodeBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
	const binary = atob(base64);
	const buffer = new ArrayBuffer(binary.length);
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function formatTimeRu(iso: string | null | undefined): string {
	if (!iso) return "не проверялось";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "не проверялось";
	return parsed.toLocaleTimeString("ru-RU", {
		hour: "2-digit",
		minute: "2-digit",
	});
}

function mapTesterTargetTone(lastVerifyOk: boolean | null | undefined): {
	readonly label: string;
	readonly tone: DenteBadgeTone;
} {
	if (lastVerifyOk === true) return { label: "Работает", tone: "success" };
	if (lastVerifyOk === false) return { label: "Нужна проверка", tone: "warning" };
	return { label: "Не проверялось", tone: "neutral" };
}

export const ClinicDiagnosticsPanel: React.FC<ClinicDiagnosticsPanelProps> = ({
	visibility,
	workstationId = null,
	compact = false,
	initialFrictionSummary,
}) => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveVisibility = useMemo<WorkstationInfraVisibilityInput>(() => {
		if (visibility) {
			return {
				role: visibility.role,
				clinicMode: visibility.clinicMode ?? clinicMode,
				isSoloDoctor: visibility.isSoloDoctor ?? clinicMode === "solo_doctor",
			};
		}
		const cached = getCachedActiveStaffUser();
		return {
			role: extractCachedStaffRole(cached),
			clinicMode,
			isSoloDoctor: clinicMode === "solo_doctor",
		};
	}, [visibility, clinicMode]);

	const canView = canAccessClinicDiagnosticsPanel(effectiveVisibility);

	const testersQuery = useConnectionTestersStatus();
	const [frictionSummary, setFrictionSummary] = useState<FrictionSummary72h>(
		() => initialFrictionSummary ?? getFrictionSummary72h(),
	);
	const [isHealing, setIsHealing] = useState(false);
	const [isDownloadingBundle, setIsDownloadingBundle] = useState(false);
	const [isClearingCache, setIsClearingCache] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [healOutcomes, setHealOutcomes] = useState<readonly DesktopSelfHealOutcome[]>([]);
	const [lastHealAtIso, setLastHealAtIso] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [serialPortsCount, setSerialPortsCount] = useState<number | null>(null);
	const [localDbRunning, setLocalDbRunning] = useState<boolean | null>(null);

	const refreshLocalTelemetry = useCallback(async () => {
		setIsRefreshing(true);
		setActionError(null);
		try {
			setFrictionSummary(getFrictionSummary72h());
			const nativeApi = getDesktopNativeApi();
			if (nativeApi) {
				const [ports, serverStatus] = await Promise.all([
					nativeApi.listSerialPorts ? nativeApi.listSerialPorts() : Promise.resolve(null),
					nativeApi.getLocalServerStatus ? nativeApi.getLocalServerStatus() : Promise.resolve(null),
				]);
				if (Array.isArray(ports)) {
					setSerialPortsCount(ports.length);
				}
				if (serverStatus && typeof serverStatus.isRunning === "boolean") {
					setLocalDbRunning(serverStatus.isRunning);
				}
			}
			await testersQuery.refetch();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось обновить показатели диагностики";
			clientLogger.warn("[ClinicDiagnosticsPanel] Diagnostics refresh failed", err, {
				module: "ClinicDiagnosticsPanel",
			});
			setActionError(msg);
		} finally {
			setIsRefreshing(false);
		}
	}, [testersQuery]);

	useEffect(() => {
		if (!canView || initialFrictionSummary) return;
		setFrictionSummary(getFrictionSummary72h());
	}, [canView, initialFrictionSummary]);

	if (!canView) {
		return null;
	}

	const testerTargets = testersQuery.data ?? [];
	const backupTester = testerTargets.find((t) => t.target === "backup_storage");
	const kktTester = testerTargets.find((t) => t.target === "kkt");
	const radiologyTester = testerTargets.find((t) => t.target === "radiology_bridge");
	const aiVoiceTester = testerTargets.find((t) => t.target === "ai_voice");

	const dbVisual =
		localDbRunning === true
			? { label: "Работает", tone: "success" as const }
			: localDbRunning === false
				? { label: "Остановлена", tone: "danger" as const }
				: mapTesterTargetTone(backupTester?.lastVerifyOk);

	const kktVisual = mapTesterTargetTone(kktTester?.lastVerifyOk);
	const syncErrorsCount = clientLogger
		.getLogs()
		.filter((entry) => entry.level === "ERROR").length;

	const hardwareVisual =
		radiologyTester?.lastVerifyOk === true || aiVoiceTester?.lastVerifyOk === true
			? { label: "Готово", tone: "success" as const }
			: radiologyTester?.lastVerifyOk === false || aiVoiceTester?.lastVerifyOk === false
				? { label: "Нужна проверка", tone: "warning" as const }
				: { label: "Не проверялось", tone: "neutral" as const };

	const lights: readonly HealthLightCardData[] = [
		{
			id: "database",
			title: "База и копии",
			statusLabel: dbVisual.label,
			tone: dbVisual.tone,
			detail: backupTester?.lastVerifiedAt
				? `Проверка: ${formatTimeRu(backupTester.lastVerifiedAt)}`
				: "Контроль целостности базы и резервного хранилища",
			icon: <Database className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			id: "kkt",
			title: "Касса и чеки",
			statusLabel: kktVisual.label,
			tone: kktVisual.tone,
			detail:
				serialPortsCount !== null
					? `Найдено портов подключения: ${serialPortsCount}`
					: "Автопоиск порта кассы при смене разъёма",
			icon: <Printer className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			id: "sync",
			title: "Синхронизация и связь",
			statusLabel: syncErrorsCount > 0 ? `Сбоев: ${syncErrorsCount}` : "В порядке",
			tone: syncErrorsCount > 0 ? "warning" : "success",
			detail:
				typeof navigator !== "undefined" && navigator.onLine === false
					? "Автономная работа без сети"
					: "Обмен с сервером клиники активен",
			icon: <RefreshCw className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			id: "hardware",
			title: "Оборудование и голос",
			statusLabel: hardwareVisual.label,
			tone: hardwareVisual.tone,
			detail: "Рентген-папка, микрофон и локальные службы",
			icon: <Cpu className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			id: "friction",
			title: "Затруднения за 72 часа",
			statusLabel:
				frictionSummary.totalEventsCount > 0
					? `Событий: ${frictionSummary.totalEventsCount}`
					: "Замечаний нет",
			tone: frictionSummary.totalEventsCount > 0 ? "warning" : "success",
			detail:
				frictionSummary.totalEventsCount > 0
					? `Осталось наблюдения: ${frictionSummary.remainingHours} ч`
					: "Обезличенный контроль удобства работы без медданных",
			icon: <Activity className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />,
		},
	];

	const handleRunSelfHeal = async () => {
		setIsHealing(true);
		setActionError(null);
		try {
			const nativeApi = getDesktopNativeApi();
			if (nativeApi?.runSelfHealing) {
				const detectedPorts = nativeApi.listSerialPorts
					? await nativeApi.listSerialPorts()
					: undefined;
				if (Array.isArray(detectedPorts)) {
					setSerialPortsCount(detectedPorts.length);
				}
				const desktopOutcomes = await nativeApi.runSelfHealing({
					actions: [...DEFAULT_SELF_HEAL_ACTIONS],
					context: {
						...(detectedPorts ? { detectedPorts } : {}),
					},
				});
				setHealOutcomes(desktopOutcomes);
				setLastHealAtIso(new Date().toISOString());

				const comOutcome = desktopOutcomes.find((o) => o.action === "rebind_usb_com");
				if (comOutcome?.rebound && comOutcome.rebound.length > 0) {
					const firstRebound = comOutcome.rebound[0];
					if (firstRebound) {
						recordKktComDisconnect({
							portHint: firstRebound.oldPort ?? "COM",
							reboundedPort: firstRebound.newPort,
							errorCode: "AUTO_REBOUND",
						});
						setFrictionSummary(getFrictionSummary72h());
					}
					showToast(`Порты кассы обновлены: ${comOutcome.message}`, "success");
				} else {
					showToast("Проверка служб и портов кассы завершена", "success");
				}
				return;
			}

			const serverRes: TriggerSelfHealResponse = await triggerWorkstationSelfHeal(
				DEFAULT_SELF_HEAL_ACTIONS,
				workstationId,
			);
			setHealOutcomes(
				serverRes.outcomes.map((o) => ({
					action: o.action,
					status: o.status,
					message: o.message,
					details: o.details,
				})),
			);
			setLastHealAtIso(serverRes.executedAt);
			showToast("Самовосстановление служб рабочего места выполнено", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось выполнить проверку и восстановление служб";
			clientLogger.warn("[ClinicDiagnosticsPanel] Self-heal failed", err, {
				module: "ClinicDiagnosticsPanel",
			});
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsHealing(false);
		}
	};

	const handleClearTempCache = async () => {
		setIsClearingCache(true);
		setActionError(null);
		try {
			const nativeApi = getDesktopNativeApi();
			if (nativeApi?.runSelfHealing) {
				const outcomes = await nativeApi.runSelfHealing({
					actions: ["cleanup_temp_cache"],
					context: {},
				});
				setHealOutcomes(outcomes);
				setLastHealAtIso(new Date().toISOString());
			}
			clearFrictionEvents();
			setFrictionSummary(getFrictionSummary72h());
			showToast("Временный кэш и счётчик замечаний очищены", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось очистить временный кэш";
			clientLogger.warn("[ClinicDiagnosticsPanel] Temp cache cleanup failed", err, {
				module: "ClinicDiagnosticsPanel",
			});
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsClearingCache(false);
		}
	};

	const handleDownloadSupportBundle = async () => {
		setIsDownloadingBundle(true);
		setActionError(null);
		try {
			const nativeApi = getDesktopNativeApi();
			if (nativeApi?.buildSupportBundle) {
				const rawLogsText = clientLogger
					.getLogs()
					.slice(-200)
					.map((entry) => `${entry.timestamp} [${entry.level}] [${entry.module}] ${entry.message}`)
					.join("\n");

				const result = await nativeApi.buildSupportBundle({
					appVersion: nativeApi.version,
					platform: nativeApi.platform,
					systemHealth: {
						localDbRunning,
						serialPortsCount,
						syncErrorsCount,
					},
					kktStatus: {
						lastVerifyOk: kktTester?.lastVerifyOk ?? null,
						lastVerifiedAt: kktTester?.lastVerifiedAt ?? null,
					},
					frictionTelemetry: exportScrubbedFrictionSnapshot(),
					logsText: rawLogsText,
				});
				const bytes = decodeBase64ToUint8Array(result.zipBase64);
				const blob = new Blob([bytes], { type: "application/zip" });
				await triggerBrowserBlobDownload(blob, result.filename || "dente-diag.zip");
				showToast("Пакет диагностики без медданных сохранён", "success");
				return;
			}

			await downloadSanitizedDiagnosticsBundle();
			showToast("Пакет диагностики без медданных скачан", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось собрать пакет диагностики";
			clientLogger.warn("[ClinicDiagnosticsPanel] Support bundle download failed", err, {
				module: "ClinicDiagnosticsPanel",
			});
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsDownloadingBundle(false);
		}
	};

	return (
		<DenteCard data-testid="clinic-diagnostics-panel">
			<div className="mb-3 space-y-1 min-w-0">
				<div className="flex items-start justify-between gap-3 min-w-0">
					<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] break-words">
						Диагностика и самовосстановление
					</h2>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isRefreshing}
						onClick={() => void refreshLocalTelemetry()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						className="shrink-0 max-md:min-h-[44px]"
						data-testid="btn-clinic-diag-refresh"
					>
						Обновить
					</DenteButton>
				</div>
				<p className="m-0 text-xs leading-relaxed text-[var(--ink-muted)] break-words">
					Контроль служб, автопоиск порта кассы и пакет диагностики без медданных
				</p>
			</div>
			<div className="space-y-3 sm:space-y-4">
				<div
					className={
						compact
							? "grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3"
							: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3"
					}
					data-testid="clinic-diagnostics-lights-grid"
				>
					{lights.map((light) => (
						<div
							key={light.id}
							data-testid={`clinic-diag-light-${light.id}`}
							className="p-3 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0"
						>
							<div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
								<span className="inline-flex items-start gap-1.5 text-xs font-semibold text-[var(--ink)] min-w-0 flex-1">
									<span className="mt-0.5 shrink-0">{light.icon}</span>
									<span className="break-words leading-snug">{light.title}</span>
								</span>
								<DenteBadge tone={light.tone}>{light.statusLabel}</DenteBadge>
							</div>
							<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed break-words">
								{light.detail}
							</p>
						</div>
					))}
				</div>

				{frictionSummary.categories.length > 0 ? (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2"
						data-testid="clinic-friction-summary-box"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Точки затруднений за первые 72 часа
							</span>
							<span className="text-xs text-[var(--ink-muted)]">
								Обезличенная сводка для внедрения
							</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{frictionSummary.categories.map((cat) => (
								<div
									key={cat.kind}
									className="px-3 py-2 rounded-lg bg-[var(--paper)] flex items-center justify-between gap-2 text-xs"
								>
									<span className="text-[var(--ink)] font-medium break-words">
										{cat.titleRu}
									</span>
									<DenteBadge tone="warning">{cat.count}</DenteBadge>
								</div>
							))}
						</div>
					</div>
				) : null}

				{actionError ? (
					<DenteStatusBanner
						tone="warning"
						message="Не удалось выполнить действие диагностики"
						detail={actionError}
						actionLabel="Повторить"
						onAction={() => void handleDownloadSupportBundle()}
					/>
				) : null}

				{healOutcomes.length > 0 ? (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2"
						data-testid="clinic-diag-heal-outcomes"
					>
						<div className="flex items-center justify-between gap-2 text-xs">
							<span className="font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
								<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
								<span>Результат проверки и восстановления</span>
							</span>
							<span className="text-[var(--ink-muted)]">
								{formatTimeRu(lastHealAtIso)}
							</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{healOutcomes.map((item) => {
								const isOk = item.status === "healthy" || item.status === "repaired";
								const statusLabel =
									item.status === "repaired"
										? "Восстановлено"
										: item.status === "healthy"
											? "В норме"
											: item.status === "manual_required"
												? "Нужно действие"
												: "Сбой";
								return (
									<div
										key={item.action}
										className="p-2.5 rounded-lg bg-[var(--paper)] flex items-start gap-2 text-xs"
									>
										{isOk ? (
											<CheckCircle2
												className="w-4 h-4 shrink-0 text-[var(--primary)] mt-0.5"
												aria-hidden="true"
											/>
										) : (
											<AlertTriangle
												className="w-4 h-4 shrink-0 text-[var(--warn-fg)] mt-0.5"
												aria-hidden="true"
											/>
										)}
										<div className="min-w-0 flex-1 space-y-1">
											<div className="flex items-center justify-between gap-2">
												<span className="font-semibold text-[var(--ink)]">
													{SELF_HEAL_ACTION_TITLES[item.action] ?? item.action}
												</span>
												<DenteBadge
													tone={
														isOk
															? "success"
															: item.status === "manual_required"
																? "warning"
																: "danger"
													}
												>
													{statusLabel}
												</DenteBadge>
											</div>
											<div className="text-[var(--ink-muted)] leading-snug break-words">
												{item.message}
											</div>
										</div>
									</div>
								);
							})}
						</div>
					</div>
				) : null}

				<div className="pt-2 border-t border-[var(--line)] flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3">
					<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] min-w-0">
						<HardDrive className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
						<span className="break-words">
							Пакет диагностики без медданных содержит только технические состояния служб без ФИО, телефонов, диагнозов и ключей доступа.
						</span>
					</div>
					<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isClearingCache}
							onClick={() => void handleClearTempCache()}
							leftIcon={<Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-clinic-clear-temp-cache"
						>
							Очистить временный кэш
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isHealing}
							onClick={() => void handleRunSelfHeal()}
							leftIcon={<Wrench className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-clinic-self-heal-run"
						>
							Переподключить кассу
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							loading={isDownloadingBundle}
							onClick={() => void handleDownloadSupportBundle()}
							leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-download-clinic-diag-zip"
						>
							Скачать пакет диагностики
						</DenteButton>
					</div>
				</div>
			</div>
		</DenteCard>
	);
};
