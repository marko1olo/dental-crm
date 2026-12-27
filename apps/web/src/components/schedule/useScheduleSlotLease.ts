import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	ScheduleSlotLeasedError,
	acquireScheduleSlotLeaseApi,
	heartbeatScheduleSlotLeaseApi,
	releaseScheduleSlotLeaseApi,
} from "../../services/scheduleApi";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SCHEDULE_SLOT_LEASE_HEARTBEAT_MS = 45_000;
export const SCHEDULE_SLOT_LEASE_DURATION_SEC = 90;
export const SCHEDULE_SLOT_LEASE_EXTENSION_SEC = 60;
const FATAL_HEARTBEAT_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 409, 410]);
const MAX_HEARTBEAT_CONSECUTIVE_FAILURES = 3;

export const SLOT_LEASED_BY_OTHER_NOTICE =
	"Этот слот сейчас оформляет другой администратор. Вы всё равно можете сохранить запись или выбрать другое время.";

export interface UseScheduleSlotLeaseParams {
	readonly isOpen: boolean;
	readonly isSoloClinic: boolean;
	readonly startsAtLocal: string;
	readonly durationMinutes: number;
	readonly chairId: string;
	readonly doctorUserId: string;
	readonly patientId: string | null;
	readonly fromLocal: (local: string) => string;
	readonly heartbeatIntervalMs?: number | undefined;
}

export interface ScheduleSlotLeaseState {
	readonly leaseToken: string | null;
	readonly leasedByOtherNotice: string | null;
	readonly remainingSeconds: number | null;
	readonly markLeaseConsumed: () => void;
}

export interface ScheduleSlotLeaseSessionCallbacks {
	readonly onAcquired: (leaseToken: string, remainingSeconds: number) => void;
	readonly onLeasedByOther: (notice: string, remainingSeconds: number | null) => void;
	readonly onCleared: () => void;
}

export interface ScheduleSlotLeaseSessionHandle {
	readonly markConsumed: () => void;
	readonly cleanup: () => void;
	readonly ready: Promise<void>;
}

function toOptionalUuid(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return UUID_RE.test(trimmed) ? trimmed : null;
}

/**
 * Запускает жизненный цикл удержания слота (acquire -> heartbeat -> release).
 * В соло-режиме (`isSoloClinic: true`) не совершает ни одного сетевого вызова (Мандат 8n).
 */
export function startScheduleSlotLeaseSession(
	params: UseScheduleSlotLeaseParams & { readonly holderSessionId: string },
	callbacks: ScheduleSlotLeaseSessionCallbacks,
): ScheduleSlotLeaseSessionHandle {
	if (!params.isOpen || params.isSoloClinic || !params.startsAtLocal.trim()) {
		callbacks.onCleared();
		return {
			markConsumed: () => {},
			cleanup: () => {},
			ready: Promise.resolve(),
		};
	}

	const startsAtIso = params.fromLocal(params.startsAtLocal);
	const startMs = Date.parse(startsAtIso);
	if (!Number.isFinite(startMs)) {
		callbacks.onCleared();
		return {
			markConsumed: () => {},
			cleanup: () => {},
			ready: Promise.resolve(),
		};
	}

	const safeDurationMin =
		Number.isFinite(params.durationMinutes) && params.durationMinutes > 0
			? params.durationMinutes
			: 30;
	const endsAtIso = new Date(startMs + safeDurationMin * 60_000).toISOString();

	const validChairId = toOptionalUuid(params.chairId);
	const validDoctorId = toOptionalUuid(params.doctorUserId);
	const validPatientId = toOptionalUuid(params.patientId);
	if (!validChairId && !validDoctorId) {
		callbacks.onCleared();
		return {
			markConsumed: () => {},
			cleanup: () => {},
			ready: Promise.resolve(),
		};
	}

	const controller = new AbortController();
	const heartbeatIntervalMs =
		params.heartbeatIntervalMs ?? SCHEDULE_SLOT_LEASE_HEARTBEAT_MS;
	let cancelled = false;
	let consumed = false;
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	let acquiredToken: string | null = null;

	const clearHeartbeat = () => {
		if (heartbeatTimer !== null) {
			clearInterval(heartbeatTimer);
			heartbeatTimer = null;
		}
	};

	const releaseCurrentToken = (useKeepalive: boolean) => {
		const tokenToRelease = acquiredToken;
		acquiredToken = null;
		if (!tokenToRelease || consumed) return;
		void releaseScheduleSlotLeaseApi(
			{
				leaseToken: tokenToRelease,
				holderSessionId: params.holderSessionId,
			},
			useKeepalive ? { keepalive: true } : undefined,
		).catch((releaseErr: unknown) => {
			clientLogger.warn("[useScheduleSlotLease] Slot lease release failed", releaseErr);
		});
	};

	const handlePageHide = () => {
		cancelled = true;
		clearHeartbeat();
		releaseCurrentToken(true);
	};

	if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
		window.addEventListener("pagehide", handlePageHide);
	}

	const detachPageHide = () => {
		if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
			window.removeEventListener("pagehide", handlePageHide);
		}
	};

	const startHeartbeat = (token: string) => {
		clearHeartbeat();
		let consecutiveFailures = 0;
		heartbeatTimer = setInterval(() => {
			if (cancelled || consumed) {
				clearHeartbeat();
				return;
			}
			void heartbeatScheduleSlotLeaseApi(
				{
					leaseToken: token,
					holderSessionId: params.holderSessionId,
					extensionSeconds: SCHEDULE_SLOT_LEASE_EXTENSION_SEC,
				},
				{ signal: controller.signal },
			)
				.then(() => {
					consecutiveFailures = 0;
				})
				.catch((err: unknown) => {
					if (cancelled || controller.signal.aborted) return;
					clientLogger.warn("[useScheduleSlotLease] Lease heartbeat failed", err);
					const isFatalStatus =
						err instanceof HttpResponseError && FATAL_HEARTBEAT_STATUSES.has(err.status);
					const isUnparseableRelativeUrl =
						err instanceof TypeError && /Failed to parse URL/i.test(err.message);
					if (isFatalStatus || isUnparseableRelativeUrl) {
						clearHeartbeat();
						acquiredToken = null;
						callbacks.onCleared();
						return;
					}
					consecutiveFailures += 1;
					if (consecutiveFailures >= MAX_HEARTBEAT_CONSECUTIVE_FAILURES) {
						clearHeartbeat();
					}
				});
		}, heartbeatIntervalMs);
		if (
			typeof heartbeatTimer === "object" &&
			heartbeatTimer !== null &&
			"unref" in heartbeatTimer &&
			typeof heartbeatTimer.unref === "function"
		) {
			heartbeatTimer.unref();
		}
	};

	const ready = acquireScheduleSlotLeaseApi(
		{
			chairId: validChairId,
			doctorUserId: validDoctorId,
			patientId: validPatientId,
			startsAt: startsAtIso,
			endsAt: endsAtIso,
			holderSessionId: params.holderSessionId,
			source: "quick_booking",
			durationSeconds: SCHEDULE_SLOT_LEASE_DURATION_SEC,
		},
		{ signal: controller.signal },
	)
		.then((res) => {
			if (cancelled) {
				if (!consumed) {
					void releaseScheduleSlotLeaseApi({
						leaseToken: res.leaseToken,
						holderSessionId: params.holderSessionId,
					}).catch((releaseErr: unknown) => {
						clientLogger.warn(
							"[useScheduleSlotLease] Late release after cancel failed",
							releaseErr,
						);
					});
				}
				return;
			}
			acquiredToken = res.leaseToken;
			callbacks.onAcquired(res.leaseToken, res.remainingSeconds);
			startHeartbeat(res.leaseToken);
		})
		.catch((err: unknown) => {
			if (cancelled || controller.signal.aborted) return;
			if (err instanceof ScheduleSlotLeasedError) {
				const notice = err.holderName
					? `Этот слот сейчас оформляет ${err.holderName}. Вы всё равно можете сохранить запись или выбрать другое время.`
					: SLOT_LEASED_BY_OTHER_NOTICE;
				callbacks.onLeasedByOther(notice, err.remainingSeconds ?? null);
				return;
			}
			clientLogger.warn("[useScheduleSlotLease] Slot lease acquire skipped", err);
		});

	return {
		markConsumed: () => {
			consumed = true;
			acquiredToken = null;
			clearHeartbeat();
			detachPageHide();
		},
		cleanup: () => {
			cancelled = true;
			controller.abort();
			clearHeartbeat();
			detachPageHide();
			callbacks.onCleared();
			releaseCurrentToken(false);
		},
		ready,
	};
}

