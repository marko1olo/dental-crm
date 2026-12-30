/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterFiscalSagaPanel.tsx
 *
 * V3-F1/F2 Cashbox Reconciliation & Branch Offline Lease Reserve Panel inside CashRegisterShiftSection.
 * Displays fiscal sagas requiring verification ("Проверить статус в кассе", "Сформировать чек коррекции")
 * and active branch offline deposit leases ("Резерв автономной кассы").
 * Zero dev jargon, 0px noise when all checks are confirmed, never uses Primary CTA slot.
 */

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, RefreshCw, ShieldAlert, WifiOff } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore.js";
import { countLabel } from "../../../lib/russianPlural.js";
import { DenteBadge } from "../../ui/DenteBadge.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteInlineConfirm } from "../../ui/DenteInlineConfirm.js";
import { DenteMoney } from "../../ui/DenteMoney.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";
import { showToast } from "../../GlobalToast.js";
import { retryTransactionFiscalizeApi } from "../../../services/cashboxApi.js";
import { CashRegisterManualCorrectionPanel } from "./CashRegisterManualCorrectionPanel.js";
import {
	fetchActiveBranchLease,
	fetchFiscalSagas,
	formatFiscalSagaStateHuman,
	issueFiscalSagaCorrection,
	probeFiscalSagaFn,
	refreshBranchLease,
	revokeBranchLease,
	settleBranchLease,
	type BranchDepositEscrowReserveDto,
	type BranchOfflineLeaseDto,
	type FiscalSagaAttemptDto,
} from "../v3F1F2CashboxApi.js";

export interface CashRegisterFiscalSagaPanelProps {
	readonly isShiftActive: boolean;
	readonly canManageBranchLease?: boolean | undefined;
	readonly clinicId?: string | undefined;
	readonly cashierFullName?: string | undefined;
	readonly patientId?: string | undefined;
}

