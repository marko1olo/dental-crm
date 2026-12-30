import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	Activity,
	AlertTriangle,
	CheckCircle2,
	ChevronRight,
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
import {
	formatTimeInTimeZone,
	type SelfHealAction,
	type TriggerSelfHealResponse,
} from "@dental/shared";
import type { SettingsSectionId } from "@dental/shared/settings";
import { showToast } from "../../../../components/GlobalToast";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteStatusBanner,
	type DenteBadgeTone,
} from "../../../../components/ui";
import {
	applyLowSpecOverrideToDom,
	triggerWorkstationSelfHeal,
} from "../../../../hooks/useHardwareSettings";
import {
	getLowSpecOverride,
	onHardwareProfileChange,
} from "../../../../lib/hardwareCapabilities/index.js";
import { getDesktopNativeApi } from "../../../../native/desktop/platformDetection";
import type { DesktopSelfHealOutcome } from "../../../../native/desktop/types";
import {
	canAccessWorkstationPassportInfra,
	extractCachedStaffRole,
	type WorkstationInfraVisibilityInput,
} from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import { getCachedActiveStaffUser } from "../../../../services/offline/offlineStorage";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { triggerBrowserBlobDownload } from "../../../../services/settingsApi";
import {
	clearFrictionEvents,
	clearLastComPortSearchStatus,
	exportScrubbedFrictionSnapshot,
	formatComPortSearchStatusText,
	getFrictionSummary72h,
	getLastComPortSearchStatus,
	recordKktComDisconnect,
	saveLastComPortSearchStatus,
	type FrictionEventKind,
	type FrictionSummary72h,
	type LastComPortSearchStatus,
} from "../../../../services/telemetry/zeroPhiFrictionTracker";
import { useClinicShellStore } from "../../../../store/useClinicShellStore";
import { useSettingsStore } from "../../../../store/settingsStore";
import { useConnectionTestersStatus } from "../../shared/connectionTesterApi";
import type {
	SettingsSectionNavigateFn,
	SettingsVisibilityContext,
} from "../../shell/types";
import { downloadSanitizedDiagnosticsBundle } from "../it-admin/itAdminApi";
import { CbctProblemReportModal } from "../../../../components/diagnostics/CbctProblemReportModal";
import { DesktopResilienceSection } from "./DesktopResilienceSection";

export interface ClinicDiagnosticsPanelProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly workstationId?: string | null | undefined;
	readonly compact?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly initialFrictionSummary?: FrictionSummary72h | undefined;
	readonly initialComSearchStatus?: LastComPortSearchStatus | null | undefined;
	readonly onNavigateToSection?: SettingsSectionNavigateFn | undefined;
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

function formatTimeRu(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "не проверялось";
	const formatted = formatTimeInTimeZone(iso, clinicTimezone, "ru-RU");
	return formatted === "—" ? "не проверялось" : formatted;
}

export function readCurrentLowSpecEnabled(): boolean {
	if (typeof document !== "undefined" && document.documentElement) {
		if (document.documentElement.classList.contains("low-spec-mode")) {
			return true;
		}
		if (document.documentElement.getAttribute("data-low-spec") === "true") {
			return true;
		}
	}
	return useClinicShellStore.getState().lowSpecMode || getLowSpecOverride() === true;
}

export function toggleLowSpecModeFromDiagnostics(): boolean {
	const nextEnabled = !readCurrentLowSpecEnabled();
	const nextMode = nextEnabled ? "force_low_spec" : "force_full";
	applyLowSpecOverrideToDom(nextMode);
	useClinicShellStore.getState().setLowSpecMode(nextEnabled);
	const nativeApi = getDesktopNativeApi();
	if (nativeApi?.saveWorkstationLocalConfig) {
		void nativeApi.saveWorkstationLocalConfig({ lowSpecOverride: nextMode }).catch((err: unknown) => {
			clientLogger.warn("[ClinicDiagnosticsPanel] Failed to sync lowSpecOverride to workstation config", err, {
				module: "ClinicDiagnosticsPanel",
			});
		});
	}
	return nextEnabled;
}

