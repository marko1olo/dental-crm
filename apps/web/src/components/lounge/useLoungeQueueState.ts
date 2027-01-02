import { useCallback, useEffect, useRef, useState } from "react";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import { logger } from "../../utils/logger.js";
import { playCallingChime } from "./loungeChimeAudio";
import { DEFAULT_LOUNGE_QUEUE, type WaitingLoungeQueueItem } from "./loungeTypes";

interface ParsedLoungeQueuePayload {
	readonly clinicName: string | null;
	readonly clinicPhone: string | null;
	readonly clinicWifiName: string | null;
	readonly items: WaitingLoungeQueueItem[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNonEmptyString(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function parseLoungeStatus(value: unknown): WaitingLoungeQueueItem["status"] {
	if (value === "calling" || value === "in_treatment" || value === "waiting") {
		return value;
	}
	return "waiting";
}

function parseLoungeQueuePayload(raw: unknown): ParsedLoungeQueuePayload | null {
	if (!isPlainObject(raw)) return null;
	const data = isPlainObject(raw.data) ? raw.data : raw;
	if (!Array.isArray(data.items)) return null;

	const clinic = isPlainObject(data.clinic) ? data.clinic : null;
	const items: WaitingLoungeQueueItem[] = [];

	for (const entry of data.items) {
		if (!isPlainObject(entry)) continue;
		const id = parseNonEmptyString(entry.id);
		const cabinetNumber = parseNonEmptyString(entry.cabinetNumber);
		const doctorName = parseNonEmptyString(entry.doctorName);
		if (!id || !cabinetNumber || !doctorName) continue;

		const cabinetName = parseNonEmptyString(entry.cabinetName);
		const doctorRole = parseNonEmptyString(entry.doctorRole);
		const ticketCode = parseNonEmptyString(entry.ticketCode);
		const visitNumber =
			typeof entry.visitNumber === "number" || typeof entry.visitNumber === "string"
				? entry.visitNumber
				: undefined;
		const patientDisplay = parseNonEmptyString(entry.patientDisplay);
		const scheduledTime = parseNonEmptyString(entry.scheduledTime);

		items.push({
			id,
			cabinetNumber,
			...(cabinetName ? { cabinetName } : {}),
			doctorName,
			...(doctorRole ? { doctorRole } : {}),
			...(ticketCode ? { ticketCode } : {}),
			...(visitNumber !== undefined ? { visitNumber } : {}),
			...(patientDisplay ? { patientName: patientDisplay } : {}),
			status: parseLoungeStatus(entry.status),
			...(scheduledTime ? { scheduledTime } : {}),
		});
	}

	return {
		clinicName: parseNonEmptyString(clinic?.name),
		clinicPhone: parseNonEmptyString(clinic?.phone),
		clinicWifiName: parseNonEmptyString(clinic?.guestWifiSsid),
		items,
	};
}

const LOUNGE_CLINIC_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeLoungeClinicId(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed === "all") return null;
	return LOUNGE_CLINIC_UUID_RE.test(trimmed) ? trimmed : null;
}

function buildLoungeQueueUrl(clinicId: string | null): string {
	if (!clinicId) return "/api/dashboard/lounge-queue";
	return `/api/dashboard/lounge-queue?clinicId=${encodeURIComponent(clinicId)}`;
}

export function useLoungeQueueState(initialItems?: readonly WaitingLoungeQueueItem[]) {
	const shellBranchId = useClinicShellStore((s) => s.activeBranchId);
	const activeClinicId = normalizeLoungeClinicId(shellBranchId);
	const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
	const [isFullscreen, setIsFullscreen] = useState(false);
	const [isSoundEnabled, setIsSoundEnabled] = useState(false);
	const [clinicDisplayName, setClinicDisplayName] = useState<string | null>(null);
	const [clinicDisplayPhone, setClinicDisplayPhone] = useState<string | null>(null);
	const [clinicWifiName, setClinicWifiName] = useState<string | null>(null);
	const [connectionError, setConnectionError] = useState<string | null>(null);
	const [requiresAuth, setRequiresAuth] = useState(false);
	const [queueItems, setQueueItems] = useState<WaitingLoungeQueueItem[]>(() => {
		if (initialItems && initialItems.length > 0) return [...initialItems];
		return isDemoShowcaseMode() ? DEFAULT_LOUNGE_QUEUE : [];
	});

	// Часы с гарантированным сбросом
	useEffect(() => {
		const timer = setInterval(() => setCurrentTime(new Date()), 1000);
		return () => clearInterval(timer);
	}, []);

	// Полноэкранный режим
	const toggleFullscreen = useCallback(() => {
		if (!document.fullscreenElement) {
			document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch((err) => {
				logger.warn("[WaitingLounge] Failed to enter fullscreen", err);
			});
		} else {
			document.exitFullscreen().then(() => setIsFullscreen(false)).catch((err) => {
				logger.warn("[WaitingLounge] Failed to exit fullscreen", err);
			});
		}
	}, []);

	useEffect(() => {
		const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
		document.addEventListener("fullscreenchange", onFsChange);
		return () => document.removeEventListener("fullscreenchange", onFsChange);
	}, []);

	// Звуковое оповещение при вызове пациента
	const prevCallingIdRef = useRef<string | null>(null);
	useEffect(() => {
		const currentCalling = queueItems.find((it) => it.status === "calling");
		if (currentCalling && currentCalling.id !== prevCallingIdRef.current) {
			prevCallingIdRef.current = currentCalling.id;
			if (isSoundEnabled) playCallingChime();
		}
	}, [queueItems, isSoundEnabled]);

	// Загрузка живой очереди приёмов из Fastify API
	const activeControllerRef = useRef<AbortController | null>(null);
	const requestGenerationRef = useRef(0);
	const lastAuthHeaderRef = useRef<string | null>(null);

	useEffect(() => {
		let isMounted = true;
		const resetClinicSnapshot = () => {
			setClinicDisplayName(null);
			setClinicDisplayPhone(null);
			setClinicWifiName(null);
			if (!isDemoShowcaseMode()) setQueueItems([]);
		};
		const loadLive = async () => {
			const headers = denteClinicalReadHeaders();
			const currentAuth = headers.Authorization ?? "";
			const authChanged =
				lastAuthHeaderRef.current !== null && lastAuthHeaderRef.current !== currentAuth;
			lastAuthHeaderRef.current = currentAuth;

			if (authChanged) {
				setConnectionError(null);
				resetClinicSnapshot();
			}

			activeControllerRef.current?.abort();
			const requestGeneration = requestGenerationRef.current + 1;
			requestGenerationRef.current = requestGeneration;
			const controller = new AbortController();
			activeControllerRef.current = controller;

			const isStale = () =>
				!isMounted ||
				controller.signal.aborted ||
				requestGenerationRef.current !== requestGeneration;

			try {
				if (!currentAuth && !isDemoShowcaseMode()) {
					if (!isStale()) {
						setRequiresAuth(true);
						setConnectionError(null);
						resetClinicSnapshot();
					}
					return;
				}
				const requestUrl = buildLoungeQueueUrl(activeClinicId);
				const res = await fetch(requestUrl, {
					headers,
					signal: controller.signal,
				});
				if (isStale()) return;
				if (res.status === 401 || res.status === 403) {
					setRequiresAuth(true);
					setConnectionError(null);
					if (!isDemoShowcaseMode()) resetClinicSnapshot();
					return;
				}
				if (!res.ok) {
					setRequiresAuth(false);
					setConnectionError(`Нет связи с сервером расписания (HTTP ${res.status})`);
					return;
				}
				const json: unknown = await res.json();
				if (isStale()) return;
				const unwrapped = unwrapApiEnvelope(json);
				const parsed = parseLoungeQueuePayload(unwrapped);
				if (isStale()) return;
				if (!parsed) {
					setRequiresAuth(false);
					setConnectionError("Не удалось обновить очередь: сервер вернул некорректный ответ");
					return;
				}

				setRequiresAuth(false);
				setConnectionError(null);

				setClinicDisplayName(parsed.clinicName);
				setClinicDisplayPhone(parsed.clinicPhone);
				setClinicWifiName(parsed.clinicWifiName);

				if (parsed.items.length === 0) {
					if (!isDemoShowcaseMode()) setQueueItems([]);
					return;
				}

				setQueueItems(parsed.items);
			} catch (err: unknown) {
				if (
					controller.signal.aborted ||
					(err instanceof Error && err.name === "AbortError") ||
					requestGenerationRef.current !== requestGeneration ||
					!isMounted
				) {
					return;
				}
				logger.warn("[WaitingLounge] Failed to fetch live queue:", err);
				setConnectionError("Не удалось обновить очередь: проверьте соединение с сервером клиники");
			} finally {
				if (activeControllerRef.current === controller) {
					activeControllerRef.current = null;
				}
			}
		};

		void loadLive();
		const interval = setInterval(() => {
			void loadLive();
		}, 15000);
		return () => {
			isMounted = false;
			requestGenerationRef.current += 1;
			activeControllerRef.current?.abort();
			activeControllerRef.current = null;
			clearInterval(interval);
		};
	}, [activeClinicId]);

	return {
		currentTime, isFullscreen, isSoundEnabled,
		setIsSoundEnabled, toggleFullscreen, queueItems, setQueueItems,
		clinicDisplayName, clinicDisplayPhone, clinicWifiName,
		connectionError, requiresAuth,
	};
}
