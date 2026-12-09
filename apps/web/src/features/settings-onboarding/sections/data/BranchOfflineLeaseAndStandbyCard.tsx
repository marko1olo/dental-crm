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
): { readonly label: string; readonly tone: "success" | "warning" | "danger" | "neutral" | "accent" } {
	if (status === "healthy") return { label: "Резерв готов", tone: "success" };
	if (status === "promoted") return { label: "Переключён", tone: "accent" };
	if (status === "lagging") return { label: "Синхронизация отстаёт", tone: "warning" };
	if (status === "primary_unreachable") return { label: "Главный ПК не отвечает", tone: "danger" };
	return { label: "Не настроен", tone: "neutral" };
}

/**
 * HYB-03 + HYB-04: Branch Offline Deposit Escrow Leases (0334) & Warm LAN Standby Console.
 * Strictly hidden (0px) in solo_doctor mode per Mandate 8n.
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
}) => {
	const isSoloDoctor =
		visibility?.isSoloDoctor === true || visibility?.clinicMode === "solo_doctor";

	const [leasesData, setLeasesData] = useState<ActiveBranchLeasesPayload | null>(
		initialLeasesData,
	);
	const [standbyStatus, setStandbyStatus] = useState<WarmStandbyClusterStatusDto | null>(
		initialStandbyStatus,
	);
	const [loading, setLoading] = useState<boolean>(
		!isSoloDoctor && !initialLeasesData && !initialStandbyStatus,
	);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyAction, setBusyAction] = useState<string | null>(null);

	const loadAll = useCallback(async () => {
		if (isSoloDoctor) return;
		setLoading(true);
		setLoadError(null);
		try {
			const [leaseRes, standbyRes] = await Promise.all([
				fetchActiveBranchOfflineLeases({ clinicId }),
				fetchWarmStandbyClusterStatus(),
			]);
			setLeasesData(leaseRes);
			setStandbyStatus(standbyRes);
		} catch (err: unknown) {
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось получить статус автономного резерва филиала.",
			);
		} finally {
			setLoading(false);
		}
	}, [clinicId, isSoloDoctor]);

	useEffect(() => {
		if (isSoloDoctor) return;
		if (initialLeasesData || initialStandbyStatus) return;
		void loadAll();
	}, [initialLeasesData, initialStandbyStatus, isSoloDoctor, loadAll]);

	const escrowSummary = useMemo(() => {
		const reserves = leasesData?.reserves ?? [];
		let reservedTotal = toExactKopecks(0);
		let spentTotal = toExactKopecks(0);
		for (const item of reserves) {
			if (item.status === "released") continue;
			reservedTotal = kopecksAdd(reservedTotal, toExactKopecks(item.offlineSpendReserveKopecks));
			spentTotal = kopecksAdd(spentTotal, toExactKopecks(item.spentOfflineKopecks));
		}
		const remaining = kopecksSub(reservedTotal, spentTotal);
		return {
			reservedKopecks: reservedTotal,
			spentKopecks: spentTotal,
			remainingKopecks: remaining > 0 ? remaining : toExactKopecks(0),
			activeWalletsCount: reserves.filter((r) => r.status !== "released").length,
		};
	}, [leasesData]);

	// Mandate 8n: 0px of multi-branch offline lease & LAN cluster UI in solo_doctor mode
	if (isSoloDoctor) {
		return null;
	}

	const primaryLease = leasesData?.leases[0] ?? null;
	const targetClinicId = primaryLease?.clinicId ?? clinicId;
	const firstStandby = standbyStatus?.standbyNodes[0] ?? null;
	const standbyBadge = resolveStandbyBadge(standbyStatus?.healthStatus);

	const handleRefreshLease = async () => {
		if (!targetClinicId) {
			showToast("Выберите филиал клиники для продления автономного резерва", "warning");
			return;
		}
		setBusyAction("refresh_lease");
		setLoadError(null);
		try {
			await refreshBranchOfflineLease({
				clinicId: targetClinicId,
				deviceId: primaryLease?.deviceId ?? resolveWorkstationDeviceId(),
				ttlMinutes: 240,
				maxOfflineReceipts: primaryLease?.maxOfflineReceipts ?? 500,
				escrowRequests: [],
			});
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

	const handlePromoteStandby = async (forceEmergency: boolean) => {
		if (!standbyStatus || !firstStandby) return;
		setBusyAction("promote_standby");
		setLoadError(null);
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
			showToast("Резервный компьютер переведён в режим главного сервера клиники", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось переключить резервный компьютер";
			setLoadError(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	return (
		<div className="space-y-4" data-testid="branch-offline-lease-and-standby-panel">
			<DenteStatusBanner
				tone="warning"
				message={loadError}
				actionLabel={loadError ? "Повторить" : undefined}
				onAction={loadError ? () => void loadAll() : undefined}
			/>

			<DenteCard padding="md">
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
						<div className="shrink-0">
							<DenteBadge tone={primaryLease ? "success" : "neutral"}>
								{primaryLease ? "Допуск активен" : "Не оформлен"}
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
								{primaryLease ? formatReadableDate(primaryLease.expiresAt, formatDateTime) : "Не выдано"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{primaryLease
									? `Лимит чеков: до ${primaryLease.maxOfflineReceipts}`
									: "Оформите допуск перед началом смены"}
							</div>
						</div>
					</div>

					<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-[var(--line)]">
						<span className="text-xs text-[var(--ink-muted)] inline-flex items-start gap-1.5 min-w-0 leading-snug">
							<Building2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
							<span>
								{primaryLease
									? `Устройство: ${formatWorkstationDisplayName(primaryLease.deviceId, clinicName)}`
									: "Оформите автономный допуск, чтобы филиал мог безопасно списывать депозиты без связи"}
							</span>
						</span>

						<div className="flex flex-wrap items-center gap-2 shrink-0">
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => void loadAll()}
								loading={loading}
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
								data-testid="branch-lease-reload-btn"
							>
								Обновить
							</DenteButton>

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
									testId="branch-lease-revoke-btn"
								/>
							) : null}

							<DenteButton
								variant="secondary"
								size="sm"
								loading={busyAction === "refresh_lease"}
								onClick={() => void handleRefreshLease()}
								leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
								data-testid="branch-lease-refresh-btn"
							>
								{primaryLease ? "Продлить резерв" : "Оформить допуск"}
							</DenteButton>
						</div>
					</div>
				</div>
			</DenteCard>

			<DenteCard padding="md">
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
										? `На связи (${standbyStatus.primaryNode.secondsSinceHeartbeat} сек назад)`
										: `Нет отклика ${standbyStatus.primaryNode.secondsSinceHeartbeat} сек`
									: "Ожидает регистрации"}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Резервный компьютер</div>
							<div className="text-sm font-semibold text-[var(--ink)] truncate">
								{firstStandby?.displayName ?? "Не подключён"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{firstStandby
									? firstStandby.replicationLagSeq === 0
										? "Копия полностью актуальна"
										: `Отставание копии: ${firstStandby.replicationLagSeq} изм.`
									: "Назначьте второй компьютер ресепшена"}
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Защита от конфликтов</div>
							<div className="text-sm font-semibold text-[var(--ink)]">
								{standbyStatus?.healthStatus === "promoted"
									? "Переключено на резерв"
									: standbyStatus?.primaryNode && firstStandby
										? "Активна"
										: "Ожидает резервный ПК"}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{standbyStatus?.primaryNode && firstStandby
									? "Автоматическая блокировка двойных записей при переключении"
									: "Включится сразу после подключения резервного ПК"}
							</div>
						</div>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
						<span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1.5">
							{standbyStatus?.healthStatus === "primary_unreachable" ? (
								<AlertTriangle className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" />
							) : (
								<Server className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
							)}
							{standbyStatus?.canPromote
								? "Главный компьютер не отвечает — можно безопасно перевести клинику на резервный ПК."
								: standbyStatus?.promoteBlockReason ??
									"Подключите второй компьютер как резервный, чтобы не терять смену при сбое."}
						</span>

						<div className="flex flex-wrap items-center gap-2">
							{!firstStandby ? (
								<DenteButton
									variant="secondary"
									size="sm"
									loading={busyAction === "register_standby"}
									onClick={() => void handleRegisterStandby()}
									leftIcon={<Server className="w-4 h-4 shrink-0" />}
									data-testid="warm-standby-register-btn"
								>
									Назначить этот ПК резервным
								</DenteButton>
							) : (
								<DenteInlineConfirm
									triggerLabel="Перевести на резервный ПК"
									confirmLabel="Сделать главным"
									question={
										standbyStatus?.canPromote
											? "Перевести работу клиники на резервный компьютер? Старый сервер будет автоматически заблокирован от конфликта записей."
											: "Главный компьютер ещё в сети. Выполнить принудительное аварийное переключение на резервный ПК?"
									}
									variant={standbyStatus?.canPromote ? "secondary" : "destructive-ghost"}
									size="sm"
									icon={<Server className="w-3.5 h-3.5 shrink-0" />}
									loading={busyAction === "promote_standby"}
									onConfirm={() => void handlePromoteStandby(!standbyStatus?.canPromote)}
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