export function extractComSearchStatusFromDesktopOutcome(
	outcome: DesktopSelfHealOutcome | undefined,
	fallbackPortsCount: number,
	fallbackPorts: readonly string[],
	nowIso: string,
): LastComPortSearchStatus {
	const details = outcome?.details ?? {};
	const firstRebound = outcome?.rebound?.[0];
	const rawPort =
		typeof outcome?.port === "string"
			? outcome.port
			: typeof details.port === "string"
				? details.port
				: firstRebound?.newPort ?? null;
	const port = rawPort && rawPort.trim().length > 0 ? rawPort.trim() : null;

	const probeOk =
		typeof outcome?.probeOk === "boolean"
			? outcome.probeOk
			: typeof details.probeOk === "boolean"
				? details.probeOk
				: typeof firstRebound?.kktVerified === "boolean"
					? firstRebound.kktVerified
					: null;

	const rawStatusCode =
		typeof outcome?.statusCode === "number"
			? outcome.statusCode
			: typeof details.statusCode === "number"
				? details.statusCode
				: typeof firstRebound?.statusCode === "number"
					? firstRebound.statusCode
					: probeOk === true
						? 200
						: probeOk === false
							? 503
							: null;

	const rawCheckedPorts = Array.isArray(outcome?.checkedPorts)
		? outcome.checkedPorts
		: Array.isArray(details.checkedPorts)
			? details.checkedPorts.filter((item): item is string => typeof item === "string")
			: fallbackPorts;
	const checkedPorts = rawCheckedPorts.map((p) => p.trim()).filter(Boolean);

	const checkedPortsCount =
		typeof outcome?.checkedPortsCount === "number"
			? outcome.checkedPortsCount
			: typeof details.checkedPortsCount === "number"
				? details.checkedPortsCount
				: Math.max(fallbackPortsCount, checkedPorts.length);

	const checkedAtIso =
		typeof outcome?.checkedAtIso === "string"
			? outcome.checkedAtIso
			: typeof details.checkedAtIso === "string"
				? details.checkedAtIso
				: nowIso;

	const state: LastComPortSearchStatus["state"] = port
		? probeOk === true
			? "found_verified"
			: probeOk === false
				? "probe_failed"
				: "found_unverified"
		: "not_found";

	return {
		state,
		port,
		probeOk,
		statusCode: rawStatusCode,
		checkedPortsCount,
		checkedPorts,
		checkedAtIso,
		detailText: outcome?.message ?? null,
	};
}

export interface FrictionCategoryActionMeta {
	readonly actionLabel: string;
	readonly targetSection?: SettingsSectionId | undefined;
	readonly targetSubTab?: string | undefined;
	readonly targetHardwareDomain?: string | undefined;
	readonly isLowSpecToggle?: boolean | undefined;
}

const HUMAN_SELF_HEAL_FALLBACKS: Readonly<Record<string, string>> = {
	rebind_usb_com: "Порты кассы отмечены для проверки — автопоиск работает в приложении для ПК",
	restart_print_spooler: "Состояние очереди печати сохранено",
	rotate_kkt_shift: "Состояние кассовой смены проверено",
	repair_lan_firewall: "Параметры локальной сети клиники проверены",
	restart_dicom_scp: "Приёмник рентген-снимков работает через главный компьютер клиники",
};

export function humanizeSelfHealOutcomeMessage(action: string, rawMessage: string): string {
	const trimmed = (rawMessage || "").trim();
	if (!trimmed) {
		return HUMAN_SELF_HEAL_FALLBACKS[action] ?? "Проверка службы завершена";
	}
	if (
		/Диагностика\s+'[^']+'\s+зафиксирована/i.test(trimmed) ||
		/\b(rebind_usb_com|restart_print_spooler|rotate_kkt_shift|repair_lan_firewall|restart_dicom_scp)\b/.test(
			trimmed,
		)
	) {
		return HUMAN_SELF_HEAL_FALLBACKS[action] ?? "Проверка службы зафиксирована на сервере";
	}
	if (/\bDICOM(?:\s+C-STORE)?\s+SCP\b/i.test(trimmed)) {
		if (/не\s+запущен/i.test(trimmed)) {
			return "Приёмник рентген-снимков на этом устройстве отключён (снимки принимаются через главный компьютер)";
		}
		return trimmed.replace(/\bDICOM(?:\s+C-STORE)?\s+SCP\b/gi, "Приёмник рентген-снимков");
	}
	return trimmed;
}

