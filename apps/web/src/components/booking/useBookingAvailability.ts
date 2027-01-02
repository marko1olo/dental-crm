import { useCallback, useEffect, useState } from "react";
import { clientLogger } from "../../utils/logger";
import { fetchDefaultClinicInfo, fetchPublicClinicInfoBootstrap } from "./engine/bookingWorkflowHelpers";
import { useBookingDoctorsQuery } from "./hooks/useBookingDoctorsQuery";
import { useBookingSlotsQuery } from "./hooks/useBookingSlotsQuery";

export interface UseBookingAvailabilityOptions {
	organizationId?: string | null;
	countryCode?: string | null | undefined;
	apiBaseUrl?: string;
	selectedDate: string;
	selectedDoctorId: string | null;
	onAutoSelectInitialDate?: ((dateStr: string) => void) | undefined;
}

export function useBookingAvailability({
	organizationId,
	countryCode,
	apiBaseUrl = "/api/public/booking",
	selectedDate,
	selectedDoctorId,
	onAutoSelectInitialDate,
}: UseBookingAvailabilityOptions) {
	const [effectiveOrgId, setEffectiveOrgId] = useState<string | null>(organizationId ?? null);
	const [resolvedCountryCode, setResolvedCountryCode] = useState<string | null>(countryCode ?? null);
	const [orgRetryToken, setOrgRetryToken] = useState(0);

	useEffect(() => {
		if (countryCode) {
			setResolvedCountryCode(countryCode.trim().toUpperCase());
		}
	}, [countryCode]);

	useEffect(() => {
		if (organizationId) {
			setEffectiveOrgId(organizationId);
			if (countryCode) return;
			let isCancelled = false;
			const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
			const timeoutId = setTimeout(() => {
				controller?.abort();
			}, 7000);
			fetchPublicClinicInfoBootstrap(apiBaseUrl, organizationId, controller?.signal)
				.then((info) => {
					if (!isCancelled && info.countryCode) {
						setResolvedCountryCode(info.countryCode);
					}
				})
				.catch((err: unknown) => {
					if (!isCancelled) {
						clientLogger.warn("[useBookingAvailability] Failed to resolve clinic countryCode", err);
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
		}
		let isCancelled = false;
		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = setTimeout(() => {
			controller?.abort();
		}, 7000);
		fetchDefaultClinicInfo(apiBaseUrl, controller?.signal)
			.then((info) => {
				if (isCancelled) return;
				if (info.organizationId) setEffectiveOrgId(info.organizationId);
				if (info.countryCode && !countryCode) setResolvedCountryCode(info.countryCode);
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
	}, [organizationId, countryCode, apiBaseUrl, orgRetryToken]);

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
		resolvedCountryCode,
		loadedDoctors,
		doctorsLoading,
		doctorsError,
		reloadDoctors,
		...slotsQuery,
	};
}
