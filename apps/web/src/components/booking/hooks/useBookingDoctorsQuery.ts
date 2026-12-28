import { useCallback, useEffect, useState } from "react";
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

export type BookingDoctorsFetchOutcome =
	| { readonly kind: "ok"; readonly doctors: BookingDoctorData[] }
	| { readonly kind: "error"; readonly status?: number | undefined; readonly message: string }
	| { readonly kind: "aborted" };

export function buildBookingDoctorsCandidateUrls(
	effectiveOrgId: string,
	apiBaseUrl: string,
): string[] {
	const urls = [
		`${apiBaseUrl}/${effectiveOrgId}/doctors`,
		`${apiBaseUrl}/doctors`,
	];
	if (apiBaseUrl.includes("public/booking")) {
		urls.push(`/api/public-booking/${effectiveOrgId}/doctors`);
		urls.push(`/api/public-booking/doctors`);
	}
	return urls;
}

export async function fetchBookingDoctorsWithFallback(params: {
	readonly effectiveOrgId: string;
	readonly apiBaseUrl: string;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<BookingDoctorsFetchOutcome> {
	const fetchImpl = params.fetchImpl ?? fetch;
	const urls = buildBookingDoctorsCandidateUrls(params.effectiveOrgId, params.apiBaseUrl);
	let lastNetworkError: unknown = null;

	for (const url of urls) {
		if (params.signal?.aborted) {
			return { kind: "aborted" };
		}
		let res: Response;
		try {
			const reqInit: RequestInit = params.signal ? { signal: params.signal } : {};
			res = await fetchImpl(url, reqInit);
		} catch (err: unknown) {
			if (params.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
				return { kind: "aborted" };
			}
			lastNetworkError = err;
			clientLogger.warn("[useBookingDoctorsQuery] Candidate endpoint failed", { url, err });
			continue;
		}

		if (res.ok) {
			let raw: unknown;
			try {
				raw = await res.json();
			} catch (jsonErr: unknown) {
				clientLogger.warn("[useBookingDoctorsQuery] Invalid JSON response", { url, jsonErr });
				return {
					kind: "error",
					status: res.status,
					message: "Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.",
				};
			}
			const data = unwrapApiEnvelope(raw);
			if (!Array.isArray(data)) {
				return {
					kind: "error",
					status: res.status,
					message: "Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.",
				};
			}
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
			return { kind: "ok", doctors: mapped };
		}

		if (res.status === 404 || res.status === 405 || res.status === 501) {
			continue;
		}

		return {
			kind: "error",
			status: res.status,
			message:
				res.status === 429
					? "Слишком много запросов к расписанию. Подождите минуту и нажмите «Повторить»."
					: "Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.",
		};
	}

	if (lastNetworkError !== null) {
		return {
			kind: "error",
			message: "Проверьте соединение с интернетом и нажмите «Повторить» — или позвоните администратору.",
		};
	}

	return {
		kind: "error",
		status: 404,
		message: "Список специалистов сейчас не открылся — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.",
	};
}

export function useBookingDoctorsQuery(effectiveOrgId: string | null, apiBaseUrl: string) {
	const [loadedDoctors, setLoadedDoctors] = useState<BookingDoctorData[]>([]);
	const [doctorsLoading, setDoctorsLoading] = useState(false);
	const [doctorsError, setDoctorsError] = useState<string | null>(null);
	const [reloadToken, setReloadToken] = useState(0);

	const reloadDoctors = useCallback(() => {
		setReloadToken((prev) => prev + 1);
	}, []);

	useEffect(() => {
		if (!effectiveOrgId) {
			setDoctorsError(null);
			return;
		}
		let isCancelled = false;
		setDoctorsLoading(true);
		setDoctorsError(null);

		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = setTimeout(() => {
			controller?.abort();
		}, 7000);

		fetchBookingDoctorsWithFallback({
			effectiveOrgId,
			apiBaseUrl,
			signal: controller?.signal,
		})
			.then((outcome) => {
				if (isCancelled || outcome.kind === "aborted") return;
				if (outcome.kind === "ok") {
					setLoadedDoctors(outcome.doctors);
					setDoctorsError(null);
				} else {
					setLoadedDoctors([]);
					setDoctorsError(outcome.message);
				}
			})
			.catch((err: unknown) => {
				if (!isCancelled) {
					clientLogger.warn("[useBookingDoctorsQuery] Doctors fetch failed", err);
					setLoadedDoctors([]);
					setDoctorsError("Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.");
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
	}, [effectiveOrgId, apiBaseUrl, reloadToken]);

	return { loadedDoctors, doctorsLoading, doctorsError, reloadDoctors };
}
