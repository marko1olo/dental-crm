import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/GlobalToast";
import { DenteSkeleton, DenteStatusBanner } from "../../components/ui";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { useSettingsStore } from "../../store/settingsStore";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { AttributedPaymentsModal } from "./AttributedPaymentsModal";
import { AutopilotActionFeed } from "./AutopilotActionFeed";
import { AutopilotEnginesGrid } from "./AutopilotEnginesGrid";
import { RevenueAutopilotHeader } from "./RevenueAutopilotHeader";
import { RevenueKpiStrip } from "./RevenueKpiStrip";
import {
	createClinicalHandoffRequest,
	fetchRevenueCockpitSnapshot,
	launchGapOfferWaveRequest,
	resolveNpsFeedbackRequest,
	runRevenueGrowthTickRequest,
	sendCallRescueRequest,
	stopAutopilotSequenceRequest,
	toggleAutopilotSettingRequest,
} from "./revenueAutopilotApi";
import {
	CIRCUIT_SETTING_KEYS,
	type AutopilotCircuitKey,
	type AutopilotCockpitSnapshot,
	type CockpitPeriod,
} from "./revenueAutopilotContracts";
import "./revenueAutopilot.css";

export interface RevenueAutopilotViewProps {
	readonly isSoloDoctorOverride?: boolean | undefined;
	readonly initialSnapshot?: AutopilotCockpitSnapshot | undefined;
	readonly onNavigateToSettings?: (() => void) | undefined;
}

