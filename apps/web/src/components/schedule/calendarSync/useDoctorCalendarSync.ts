import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { auth } from "../../../AppConstants";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { CalendarFeedData } from "./DoctorCalendarSyncLinks";

function isCalendarFeedData(value: unknown): value is CalendarFeedData {
	return (
		isPlainRecord(value) &&
		typeof value.doctorId === "string" &&
		typeof value.doctorName === "string" &&
		typeof value.feedUrl === "string" &&
		typeof value.webcalUrl === "string" &&
		typeof value.tokenVersion === "number"
	);
}

export function useDoctorCalendarSync(
	isOpen: boolean,
	selectedDoctorId: string,
) {
	const [feedData, setFeedData] = useState<CalendarFeedData | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [isRotating, setIsRotating] = useState<boolean>(false);
	const [copiedKey, setCopiedKey] = useState<"feed" | "webcal" | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current) {
				clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, []);

	const fetchFeedUrl = useCallback(async (doctorId: string) => {
		if (!doctorId) return;
		setIsLoading(true);
		setErrorMessage(null);
		try {
			const res = await fetch(
				`/api/schedule/ical/doctor/${encodeURIComponent(doctorId)}/feed-url`,
				{
					headers: auth.denteClinicalReadHeaders(),
				},
			);
			if (!res.ok) {
				let errMessage = "";
				try {
					const errRaw: unknown = await res.json();
					const msgVal = isPlainRecord(errRaw) ? Reflect.get(errRaw, "message") : undefined;
					if (typeof msgVal === "string") {
						errMessage = msgVal;
					}
				} catch (parseErr: unknown) {
					clientLogger.warn("[useDoctorCalendarSync] Failed to parse feed-url error JSON", parseErr);
					errMessage = `Ошибка сервера (${res.status})`;
				}
				throw new Error(errMessage || `Ошибка сервера (${res.status})`);
			}
			const rawData: unknown = await res.json();
			const data = unwrapApiEnvelope(rawData);
			if (!isCalendarFeedData(data)) {
				throw new Error("Некорректный формат ссылки расписания");
			}
			setFeedData(data);
		} catch (err: unknown) {
			setErrorMessage(
				err instanceof Error
					? err.message
					: "Не удалось загрузить ссылку расписания",
			);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		if (isOpen && selectedDoctorId) {
			void fetchFeedUrl(selectedDoctorId);
		}
	}, [isOpen, selectedDoctorId, fetchFeedUrl]);

	const handleCopy = async (text: string, key: "feed" | "webcal") => {
		try {
			await navigator.clipboard.writeText(text);
			setCopiedKey(key);
			showToast("Ссылка скопирована в буфер обмена", "success");
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(() => {
				setCopiedKey(null);
				copyTimerRef.current = null;
			}, 2500);
		} catch (err: unknown) {
			clientLogger.warn("[useDoctorCalendarSync] Clipboard write failed", err);
			showToast("Ошибка копирования в буфер обмена", "error");
		}
	};

	const handleRotateToken = async () => {
		if (!selectedDoctorId) return;
		setIsRotating(true);
		setErrorMessage(null);
		try {
			const res = await fetch(
				`/api/schedule/ical/doctor/${encodeURIComponent(selectedDoctorId)}/rotate`,
				{
					method: "POST",
					headers: {
						...auth.denteClinicalMutationHeaders(),
						"Idempotency-Key": generateUuidV7(),
					},
				},
			);
			if (!res.ok) {
				let errMessage = "";
				try {
					const errRaw: unknown = await res.json();
					const msgVal = isPlainRecord(errRaw) ? Reflect.get(errRaw, "message") : undefined;
					if (typeof msgVal === "string") {
						errMessage = msgVal;
					}
				} catch (parseErr: unknown) {
					clientLogger.warn("[useDoctorCalendarSync] Failed to parse rotate error JSON", parseErr);
					errMessage = `Не удалось отозвать токен (HTTP ${res.status})`;
				}
				throw new Error(errMessage || "Не удалось отозвать токен");
			}
			const rawData: unknown = await res.json();
			const data = unwrapApiEnvelope(rawData);
			if (!isCalendarFeedData(data)) {
				throw new Error("Некорректный формат ответа после обновления токена");
			}
			setFeedData(data);
			showToast(
				"Токен обновлен. Новая ссылка готова к подключению.",
				"success",
			);
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Ошибка при ротации токена";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsRotating(false);
		}
	};

	return {
		feedData,
		isLoading,
		isRotating,
		copiedKey,
		errorMessage,
		handleCopy,
		handleRotateToken,
	};
}
