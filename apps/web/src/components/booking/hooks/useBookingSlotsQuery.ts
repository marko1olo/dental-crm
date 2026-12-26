import { useEffect, useState } from "react";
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
	const isDefaultPublicBooking =
		!apiBaseUrl ||
		apiBaseUrl === DEFAULT_PUBLIC_BOOKING_BASE_URL ||
		apiBaseUrl === `${DEFAULT_PUBLIC_BOOKING_BASE_URL}/`;
	const queryString = `?date=${encodeURIComponent(date)}${docParam}${orgParam}`;
	const reqInit: RequestInit = signal ? { signal } : {};
	return fetchImpl(
		isDefaultPublicBooking
			? `/api/public/booking/available-slots${queryString}`
			: `${apiBaseUrl.replace(/\/+$/, "")}/available-slots${queryString}`,
		reqInit,
	);
}

type SlotsFetchOutcome =
	| { readonly kind: "slots"; readonly data: unknown }
	| { readonly kind: "closed"; readonly errorCode: string; readonly message: string };

const MAX_NEXT_OPEN_DAY_PROBES = 7;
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

export async function probeNextOpenBookingDate(params: {
	readonly apiBaseUrl?: string | undefined;
	readonly effectiveOrgId: string;
	readonly selectedDate: string;
	readonly selectedDoctorId: string | null;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly maxDays?: number | undefined;
}): Promise<NextOpenBookingDate | null> {
	const {
		apiBaseUrl = DEFAULT_PUBLIC_BOOKING_BASE_URL,
		effectiveOrgId,
		selectedDate,
		selectedDoctorId,
		signal,
		fetchImpl = fetch,
		maxDays = MAX_NEXT_OPEN_DAY_PROBES,
	} = params;
	const cacheKey = `${effectiveOrgId}|${selectedDoctorId ?? "any"}|${selectedDate}`;
	const cached = readNextOpenCache(cacheKey);
	if (cached !== undefined) return cached;

	for (let offset = 1; offset <= maxDays; offset++) {
		if (signal?.aborted) return null;
		const candidateDate = shiftBookingYmd(selectedDate, offset).ymd;
		try {
			const res = await fetchBookingSlotsHttp({
				apiBaseUrl,
				date: candidateDate,
				doctorId: selectedDoctorId,
				organizationId: effectiveOrgId,
				signal,
				fetchImpl,
			});
			if (res.status === 429) {
				clientLogger.warn("[useBookingSlotsQuery] Rate limit hit while probing next open day", {
					candidateDate,
				});
				return null;
			}
			let raw: unknown = null;
			try {
				raw = await res.json();
			} catch (jsonErr: unknown) {
				clientLogger.warn("[useBookingSlotsQuery] Invalid JSON while probing next open day", {
					candidateDate,
					jsonErr,
				});
				continue;
			}
			const payload = unwrapApiEnvelope(raw);
			if (res.ok && Array.isArray(payload) && payload.length > 0) {
				const found: NextOpenBookingDate = {
					dateStr: candidateDate,
					label: formatBookingShortDate(candidateDate),
				};
				writeNextOpenCache(cacheKey, found);
				return found;
			}
			if (res.status === 409) {
				continue;
			}
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") {
				return null;
			}
			clientLogger.warn("[useBookingSlotsQuery] Failed probing next open day", {
				candidateDate,
				err,
			});
			return null;
		}
	}

	writeNextOpenCache(cacheKey, null);
	return null;
}

export function useBookingSlotsQuery(
	effectiveOrgId: string | null,
	apiBaseUrl: string = DEFAULT_PUBLIC_BOOKING_BASE_URL,
	selectedDate: string,
	selectedDoctorId: string | null,
) {
	const [slots, setSlots] = useState<BookingSlotItem[]>([]);
	const [selectedSlot, setSelectedSlot] = useState<BookingSlotItem | null>(null);
	const [slotsLoading, setSlotsLoading] = useState(false);
	const [slotError, setSlotError] = useState<string | null>(null);
	const [closedDayMessage, setClosedDayMessage] = useState<string | null>(null);
	const [nextOpenDate, setNextOpenDate] = useState<NextOpenBookingDate | null>(null);
	const [retryTrigger, setRetryTrigger] = useState(0);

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

		const fetchSlots = async (): Promise<SlotsFetchOutcome> => {
			try {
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
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") {
					throw new Error("Таймаут соединения с клиникой. Проверьте интернет или позвоните администратору.");
				}
				if (typeof navigator !== "undefined" && !navigator.onLine) {
					throw new Error("Отсутствует подключение к интернету (автономный режим). Пожалуйста, позвоните в клинику.");
				}
				throw err instanceof Error ? err : new Error("Сетевая ошибка при загрузке расписания. Пожалуйста, позвоните в клинику.");
			}
		};

		fetchSlots()
			.then(async (outcome) => {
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
				if (rawSlots.length > 0) {
					const mapped: BookingSlotItem[] = rawSlots.map((item) => {
						const hour = Number.parseInt(item.time.split(":")[0] ?? "10", 10) || 10;
						const period: "morning" | "afternoon" | "evening" = hour < 12 ? "morning" : hour < 16 ? "afternoon" : "evening";
						return { time: item.time, startsAt: item.startsAt, endsAt: item.endsAt, period, availableDoctorIds: item.availableDoctorIds };
					});
					setSlots(mapped);
					setSelectedSlot((prev) => (prev && mapped.some((s) => s.time === prev.time) ? mapped.find((s) => s.time === prev.time) || mapped[0] || null : mapped[0] || null));
					setSlotError(null);
				} else {
					setSlots([]);
					setSelectedSlot(null);
					setSlotError(null);
				}
			})
			.catch((err: Error) => {
				if (isCancelled) return;
				setSlots([]);
				setSelectedSlot(null);
				setClosedDayMessage(null);
				setNextOpenDate(null);
				setSlotError(err.message || "На выбранную дату нет свободных окон для записи");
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
