import { useEffect, useRef, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../utils/logger";
import type { NextOpenBookingDate } from "../BookingSlotsEmptyState";
import type { BookingSlotItem } from "../contracts/bookingContracts";
import { formatBookingShortDate, shiftBookingYmd } from "../engine/bookingCalendarUtils";

interface RawSlotDto {
	time: string;
	startsAt: string;
	endsAt: string;
	availableDoctorIds: string[];
}

function isRawSlotDto(value: unknown): value is RawSlotDto {
	if (!isPlainRecord(value)) return false;
	return (
		typeof value.time === "string" &&
		typeof value.startsAt === "string" &&
		typeof value.endsAt === "string" &&
		Array.isArray(value.availableDoctorIds) &&
		value.availableDoctorIds.every((id) => typeof id === "string")
	);
}

const DEFAULT_PUBLIC_BOOKING_BASE_URL = "/api/public/booking";

export function parseBookingSlotHour(time: string): number | null {
	const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
	if (!match || !match[1] || !match[2]) return null;
	const hour = Number.parseInt(match[1], 10);
	const minute = Number.parseInt(match[2], 10);
	if (
		!Number.isInteger(hour) ||
		!Number.isInteger(minute) ||
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59
	) {
		return null;
	}
	return hour;
}

function buildPublicBookingEndpointUrl(apiBaseUrl: string, endpointPath: string, queryString: string): string {
	const normalizedBase = apiBaseUrl.trim().replace(/\/+$/, "") || DEFAULT_PUBLIC_BOOKING_BASE_URL;
	return `${normalizedBase}/${endpointPath}${queryString}`;
}

async function fetchBookingSlotsHttp(params: {
	readonly apiBaseUrl: string;
	readonly date: string;
	readonly doctorId: string | null;
	readonly organizationId: string;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<Response> {
	const {
		apiBaseUrl,
		date,
		doctorId,
		organizationId,
		signal,
		fetchImpl = fetch,
	} = params;
	const docParam = doctorId ? `&doctorId=${encodeURIComponent(doctorId)}` : "";
	const orgParam = `&organizationId=${encodeURIComponent(organizationId)}`;
	const queryString = `?date=${encodeURIComponent(date)}${docParam}${orgParam}`;
	const reqInit: RequestInit = signal ? { signal } : {};
	return fetchImpl(
		buildPublicBookingEndpointUrl(apiBaseUrl, "available-slots", queryString),
		reqInit,
	);
}

async function fetchNextOpenDateHttp(params: {
	readonly apiBaseUrl: string;
	readonly fromDate: string;
	readonly doctorId: string | null;
	readonly organizationId: string;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<Response> {
	const {
		apiBaseUrl,
		fromDate,
		doctorId,
		organizationId,
		signal,
		fetchImpl = fetch,
	} = params;
	const docParam = doctorId ? `&doctorId=${encodeURIComponent(doctorId)}` : "";
	const orgParam = `organizationId=${encodeURIComponent(organizationId)}`;
	const fromParam = `&fromDate=${encodeURIComponent(fromDate)}`;
	const reqInit: RequestInit = signal ? { signal } : {};
	return fetchImpl(
		buildPublicBookingEndpointUrl(apiBaseUrl, "next-open-date", `?${orgParam}${fromParam}${docParam}`),
		reqInit,
	);
}

type SlotsFetchOutcome =
	| { readonly kind: "slots"; readonly data: unknown }
	| { readonly kind: "closed"; readonly errorCode: string; readonly message: string };

export type NextOpenDateFetchResult =
	| { readonly kind: "ok"; readonly nextOpenDate: NextOpenBookingDate | null; readonly checkedDays: number }
	| { readonly kind: "error"; readonly status?: number | undefined; readonly message: string }
	| { readonly kind: "aborted" };

const NEXT_OPEN_CACHE_TTL_MS = 60_000;
const NEXT_OPEN_CACHE_MAX = 100;

interface NextOpenCacheEntry {
	readonly value: NextOpenBookingDate | null;
	readonly expiresAt: number;
}

const nextOpenDayCache = new Map<string, NextOpenCacheEntry>();

function readNextOpenCache(key: string): NextOpenBookingDate | null | undefined {
	const entry = nextOpenDayCache.get(key);
	if (!entry) return undefined;
	if (entry.expiresAt <= Date.now()) {
		nextOpenDayCache.delete(key);
		return undefined;
	}
	return entry.value;
}

function writeNextOpenCache(key: string, value: NextOpenBookingDate | null): void {
	if (nextOpenDayCache.size >= NEXT_OPEN_CACHE_MAX) {
		const oldestKey = nextOpenDayCache.keys().next().value;
		if (oldestKey !== undefined) {
			nextOpenDayCache.delete(oldestKey);
		}
	}
	nextOpenDayCache.set(key, { value, expiresAt: Date.now() + NEXT_OPEN_CACHE_TTL_MS });
}

export function __clearNextOpenDayCacheForTests(): void {
	nextOpenDayCache.clear();
}

export async function fetchNextOpenBookingDateResult(params: {
	readonly apiBaseUrl?: string | undefined;
	readonly effectiveOrgId: string;
	readonly selectedDate: string;
	readonly selectedDoctorId: string | null;
	readonly includeSelectedDate?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<NextOpenDateFetchResult> {
	const {
		apiBaseUrl = DEFAULT_PUBLIC_BOOKING_BASE_URL,
		effectiveOrgId,
		selectedDate,
		selectedDoctorId,
		includeSelectedDate = false,
		signal,
		fetchImpl = fetch,
	} = params;
	if (signal?.aborted) return { kind: "aborted" };

	const fromDate = includeSelectedDate
		? selectedDate
		: shiftBookingYmd(selectedDate, 1).ymd;
	const cacheKey = `${effectiveOrgId}|${selectedDoctorId ?? "any"}|${fromDate}`;
	const cached = readNextOpenCache(cacheKey);
	if (cached !== undefined) {
		return { kind: "ok", nextOpenDate: cached, checkedDays: 0 };
	}

	try {
		const res = await fetchNextOpenDateHttp({
			apiBaseUrl,
			fromDate,
			doctorId: selectedDoctorId,
			organizationId: effectiveOrgId,
			signal,
			fetchImpl,
		});
		let raw: unknown = null;
		try {
			raw = await res.json();
		} catch (jsonErr: unknown) {
			clientLogger.warn("[useBookingSlotsQuery] Invalid JSON from next-open-date", {
				fromDate,
				status: res.status,
				jsonErr,
			});
			return {
				kind: "error",
				status: res.status,
				message: "Не удалось прочитать ответ расписания клиники. Попробуйте обновить страницу.",
			};
		}
		const payload = unwrapApiEnvelope(raw);
		if (res.status === 429) {
			clientLogger.warn("[useBookingSlotsQuery] Rate limit hit on next-open-date", {
				fromDate,
			});
			return {
				kind: "error",
				status: 429,
				message: "Слишком много запросов. Подождите минуту и нажмите «Повторить».",
			};
		}
		if (!res.ok) {
			const errObj = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
			const msg =
				typeof errObj?.message === "string"
					? errObj.message
					: typeof errObj?.error === "string"
						? errObj.error
						: "Не удалось загрузить ближайшее доступное окно.";
			return { kind: "error", status: res.status, message: msg };
		}
		const rec = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
		const nextRaw = rec?.nextOpenDate;
		const checkedDays =
			typeof rec?.checkedDays === "number" && Number.isFinite(rec.checkedDays)
				? rec.checkedDays
				: 0;
		const found: NextOpenBookingDate | null =
			typeof nextRaw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(nextRaw)
				? {
						dateStr: nextRaw,
						label: formatBookingShortDate(nextRaw),
					}
				: null;
		writeNextOpenCache(cacheKey, found);
		return { kind: "ok", nextOpenDate: found, checkedDays };
	} catch (err: unknown) {
		if (err instanceof Error && err.name === "AbortError") {
			return { kind: "aborted" };
		}
		clientLogger.warn("[useBookingSlotsQuery] Failed requesting next-open-date", {
			fromDate,
			err,
		});
		return {
			kind: "error",
			message:
				err instanceof Error
					? err.message
					: "Сетевая ошибка при загрузке расписания клиники.",
		};
	}
}

export async function probeNextOpenBookingDate(params: {
	readonly apiBaseUrl?: string | undefined;
	readonly effectiveOrgId: string;
	readonly selectedDate: string;
	readonly selectedDoctorId: string | null;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<NextOpenBookingDate | null> {
	const result = await fetchNextOpenBookingDateResult({
		...params,
		includeSelectedDate: false,
	});
	return result.kind === "ok" ? result.nextOpenDate : null;
}

export function useBookingSlotsQuery(
	effectiveOrgId: string | null,
	apiBaseUrl: string = DEFAULT_PUBLIC_BOOKING_BASE_URL,
	selectedDate: string,
	selectedDoctorId: string | null,
	onAutoSelectInitialDate?: ((dateStr: string) => void) | undefined,
) {
	const [slots, setSlots] = useState<BookingSlotItem[]>([]);
	const [selectedSlot, setSelectedSlot] = useState<BookingSlotItem | null>(null);
	const [slotsLoading, setSlotsLoading] = useState(false);
	const [slotError, setSlotError] = useState<string | null>(null);
	const [closedDayMessage, setClosedDayMessage] = useState<string | null>(null);
	const [nextOpenDate, setNextOpenDate] = useState<NextOpenBookingDate | null>(null);
	const [retryTrigger, setRetryTrigger] = useState(0);
	const autoResolvedOrgRef = useRef<string | null>(null);
	const onAutoSelectRef = useRef(onAutoSelectInitialDate);
	onAutoSelectRef.current = onAutoSelectInitialDate;

	const refetch = () => setRetryTrigger((v) => v + 1);

	useEffect(() => {
		let isCancelled = false;
		if (!selectedDate || !effectiveOrgId) {
			setSlots([]);
			setSelectedSlot(null);
			setClosedDayMessage(null);
			setNextOpenDate(null);
			return;
		}

		setSlotsLoading(true);
		setSlotError(null);
		setClosedDayMessage(null);
		setNextOpenDate(null);

		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = setTimeout(() => {
			controller?.abort();
		}, 7000);

		const shouldAutoResolveInitial =
			Boolean(onAutoSelectRef.current) && autoResolvedOrgRef.current !== effectiveOrgId;

		const runQuery = async (): Promise<void> => {
			if (shouldAutoResolveInitial) {
				const initialResult = await fetchNextOpenBookingDateResult({
					apiBaseUrl,
					effectiveOrgId,
					selectedDate,
					selectedDoctorId,
					includeSelectedDate: true,
					signal: controller?.signal,
				});
				if (isCancelled || initialResult.kind === "aborted") return;
				autoResolvedOrgRef.current = effectiveOrgId;
				if (initialResult.kind === "ok") {
					if (!initialResult.nextOpenDate) {
						setSlots([]);
						setSelectedSlot(null);
						setSlotError(null);
						setClosedDayMessage("В этот день клиника не работает. Выберите другую дату.");
						setNextOpenDate(null);
						return;
					}
					if (initialResult.nextOpenDate.dateStr !== selectedDate) {
						onAutoSelectRef.current?.(initialResult.nextOpenDate.dateStr);
						return;
					}
				} else {
					setSlots([]);
					setSelectedSlot(null);
					setClosedDayMessage(null);
					setNextOpenDate(null);
					setSlotError(initialResult.message);
					return;
				}
			}

			const res = await fetchBookingSlotsHttp({
				apiBaseUrl,
				date: selectedDate,
				doctorId: selectedDoctorId,
				organizationId: effectiveOrgId,
				signal: controller?.signal,
			});
			let raw: unknown = null;
			try {
				raw = await res.json();
			} catch (jsonErr: unknown) {
				if (!res.ok) {
					throw new Error("На выбранную дату приём не ведётся");
				}
				throw jsonErr;
			}
			const payload = unwrapApiEnvelope(raw);
			const outcome: SlotsFetchOutcome = (() => {
				if (!res.ok) {
					const errObj = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
					const errorCode = typeof errObj?.error === "string" ? errObj.error : undefined;
					const errorMessage = typeof errObj?.message === "string" ? errObj.message : undefined;
					if (
						res.status === 409 &&
						(errorCode === "ClinicClosedThatDay" || errorCode === "ClinicHoursMisconfigured")
					) {
						return {
							kind: "closed",
							errorCode,
							message: errorMessage || "В этот день клиника не работает.",
						};
					}
					throw new Error(errorMessage || errorCode || "На выбранную дату приём не ведётся");
				}
				return { kind: "slots", data: payload };
			})();

			if (isCancelled) return;
			if (outcome.kind === "closed") {
				setSlots([]);
				setSelectedSlot(null);
				setSlotError(null);
				setClosedDayMessage(outcome.message);
				if (outcome.errorCode === "ClinicClosedThatDay") {
					const foundNext = await probeNextOpenBookingDate({
						apiBaseUrl,
						effectiveOrgId,
						selectedDate,
						selectedDoctorId,
						signal: controller?.signal,
					});
					if (!isCancelled) {
						setNextOpenDate(foundNext);
					}
				}
				return;
			}
			const data = outcome.data;
			setClosedDayMessage(null);
			setNextOpenDate(null);
			const rawSlots = Array.isArray(data) ? data.filter(isRawSlotDto) : [];
			const mapped: BookingSlotItem[] = rawSlots.flatMap((item) => {
				const hour = parseBookingSlotHour(item.time);
				if (hour === null) {
					clientLogger.warn("[useBookingSlotsQuery] Skipping slot with invalid time format", {
						time: item.time,
					});
					return [];
				}
				const period: "morning" | "afternoon" | "evening" = hour < 12 ? "morning" : hour < 16 ? "afternoon" : "evening";
				return [{ time: item.time, startsAt: item.startsAt, endsAt: item.endsAt, period, availableDoctorIds: item.availableDoctorIds }];
			});
			if (mapped.length > 0) {
				setSlots(mapped);
				setSelectedSlot((prev) => (prev && mapped.some((s) => s.time === prev.time) ? mapped.find((s) => s.time === prev.time) || mapped[0] || null : mapped[0] || null));
				setSlotError(null);
			} else {
				setSlots([]);
				setSelectedSlot(null);
				setSlotError(null);
			}
		};

		runQuery()
			.catch((err: unknown) => {
				if (isCancelled) return;
				let message = "Сетевая ошибка при загрузке расписания. Пожалуйста, позвоните в клинику.";
				if (err instanceof Error && err.name === "AbortError") {
					message = "Таймаут соединения с клиникой. Проверьте интернет или позвоните администратору.";
				} else if (typeof navigator !== "undefined" && !navigator.onLine) {
					message = "Отсутствует подключение к интернету (автономный режим). Пожалуйста, позвоните в клинику.";
				} else if (err instanceof Error && err.message) {
					message = err.message;
				}
				setSlots([]);
				setSelectedSlot(null);
				setClosedDayMessage(null);
				setNextOpenDate(null);
				setSlotError(message);
			})
			.finally(() => {
				clearTimeout(timeoutId);
				if (!isCancelled) setSlotsLoading(false);
			});

		return () => {
			isCancelled = true;
			clearTimeout(timeoutId);
			controller?.abort();
		};
	}, [effectiveOrgId, selectedDate, selectedDoctorId, apiBaseUrl, retryTrigger]);

	return {
		slots,
		selectedSlot,
		slotsLoading,
		slotError,
		closedDayMessage,
		nextOpenDate,
		setSlotError,
		setSelectedSlot,
		refetch,
	};
}
