/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit Protocol Sync & Continuity Intake Hook
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Синхронизация протокола приёма, автоподхват активного визита смены (Continuity Intake)
 * и приём этапов согласованного плана лечения в приём врача (Мандаты 8b, 8e, 8n).
 */

import { useEffect, useState, useCallback, useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { rublesToKopecks } from "@dental/shared";
import { formatDateIsoInTimeZone, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../../lib/queryClient";
import { useAppStore } from "../../../../store/appStore";
import { fetchPatientTreatmentPlansListApi } from "../../../../services/treatmentPlansApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { useVisitStore } from "../../../../store/visitStore";
import {
	formatStageItemForBilling,
	buildStageMedicalDiaryText,
} from "../../visitPlanStageHandoff";
import type { VisitLoadedTreatmentPlan, VisitViewProps } from "../types";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { onClinicEvent } from "../../../../lib/clinicEventBus";

export interface UseVisitProtocolSyncParams {
	activePatient: VisitViewProps["activePatient"];
	activeAppointment: VisitViewProps["activeAppointment"];
	dashboard: VisitViewProps["dashboard"];
	updateVisitNoteField: VisitViewProps["updateVisitNoteField"];
	flushPendingVisitSaves: VisitViewProps["flushPendingVisitSaves"];
	isQueueCockpitForced: boolean;
	setSelectedPatientId?: ((id: string) => void) | undefined;
	appLogic?: Record<string, unknown> | null | undefined;
}

export function selectContinuityPatientId(params: {
	readonly dashboard: VisitViewProps["dashboard"];
	readonly clinicTimezone: string;
	readonly now?: Date | undefined;
}): string | null {
	const { dashboard, clinicTimezone, now = new Date() } = params;
	const activeVisitPatientId =
		typeof dashboard?.activeVisit?.patientId === "string"
			? dashboard.activeVisit.patientId
			: undefined;
	if (activeVisitPatientId) {
		return activeVisitPatientId;
	}

	const todayIso =
		(typeof dashboard?.todayIso === "string" ? dashboard.todayIso : null) ||
		getClinicTodayYmd(clinicTimezone, now);
	const resolveApptYmd = (startsAt: string | null | undefined): string => {
		const raw = (startsAt || "").trim();
		if (!raw) return "";
		if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
		const parsed = new Date(raw);
		return Number.isNaN(parsed.getTime())
			? raw.slice(0, 10)
			: formatDateIsoInTimeZone(parsed, clinicTimezone);
	};
	const inProgressApp = (dashboard?.appointments || []).find((a) => {
		const st = String(a.status || "").toLowerCase();
		const dt = resolveApptYmd(a.startsAt);
		return (!dt || dt === todayIso) && (st === "in_treatment" || st === "in_chair" || st === "in_progress");
	});
	if (inProgressApp?.patientId) {
		return inProgressApp.patientId;
	}

	const scheduledApp = (dashboard?.appointments || []).find((a) => {
		const dt = resolveApptYmd(a.startsAt);
		return (!dt || dt === todayIso) && a.patientId;
	});
	if (scheduledApp?.patientId) {
		return scheduledApp.patientId;
	}

	if (dashboard?.patients && dashboard.patients.length > 0 && dashboard.patients[0]?.id) {
		return dashboard.patients[0].id;
	}
	return null;
}

export function useVisitProtocolSync({
	activePatient,
	activeAppointment,
	dashboard,
	updateVisitNoteField,
	flushPendingVisitSaves,
	isQueueCockpitForced,
	setSelectedPatientId,
	appLogic,
}: UseVisitProtocolSyncParams) {
	const [loadedTreatmentPlan, setLoadedTreatmentPlan] =
		useState<VisitLoadedTreatmentPlan | null>(null);
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeEffectiveTimezone = useEffectiveClinicTimezone();
	const propDashboardTz = dashboard?.clinicSettings?.profile?.timezone;
	const storeState = useAppStore.getState();
	const effectiveClinicTimezone = propDashboardTz
		? resolveEffectiveClinicTimezone({
				activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
					queryClient,
					storeState.activeClinicId,
					dashboard?.clinicSettings?.profile?.organizationId ??
						storeState.dashboard?.clinicSettings?.profile?.organizationId,
				),
				dashboardProfileTimezone: propDashboardTz,
				draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
			})
		: storeEffectiveTimezone;

	// Production PostgreSQL 18: загрузка согласованного плана лечения пациента
	useEffect(() => {
		if (!activePatient?.id) {
			setLoadedTreatmentPlan(null);
			return;
		}
		const patientId = activePatient.id;
		let cancelled = false;
		let currentController: AbortController | null = null;
		setLoadedTreatmentPlan(null);

		async function fetchPatientTreatmentPlan() {
			currentController?.abort();
			const controller = new AbortController();
			currentController = controller;
			try {
				const plans = await fetchPatientTreatmentPlansListApi(patientId, {
					signal: controller.signal,
				});
				if (cancelled || controller.signal.aborted) return;
				if (plans.length === 0) {
					setLoadedTreatmentPlan(null);
					return;
				}
				const typedPlans = plans as VisitLoadedTreatmentPlan[];
				const plan =
					typedPlans.find(
						(p) => p.status === "Approved" || p.status === "Active",
					) || typedPlans[0];
				if (plan) setLoadedTreatmentPlan(plan);
			} catch (err: unknown) {
				if (controller.signal.aborted || (typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")) {
					return;
				}
				clientLogger.debug("Non-blocking treatment plan load in visit sync", err, { module: "useVisitProtocolSync" });
			}
		}
		void fetchPatientTreatmentPlan();
		const handleReload = () => {
			void fetchPatientTreatmentPlan();
		};
		const unsubClinicEv_0 = onClinicEvent("treatment-plan:reload", () => { handleReload(); });
		return () => {
			cancelled = true;
			currentController?.abort();
			unsubClinicEv_0();
		};
	}, [activePatient?.id]);

	// Сквозная связка: приём события «Взять этап в работу визита»
	useEffect(() => {
		return onClinicEvent("treatment-plan:take-stage-to-visit", (rawDetail) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detail = rawDetail as {
				stage?: { title?: string; stageNumber?: number; items?: Array<Record<string, unknown>> };
				items?: Array<Record<string, unknown>>;
			};
			const { stage, items } = detail;
			const stageItems = items || stage?.items || [];
			if (stageItems.length > 0) {
				const stageTitle = stage?.title || (stage?.stageNumber ? `Этап ${stage.stageNumber}` : "План лечения");
				const diaryText = buildStageMedicalDiaryText(stageTitle, stageItems);
				if (typeof updateVisitNoteField === "function") {
					updateVisitNoteField("treatmentPlan", diaryText);
				}

				// Перенос каждой услуги в стор визита, одонтограмму и биллинг у кресла
				const store = useVisitStore.getState();
				const formattedItems = stageItems.map((it: Record<string, unknown>) =>
					formatStageItemForBilling(it),
				);
				for (const [idx, billingItem] of formattedItems.entries()) {
					const toothNum =
						(billingItem as { toothNumber?: number }).toothNumber ??
						(billingItem.toothCode ? Number.parseInt(String(billingItem.toothCode), 10) || undefined : undefined);
					const alreadyInStore = store.completedServices.some(
						(s) =>
							s.code804n === billingItem.code804n &&
							String(s.toothNumber ?? s.toothCode ?? "") === String(toothNum ?? billingItem.toothCode ?? ""),
					);
					if (!alreadyInStore) {
						store.addCompletedService({
							serviceId: String(stageItems[idx]?.id || `stage-srv-${Date.now()}-${idx}`),
							code804n: billingItem.code804n,
							name: billingItem.title,
							priceRub: billingItem.unitPriceRub,
							priceKopecks: rublesToKopecks(billingItem.unitPriceRub),
							discountRub: billingItem.discountRub,
							discountPercent: billingItem.discountPercent,
							quantity: billingItem.quantity || 1,
							category: String(stageItems[idx]?.category || "therapy"),
							...(toothNum !== undefined ? { toothNumber: toothNum } : {}),
							...(billingItem.toothCode ? { toothCode: String(billingItem.toothCode) } : {}),
						});
						emitClinicEvent("billing:add-item", {
									item: billingItem,
								});
					}
				}
				store.applyServicesToToothState({
					patientId: activePatient?.id,
					services: formattedItems.map((b) => ({
						code804n: b.code804n,
						title: b.title,
						price: b.unitPriceRub,
						toothNumber: (b as { toothNumber?: number }).toothNumber,
						toothCode: b.toothCode,
					})),
				});
				showToast(
					`Этап «${stageTitle}» взят в работу визита (${stageItems.length} услуг)`,
					"success",
					4000,
				);
			}
		});
	}, [updateVisitNoteField, activePatient?.id]);

	// Автоподхват активного приёма смены (Continuity Intake)
	useEffect(() => {
		if (activePatient || isQueueCockpitForced) return;
		const selectFn = setSelectedPatientId || (appLogic as { setSelectedPatientId?: (id: string) => void })?.setSelectedPatientId;
		if (typeof selectFn !== "function") return;

		const nextPatientId = selectContinuityPatientId({
			dashboard,
			clinicTimezone: effectiveClinicTimezone,
		});
		if (nextPatientId) {
			selectFn(nextPatientId);
		}
	}, [activePatient, isQueueCockpitForced, dashboard, setSelectedPatientId, appLogic, effectiveClinicTimezone]);

	const flushAll = useCallback(async () => {
		if (typeof flushPendingVisitSaves === "function") await flushPendingVisitSaves();
	}, [flushPendingVisitSaves]);

	useEffect(() => {
		window.addEventListener("beforeunload", flushAll);
		window.addEventListener("pagehide", flushAll);
		return () => {
			window.removeEventListener("beforeunload", flushAll);
			window.removeEventListener("pagehide", flushAll);
		};
	}, [flushAll]);

	return {
		loadedTreatmentPlan,
		flushAll,
	};
}
