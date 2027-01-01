import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	buildCanonicalLanHttpsOrigin,
	kopecksAdd,
	kopecksSub,
	toExactKopecks,
} from "@dental/shared";
import {
	AlertTriangle,
	Building2,
	RefreshCw,
	Server,
	ShieldCheck,
	ShieldOff,
	UploadCloud,
} from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInlineConfirm,
	DenteMoney,
	DenteStatusBanner,
} from "../../../../components/ui";
import { getCachedActiveStaffUser } from "../../../../services/offline/offlineStorage";
import type {
	DesktopBranchLeaseStatus,
	DesktopWarmStandbyStatus,
} from "../../../../native/desktop/types";
import {
	canAccessBranchLeaseAndStandbyInfra,
	extractCachedStaffRole,
	fetchDesktopBranchLeaseStatus,
	fetchDesktopWarmStandbyStatus,
	hasDesktopBranchLeaseBridge,
	hasDesktopStandbyBridge,
	promoteDesktopWarmStandbyToMainHost,
	refreshDesktopBranchLease,
	settleDesktopBranchLease,
	syncDesktopWarmStandbyNow,
} from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useSettingsStore } from "../../../../store/settingsStore";
import type { SettingsVisibilityContext } from "../../shell/types";
import {
	fetchActiveBranchOfflineLeases,
	fetchWarmStandbyClusterStatus,
	promoteWarmStandbyWorkstation,
	refreshBranchOfflineLease,
	registerWarmStandbyWorkstation,
	revokeBranchOfflineLease,
	type ActiveBranchLeasesPayload,
	type WarmStandbyClusterStatusDto,
} from "./branchLeasesAndStandbyApi";

export interface BranchOfflineLeaseAndStandbyCardProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicId?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly formatDateTime?: ((iso: string) => string) | undefined;
	readonly initialLeasesData?: ActiveBranchLeasesPayload | null | undefined;
	readonly initialStandbyStatus?: WarmStandbyClusterStatusDto | null | undefined;
	readonly initialDesktopLeaseStatus?: DesktopBranchLeaseStatus | null | undefined;
	readonly initialDesktopStandbyStatus?: DesktopWarmStandbyStatus | null | undefined;
}

function resolveWorkstationDeviceId(): string {
	if (typeof window === "undefined") return "clinic-workstation-web";
	const host = window.location.hostname || "local";
	return `workstation-${host.replace(/[^a-z0-9-]/gi, "-").slice(0, 48)}`;
}

function formatWorkstationDisplayName(deviceId: string, clinicName?: string): string {
	const trimmed = deviceId.trim();
	if (!trimmed) return clinicName ? `Рабочее место (${clinicName})` : "Главный компьютер клиники";
	// Humanize technical kebab-case workstation identifiers in UI (Mandate 8zg)
	if (/^[a-z0-9_-]+$/i.test(trimmed)) {
		if (/reception|main|host|server/i.test(trimmed)) {
			return clinicName ? `Главный ПК (${clinicName})` : "Главный ПК регистратуры";
		}
		return clinicName ? `Рабочее место (${clinicName})` : "Рабочее место филиала";
	}
	return trimmed;
}

function formatHumanDurationFromSeconds(totalSeconds: number): string {
	const safe = Math.max(0, Math.round(totalSeconds));
	if (safe < 60) return `${safe} сек`;
	const mins = Math.floor(safe / 60);
	if (mins < 60) return `${mins} мин`;
	const hours = Math.floor(mins / 60);
	const remMins = mins % 60;
	if (hours < 24) return remMins > 0 ? `${hours} ч ${remMins} мин` : `${hours} ч`;
	const days = Math.floor(hours / 24);
	const remHours = hours % 24;
	return remHours > 0 ? `${days} дн ${remHours} ч` : `${days} дн`;
}

