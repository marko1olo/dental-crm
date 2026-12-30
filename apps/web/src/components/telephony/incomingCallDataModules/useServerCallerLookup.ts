import { useEffect, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import type { CallerLookupResult, IncomingCallPayload } from "../../../store/telephonyTypes";

function isNullableFiniteNumber(value: unknown): value is number | null {
	return value === null || (typeof value === "number" && Number.isFinite(value));
}

export function isCallerLookupResult(value: unknown): value is CallerLookupResult {
	return (
		isPlainRecord(value) &&
		typeof value.found === "boolean" &&
		isPlainRecord(value.financialSummary) &&
		isNullableFiniteNumber(value.financialSummary.balanceRub) &&
		isNullableFiniteNumber(value.financialSummary.debtRub) &&
		Array.isArray(value.somaticAlerts) &&
		Array.isArray(value.allergyAlerts) &&
		Array.isArray(value.acutePainAlerts)
	);
}
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface ServerCallerLookupState {
	serverLookup: CallerLookupResult | null;
	isServerLookupLoading: boolean;
}

export function useServerCallerLookup(
	currentCall: IncomingCallPayload | null,
): ServerCallerLookupState {
	const [serverLookup, setServerLookup] = useState<CallerLookupResult | null>(null);
	const [isServerLookupLoading, setIsServerLookupLoading] = useState(false);

	useEffect(() => {
		if (!currentCall?.phone && !currentCall?.patientId) {
			setServerLookup(null);
			setIsServerLookupLoading(false);
			return;
		}

		let isMounted = true;
		const controller = new AbortController();

		async function fetchCaller() {
			try {
				setIsServerLookupLoading(true);
				const params = new URLSearchParams();
				if (currentCall?.phone) params.set("phone", currentCall.phone);
				if (currentCall?.patientId) params.set("patientId", currentCall.patientId);

				const headers: Record<string, string> = {
					Accept: "application/json",
				};
				const clinicToken = readDenteClinicToken();
				const staffToken = readDenteStaffToken();
				if (clinicToken) headers["x-dente-clinic-token"] = clinicToken;
				if (staffToken) headers["x-dente-staff-token"] = staffToken;

				const res = await fetch(`/api/telephony/lookup?${params.toString()}`, {
					headers,
					signal: controller.signal,
				});

				if (!res.ok) {
					clientLogger.warn("[useServerCallerLookup] Caller lookup returned non-OK status", {
						status: res.status,
					});
					return;
				}
				const data: unknown = unwrapApiEnvelope(await res.json());
				if (isMounted && isCallerLookupResult(data)) {
					setServerLookup(data);
				} else if (isMounted) {
					clientLogger.warn("[useServerCallerLookup] Unexpected caller lookup payload shape");
				}
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") return;
				clientLogger.warn("[useServerCallerLookup] Caller lookup fallback to local store:", err);
			} finally {
				if (isMounted) {
					setIsServerLookupLoading(false);
				}
			}
		}

		fetchCaller();

		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [currentCall?.phone, currentCall?.patientId]);

	return { serverLookup, isServerLookupLoading };
}