export function resolveFrictionCategoryActionMeta(
	kind: FrictionEventKind,
	isLowSpecEnabled: boolean,
): FrictionCategoryActionMeta {
	switch (kind) {
		case "kkt_com_disconnect":
			return {
				actionLabel: "Оборудование",
				targetSection: "hardware",
				targetSubTab: "devices",
				targetHardwareDomain: "kkt",
			};
		case "slow_screen_load":
			return {
				actionLabel: isLowSpecEnabled ? "Выключить" : "Включить",
				isLowSpecToggle: true,
			};
		case "incomplete_first_login":
			return {
				actionLabel: "Профиль",
				targetSection: "profile",
				targetSubTab: "account",
			};
		case "form_validation_error":
			return {
				actionLabel: "Клиника",
				targetSection: "clinic",
				targetSubTab: "general",
			};
		case "rage_click":
		case "abandoned_modal":
			return {
				actionLabel: "Интерфейс",
				targetSection: "profile",
				targetSubTab: "parameters",
			};
	}
}

function mapTesterTargetTone(lastVerifyOk: boolean | null | undefined): {
	readonly label: string;
	readonly tone: DenteBadgeTone;
} {
	if (lastVerifyOk === true) return { label: "Работает", tone: "success" };
	if (lastVerifyOk === false) return { label: "Нужна проверка", tone: "warning" };
	return { label: "Не проверялось", tone: "neutral" };
}

function mapComStatusToBadge(
	status: LastComPortSearchStatus | null,
	fallbackTesterOk: boolean | null | undefined,
): {
	readonly label: string;
	readonly tone: DenteBadgeTone;
} {
	if (!status) {
		return mapTesterTargetTone(fallbackTesterOk);
	}
	if (status.state === "found_verified" || status.state === "found_unverified") {
		return {
			label: status.port ? `Порт ${status.port}` : "Подключена",
			tone: "success",
		};
	}
	if (status.state === "probe_failed") {
		return { label: "Нет ответа", tone: "warning" };
	}
	if (status.state === "not_found") {
		return { label: "Не найдена", tone: "warning" };
	}
	if (status.state === "error") {
		return { label: "Сбой поиска", tone: "warning" };
	}
	if (fallbackTesterOk != null) {
		return mapTesterTargetTone(fallbackTesterOk);
	}
	return { label: "Только для ПК", tone: "neutral" };
}

