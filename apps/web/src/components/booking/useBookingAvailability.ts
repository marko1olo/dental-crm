import { useCallback, useEffect, useState } from "react";
import { clientLogger } from "../../utils/logger";
import { fetchDefaultClinicOrgId } from "./engine/bookingWorkflowHelpers";
import { useBookingDoctorsQuery } from "./hooks/useBookingDoctorsQuery";
import { useBookingSlotsQuery } from "./hooks/useBookingSlotsQuery";

export interface UseBookingAvailabilityOptions {
	organizationId?: string | null;
	apiBaseUrl?: string;
	selectedDate: string;
	selectedDoctorId: string | null;
	onAutoSelectInitialDate?: ((dateStr: string) => void) | undefined;
}

export function useBookingAvailability({
	organizationId,
	apiBaseUrl = "/api/public/booking",
	selectedDate,
	selectedDoctorId,
	onAutoSelectInitialDate,
}: UseBookingAvailabilityOptions) {
	const [effectiveOrgId, setEffectiveOrgId] = useState<string | null>(organizationId ?? null);
	const [orgRetryToken, setOrgRetryToken] = useState(0);

	useEffect(() => {
		if (organizationId) {
			setEffectiveOrgId(organizationId);
			return;
		}
		let isCancelled = false;
		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = setTimeout(() => {
			controller?.abort();
		}, 7000);
		fetchDefaultClinicOrgId(apiBaseUrl, controller?.signal)
			.then((resolvedOrgId) => {
				if (!isCancelled && resolvedOrgId) setEffectiveOrgId(resolvedOrgId);
			})
			.catch((err: unknown) => {
				if (!isCancelled) {
					clientLogger.warn("[useBookingAvailability] Failed to resolve default clinic", err);
				}
			})
			.finally(() => {
				clearTimeout(timeoutId);
			});
		return () => {
			isCancelled = true;
			clearTimeout(timeoutId);
			controller?.abort();
		};
	}, [organizationId, apiBaseUrl, orgRetryToken]);

	const {
		loadedDoctors,
		doctorsLoading,
		doctorsError,
		reloadDoctors: triggerDoctorsReload,
	} = useBookingDoctorsQuery(effectiveOrgId, apiBaseUrl);

	const reloadDoctors = useCallback(() => {
		if (effectiveOrgId) {
			triggerDoctorsReload();
		} else {
			setOrgRetryToken((prev) => prev + 1);
		}
	}, [effectiveOrgId, triggerDoctorsReload]);

	const slotsQuery = useBookingSlotsQuery(
		effectiveOrgId,
		apiBaseUrl,
		selectedDate,
		selectedDoctorId,
		onAutoSelectInitialDate,
	);

	return {
		effectiveOrgId,
		loadedDoctors,
		doctorsLoading,
		doctorsError,
		reloadDoctors,
		...slotsQuery,
	};
}
