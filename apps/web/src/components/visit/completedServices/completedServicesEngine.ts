import { clientLogger } from "../../../services/logging/clientLogger";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function dispatchAddServicesToInvoice(payload: unknown): void {
	try {
		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", payload);
		}
	} catch (err) {
		clientLogger.warn("dente-add-services-to-invoice dispatch error", err, { module: "completedServicesEngine" });
	}
}

export function formatToothBadgeMsg(selectedTooth: string | null): string {
	if (!selectedTooth) return "";
	return selectedTooth.includes(",")
		? ` (зубы ${selectedTooth})`
		: ` (зуб ${selectedTooth})`;
}