export const ClinicDiagnosticsPanel: React.FC<ClinicDiagnosticsPanelProps> = ({
	visibility,
	workstationId = null,
	compact = false,
	clinicTimezone = null,
	initialFrictionSummary,
	initialComSearchStatus,
	onNavigateToSection,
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
	const [lastComStatus, setLastComStatus] = useState<LastComPortSearchStatus | null>(
		() =>
			initialComSearchStatus !== undefined
				? initialComSearchStatus
				: getLastComPortSearchStatus(),
	);
	const [isLowSpecEnabled, setIsLowSpecEnabled] = useState<boolean>(() =>
		readCurrentLowSpecEnabled(),
	);
	const [isHealing, setIsHealing] = useState(false);
	const [isDownloadingBundle, setIsDownloadingBundle] = useState(false);
	const [isProblemReportOpen, setIsProblemReportOpen] = useState(false);
	const [isClearingCache, setIsClearingCache] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [healOutcomes, setHealOutcomes] = useState<readonly DesktopSelfHealOutcome[]>([]);
	const [lastHealAtIso, setLastHealAtIso] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [serialPortsCount, setSerialPortsCount] = useState<number | null>(null);
	const [localDbRunning, setLocalDbRunning] = useState<boolean | null>(null);

	useEffect(() => {
		const syncLowSpec = () => {
			setIsLowSpecEnabled(readCurrentLowSpecEnabled());
		};
		syncLowSpec();
		const unsubHw = onHardwareProfileChange(() => {
			syncLowSpec();
		});
		const unsubStore = useClinicShellStore.subscribe((state, prevState) => {
			if (state.lowSpecMode !== prevState.lowSpecMode) {
				setIsLowSpecEnabled(readCurrentLowSpecEnabled());
			}
		});
		return () => {
			unsubHw();
			unsubStore();
		};
	}, []);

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
				err instanceof Error ? err.message : "Не удалось обновить показатели. Показаны последние данные — нажмите «Повторить».";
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

	const kktVisual = mapComStatusToBadge(lastComStatus, kktTester?.lastVerifyOk);
	const syncErrorsCount = clientLogger
		.getLogs()
		.filter((entry) => entry.level === "ERROR").length;

	const hardwareVisual =
		radiologyTester?.lastVerifyOk === true || aiVoiceTester?.lastVerifyOk === true
			? { label: "Готово", tone: "success" as const }
			: radiologyTester?.lastVerifyOk === false || aiVoiceTester?.lastVerifyOk === false
				? { label: "Нужна проверка", tone: "warning" as const }
				: { label: "Не проверялось", tone: "neutral" as const };

	const isBrowserOffline =
		typeof navigator !== "undefined" && navigator.onLine === false;
	const syncVisual = isBrowserOffline
		? { label: "Нет сети", tone: "danger" as const, detail: "Автономная работа без сети — записи сохраняются локально" }
		: syncErrorsCount > 0
			? { label: `Сбоев: ${syncErrorsCount}`, tone: "warning" as const, detail: "Зафиксированы ошибки обмена с сервером клиники" }
			: { label: "В порядке", tone: "success" as const, detail: "Обмен с сервером клиники активен" };

	const lights: readonly HealthLightCardData[] = [
		{
			id: "database",
			title: "База и копии",
			statusLabel: dbVisual.label,
			tone: dbVisual.tone,
			detail: backupTester?.lastVerifiedAt
				? `Проверка: ${formatTimeRu(backupTester.lastVerifiedAt, clinicTimezone)}`
				: "Контроль целостности базы и резервного хранилища",
			icon: <Database className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />,
		},
		{
			id: "kkt",
			title: "Касса и чеки",
			statusLabel: kktVisual.label,
			tone: kktVisual.tone,
			detail: lastComStatus
				? formatComPortSearchStatusText(lastComStatus, clinicTimezone)
				: serialPortsCount !== null
					? `Найдено портов подключения: ${serialPortsCount}`
					: "Автопоиск порта кассы при смене разъёма",
			icon: <Printer className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />,
		},
		{
			id: "sync",
			title: "Синхронизация и связь",
			statusLabel: syncVisual.label,
			tone: syncVisual.tone,
			detail: syncVisual.detail,
			icon: <RefreshCw className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />,
		},
		{
			id: "hardware",
			title: "Оборудование и голос",
			statusLabel: hardwareVisual.label,
			tone: hardwareVisual.tone,
			detail: "Рентген-папка, микрофон и локальные службы",
			icon: <Cpu className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />,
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
			icon: <Activity className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />,
		},
	];

	const handleRunSelfHeal = async () => {
		setIsHealing(true);
		setActionError(null);
		const nowIso = new Date().toISOString();
		try {
			const nativeApi = getDesktopNativeApi();
			if (nativeApi?.runSelfHealing) {
				const detectedPorts = nativeApi.listSerialPorts
					? await nativeApi.listSerialPorts()
					: undefined;
				const detectedPortPaths = Array.isArray(detectedPorts)
					? detectedPorts.map((p) => p.path).filter(Boolean)
					: [];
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
				setLastHealAtIso(nowIso);

				const comOutcome = desktopOutcomes.find((o) => o.action === "rebind_usb_com");
				const savedComStatus = saveLastComPortSearchStatus(
					extractComSearchStatusFromDesktopOutcome(
						comOutcome,
						Array.isArray(detectedPorts) ? detectedPorts.length : 0,
						detectedPortPaths,
						nowIso,
					),
				);
				setLastComStatus(savedComStatus);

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
				} else if (savedComStatus.state === "found_verified" || savedComStatus.state === "found_unverified") {
					showToast(`Найден порт кассы: ${savedComStatus.port}`, "success");
				} else if (savedComStatus.state === "probe_failed") {
					showToast(`Порт ${savedComStatus.port ?? ""} найден, но касса не отвечает`, "warning");
				} else {
					showToast("Проверка служб завершена: касса не найдена", "warning");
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
			const executedAtIso = serverRes.executedAt || nowIso;
			setLastHealAtIso(executedAtIso);

			const serverComOutcome = serverRes.outcomes.find((o) => o.action === "rebind_usb_com");
			const serverPortRaw = serverComOutcome?.details?.port;
			const serverPort =
				typeof serverPortRaw === "string" && serverPortRaw.trim().length > 0
					? serverPortRaw.trim()
					: null;
			const savedWebComStatus = saveLastComPortSearchStatus(
				serverPort
					? {
							state:
								serverComOutcome?.details?.probeOk === true
									? "found_verified"
									: "found_unverified",
							port: serverPort,
							probeOk:
								typeof serverComOutcome?.details?.probeOk === "boolean"
									? serverComOutcome.details.probeOk
									: null,
							statusCode:
								typeof serverComOutcome?.details?.statusCode === "number"
									? serverComOutcome.details.statusCode
									: null,
							checkedPortsCount:
								typeof serverComOutcome?.details?.checkedPortsCount === "number"
									? serverComOutcome.details.checkedPortsCount
									: 1,
							checkedPorts: [serverPort],
							checkedAtIso: executedAtIso,
							detailText: serverComOutcome?.message ?? null,
						}
					: {
							state: "desktop_only",
							port: null,
							probeOk: null,
							statusCode: null,
							checkedPortsCount: 0,
							checkedPorts: [],
							checkedAtIso: executedAtIso,
							detailText: null,
						},
			);
			setLastComStatus(savedWebComStatus);
			showToast("Службы рабочего места проверены", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить службы — рабочие данные не затронуты. Повторите попытку.";
			clientLogger.warn("[ClinicDiagnosticsPanel] Self-heal failed", err, {
				module: "ClinicDiagnosticsPanel",
			});
			const savedErrStatus = saveLastComPortSearchStatus({
				state: "error",
				port: null,
				probeOk: false,
				statusCode: null,
				checkedPortsCount: 0,
				checkedPorts: [],
				checkedAtIso: new Date().toISOString(),
				detailText: msg,
			});
			setLastComStatus(savedErrStatus);
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsHealing(false);
		}
	};

	const handleResetComStatus = () => {
		clearLastComPortSearchStatus();
		setLastComStatus(null);
	};

	const navigateToSettingsSection = (
		sectionId: SettingsSectionId,
		subTabId?: string,
		hardwareDomain?: string,
	) => {
		if (onNavigateToSection) {
			onNavigateToSection(sectionId, subTabId, hardwareDomain ? { hardwareDomain } : undefined);
			return;
		}
		useClinicShellStore.getState().setSettingsTab(sectionId);
		const qs = new URLSearchParams();
		if (typeof window !== "undefined") {
			const hashQueryIdx = window.location.hash.indexOf("?");
			if (hashQueryIdx >= 0) {
				const existing = new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1));
				for (const key of ["patientId", "demo", "visitId"] as const) {
					const val = existing.get(key);
					if (val) qs.set(key, val);
				}
			}
		}
		if (subTabId) qs.set("tab", subTabId);
		if (hardwareDomain) qs.set("domain", hardwareDomain);
		const query = qs.toString();
		navigateClinicHash(query ? `settings/${sectionId}?${query}` : `settings/${sectionId}`);
	};

	const handleFrictionCategoryClick = (kind: FrictionEventKind) => {
		const meta = resolveFrictionCategoryActionMeta(kind, isLowSpecEnabled);
		if (meta.isLowSpecToggle) {
			const nextEnabled = toggleLowSpecModeFromDiagnostics();
			setIsLowSpecEnabled(nextEnabled);
			showToast(
				nextEnabled
					? "Упрощённый режим для 4 ГБ ПК включён"
					: "Упрощённый режим для 4 ГБ ПК выключен",
				"success",
			);
			return;
		}
		if (meta.targetSection) {
			navigateToSettingsSection(
				meta.targetSection,
				meta.targetSubTab,
				meta.targetHardwareDomain,
			);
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
			clearLastComPortSearchStatus();
			setLastComStatus(null);
			setFrictionSummary(getFrictionSummary72h());
			showToast("Временный кэш и счётчик замечаний очищены", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось очистить временный кэш. Данные клиники не затронуты — попробуйте снова.";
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
				err instanceof Error ? err.message : "Не удалось собрать пакет диагностики. Данные клиники не затронуты — нажмите «Повторить».";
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
							{frictionSummary.categories.map((cat) => {
								const actionMeta = resolveFrictionCategoryActionMeta(
									cat.kind,
									isLowSpecEnabled,
								);
								return (
									<DenteButton
										key={cat.kind}
										type="button"
										variant="secondary"
										size="sm"
										fullWidth
										multiline={true}
										onClick={() => handleFrictionCategoryClick(cat.kind)}
										data-testid={`clinic-friction-action-${cat.kind}`}
										aria-label={`${cat.titleRu}: ${actionMeta.actionLabel}`}
										className="justify-between min-h-[44px] px-3 py-2 font-normal"
									>
										<span className="flex flex-col gap-1.5 w-full min-w-0">
											<span className="flex items-center justify-between gap-2 w-full min-w-0">
												<span className="text-xs font-medium text-[var(--ink)] leading-snug break-words min-w-0 flex-1">
													{cat.titleRu}
												</span>
												<span className="flex items-center gap-2 shrink-0">
													<span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-xs font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] shrink-0">
														{cat.count}
													</span>
													<span className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--primary-text)] whitespace-nowrap">
														<span>{actionMeta.actionLabel}</span>
														<ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
													</span>
												</span>
											</span>
											{cat.kind === "slow_screen_load" ? (
												<span
													data-testid="clinic-friction-low-spec-status"
													className={[
														"flex items-center gap-1.5 w-full text-[11px] font-medium leading-snug break-words",
														isLowSpecEnabled
															? "text-[var(--accent-text)] dark:text-[var(--teal-2)]"
															: "text-[var(--ink-muted)]",
													].join(" ")}
												>
													<span
														aria-hidden="true"
														className={[
															"w-2 h-2 rounded-full shrink-0",
															isLowSpecEnabled
																? "bg-[var(--primary)]"
																: "bg-[var(--ink-muted)]/50",
														].join(" ")}
													/>
													<span>
														{isLowSpecEnabled
															? "Упрощённый режим для 4 ГБ ПК: включён"
															: "Упрощённый режим для 4 ГБ ПК: выключен"}
													</span>
												</span>
											) : null}
										</span>
									</DenteButton>
								);
							})}
						</div>
					</div>
				) : null}

				{actionError ? (
					<DenteStatusBanner
						tone="warning"
						message="Действие не выполнилось — данные не затронуты"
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
								<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Результат проверки и восстановления</span>
							</span>
							<span className="text-[var(--ink-muted)]">
								{formatTimeRu(lastHealAtIso, clinicTimezone)}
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
												className="w-4 h-4 shrink-0 text-[var(--primary-text)] mt-0.5"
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
												{humanizeSelfHealOutcomeMessage(item.action, item.message)}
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
						<HardDrive className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
						<span className="break-words">
							Пакет диагностики без медданных содержит только технические состояния служб без ФИО, телефонов, диагнозов и ключей доступа.
						</span>
					</div>
					<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => setIsProblemReportOpen(true)}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-clinic-diag-problem-report"
						>
							Сообщить о проблеме
						</DenteButton>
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

				{lastComStatus ? (
					<div
						className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]"
						data-testid="clinic-diag-kkt-com-status"
					>
						<span className="min-w-0 flex-1 break-words leading-snug">
							<span className="font-semibold text-[var(--ink)]">Автопоиск кассы: </span>
							{formatComPortSearchStatusText(lastComStatus, clinicTimezone)}
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleResetComStatus}
							className="shrink-0 max-md:min-h-[44px]"
							data-testid="btn-clinic-diag-reset-com-status"
						>
							Сбросить
						</DenteButton>
					</div>
				) : null}

				<DesktopResilienceSection />
			</div>
			<CbctProblemReportModal
				open={isProblemReportOpen}
				onClose={() => setIsProblemReportOpen(false)}
				clinicTimezone={clinicTimezone}
			/>
		</DenteCard>
	);
};
