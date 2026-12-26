import { useEffect, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../utils/logger";
import type { BookingDoctorData } from "../contracts/bookingContracts";

interface RawDoctorDto {
	id: string;
	fullName: string;
	specialties?: string[] | null;
	experienceYears?: number | null;
	rating?: number | null;
	reviewsCount?: number | null;
	bio?: string | null;
	avatarUrl?: string | null;
}

function isRawDoctorDto(value: unknown): value is RawDoctorDto {
	if (!isPlainRecord(value)) return false;
	return typeof value.id === "string" && typeof value.fullName === "string";
}

export function useBookingDoctorsQuery(effectiveOrgId: string | null, apiBaseUrl: string) {
	const [loadedDoctors, setLoadedDoctors] = useState<BookingDoctorData[]>([]);
	const [doctorsLoading, setDoctorsLoading] = useState(false);

	useEffect(() => {
		if (!effectiveOrgId) return;
		let isCancelled = false;
		setDoctorsLoading(true);

		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = setTimeout(() => {
			controller?.abort();
		}, 7000);

		const fetchDoctors = async () => {
			const urls = [
				`${apiBaseUrl}/${effectiveOrgId}/doctors`,
				`${apiBaseUrl}/doctors`,
			];
			if (apiBaseUrl.includes("public/booking")) {
				urls.push(`/api/public-booking/${effectiveOrgId}/doctors`);
				urls.push(`/api/public-booking/doctors`);
			}

			for (const url of urls) {
				if (isCancelled) return null;
				try {
					const reqInit: RequestInit = controller ? { signal: controller.signal } : {};
					const res = await fetch(url, reqInit);
					if (res.ok) {
						let raw: unknown = null;
						try {
							raw = await res.json();
						} catch (jsonErr: unknown) {
							clientLogger.warn("[useBookingDoctorsQuery] Invalid JSON response", { url, jsonErr });
						}
						return unwrapApiEnvelope(raw);
					}
				} catch (err: unknown) {
					if (!isCancelled) {
						clientLogger.warn("[useBookingDoctorsQuery] Candidate endpoint failed", { url, err });
					}
				}
			}
			return null;
		};

		fetchDoctors()
			.then((data) => {
				if (isCancelled) return;
				if (Array.isArray(data)) {
					const mapped: BookingDoctorData[] = data.filter(isRawDoctorDto).map((d) => ({
						id: d.id,
						fullName: d.fullName,
						specialties: Array.isArray(d.specialties) && d.specialties.length > 0
							? d.specialties
							: ["Врач-стоматолог"],
						experienceYears: d.experienceYears ?? 0,
						rating: d.rating ?? 0,
						reviewsCount: d.reviewsCount ?? 0,
						categoryIds: ["all"],
						bio: d.bio ?? undefined,
						avatarUrl: d.avatarUrl ?? undefined,
					}));
					setLoadedDoctors(mapped);
				} else {
					setLoadedDoctors([]);
				}
			})
			.catch((err: unknown) => {
				if (!isCancelled) {
					clientLogger.warn("[useBookingDoctorsQuery] Doctors fetch failed", err);
					setLoadedDoctors([]);
				}
			})
			.finally(() => {
				clearTimeout(timeoutId);
				if (!isCancelled) setDoctorsLoading(false);
			});

		return () => {
			isCancelled = true;
			clearTimeout(timeoutId);
			controller?.abort();
		};
	}, [effectiveOrgId, apiBaseUrl]);

	return { loadedDoctors, doctorsLoading };
}
