import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	CheckCircle2,
	AlertTriangle,
	Monitor,
	Shield,
	Wifi,
	Wrench,
	RefreshCw,
	Cpu,
	Server,
	HardDriveDownload,
	UploadCloud,
} from "lucide-react";
import type { SelfHealAction, TriggerSelfHealResponse } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import type {
	HardwareNodeRole,
	WorkstationPassportState,
} from "../../../hooks/useHardwareSettings";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage.js";
import type {
	DesktopBranchLeaseStatus,
	DesktopWarmStandbyStatus,
	DesktopWorkstationIdentity,
	LowSpecOverrideMode,
} from "../../../native/desktop/types";
import {
	canAccessBranchLeaseAndStandbyInfra,
	canAccessWorkstationPassportInfra,
	extractCachedStaffRole,
	fetchDesktopBranchLeaseStatus,
	fetchDesktopWarmStandbyStatus,
	fetchDesktopWorkstationIdentity,
	getWorkstationTopologyRoleLabel,
	hasDesktopBranchLeaseBridge,
	hasDesktopStandbyBridge,
	promoteDesktopWarmStandbyToMainHost,
	refreshDesktopBranchLease,
	settleDesktopBranchLease,
	syncDesktopWarmStandbyNow,
	type WorkstationInfraVisibilityInput,
} from "../../../native/workstation/workstationStandbyAndLeaseClient.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { showToast } from "../../GlobalToast.js";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInlineConfirm,
	DenteSelect,
	DenteStatusBanner,
} from "../../ui/index.js";