export const CashRegisterFiscalSagaPanel: React.FC<CashRegisterFiscalSagaPanelProps> = ({
	isShiftActive,
	canManageBranchLease = true,
	clinicId,
	cashierFullName,
	patientId,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const [sagas, setSagas] = useState<readonly FiscalSagaAttemptDto[]>([]);
	const [leases, setLeases] = useState<readonly BranchOfflineLeaseDto[]>([]);
	const [reserves, setReserves] = useState<readonly BranchDepositEscrowReserveDto[]>([]);
	const [loading, setLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [busySagaId, setBusySagaId] = useState<string | null>(null);
	const [busyLeaseId, setBusyLeaseId] = useState<string | null>(null);
	const [showAllSagas, setShowAllSagas] = useState(false);
	const [correctionBasis, setCorrectionBasis] = useState<"self_detected" | "fns_prescription">(
		"self_detected",
	);

	const loadAll = useCallback(async () => {
		if (typeof fetch !== "function") return;
		setLoading(true);
		setErrorMessage(null);
		try {
			const [sagasRes, leaseRes] = await Promise.all([
				fetchFiscalSagas(),
				canManageBranchLease
					? fetchActiveBranchLease(clinicId ? { clinicId } : undefined)
					: Promise.resolve({ ok: true as const, leases: [], reserves: [] }),
			]);
			setSagas(sagasRes);
			setLeases(leaseRes.leases);
			setReserves(leaseRes.reserves);
		} catch (err: unknown) {
			setErrorMessage(
				err instanceof Error ? err.message : "Не удалось загрузить состояние сверки чеков",
			);
		} finally {
			setLoading(false);
		}
	}, [canManageBranchLease, clinicId]);

	useEffect(() => {
		void loadAll();
	}, [loadAll, isShiftActive]);

	const handleProbeSaga = async (sagaId: string) => {
		setBusySagaId(sagaId);
		try {
			const updated = await probeFiscalSagaFn(sagaId, {});
			setSagas((prev) => prev.map((item) => (item.id === sagaId ? updated : item)));
			const human = formatFiscalSagaStateHuman(updated.state);
			showToast(`Статус чека обновлён: ${human.label}`, "info");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось проверить статус чека в кассе",
				"error",
			);
		} finally {
			setBusySagaId(null);
		}
	};

	const handleIssueCorrection = async (sagaId: string) => {
		setBusySagaId(sagaId);
		try {
			const updated = await issueFiscalSagaCorrection(sagaId, {
				correctionBasis,
			});
			setSagas((prev) => [updated, ...prev.filter((item) => item.id !== sagaId)]);
			showToast("Чек коррекции сформирован", "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось сформировать чек коррекции",
				"error",
			);
		} finally {
			setBusySagaId(null);
		}
	};

	const handleRetryTransactionFiscalize = async (sagaId: string) => {
		setBusySagaId(sagaId);
		try {
			await retryTransactionFiscalizeApi(sagaId);
			showToast("Чек отправлен на повторную печать", "success");
			void loadAll();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось повторить печать чека",
				"error",
			);
		} finally {
			setBusySagaId(null);
		}
	};

	const handleRefreshLease = async (lease: BranchOfflineLeaseDto) => {
		setBusyLeaseId(lease.id);
		try {
			const res = await refreshBranchLease({
				clinicId: lease.clinicId,
				deviceId: lease.deviceId,
				ttlMinutes: 240,
				maxOfflineReceipts: lease.maxOfflineReceipts,
				escrowRequests: [],
			});
			setLeases([res.lease]);
			setReserves(res.reserves);
			showToast("Резерв автономной кассы обновлён", "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось обновить резерв автономной кассы",
				"error",
			);
		} finally {
			setBusyLeaseId(null);
		}
	};

	const handleSettleLease = async (lease: BranchOfflineLeaseDto) => {
		setBusyLeaseId(lease.id);
		try {
			const leaseReserves = reserves.filter((r) => r.leaseId === lease.id);
			const res = await settleBranchLease({
				leaseId: lease.id,
				releaseUnusedEscrow: true,
				mutations: leaseReserves
					.filter((r) => r.spentOfflineKopecks > 0)
					.map((r) => ({
						mutationId: generateUuidV7(),
						walletSourceType:
							r.walletSourceType === "family_group" ? "family_group" : "patient_advance",
						walletId: r.walletId,
						spentKopecks: r.spentOfflineKopecks,
					})),
			});
			setLeases((prev) =>
				prev.map((item) => (item.id === lease.id ? res.lease : item)).filter((i) => i.status === "active"),
			);
			setReserves(res.reserves);
			showToast(
				res.overdraftDetected
					? "Резерв закрыт с предупреждением о превышении лимита"
					: "Резерв автономной кассы сверен и закрыт",
				res.overdraftDetected ? "warning" : "success",
			);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось сверить резерв автономной кассы",
				"error",
			);
		} finally {
			setBusyLeaseId(null);
		}
	};

	const handleRevokeLease = async (lease: BranchOfflineLeaseDto) => {
		setBusyLeaseId(lease.id);
		try {
			await revokeBranchLease({
				leaseId: lease.id,
				reason: "Отзыв резерва кассиром при закрытии смены",
			});
			setLeases((prev) => prev.filter((item) => item.id !== lease.id));
			setReserves((prev) => prev.filter((r) => r.leaseId !== lease.id));
			showToast("Резерв автономной кассы отозван", "info");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось отозвать резерв",
				"error",
			);
		} finally {
			setBusyLeaseId(null);
		}
	};

	const actionNeededSagas = sagas.filter(
		(s) => formatFiscalSagaStateHuman(s.state).needsOperatorAction,
	);
	const displayedSagas = showAllSagas ? sagas.slice(0, 10) : actionNeededSagas;

	return (
		<div className="space-y-2 sm:space-y-3" data-testid="cashbox-fiscal-saga-panel">
			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5 sm:space-y-2">
				<div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
					<div className="flex items-center gap-2">
						{actionNeededSagas.length > 0 ? (
							<ShieldAlert className="w-4 h-4 text-[var(--warn-fg)] shrink-0" />
						) : (
							<CheckCircle2 className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
						)}
						<span className="text-xs font-bold text-[var(--ink)]">
							Сверка чеков и резерв смены
						</span>
						<DenteBadge tone={actionNeededSagas.length > 0 ? "warning" : "success"}>
							{actionNeededSagas.length > 0
								? `Требуют проверки: ${actionNeededSagas.length}`
								: "Все чеки подтверждены"}
						</DenteBadge>
					</div>

					<div className="flex items-center gap-1.5">
						{sagas.length > 0 ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowAllSagas((prev) => !prev)}
							>
								{showAllSagas ? "Только требующие сверки" : `История (${sagas.length})`}
							</DenteButton>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={loading}
							onClick={() => void loadAll()}
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
							data-testid="btn-refresh-fiscal-sagas"
						>
							Обновить
						</DenteButton>
					</div>
				</div>

				{errorMessage ? (
					<DenteStatusBanner
						tone="warning"
						message={errorMessage}
						actionLabel="Повторить"
						onAction={() => void loadAll()}
					/>
				) : null}

				{displayedSagas.length > 0 ? (
					<div className="space-y-2 pt-1">
						{actionNeededSagas.length > 0 ? (
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
								<span className="text-[var(--ink-muted)]">Основание для чека коррекции:</span>
								<div className="w-60">
									<DenteSelect
										ariaLabel="Основание для чека коррекции"
										testId="select-correction-basis"
										value={correctionBasis}
										onChange={(val) => {
											if (val === "self_detected" || val === "fns_prescription") {
												setCorrectionBasis(val);
											}
										}}
										options={[
											{ value: "self_detected", label: "Обнаружено клиникой" },
											{ value: "fns_prescription", label: "По предписанию налоговой" },
										]}
									/>
								</div>
							</div>
						) : null}

						{displayedSagas.map((saga) => {
							const human = formatFiscalSagaStateHuman(saga.state);
							const isBusy = busySagaId === saga.id;
							return (
								<div
									key={saga.id}
									className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs"
									data-testid={`fiscal-saga-row-${saga.id}`}
								>
									<div className="min-w-0 flex-1 space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<DenteBadge tone={human.tone}>{human.label}</DenteBadge>
											<DenteMoney
												kopecks={saga.receiptTotalKopecks}
												showKopecks
												size="sm"
												align="left"
											/>
											{saga.confirmedFdNumber ? (
												<span className="text-[11px] font-mono text-[var(--ink-muted)]">
													ФД №{saga.confirmedFdNumber}
												</span>
											) : null}
										</div>
										{saga.errorMessage ? (
											<p className="m-0 text-[11px] text-[var(--ink-muted)] break-words">
												{saga.errorMessage}
											</p>
										) : null}
									</div>

									{human.needsOperatorAction ? (
										<div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={isBusy}
												onClick={() => void handleProbeSaga(saga.id)}
												data-testid={`btn-probe-saga-${saga.id}`}
											>
												Проверить статус в кассе
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={isBusy}
												onClick={() => void handleRetryTransactionFiscalize(saga.id)}
												data-testid={`btn-retry-saga-${saga.id}`}
											>
												Повторить печать
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={isBusy}
												onClick={() => void handleIssueCorrection(saga.id)}
												data-testid={`btn-correct-saga-${saga.id}`}
											>
												Сформировать чек коррекции
											</DenteButton>
										</div>
									) : null}
								</div>
							);
						})}
					</div>
				) : null}

				<CashRegisterManualCorrectionPanel
					correctionBasis={correctionBasis}
					onCorrectionBasisChange={setCorrectionBasis}
					cashierFullName={cashierFullName}
					defaultPatientId={patientId}
					onCompleted={() => {
						void loadAll();
					}}
				/>
			</div>

			{canManageBranchLease && leases.length > 0 ? (
				<div
					className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5 text-xs"
					data-testid="branch-offline-lease-panel"
				>
					{(() => {
						const nowMs = Date.now();
						const activeCount = leases.filter((l) => {
							const t = new Date(l.expiresAt).getTime();
							return Number.isNaN(t) || t > nowMs;
						}).length;
						const expiredCount = leases.length - activeCount;
						return (
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<WifiOff className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
									<span className="font-bold text-[var(--ink)]">Резерв автономной кассы</span>
									<DenteBadge tone={expiredCount > 0 && activeCount === 0 ? "warning" : "info"}>
										{activeCount > 0
											? `Активен: ${activeCount}`
											: `Срок истёк: ${expiredCount}`}
									</DenteBadge>
								</div>
							</div>
						);
					})()}

					{leases.map((lease) => {
						const leaseReserves = reserves.filter((r) => r.leaseId === lease.id);
						const totalReservedKop = leaseReserves.reduce(
							(acc, r) => acc + r.offlineSpendReserveKopecks,
							0,
						);
						const totalSpentKop = leaseReserves.reduce(
							(acc, r) => acc + r.spentOfflineKopecks,
							0,
						);
						const isBusy = busyLeaseId === lease.id;
						const parsedExpires = new Date(lease.expiresAt);
						const isExpired =
							!Number.isNaN(parsedExpires.getTime()) && parsedExpires.getTime() <= Date.now();

						return (
							<div
								key={lease.id}
								className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2"
								data-testid={`branch-lease-row-${lease.id}`}
								data-device-id={lease.deviceId}
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="space-y-0.5">
										<div className="font-semibold text-[var(--ink)]">
											Локальная касса · лимит {countLabel(lease.maxOfflineReceipts, "чек", "чека", "чеков")}
										</div>
										<div className="text-[11px] text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
											<span>
												{isExpired ? "Срок истёк:" : "Действует до:"}{" "}
												{Number.isNaN(parsedExpires.getTime())
													? "—"
													: formatInClinicTz(parsedExpires, resolvedClinicTz, "DD.MM.YYYY HH:mm")}
											</span>
											{leaseReserves.length > 0 ? (
												<span className="inline-flex items-center gap-1">
													<span>Резерв депозитов:</span>
													<DenteMoney kopecks={totalReservedKop} size="xs" />
													<span>(израсходовано</span>
													<DenteMoney kopecks={totalSpentKop} size="xs" />
													<span>)</span>
												</span>
											) : null}
										</div>
									</div>

									<div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isBusy}
											onClick={() => void handleRefreshLease(lease)}
											data-testid={`btn-refresh-lease-${lease.id}`}
										>
											Продлить резерв
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isBusy}
											onClick={() => void handleSettleLease(lease)}
											data-testid={`btn-settle-lease-${lease.id}`}
										>
											Сверить резерв
										</DenteButton>
										<DenteInlineConfirm
											triggerLabel="Отозвать"
											confirmLabel="Подтвердить отзыв"
											question="Отозвать автономный резерв этой кассы?"
											variant="destructive"
											className="dente-destructive-readable"
											loading={isBusy}
											onConfirm={() => void handleRevokeLease(lease)}
										/>
									</div>
								</div>
							</div>
						);
					})}
				</div>
			) : null}
		</div>
	);
};