function formatReadableDate(
	iso: string | null | undefined,
	customFormatter?: (iso: string) => string,
): string {
	if (!iso) return "—";
	if (customFormatter) return customFormatter(iso);
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function resolveStandbyBadge(
	status: WarmStandbyClusterStatusDto["healthStatus"] | undefined,
	desktopStatus?: DesktopWarmStandbyStatus | null,
): { readonly label: string; readonly tone: "success" | "warning" | "danger" | "neutral" | "accent" } {
	if (desktopStatus?.roleStatus === "fenced_split_brain") {
		return { label: "Роль устарела", tone: "danger" };
	}
	if (status === "healthy") return { label: "Резерв готов", tone: "success" };
	if (status === "promoted" || desktopStatus?.roleStatus === "promoted_main_host") {
		return { label: "Переключён", tone: "accent" };
	}
	if (status === "lagging") return { label: "Синхронизация отстаёт", tone: "warning" };
	if (status === "primary_unreachable") return { label: "Главный ПК не отвечает", tone: "danger" };
	if (desktopStatus?.canPromote) return { label: "Локальная копия готова", tone: "success" };
	return { label: "Не настроен", tone: "neutral" };
}

/**
 * HYB-03 + HYB-04 + H-60: Branch Offline Deposit Escrow Leases & Warm LAN Standby Console.
 * Strictly hidden (0px) in solo_doctor mode (Mandate 8n) and for non-admin clinical roles (role="doctor").
 */
export const BranchOfflineLeaseAndStandbyCard: React.FC<
	BranchOfflineLeaseAndStandbyCardProps
> = ({
	visibility,
	clinicId,
	clinicName,
	formatDateTime,
	initialLeasesData = null,
	initialStandbyStatus = null,
	initialDesktopLeaseStatus = null,
	initialDesktopStandbyStatus = null,
}) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveVisibility = useMemo(() => {
		if (visibility) return visibility;
		const cachedUser = getCachedActiveStaffUser();
		return {
			role: extractCachedStaffRole(cachedUser),
			clinicMode: storeClinicMode,
			isSoloDoctor: storeClinicMode === "solo_doctor",
		};
	}, [visibility, storeClinicMode]);

	const canAccess = canAccessBranchLeaseAndStandbyInfra(effectiveVisibility);

	const [leasesData, setLeasesData] = useState<ActiveBranchLeasesPayload | null>(
		initialLeasesData,
	);
	const [standbyStatus, setStandbyStatus] = useState<WarmStandbyClusterStatusDto | null>(
		initialStandbyStatus,
	);
	const [desktopLeaseStatus, setDesktopLeaseStatus] = useState<DesktopBranchLeaseStatus | null>(
		initialDesktopLeaseStatus,
	);
	const [desktopStandbyStatus, setDesktopStandbyStatus] = useState<DesktopWarmStandbyStatus | null>(
		initialDesktopStandbyStatus,
	);
	const [loading, setLoading] = useState<boolean>(
		canAccess &&
			!initialLeasesData &&
			!initialStandbyStatus &&
			!initialDesktopLeaseStatus &&
			!initialDesktopStandbyStatus,
	);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyAction, setBusyAction] = useState<string | null>(null);

	const loadAll = useCallback(async () => {
		if (!canAccess) return;
		setLoading(true);
		setLoadError(null);

		const [leaseSettled, standbySettled, desktopLeaseSettled, desktopStandbySettled] =
			await Promise.allSettled([
				fetchActiveBranchOfflineLeases({ clinicId }),
				fetchWarmStandbyClusterStatus(),
				hasDesktopBranchLeaseBridge() ? fetchDesktopBranchLeaseStatus() : Promise.resolve(null),
				hasDesktopStandbyBridge() ? fetchDesktopWarmStandbyStatus() : Promise.resolve(null),
			]);

		const errors: string[] = [];

		if (leaseSettled.status === "fulfilled") {
			setLeasesData(leaseSettled.value);
		} else {
			clientLogger.warn("[BranchOfflineLeaseAndStandbyCard] Lease API failed", leaseSettled.reason);
			errors.push(
				leaseSettled.reason instanceof Error
					? leaseSettled.reason.message
					: "Не удалось получить статус автономного резерва филиала.",
			);
		}

		if (standbySettled.status === "fulfilled") {
			setStandbyStatus(standbySettled.value);
		} else {
			clientLogger.warn("[BranchOfflineLeaseAndStandbyCard] Standby API failed", standbySettled.reason);
			errors.push(
				standbySettled.reason instanceof Error
					? standbySettled.reason.message
					: "Не удалось получить состояние резервного компьютера.",
			);
		}

		if (desktopLeaseSettled.status === "fulfilled") {
			if (desktopLeaseSettled.value) setDesktopLeaseStatus(desktopLeaseSettled.value);
		} else {
			clientLogger.warn(
				"[BranchOfflineLeaseAndStandbyCard] Desktop branch lease status failed",
				desktopLeaseSettled.reason,
			);
			errors.push(
				desktopLeaseSettled.reason instanceof Error
					? desktopLeaseSettled.reason.message
					: "Не удалось прочитать локальный резерв филиала.",
			);
		}

		if (desktopStandbySettled.status === "fulfilled") {
			if (desktopStandbySettled.value) setDesktopStandbyStatus(desktopStandbySettled.value);
		} else {
			clientLogger.warn(
				"[BranchOfflineLeaseAndStandbyCard] Desktop warm standby status failed",
				desktopStandbySettled.reason,
			);
			errors.push(
				desktopStandbySettled.reason instanceof Error
					? desktopStandbySettled.reason.message
					: "Не удалось прочитать локальное состояние резервной копии.",
			);
		}

		if (errors.length > 0) {
			setLoadError(errors[0] ?? null);
		}
		setLoading(false);
	}, [canAccess, clinicId]);

	useEffect(() => {
		if (!canAccess) return;
		if (
			initialLeasesData ||
			initialStandbyStatus ||
			initialDesktopLeaseStatus ||
			initialDesktopStandbyStatus
		) {
			return;
		}
		void loadAll();
	}, [
		canAccess,
		initialLeasesData,
		initialStandbyStatus,
		initialDesktopLeaseStatus,
		initialDesktopStandbyStatus,
		loadAll,
	]);

	const escrowSummary = useMemo(() => {
		const reserves = leasesData?.reserves ?? [];
		let reservedTotal = toExactKopecks(0);
		let spentTotal = toExactKopecks(0);
		if (reserves.length > 0) {
			for (const item of reserves) {
				if (item.status === "released") continue;
				reservedTotal = kopecksAdd(
					reservedTotal,
					toExactKopecks(item.offlineSpendReserveKopecks),
				);
				spentTotal = kopecksAdd(spentTotal, toExactKopecks(item.spentOfflineKopecks));
			}
		} else if (desktopLeaseStatus && desktopLeaseStatus.escrowReserves.length > 0) {
			for (const item of desktopLeaseStatus.escrowReserves) {
				reservedTotal = kopecksAdd(reservedTotal, toExactKopecks(item.reservedKopecks));
				spentTotal = kopecksAdd(spentTotal, toExactKopecks(item.spentOfflineKopecks));
			}
		}
		const remaining = kopecksSub(reservedTotal, spentTotal);
		return {
			reservedKopecks: reservedTotal,
			spentKopecks: spentTotal,
			remainingKopecks: remaining > 0 ? remaining : toExactKopecks(0),
			activeWalletsCount:
				reserves.length > 0
					? reserves.filter((r) => r.status !== "released").length
					: desktopLeaseStatus?.escrowReserves.length ?? 0,
		};
	}, [leasesData, desktopLeaseStatus]);

	// Mandate 8n + H-60: 0px in solo_doctor mode and for clinical role="doctor"
	if (!canAccess) {
		return null;
	}

	const primaryLease = leasesData?.leases[0] ?? null;
	const targetClinicId = primaryLease?.clinicId ?? desktopLeaseStatus?.clinicId ?? clinicId;
	const firstStandby = standbyStatus?.standbyNodes[0] ?? null;
	const standbyBadge = resolveStandbyBadge(standbyStatus?.healthStatus, desktopStandbyStatus);
	const desktopBridgeStandbyAvailable =
		hasDesktopStandbyBridge() || Boolean(desktopStandbyStatus);
	const desktopBridgeLeaseAvailable =
		hasDesktopBranchLeaseBridge() || Boolean(desktopLeaseStatus);

	const effectiveLeaseExpiresAt = primaryLease?.expiresAt ?? desktopLeaseStatus?.expiresAtIso ?? null;
	const leaseIsActive = Boolean(primaryLease) || desktopLeaseStatus?.status === "active";

	const handleRefreshLease = async () => {
		if (!targetClinicId) {
			showToast("Выберите филиал клиники для продления автономного резерва", "warning");
			return;
		}
		setBusyAction("refresh_lease");
		setLoadError(null);
		const deviceId =
			primaryLease?.deviceId ?? desktopLeaseStatus?.deviceId ?? resolveWorkstationDeviceId();
		try {
			await refreshBranchOfflineLease({
				clinicId: targetClinicId,
				deviceId,
				ttlMinutes: 240,
				maxOfflineReceipts: primaryLease?.maxOfflineReceipts ?? 500,
				escrowRequests: [],
			});
			if (hasDesktopBranchLeaseBridge()) {
				const ipcRes = await refreshDesktopBranchLease({
					clinicId: targetClinicId,
					deviceId,
				});
				setDesktopLeaseStatus(ipcRes.status);
				if (!ipcRes.ok) {
					showToast(
						ipcRes.error || "Резерв на сервере продлён, но локальный резерв не обновился",
						"warning",
					);
				}
			}
			showToast("Автономный резерв филиала продлён на 4 часа", "success");
			await loadAll();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось продлить автономный резерв филиала";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handleSettleLease = async () => {
		setBusyAction("settle_lease");
		setLoadError(null);
		try {
			const settleRes = await settleDesktopBranchLease();
			setDesktopLeaseStatus(settleRes.status);
			if (settleRes.ok) {
				const count = settleRes.settledCount ?? 0;
				showToast(
					count > 0
						? `Синхронизировано автономных списаний: ${count}`
						: "Неотправленных автономных списаний нет",
					"success",
				);
				await loadAll();
			} else if (settleRes.code === "OVERDRAFT_RECONCILIATION_REQUIRED") {
				const msg = "Обнаружено расхождение квоты при возврате связи — проверьте выписку с главным филиалом.";
				setLoadError(msg);
				showToast(msg, "warning");
			} else {
				const msg = settleRes.error || "Не удалось отправить накопленные списания филиала";
				setLoadError(msg);
				showToast(msg, "warning");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось синхронизировать списания филиала";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handleRevokeLease = async () => {
		if (!primaryLease) return;
		setBusyAction("revoke_lease");
		setLoadError(null);
		try {
			await revokeBranchOfflineLease({
				leaseId: primaryLease.id,
				reason: "Отзыв допуска администратором из раздела настроек данных",
			});
			showToast("Автономный допуск филиала отозван, резервы депозитов освобождены", "success");
			await loadAll();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось отозвать автономный допуск филиала";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handleRegisterStandby = async () => {
		setBusyAction("register_standby");
		setLoadError(null);
		try {
			const nextStatus = await registerWarmStandbyWorkstation({
				nodeId: resolveWorkstationDeviceId(),
				displayName: clinicName ? `Резервный ПК (${clinicName})` : "Резервный компьютер клиники",
				lanOrigin: buildCanonicalLanHttpsOrigin({ preferLocalMdns: true }),
				role: "warm_standby",
			});
			setStandbyStatus(nextStatus);
			if (hasDesktopStandbyBridge()) {
				const syncRes = await syncDesktopWarmStandbyNow();
				setDesktopStandbyStatus(syncRes.status);
			}
			showToast("Этот компьютер зарегистрирован как резервный в сети клиники", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось зарегистрировать резервный компьютер";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handleSyncStandbyNow = async () => {
		setBusyAction("sync_standby_now");
		setLoadError(null);
		try {
			const res = await syncDesktopWarmStandbyNow({
				primaryServerUrl: standbyStatus?.primaryNode?.lanOrigin ?? undefined,
			});
			setDesktopStandbyStatus(res.status);
			if (res.ok) {
				showToast("Локальная резервная копия клиники обновлена", "success");
				await loadAll();
			} else if (res.paused) {
				showToast("Синхронизация отложена на время работы кассы или снимков", "info");
			} else {
				const msg = res.error || "Не удалось обновить локальную резервную копию";
				setLoadError(msg);
				showToast(msg, "warning");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось синхронизировать резервный компьютер";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handlePromoteStandby = async (forceEmergency: boolean) => {
		setBusyAction("promote_standby");
		setLoadError(null);
		let remoteError: string | null = null;
		let localPromoted = false;

		if (standbyStatus && firstStandby) {
			try {
				const nextStatus = await promoteWarmStandbyWorkstation({
					standbyNodeId: firstStandby.nodeId,
					expectedFencingEpoch: standbyStatus.fencingEpoch,
					reason: forceEmergency
						? "Аварийный перевод работы на резервный компьютер клиники"
						: "Штатный перевод роли главного сервера на резервный компьютер",
					forceEmergency,
				});
				setStandbyStatus(nextStatus);
			} catch (err: unknown) {
				remoteError =
					err instanceof Error ? err.message : "Главный компьютер недоступен при переключении";
				clientLogger.warn("[BranchOfflineLeaseAndStandbyCard] Remote promote call failed", err);
			}
		}

		if (hasDesktopStandbyBridge()) {
			try {
				const localRes = await promoteDesktopWarmStandbyToMainHost({ forceEmergency });
				if (localRes.status) {
					setDesktopStandbyStatus(localRes.status);
				}
				localPromoted = true;
			} catch (err: unknown) {
				const localMsg =
					err instanceof Error
						? err.message
						: "Не удалось переключить локальный резервный узел";
				setLoadError(localMsg);
				showToast(localMsg, "error");
				setBusyAction(null);
				return;
			}
		}

		if (localPromoted || !remoteError) {
			showToast("Резервный компьютер переведён в режим главного сервера клиники", "success");
		} else if (remoteError) {
			setLoadError(remoteError);
			showToast(remoteError, "error");
		}
		setBusyAction(null);
	};

	return (
		<div className="space-y-4 scroll-mt-20" data-testid="branch-offline-lease-and-standby-panel">
			<DenteStatusBanner
				tone="warning"
				message={loadError}
				actionLabel={loadError ? "Повторить" : undefined}
				onAction={loadError ? () => void loadAll() : undefined}
			/>

			<DenteCard padding="md" data-testid="branch-offline-lease-card">
				<div className="space-y-4">
					<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
						<div className="min-w-0 space-y-0.5">
							<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)]">
								Автономный резерв филиала
							</h3>
							<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
								Допуск кассы и лимит списания депозитов пациентов при временном отключении интернета
							</p>
						</div>
						<div className="shrink-0 flex items-center gap-1.5">
							{desktopLeaseStatus && desktopLeaseStatus.pendingSettlementsCount > 0 ? (
								<DenteBadge tone="warning">
									В очереди: {desktopLeaseStatus.pendingSettlementsCount}
								</DenteBadge>
							) : null}
							<DenteBadge
								tone={
									desktopLeaseStatus?.status === "overdraft_reconciliation"
										? "warning"
										: leaseIsActive
											? "success"
											: "neutral"
								}
							>
								{desktopLeaseStatus?.status === "overdraft_reconciliation"
									? "Требует сверки"
									: leaseIsActive
										? "Допуск активен"
										: "Не оформлен"}
							</DenteBadge>
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Резерв депозитов в офлайне</div>
							<DenteMoney
								kopecks={escrowSummary.reservedKopecks}
								size="md"
								align="left"
							/>
							<div className="text-xs text-[var(--ink-muted)]">
								Кошельков с квотой: {escrowSummary.activeWalletsCount}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Остаток автономного лимита</div>
							<DenteMoney
								kopecks={escrowSummary.remainingKopecks}
								size="md"
								align="left"
								emphasize={escrowSummary.remainingKopecks > 0 ? "positive" : "default"}
							/>
							<div className="text-xs text-[var(--ink-muted)]">
								Списано без связи:{" "}
								<DenteMoney kopecks={escrowSummary.spentKopecks} size="xs" align="left" />
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Действует до</div>
							<div className="text-sm font-semibold text-[var(--ink)]">
								{effectiveLeaseExpiresAt
									? formatReadableDate(effectiveLeaseExpiresAt, formatDateTime)
									: "Не выдано"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{primaryLease
									? `Лимит чеков: до ${primaryLease.maxOfflineReceipts}`
									: desktopLeaseStatus?.lastRefreshAtIso
										? `Обновлено: ${formatReadableDate(desktopLeaseStatus.lastRefreshAtIso, formatDateTime)}`
										: "Оформите допуск перед началом смены"}
							</div>
						</div>
					</div>

					<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-[var(--line)]">
						<span className="text-xs text-[var(--ink-muted)] inline-flex items-start gap-1.5 min-w-0 leading-snug">
							<Building2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5" />
							<span>
								{primaryLease
									? `Устройство: ${formatWorkstationDisplayName(primaryLease.deviceId, clinicName)}`
									: desktopLeaseStatus?.deviceId
										? `Локальный резерв: ${formatWorkstationDisplayName(desktopLeaseStatus.deviceId, clinicName)}`
										: "Оформите автономный допуск, чтобы филиал мог безопасно списывать депозиты без связи"}
							</span>
						</span>

						<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto shrink-0">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => void loadAll()}
								loading={loading}
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
								className="w-full sm:w-auto max-md:min-h-[44px]"
								data-testid="branch-lease-reload-btn"
							>
								Обновить
							</DenteButton>

							{desktopBridgeLeaseAvailable ? (
								<DenteButton
									variant="secondary"
									size="sm"
									loading={busyAction === "settle_lease"}
									onClick={() => void handleSettleLease()}
									leftIcon={<UploadCloud className="w-3.5 h-3.5 shrink-0" />}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									data-testid="branch-lease-settle-btn"
								>
									Синхронизировать списания
								</DenteButton>
							) : null}

							{primaryLease ? (
								<DenteInlineConfirm
									triggerLabel="Отозвать допуск"
									confirmLabel="Отозвать"
									question="Отозвать автономный допуск и вернуть резерв депозитов в общий пул?"
									variant="destructive-ghost"
									size="sm"
									icon={<ShieldOff className="w-3.5 h-3.5 shrink-0" />}
									loading={busyAction === "revoke_lease"}
									onConfirm={() => void handleRevokeLease()}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									testId="branch-lease-revoke-btn"
								/>
							) : null}

							<DenteButton
								variant="secondary"
								size="sm"
								loading={busyAction === "refresh_lease"}
								onClick={() => void handleRefreshLease()}
								leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
								className="w-full sm:w-auto max-md:min-h-[44px]"
								data-testid="branch-lease-refresh-btn"
							>
								{leaseIsActive ? "Продлить резерв" : "Оформить допуск"}
							</DenteButton>
						</div>
					</div>
				</div>
			</DenteCard>

			<DenteCard padding="md" data-testid="branch-standby-lan-card">
				<div className="space-y-3.5">
					<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
						<div className="min-w-0 space-y-0.5">
							<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)]">
								Резервный компьютер в локальной сети
							</h3>
							<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
								Страховка на случай поломки главного компьютера клиники с контролем актуальности копии
							</p>
						</div>
						<div className="shrink-0">
							<DenteBadge tone={standbyBadge.tone}>{standbyBadge.label}</DenteBadge>
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Главный компьютер</div>
							<div className="text-sm font-semibold text-[var(--ink)] truncate">
								{standbyStatus?.primaryNode?.displayName ?? "Не назначен"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{standbyStatus?.primaryNode
									? standbyStatus.primaryNode.isAlive
										? `На связи (${formatHumanDurationFromSeconds(standbyStatus.primaryNode.secondsSinceHeartbeat)} назад)`
										: `Нет отклика ${formatHumanDurationFromSeconds(standbyStatus.primaryNode.secondsSinceHeartbeat)}`
									: "Ожидает регистрации"}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Резервный компьютер</div>
							<div className="text-sm font-semibold text-[var(--ink)] truncate">
								{firstStandby?.displayName ??
									(desktopStandbyStatus?.lastSnapshotAtIso ? "Этот компьютер (локально)" : "Не подключён")}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{firstStandby
									? firstStandby.replicationLagSeq === 0
										? "Копия полностью актуальна"
										: `Отставание копии: ${firstStandby.replicationLagSeq.toLocaleString("ru-RU")} изм.`
									: desktopStandbyStatus?.lastSnapshotAtIso
										? `Копия от ${formatReadableDate(desktopStandbyStatus.lastSnapshotAtIso, formatDateTime)}`
										: "Назначьте второй компьютер ресепшена"}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Защита от конфликтов</div>
							<div className="text-sm font-semibold text-[var(--ink)]">
								{standbyStatus?.healthStatus === "promoted" ||
								desktopStandbyStatus?.roleStatus === "promoted_main_host"
									? "Переключено на резерв"
									: (standbyStatus?.primaryNode && firstStandby) || desktopStandbyStatus?.canPromote
										? "Активна"
										: "Ожидает резервный ПК"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{(standbyStatus?.primaryNode && firstStandby) || desktopStandbyStatus?.canPromote
									? "Автоматическая блокировка двойных записей при переключении"
									: "Включится сразу после подключения резервного ПК"}
							</div>
							{typeof standbyStatus?.snapshotSigningEnabled === "boolean" ? (
								<div
									className={
										standbyStatus.snapshotSigningEnabled
											? "text-xs text-[var(--ink-muted)]"
											: "text-xs text-[var(--warn)]"
									}
									data-testid="warm-standby-signing-status"
								>
									{standbyStatus.snapshotSigningEnabled
										? "Подпись копий включена"
										: "Подпись копий не настроена"}
								</div>
							) : null}
						</div>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
						<span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1.5">
							{standbyStatus?.healthStatus === "primary_unreachable" ? (
								<AlertTriangle className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" />
							) : (
								<Server className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							)}
							{standbyStatus?.canPromote || desktopStandbyStatus?.canPromote
								? "Можно безопасно перевести клинику на резервный компьютер."
								: standbyStatus?.promoteBlockReason ??
									"Подключите второй компьютер как резервный, чтобы не терять смену при сбое."}
						</span>

						<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
							{desktopBridgeStandbyAvailable &&
							desktopStandbyStatus?.roleStatus !== "promoted_main_host" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									loading={busyAction === "sync_standby_now"}
									onClick={() => void handleSyncStandbyNow()}
									leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									data-testid="warm-standby-sync-now-btn"
								>
									Синхронизировать копию
								</DenteButton>
							) : null}

							{desktopStandbyStatus?.roleStatus === "fenced_split_brain" ? null : !firstStandby && !desktopStandbyStatus?.canPromote ? (
								<DenteButton
									variant="secondary"
									size="sm"
									loading={busyAction === "register_standby"}
									onClick={() => void handleRegisterStandby()}
									leftIcon={<Server className="w-4 h-4 shrink-0" />}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									data-testid="warm-standby-register-btn"
								>
									Назначить этот ПК резервным
								</DenteButton>
							) : (
								<DenteInlineConfirm
									triggerLabel="Перевести на резервный ПК"
									confirmLabel="Сделать главным"
									question={
										standbyStatus?.canPromote || !standbyStatus?.primaryNode?.isAlive
											? "Перевести работу клиники на резервный компьютер? Старый сервер будет автоматически заблокирован от конфликта записей."
											: "Главный компьютер ещё в сети. Выполнить принудительное аварийное переключение на резервный ПК?"
									}
									variant={
										standbyStatus?.canPromote || desktopStandbyStatus?.canPromote
											? "secondary"
											: "destructive-ghost"
									}
									size="sm"
									icon={<Server className="w-3.5 h-3.5 shrink-0" />}
									loading={busyAction === "promote_standby"}
									onConfirm={() => void handlePromoteStandby(!standbyStatus?.canPromote)}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									testId="warm-standby-promote-btn"
								/>
							)}
						</div>
					</div>
				</div>
			</DenteCard>
		</div>
	);
};