export const RevenueAutopilotView: React.FC<RevenueAutopilotViewProps> = ({
	isSoloDoctorOverride,
	initialSnapshot,
	onNavigateToSettings,
}) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const isSoloDoctor = isSoloDoctorOverride ?? storeClinicMode === "solo_doctor";

	const [period, setPeriod] = useState<CockpitPeriod>("30d");
	const [snapshot, setSnapshot] = useState<AutopilotCockpitSnapshot | null>(
		initialSnapshot ?? null,
	);
	const [isLoading, setIsLoading] = useState(!initialSnapshot);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [togglingKey, setTogglingKey] = useState<string | null>(null);
	const [busyItemId, setBusyItemId] = useState<string | null>(null);
	const [isRunningGrowthTick, setIsRunningGrowthTick] = useState(false);
	const [isCreatingHandoff, setIsCreatingHandoff] = useState(false);
	const [isReceiptsModalOpen, setIsReceiptsModalOpen] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	const triggerReload = useCallback(() => {
		setReloadSeq((n) => n + 1);
	}, []);

	useEffect(() => {
		if (initialSnapshot && reloadSeq === 0) {
			return;
		}
		const controller = new AbortController();
		if (snapshot === null) {
			setIsLoading(true);
		} else {
			setIsRefreshing(true);
		}
		setLoadError(null);

		fetchRevenueCockpitSnapshot(period, controller.signal, { isSoloDoctor })
			.then((data) => {
				if (!controller.signal.aborted) {
					setSnapshot(data);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось загрузить показатели автопилота";
				setLoadError(msg);
			})
			.finally(() => {
				if (!controller.signal.aborted) {
					setIsLoading(false);
					setIsRefreshing(false);
				}
			});

		return () => controller.abort();
	}, [period, reloadSeq, isSoloDoctor]);

	const handleToggleMaster = async () => {
		if (!snapshot) return;
		const nextValue = !snapshot.masterEnabled;
		const key = "autopilot.general.master_enabled";
		setTogglingKey(key);
		setSnapshot({ ...snapshot, masterEnabled: nextValue });
		try {
			await toggleAutopilotSettingRequest({ key, value: nextValue });
			showToast(
				nextValue
					? "Автопилот выручки включён"
					: "Автопилот поставлен на паузу",
				"success",
			);
		} catch (err: unknown) {
			setSnapshot({ ...snapshot, masterEnabled: !nextValue });
			showToast(
				err instanceof Error ? err.message : "Не удалось переключить автопилот",
				"error",
			);
		} finally {
			setTogglingKey(null);
		}
	};

	const handleToggleCircuit = async (
		circuit: AutopilotCircuitKey,
		nextValue: boolean,
	) => {
		if (!snapshot) return;
		const key = CIRCUIT_SETTING_KEYS[circuit];
		setTogglingKey(key);
		setSnapshot({
			...snapshot,
			circuits: { ...snapshot.circuits, [circuit]: nextValue },
		});
		try {
			await toggleAutopilotSettingRequest({ key, value: nextValue });
			showToast(
				nextValue ? "Контур автопилота включён" : "Контур поставлен на паузу",
				"info",
			);
		} catch (err: unknown) {
			setSnapshot({
				...snapshot,
				circuits: { ...snapshot.circuits, [circuit]: !nextValue },
			});
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить настройку контура",
				"error",
			);
		} finally {
			setTogglingKey(null);
		}
	};

	const handleActionConflictOrError = useCallback(
		(err: unknown, fallbackMessage: string): boolean => {
			if (err instanceof HttpResponseError && err.status === 409) {
				showToast(
					"Карточка уже обработана другим сотрудником — список обновлён",
					"info",
				);
				triggerReload();
				return true;
			}
			showToast(err instanceof Error ? err.message : fallbackMessage, "error");
			return false;
		},
		[triggerReload],
	);

	const handleResolveNps = async (params: {
		readonly npsId: string;
		readonly resolutionNote: string;
		readonly acknowledgeOnly: boolean;
	}) => {
		setBusyItemId(params.npsId);
		try {
			await resolveNpsFeedbackRequest(params);
			showToast(
				params.acknowledgeOnly
					? "Обращение взято в работу"
					: "Обращение по оценке закрыто",
				"success",
			);
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(err, "Не удалось обновить статус оценки");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleSendCallRescue = async (params: {
		readonly analysisId: string;
		readonly channel: "auto" | "whatsapp" | "telegram" | "sms";
		readonly messageText: string;
	}) => {
		setBusyItemId(params.analysisId);
		try {
			await sendCallRescueRequest(params);
			showToast("Приглашение со свободными окнами отправлено пациенту", "success");
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(err, "Не удалось отправить приглашение");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleDismissCall = async (analysisId: string) => {
		setBusyItemId(analysisId);
		try {
			await sendCallRescueRequest({
				analysisId,
				channel: "auto",
				dismiss: true,
			});
			showToast("Карточка звонка закрыта", "info");
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(err, "Не удалось закрыть карточку звонка");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleLaunchGapOffer = async (offerId: string) => {
		setBusyItemId(offerId);
		try {
			const res = await launchGapOfferWaveRequest(offerId);
			showToast(
				res.dispatched
					? `Отправлено приглашений: ${res.sentClaimsCount}`
					: "Свободных кандидатов для волны пока нет",
				res.dispatched ? "success" : "info",
			);
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(err, "Не удалось запустить волну приглашений");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleStopSequence = async (sequenceId: string) => {
		setBusyItemId(sequenceId);
		try {
			await stopAutopilotSequenceRequest(sequenceId, "stopped_from_cockpit");
			showToast("Автоцепочка остановлена", "info");
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(err, "Не удалось остановить автоцепочку");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleRunGrowthTick = async () => {
		if (isRunningGrowthTick) return;
		setIsRunningGrowthTick(true);
		try {
			const res = await runRevenueGrowthTickRequest({
				includeHandoffs: !isSoloDoctor,
			});
			const enrolledTotal =
				res.growth.warrantyRecallsEnrolled +
				res.growth.ndflCampaignsEnrolled +
				res.growth.birthdayCongratsEnrolled +
				res.clinical.ztlEnrolled +
				res.clinical.osseointegrationEnrolled;
			showToast(
				enrolledTotal > 0
					? `Проверка завершена: добавлено сценариев — ${enrolledTotal}`
					: "Проверка завершена: новых напоминаний пока не требуется",
				enrolledTotal > 0 ? "success" : "info",
			);
			triggerReload();
		} catch (err: unknown) {
			handleActionConflictOrError(
				err,
				"Не удалось запустить проверку сценариев автопилота",
			);
		} finally {
			setIsRunningGrowthTick(false);
		}
	};

	const handleCreateHandoff = async (params: {
		readonly patientId: string;
		readonly fromDoctorId: string;
		readonly toDoctorId?: string | undefined;
		readonly targetSpecialty: string;
		readonly urgency: "urgent" | "routine" | "planned";
		readonly reason: string;
	}) => {
		setIsCreatingHandoff(true);
		try {
			await createClinicalHandoffRequest(params);
			showToast("Передача пациента создана", "success");
			triggerReload();
		} catch (err: unknown) {
			const resolvedConflict = handleActionConflictOrError(
				err,
				"Не удалось создать передачу пациента",
			);
			if (!resolvedConflict) {
				throw err;
			}
		} finally {
			setIsCreatingHandoff(false);
		}
	};

	const handleOpenSettings = () => {
		if (onNavigateToSettings) {
			onNavigateToSettings();
			return;
		}
		navigateClinicHash({ view: "settings", preserveParams: true });
	};

	return (
		<div className="dente-autopilot-shell" data-testid="revenue-autopilot-view">
			<RevenueAutopilotHeader
				period={period}
				onPeriodChange={setPeriod}
				masterEnabled={snapshot?.masterEnabled ?? true}
				quietHoursStart={snapshot?.quietHoursStart ?? "21:00"}
				quietHoursEnd={snapshot?.quietHoursEnd ?? "09:00"}
				isTogglingMaster={togglingKey === "autopilot.general.master_enabled"}
				isRefreshing={isRefreshing}
				isRunningGrowthTick={isRunningGrowthTick}
				onToggleMaster={() => void handleToggleMaster()}
				onRefresh={triggerReload}
				onRunGrowthTick={() => void handleRunGrowthTick()}
			/>

			{loadError ? (
				<DenteStatusBanner
					tone="warning"
					message="Не удалось обновить данные автопилота"
					detail={loadError}
					actionLabel="Повторить"
					onAction={triggerReload}
				/>
			) : null}

			{isLoading && !snapshot ? (
				<div className="space-y-3" data-testid="revenue-autopilot-skeleton">
					<DenteSkeleton variant="card" />
					<DenteSkeleton variant="row" />
					<DenteSkeleton variant="row" />
					<DenteSkeleton variant="row" />
				</div>
			) : snapshot ? (
				<>
					<RevenueKpiStrip
						earnedNetKopecks={snapshot.earnedNetKopecks}
						paidReceiptsCount={snapshot.attribution.items.length}
						potentialInWorkKopecks={snapshot.potentialInWorkKopecks}
						filledGapsCount={snapshot.filledGapsCount}
						filledGapsKopecks={snapshot.filledGapsKopecks}
						averageNpsRating={snapshot.averageNpsRating}
						negativeInterceptedCount={snapshot.negativeInterceptedCount}
						onOpenReceiptsModal={() => setIsReceiptsModalOpen(true)}
					/>

					<AutopilotEnginesGrid
						isSoloDoctor={isSoloDoctor}
						circuits={snapshot.circuits}
						overview={snapshot.overview}
						npsItems={snapshot.npsItems}
						calls={snapshot.calls}
						togglingKey={togglingKey}
						onToggleCircuit={(c, next) => void handleToggleCircuit(c, next)}
						onOpenSettings={handleOpenSettings}
					/>

					<AutopilotActionFeed
						isSoloDoctor={isSoloDoctor}
						npsItems={snapshot.npsItems}
						calls={snapshot.calls}
						offers={snapshot.overview.recentOffers}
						sequences={snapshot.sequences}
						handoffs={snapshot.handoffs ?? []}
						channels={snapshot.channels}
						outboxByStatus={snapshot.overview.outboxByStatus}
						busyItemId={busyItemId}
						isCreatingHandoff={isCreatingHandoff}
						onResolveNps={handleResolveNps}
						onSendCallRescue={handleSendCallRescue}
						onDismissCall={handleDismissCall}
						onLaunchGapOffer={handleLaunchGapOffer}
						onStopSequence={handleStopSequence}
						onCreateHandoff={handleCreateHandoff}
					/>

					<AttributedPaymentsModal
						open={isReceiptsModalOpen}
						onClose={() => setIsReceiptsModalOpen(false)}
						report={snapshot.attribution}
					/>
				</>
			) : null}
		</div>
	);
};

export default RevenueAutopilotView;