export function useScheduleSlotLease(
	params: UseScheduleSlotLeaseParams,
): ScheduleSlotLeaseState {
	const {
		isOpen,
		isSoloClinic,
		startsAtLocal,
		durationMinutes,
		chairId,
		doctorUserId,
		patientId,
		fromLocal,
		heartbeatIntervalMs = SCHEDULE_SLOT_LEASE_HEARTBEAT_MS,
	} = params;

	const holderSessionIdRef = useRef<string>(generateUuidV7());
	const sessionRef = useRef<ScheduleSlotLeaseSessionHandle | null>(null);
	const fromLocalRef = useRef(fromLocal);
	fromLocalRef.current = fromLocal;

	const [leaseToken, setLeaseToken] = useState<string | null>(null);
	const [leasedByOtherNotice, setLeasedByOtherNotice] = useState<string | null>(null);
	const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

	const markLeaseConsumed = useCallback(() => {
		sessionRef.current?.markConsumed();
		setLeaseToken(null);
	}, []);

	useEffect(() => {
		const session = startScheduleSlotLeaseSession(
			{
				isOpen,
				isSoloClinic,
				startsAtLocal,
				durationMinutes,
				chairId,
				doctorUserId,
				patientId,
				fromLocal: (local) => fromLocalRef.current(local),
				heartbeatIntervalMs,
				holderSessionId: holderSessionIdRef.current,
			},
			{
				onAcquired: (token, rem) => {
					setLeaseToken(token);
					setLeasedByOtherNotice(null);
					setRemainingSeconds(rem);
				},
				onLeasedByOther: (notice, rem) => {
					setLeaseToken(null);
					setLeasedByOtherNotice(notice);
					setRemainingSeconds(rem);
				},
				onCleared: () => {
					setLeaseToken(null);
					setLeasedByOtherNotice(null);
					setRemainingSeconds(null);
				},
			},
		);
		sessionRef.current = session;
		return () => {
			session.cleanup();
			if (sessionRef.current === session) {
				sessionRef.current = null;
			}
		};
	}, [
		isOpen,
		isSoloClinic,
		startsAtLocal,
		durationMinutes,
		chairId,
		doctorUserId,
		patientId,
		heartbeatIntervalMs,
	]);

	return {
		leaseToken,
		leasedByOtherNotice,
		remainingSeconds,
		markLeaseConsumed,
	};
}
