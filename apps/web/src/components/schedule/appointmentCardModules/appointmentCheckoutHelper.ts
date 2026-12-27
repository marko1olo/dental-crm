import type { Appointment } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { buildPendingCheckoutStorageKey } from "../../../views/financeView/hooks/useFinancePendingCheckoutAndPayment";

function readApptCheckoutProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

export function triggerAppointmentCheckout(
	appointment: Appointment,
	patientName: string,
	patientPhone?: string | null,
	patientId?: string | null,
) {
	const resolvedPatientId = patientId || appointment.patientId;
	if (resolvedPatientId) {
		usePatientStore.getState().setSelectedPatientId(resolvedPatientId);
	}

	const rawPrice =
		readApptCheckoutProp(appointment, "priceRub") ??
		readApptCheckoutProp(appointment, "amountRub") ??
		readApptCheckoutProp(appointment, "totalRub");
	const resolvedPriceRub =
		rawPrice !== null &&
		rawPrice !== undefined &&
		String(rawPrice).trim() !== "" &&
		Number.isFinite(Number(rawPrice))
			? Math.max(0, Number(rawPrice))
			: 2500;

	const realVisitId = resolveRealVisitId(
		useAppStore.getState().dashboard,
		appointment,
	);
	const activeOrgId = resolveActiveOfflineOrgScope(
		readOptionalStringProp(appointment, "organizationId") ??
			useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId,
	);
	const pendingCheckout = {
		patientId: resolvedPatientId || "",
		patientName,
		patientPhone: patientPhone || "",
		organizationId: activeOrgId,
		...(realVisitId ? { visitId: realVisitId } : {}),
		appointmentId: appointment.id,
		services: [
			{
				name: readOptionalStringProp(appointment, "serviceTitle") || appointment.comment || "Стоматологический приём",
				priceRub: resolvedPriceRub,
				quantity: 1,
				totalRub: resolvedPriceRub,
			},
		],
		totalDueRub: resolvedPriceRub,
		receiptNumber: `REC-${Date.now().toString().slice(-5)}`,
		timestamp: Date.now(),
		autoOpen: true,
	};

	const pendingCheckoutKey = buildPendingCheckoutStorageKey(activeOrgId);
	try {
		sessionStorage.setItem(
			pendingCheckoutKey,
			JSON.stringify(pendingCheckout),
		);
		localStorage.setItem(
			pendingCheckoutKey,
			JSON.stringify(pendingCheckout),
		);
	} catch (err) {
		clientLogger.warn("Write error", err, { module: "AppointmentCheckout" });
	}

	useAppStore.getState().setCurrentView("finance");
	navigateClinicHash({
		view: "finance",
		patientId: resolvedPatientId ?? undefined,
		visitId: realVisitId,
		preserveParams: true,
	});
	if (typeof window !== "undefined") {
		emitClinicEvent("pending-checkout:ready");
	}
	showToast(`Касса: оплата визита ${patientName}`, "info");
}
