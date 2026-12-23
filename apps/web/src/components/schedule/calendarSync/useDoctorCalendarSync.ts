import { useCallback, useEffect, useRef, useState } from "react";
import { auth } from "../../../AppConstants";
import {
	fetchCalendarSyncFeedUrlApi,
	rotateCalendarSyncFeedUrlApi,
} from "../../../services/integrationsSyncApi";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import type { CalendarFeedData } from "./DoctorCalendarSyncLinks";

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
			const data = await fetchCalendarSyncFeedUrlApi(doctorId, {
				headers: auth.denteClinicalReadHeaders(),
			});
			setFeedData({
				doctorId: data.doctorUserId,
				doctorName: "",
				feedUrl: data.feedUrl,
				webcalUrl: data.webcalUrl,
				tokenVersion: data.tokenVersion ?? 1,
			});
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
		const ok = await copyToClinicClipboard(text);
		if (!ok) {
			showToast("Не удалось скопировать ссылку — выделите и скопируйте вручную", "warning");
			return;
		}
		setCopiedKey(key);
		showToast("Ссылка скопирована в буфер обмена", "success");
		if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
		copyTimerRef.current = setTimeout(() => {
			setCopiedKey(null);
			copyTimerRef.current = null;
		}, 2500);
	};

	const handleRotateToken = async () => {
		if (!selectedDoctorId) return;
		setIsRotating(true);
		setErrorMessage(null);
		try {
			const data = await rotateCalendarSyncFeedUrlApi(selectedDoctorId, {
				headers: auth.denteClinicalMutationHeaders(),
			});
			setFeedData({
				doctorId: data.doctorUserId,
				doctorName: "",
				feedUrl: data.feedUrl,
				webcalUrl: data.webcalUrl,
				tokenVersion: data.tokenVersion ?? 1,
			});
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
