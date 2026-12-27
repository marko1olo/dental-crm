/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit Billing, Checkout & Service Assembly Hook
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Связка завершенных услуг визита со счетом и кассой,
 * подготовка чека к оплате и переход к кассовому расчёту.
 */

import { useCallback } from "react";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { resolveActiveOfflineOrgScope } from "../../../../lib/orgScope";
import { resolveRealVisitId } from "../../../../lib/resolveRealVisitId";
import { buildPendingCheckoutStorageKey } from "../../../../views/financeView/hooks/useFinancePendingCheckoutAndPayment";
import { buildClinicHashUrl } from "../../../../router/routeResolver";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useVisitStore } from "../../../../store/visitStore";
import { completeClinicalVisitAndAssembleEstimate } from "../../clinicalVisitWorkflow";
import { assembleVisitStoreCompletedServices } from "../../useVisitCompletion";
import type { VisitViewProps } from "../types";

export interface UseVisitBillingStateParams {
	activePatient: VisitViewProps["activePatient"];
	activeAppointment: VisitViewProps["activeAppointment"];
	activeDoctor: VisitViewProps["activeDoctor"];
	dashboard: VisitViewProps["dashboard"];
	visitNoteForm: VisitViewProps["visitNoteForm"];
	updateVisitNoteField: VisitViewProps["updateVisitNoteField"];
	flushPendingVisitSaves: VisitViewProps["flushPendingVisitSaves"];
}

function readDashboardActiveDoctorName(dashboard: VisitViewProps["dashboard"]): string | undefined {
	if (!isPlainRecord(dashboard)) return undefined;
	const activeDoctor = Reflect.get(dashboard, "activeDoctor");
	if (!isPlainRecord(activeDoctor)) return undefined;
	const fullName = Reflect.get(activeDoctor, "fullName");
	return typeof fullName === "string" && fullName.trim() ? fullName.trim() : undefined;
}

export async function executeFinishVisitBillingFlow({
	activePatient,
	activeAppointment,
	activeDoctor,
	dashboard,
	visitNoteForm,
	flushPendingVisitSaves,
}: Omit<UseVisitBillingStateParams, "updateVisitNoteField">): Promise<boolean> {
	if (typeof flushPendingVisitSaves === "function") {
		await flushPendingVisitSaves();
	}

	if (typeof window === "undefined") {
		return false;
	}

	const patientId = activePatient?.id?.trim();
	if (!patientId) {
		showToast("Выберите пациента, чтобы завершить приём и перейти в кассу.", "warning");
		return false;
	}

	const financeHash = buildClinicHashUrl({ view: "finance", entityId: patientId });
	const triggerDetail: { promise?: Promise<boolean>; handled?: boolean } = {};
	emitClinicEvent("visit:trigger-complete", triggerDetail);

	if (triggerDetail.handled && triggerDetail.promise) {
		const ok = await triggerDetail.promise;
		if (ok && window.location.hash !== financeHash) {
			navigateClinicHash(financeHash);
		}
		return ok;
	}

	try {
		// Если вкладка ЭМК не смонтирована, собираем реальную смету визита и сохраняем её до перехода в кассу
		const effectiveVisitId = resolveRealVisitId(dashboard, activeAppointment);
		const effectivePatientName = activePatient?.fullName?.trim() || activePatient?.name?.trim() || undefined;
		const effectiveDoctorName =
			activeDoctor?.fullName?.trim() || readDashboardActiveDoctorName(dashboard) || undefined;
		const additionalServices = assembleVisitStoreCompletedServices();
		const result = await completeClinicalVisitAndAssembleEstimate({
			visitId: effectiveVisitId,
			patientId,
			patientName: effectivePatientName,
			doctorName: effectiveDoctorName,
			diary: {
				anamnesis: visitNoteForm?.anamnesis?.trim() || undefined,
				statusLocalis: visitNoteForm?.objectiveStatus?.trim() || undefined,
				diagnosisIcd10: visitNoteForm?.diagnosis?.trim() || undefined,
				treatmentDescription: visitNoteForm?.treatmentPlan?.trim() || undefined,
			},
			additionalServices,
		});

		const activeOrgId = resolveActiveOfflineOrgScope(
			dashboard?.clinicSettings?.profile?.organizationId ??
				(activePatient && typeof Reflect.get(activePatient, "organizationId") === "string"
					? String(Reflect.get(activePatient, "organizationId"))
					: null),
		);
		const pendingCheckout = {
			patientId,
			organizationId: activeOrgId,
			...(effectivePatientName ? { patientName: effectivePatientName } : {}),
			...(effectiveVisitId ? { visitId: effectiveVisitId } : {}),
			services: result.items,
			totalDueRub: result.totalNetRub,
			receiptNumber: result.receiptNumber,
			timestamp: Date.now(),
		};
		const pendingCheckoutKey = buildPendingCheckoutStorageKey(activeOrgId);

		try {
			sessionStorage.setItem(pendingCheckoutKey, JSON.stringify(pendingCheckout));
			localStorage.setItem(pendingCheckoutKey, JSON.stringify(pendingCheckout));
		} catch (err) {
			clientLogger.warn("Failed to write pending checkout to storage", err, { module: "useVisitBillingState" });
		}

		emitClinicEvent("pending-checkout:ready", pendingCheckout);
		if (window.location.hash !== financeHash) {
			navigateClinicHash(financeHash);
		}
		return true;
	} catch (err) {
		clientLogger.error("Ошибка расчёта сметы при закрытии приёма", err, { module: "useVisitBillingState" });
		showToast("Не удалось сформировать смету приёма. Повторите попытку.", "error", 5000);
		return false;
	}
}

export function useVisitBillingState({
	activePatient,
	activeAppointment,
	activeDoctor,
	dashboard,
	visitNoteForm,
	updateVisitNoteField: _updateVisitNoteField,
	flushPendingVisitSaves,
}: UseVisitBillingStateParams) {
	const handleFinishVisitAction = useCallback(async () => {
		await executeFinishVisitBillingFlow({
			activePatient,
			activeAppointment,
			activeDoctor,
			dashboard,
			visitNoteForm,
			flushPendingVisitSaves,
		});
	}, [flushPendingVisitSaves, visitNoteForm, activePatient, activeAppointment, activeDoctor, dashboard]);

	const onAddServiceToTooth = useCallback(
		(
			svc: Parameters<
				ReturnType<typeof useVisitStore.getState>["addCompletedService"]
			>[0],
		) => {
			useVisitStore.getState().addCompletedService(svc);
		},
		[],
	);

	return {
		handleFinishVisitAction,
		onAddServiceToTooth,
	};
}