export interface WorkstationPassportAndSelfHealCardProps {
	readonly workstation: WorkstationPassportState;
	readonly isSelfHealing: boolean;
	readonly selfHealResult: TriggerSelfHealResponse | null;
	readonly selfHealError: string | null;
	readonly onChangeNodeRole: (role: HardwareNodeRole) => void;
	readonly onChangeLowSpecMode: (mode: LowSpecOverrideMode) => void;
	readonly onRunSelfHeal: (actions: readonly SelfHealAction[]) => void;
	readonly visibility?: WorkstationInfraVisibilityInput | undefined;
	readonly initialDesktopIdentity?: DesktopWorkstationIdentity | null | undefined;
	readonly initialDesktopStandbyStatus?: DesktopWarmStandbyStatus | null | undefined;
	readonly initialDesktopLeaseStatus?: DesktopBranchLeaseStatus | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

const NODE_ROLE_OPTIONS = [
	{
		value: "server_host",
		label: "Главный ПК клиники",
		description: "Хранит базу данных, принимает снимки и раздаёт сеть кабинетам",
	},
	{
		value: "client_workstation",
		label: "Кабинет или ресепшен",
		description: "Подключается к главному компьютеру клиники по локальной сети",
	},
	{
		value: "kiosk",
		label: "Стойка регистрации",
		description: "Упрощённый режим для самостоятельной отметки визита",
	},
	{
		value: "lounge_display",
		label: "Экран зоны ожидания",
		description: "Табло очереди пациентов в холле клиники",
	},
] as const;

const LOW_SPEC_OPTIONS = [
	{
		value: "auto",
		label: "Авто (по параметрам ПК)",
	},
	{
		value: "force_low_spec",
		label: "Экономия памяти (4 ГБ ОЗУ)",
	},
	{
		value: "force_full",
		label: "Максимальная плавность графики",
	},
] as const;

const SELF_HEAL_ACTION_ITEMS: readonly {
	readonly action: SelfHealAction;
	readonly label: string;
}[] = [
	{ action: "rebind_usb_com", label: "USB и COM-порты" },
	{ action: "restart_print_spooler", label: "Очередь печати" },
	{ action: "rotate_kkt_shift", label: "Кассовая смена" },
	{ action: "repair_lan_firewall", label: "Сетевой экран" },
	{ action: "restart_dicom_scp", label: "Приёмник снимков" },
] as const;

const ALL_SELF_HEAL_ACTIONS: readonly SelfHealAction[] = SELF_HEAL_ACTION_ITEMS.map(
	(item) => item.action,
);

const PLATFORM_LABELS: Readonly<Record<WorkstationPassportState["platform"], string>> = {
	electron_win: "Настольное приложение (Windows)",
	electron_mac: "Настольное приложение (macOS)",
	electron_linux: "Настольное приложение (Linux)",
	web_desktop: "Браузер на компьютере",
	android_apk: "Планшет или смартфон (Android)",
	ios_web: "Планшет или смартфон (iOS)",
};

function formatLastHealTime(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "Ещё не выполнялось";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Ещё не выполнялось";
	return formatInClinicTz(
		parsed,
		resolveClinicTimeZone(clinicTimezone),
		"DD.MM.YYYY HH:mm",
	);
}

function resolveLocalStandbyBadge(
	status: DesktopWarmStandbyStatus["roleStatus"] | undefined,
	canPromote: boolean,
): { readonly label: string; readonly tone: "success" | "warning" | "danger" | "neutral" | "accent" } {
	if (status === "fenced_split_brain") return { label: "Роль устарела", tone: "danger" };
	if (status === "promoted_main_host") return { label: "Главный сервер", tone: "accent" };
	if (status === "syncing") return { label: "Синхронизация", tone: "accent" };
	if (status === "paused_low_disk" || status === "paused_for_priority_workload") {
		return { label: "Пауза", tone: "warning" };
	}
	if (status === "error") return { label: "Ошибка копии", tone: "danger" };
	if (canPromote) return { label: "Копия готова", tone: "success" };
	return { label: "Ожидает копию", tone: "neutral" };
}

function resolveLocalLeaseBadge(
	status: DesktopBranchLeaseStatus["status"] | undefined,
): { readonly label: string; readonly tone: "success" | "warning" | "danger" | "neutral" } {
	if (status === "active") return { label: "Квота активна", tone: "success" };
	if (status === "expired") return { label: "Квота истекла", tone: "warning" };
	if (status === "overdraft_reconciliation") return { label: "Нужна сверка", tone: "danger" };
	return { label: "Не оформлена", tone: "neutral" };
}

export const WorkstationPassportAndSelfHealCard: React.FC<
	WorkstationPassportAndSelfHealCardProps
> = ({
	workstation,
	isSelfHealing,
	selfHealResult,
	selfHealError,
	onChangeNodeRole,
	onChangeLowSpecMode,
	onRunSelfHeal,
	visibility,
	initialDesktopIdentity = null,
	initialDesktopStandbyStatus = null,
	initialDesktopLeaseStatus = null,
	clinicTimezone,
}) => {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveVisibility = useMemo<WorkstationInfraVisibilityInput>(() => {
		if (visibility) return visibility;
		const cachedUser = getCachedActiveStaffUser();
		return {
			role: extractCachedStaffRole(cachedUser),
			clinicMode,
			isSoloDoctor: clinicMode === "solo_doctor",
		};
	}, [visibility, clinicMode]);

	const canViewPassport = canAccessWorkstationPassportInfra(effectiveVisibility);
	const canViewStandbyAndBranch = canAccessBranchLeaseAndStandbyInfra(effectiveVisibility);

	const [isNodesExpanded, setIsNodesExpanded] = useState(
		() => typeof window === "undefined" || window.innerWidth > 768,
	);
	const [desktopIdentity, setDesktopIdentity] = useState<DesktopWorkstationIdentity | null>(
		initialDesktopIdentity,
	);
	const [desktopStandbyStatus, setDesktopStandbyStatus] = useState<DesktopWarmStandbyStatus | null>(
		initialDesktopStandbyStatus,
	);
	const [desktopLeaseStatus, setDesktopLeaseStatus] = useState<DesktopBranchLeaseStatus | null>(
		initialDesktopLeaseStatus,
	);
	const [desktopInfraError, setDesktopInfraError] = useState<string | null>(null);
	const [desktopBusyAction, setDesktopBusyAction] = useState<string | null>(null);

	const loadDesktopInfraStatus = useCallback(async () => {
		if (!canViewPassport) return;
		setDesktopInfraError(null);
		try {
			const [idRes, standbyRes, leaseRes] = await Promise.all([
				fetchDesktopWorkstationIdentity(),
				canViewStandbyAndBranch && hasDesktopStandbyBridge()
					? fetchDesktopWarmStandbyStatus()
					: Promise.resolve(null),
				canViewStandbyAndBranch && hasDesktopBranchLeaseBridge()
					? fetchDesktopBranchLeaseStatus()
					: Promise.resolve(null),
			]);
			if (idRes) setDesktopIdentity(idRes);
			if (standbyRes) setDesktopStandbyStatus(standbyRes);
			if (leaseRes) setDesktopLeaseStatus(leaseRes);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось загрузить локальное состояние рабочего места.";
			clientLogger.warn("[WorkstationPassportAndSelfHealCard] Desktop infra load failed", err);
			setDesktopInfraError(msg);
		}
	}, [canViewPassport, canViewStandbyAndBranch]);

	useEffect(() => {
		if (!canViewPassport) return;
		if (initialDesktopIdentity || initialDesktopStandbyStatus || initialDesktopLeaseStatus) {
			return;
		}
		if (typeof window === "undefined" || !window.denteDesktopNative) return;
		void loadDesktopInfraStatus();
	}, [
		canViewPassport,
		initialDesktopIdentity,
		initialDesktopStandbyStatus,
		initialDesktopLeaseStatus,
		loadDesktopInfraStatus,
	]);

	const firewallLabel = useMemo(() => {
		if (workstation.firewallStatus?.isOpen === true) {
			return "Открыт для сети клиники";
		}
		if (workstation.firewallStatus?.isOpen === false) {
			return "Требуется проверка доступа";
		}
		if (workstation.firewallStatus?.message) {
			return workstation.firewallStatus.message;
		}
		return workstation.nodeRole === "server_host"
			? "Ожидает проверки сети"
			: "Работает через главный ПК";
	}, [workstation.firewallStatus, workstation.nodeRole]);

	if (!canViewPassport) {
		return null;
	}

	const lanPort = workstation.lanHttpsPort ?? 4443;
	const lanStatusLabel =
		workstation.nodeRole === "server_host" || workstation.lanIp
			? `Защищённая сеть клиники (порт ${lanPort})`
			: "Локальное подключение";

	const secondDisplayLabel = workstation.secondMonitorDisplayId
		? `Подключён (${workstation.secondMonitorDisplayId})`
		: "Не назначен";

	const activeTopologyRole = desktopIdentity?.nodeRole ?? workstation.nodeRole;
	const topologyLabel = getWorkstationTopologyRoleLabel(activeTopologyRole);

	const showLocalStandbyControls =
		canViewStandbyAndBranch &&
		(Boolean(desktopStandbyStatus) ||
			desktopIdentity?.nodeRole === "warm_standby" ||
			hasDesktopStandbyBridge());
	const showLocalBranchLeaseControls =
		canViewStandbyAndBranch &&
		(Boolean(desktopLeaseStatus) ||
			desktopIdentity?.nodeRole === "branch_cache" ||
			hasDesktopBranchLeaseBridge());

	const handleSyncStandbyNow = async () => {
		setDesktopBusyAction("standby_sync");
		setDesktopInfraError(null);
		try {
			const res = await syncDesktopWarmStandbyNow({
				primaryServerUrl: desktopIdentity?.clinicServerUrl ?? undefined,
			});
			setDesktopStandbyStatus(res.status);
			if (res.ok) {
				showToast("Резервная копия на этом компьютере обновлена", "success");
			} else if (res.paused) {
				showToast("Синхронизация отложена: компьютер занят приоритетной задачей", "info");
			} else {
				const errMsg = res.error || "Не удалось обновить резервную копию с главного компьютера";
				setDesktopInfraError(errMsg);
				showToast(errMsg, "warning");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Ошибка синхронизации резервной копии.";
			setDesktopInfraError(msg);
			showToast(msg, "error");
		} finally {
			setDesktopBusyAction(null);
		}
	};

	const handlePromoteStandby = async () => {
		setDesktopBusyAction("standby_promote");
		setDesktopInfraError(null);
		try {
			const res = await promoteDesktopWarmStandbyToMainHost({ forceEmergency: true });
			if (res.status) {
				setDesktopStandbyStatus(res.status);
			}
			const refreshedId = await fetchDesktopWorkstationIdentity();
			if (refreshedId) setDesktopIdentity(refreshedId);
			showToast("Этот компьютер переведён в режим главного сервера клиники", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось переключить этот компьютер в режим главного сервера.";
			setDesktopInfraError(msg);
			showToast(msg, "error");
		} finally {
			setDesktopBusyAction(null);
		}
	};

	const handleRefreshLocalLease = async () => {
		setDesktopBusyAction("lease_refresh");
		setDesktopInfraError(null);
		try {
			const res = await refreshDesktopBranchLease({
				cloudApiBaseUrl: desktopIdentity?.clinicServerUrl ?? undefined,
				clinicId: desktopIdentity?.clinicId ?? undefined,
				deviceId: desktopIdentity?.deviceFingerprint ?? undefined,
			});
			setDesktopLeaseStatus(res.status);
			if (res.ok) {
				showToast("Локальная квота филиала обновлена", "success");
			} else {
				const errMsg = res.error || "Не удалось обновить квоту филиала";
				setDesktopInfraError(errMsg);
				showToast(errMsg, "warning");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Ошибка обновления локальной квоты филиала.";
			setDesktopInfraError(msg);
			showToast(msg, "error");
		} finally {
			setDesktopBusyAction(null);
		}
	};

	const handleSettleLocalLease = async () => {
		setDesktopBusyAction("lease_settle");
		setDesktopInfraError(null);
		try {
			const res = await settleDesktopBranchLease({
				cloudApiBaseUrl: desktopIdentity?.clinicServerUrl ?? undefined,
			});
			setDesktopLeaseStatus(res.status);
			if (res.ok) {
				const count = res.settledCount ?? 0;
				showToast(
					count > 0
						? `Отправлено отложенных списаний: ${count}`
						: "Все автономные операции уже синхронизированы",
					"success",
				);
			} else if (res.code === "OVERDRAFT_RECONCILIATION_REQUIRED") {
				const warnMsg = "Обнаружено расхождение лимита — требуется сверка в разделе «Данные и копии».";
				setDesktopInfraError(warnMsg);
				showToast(warnMsg, "warning");
			} else {
				const errMsg = res.error || "Не удалось отправить отложенные операции филиала";
				setDesktopInfraError(errMsg);
				showToast(errMsg, "warning");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Ошибка отправки отложенных операций.";
			setDesktopInfraError(msg);
			showToast(msg, "error");
		} finally {
			setDesktopBusyAction(null);
		}
	};

	const standbyBadge = resolveLocalStandbyBadge(
		desktopStandbyStatus?.roleStatus,
		Boolean(desktopStandbyStatus?.canPromote),
	);
	const leaseBadge = resolveLocalLeaseBadge(desktopLeaseStatus?.status);

	return (
		<DenteCard
			title="Паспорт рабочего места"
			subtitle="Сеть, экран пациента и самовосстановление"
			data-testid="workstation-passport-self-heal-card"
		>
			<div className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<DenteBadge tone="neutral">{topologyLabel}</DenteBadge>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSelfHealing}
						onClick={() => onRunSelfHeal(ALL_SELF_HEAL_ACTIONS)}
						leftIcon={
							<Wrench
								className={`w-4 h-4 shrink-0 ${isSelfHealing ? "animate-spin" : ""}`}
								aria-hidden="true"
							/>
						}
						className="w-full sm:w-auto max-md:min-h-[44px] shrink-0"
						data-testid="btn-hardware-self-heal-all"
					>
						<span>
							{isSelfHealing ? "Восстановление" : "Восстановить связь"}
						</span>
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 md:gap-3">
					<div className="sm:col-span-2 md:col-span-1 p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Cpu className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>Текущий компьютер</span>
						</span>
						<div className="text-sm font-semibold text-[var(--ink)] truncate">
							{workstation.displayName}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{PLATFORM_LABELS[workstation.platform]}
						</div>
					</div>

					<div className="p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Wifi className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>Сеть и доступ</span>
						</span>
						<div className="text-xs font-semibold text-[var(--ink)]">
							{lanStatusLabel}
						</div>
						<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
							<Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{firewallLabel}</span>
						</div>
					</div>

					<div className="p-2.5 md:p-3 rounded-xl bg-[var(--paper-soft)] space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Monitor className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>Второй экран</span>
						</span>
						<div className="flex items-center gap-2">
							<DenteBadge
								tone={workstation.secondMonitorDisplayId ? "success" : "neutral"}
							>
								{secondDisplayLabel}
							</DenteBadge>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Проверка: {formatLastHealTime(workstation.lastSelfHealAt, resolvedClinicTz)}
						</div>
					</div>
				</div>

				{showLocalStandbyControls || showLocalBranchLeaseControls ? (
					<div
						className="space-y-2.5 pt-2 border-t border-[var(--line)] scroll-mt-20"
						data-testid="workstation-local-standby-branch-section"
					>
						<div className="text-xs font-medium text-[var(--ink-muted)]">
							Резервная копия и автономная работа этого ПК
						</div>

						{desktopInfraError ? (
							<DenteStatusBanner
								tone="warning"
								message={desktopInfraError}
								actionLabel="Повторить"
								onAction={() => void loadDesktopInfraStatus()}
							/>
						) : null}

						<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
							{showLocalStandbyControls ? (
								<div
									className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2.5"
									data-testid="workstation-warm-standby-box"
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
											<Server className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
											<span>Резервный ПК клиники</span>
										</span>
										<DenteBadge tone={standbyBadge.tone}>{standbyBadge.label}</DenteBadge>
									</div>
									{desktopStandbyStatus?.roleStatus === "fenced_split_brain" ? (
										<DenteStatusBanner
											tone="warning"
											message="Клиника уже работает на новом главном компьютере — переключите этот ПК в режим кабинета."
										/>
									) : null}
									<div className="text-xs text-[var(--ink-muted)]">
										Копия базы: {formatLastHealTime(desktopStandbyStatus?.lastSnapshotAtIso, resolvedClinicTz)}
									</div>
									<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={desktopBusyAction === "standby_sync"}
											onClick={() => void handleSyncStandbyNow()}
											leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
											className="w-full sm:w-auto max-md:min-h-[44px]"
											data-testid="workstation-warm-standby-sync-btn"
										>
											Синхронизировать сейчас
										</DenteButton>
										{desktopStandbyStatus?.canPromote &&
										desktopStandbyStatus.roleStatus !== "fenced_split_brain" ? (
											<DenteInlineConfirm
												triggerLabel="Сделать главным ПК"
												confirmLabel="Подтвердить перевод"
												question="Перевести работу клиники на этот компьютер как главный сервер?"
												variant="destructive-ghost"
												size="sm"
												icon={<Server className="w-3.5 h-3.5 shrink-0" />}
												loading={desktopBusyAction === "standby_promote"}
												onConfirm={() => void handlePromoteStandby()}
												className="w-full sm:w-auto max-md:min-h-[44px]"
												testId="workstation-warm-standby-promote-btn"
											/>
										) : null}
									</div>
								</div>
							) : null}

							{showLocalBranchLeaseControls ? (
								<div
									className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2.5"
									data-testid="workstation-branch-lease-box"
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
											<HardDriveDownload className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
											<span>Автономный резерв филиала</span>
										</span>
										<DenteBadge tone={leaseBadge.tone}>{leaseBadge.label}</DenteBadge>
									</div>
									<div className="text-xs text-[var(--ink-muted)]">
										{desktopLeaseStatus?.expiresAtIso
											? `Действует до ${formatLastHealTime(desktopLeaseStatus.expiresAtIso, resolvedClinicTz)}`
											: "Локальная квота не загружена"}
										{desktopLeaseStatus && desktopLeaseStatus.pendingSettlementsCount > 0
											? ` · В очереди списаний: ${desktopLeaseStatus.pendingSettlementsCount}`
											: ""}
									</div>
									<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={desktopBusyAction === "lease_refresh"}
											onClick={() => void handleRefreshLocalLease()}
											leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
											className="w-full sm:w-auto max-md:min-h-[44px]"
											data-testid="workstation-branch-lease-refresh-btn"
										>
											Обновить квоту
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={desktopBusyAction === "lease_settle"}
											onClick={() => void handleSettleLocalLease()}
											leftIcon={<UploadCloud className="w-3.5 h-3.5 shrink-0" />}
											className="w-full sm:w-auto max-md:min-h-[44px]"
											data-testid="workstation-branch-lease-settle-btn"
										>
											Отправить списания
										</DenteButton>
									</div>
								</div>
							) : null}
						</div>
					</div>
				) : null}

				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					<div className="flex items-center justify-between gap-2">
						<div className="text-xs font-medium text-[var(--ink-muted)]">
							Роль, графика и узлы станции
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsNodesExpanded((prev) => !prev)}
							className="max-md:min-h-[44px]"
							data-testid="btn-toggle-node-self-heal"
						>
							<span>{isNodesExpanded ? "Свернуть" : "Настроить узлы"}</span>
						</DenteButton>
					</div>
					{isNodesExpanded && (
						<div className="space-y-3 pt-1">
							<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
								<DenteSelect
									label="Роль этого компьютера"
									value={workstation.nodeRole}
									onChange={(val) => {
										if (
											val === "server_host" ||
											val === "client_workstation" ||
											val === "kiosk" ||
											val === "lounge_display"
										) {
											onChangeNodeRole(val);
										}
									}}
									options={NODE_ROLE_OPTIONS}
									testId="workstation-node-role-select"
								/>

								<DenteSelect
									label="Режим производительности интерфейса"
									value={workstation.lowSpecOverride}
									onChange={(val) => {
										if (val === "auto" || val === "force_low_spec" || val === "force_full") {
											onChangeLowSpecMode(val);
										}
									}}
									options={LOW_SPEC_OPTIONS}
									testId="workstation-low-spec-select"
								/>
							</div>

							<div className="flex flex-wrap gap-2">
								{SELF_HEAL_ACTION_ITEMS.map((item) => (
									<DenteButton
										key={item.action}
										type="button"
										variant="secondary"
										size="sm"
										loading={isSelfHealing}
										onClick={() => onRunSelfHeal([item.action])}
										leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										className="max-md:min-h-[44px]"
										data-testid={`btn-self-heal-${item.action}`}
									>
										<span>{item.label}</span>
									</DenteButton>
								))}
							</div>
						</div>
					)}
				</div>

				{selfHealError ? (
					<DenteStatusBanner
						tone="warning"
						message="Не удалось завершить самовосстановление"
						detail={selfHealError}
						actionLabel="Повторить"
						onAction={() => onRunSelfHeal(ALL_SELF_HEAL_ACTIONS)}
					/>
				) : null}

				{selfHealResult && selfHealResult.outcomes.length > 0 ? (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2"
						data-testid="self-heal-outcomes-panel"
					>
						<div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
							<span>Итог проверки и восстановления</span>
							<span className="text-[var(--ink-muted)] font-normal">
								{formatLastHealTime(selfHealResult.executedAt, resolvedClinicTz)}
							</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{selfHealResult.outcomes.map((outcome) => {
								const isOk =
									outcome.status === "healthy" || outcome.status === "repaired";
								const itemMeta = SELF_HEAL_ACTION_ITEMS.find(
									(x) => x.action === outcome.action,
								);
								const statusLabel =
									outcome.status === "repaired"
										? "Восстановлено"
										: outcome.status === "healthy"
											? "В норме"
											: outcome.status === "manual_required"
												? "Нужно действие"
												: "Сбой";
								return (
									<div
										key={outcome.action}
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
										<div className="min-w-0 flex-1">
											<div className="flex items-center justify-between gap-2">
												<span className="font-semibold text-[var(--ink)]">
													{itemMeta?.label ?? outcome.action}
												</span>
												<DenteBadge
													tone={
														outcome.status === "repaired" ||
														outcome.status === "healthy"
															? "success"
															: outcome.status === "manual_required"
																? "warning"
																: "danger"
													}
												>
													{statusLabel}
												</DenteBadge>
											</div>
											<div className="text-[var(--ink-muted)] mt-0.5 leading-snug">
												{outcome.message}
											</div>
										</div>
									</div>
								);
							})}
						</div>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
