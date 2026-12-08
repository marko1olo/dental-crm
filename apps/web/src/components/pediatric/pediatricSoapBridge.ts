import { emitClinicEvent } from "../../lib/clinicEventBus";
import { clientLogger } from "../../services/logging/clientLogger";
/**
 * DENTE Dental CRM — Pediatric SOAP Protocol Dispatch Bridge
 * apps/web/src/components/pediatric/pediatricSoapBridge.ts
 *
 * Dispatches clinical protocols (ICD-10, status localis, treatment description)
 * into active clinical diaries via standard DOM CustomEvent.
 */

export interface PediatricSoapProtocolPayload {
	diagnosisIcd10: string;
	statusLocalis: string;
	treatmentDescription: string;
	summary?: string;
	mode?: string;
}

export function dispatchPediatricSoapProtocol(protocol: PediatricSoapProtocolPayload): boolean {
	try {
		if (typeof window !== "undefined") {
			emitClinicEvent("soap:apply-protocol", {
						soap: {
							diagnosisIcd10: protocol.diagnosisIcd10,
							statusLocalis: protocol.statusLocalis,
							treatmentDescription: protocol.treatmentDescription,
						},
						immediate: true,
						mode: "smart_append",
					});
			return true;
		}
	} catch (err: unknown) {
		clientLogger.debug("dispatchPediatricSoapProtocol skipped in non-browser environment", err, { module: "pediatricSoapBridge" });
	}
	return false;
}
