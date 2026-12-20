import { useEffect, useState } from "react";
import { showToast } from "../../GlobalToast.js";
import { actionFailureToast } from "../../../lib/panelStateText.js";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards.js";
import {
	type LabOrderData,
	labOrderLoadFailureText,
	statusSaveFailureText,
	NETWORK_FAILURE_TEXT,
} from "../guestLabPortalHelpers.js";

function readNullableString(rec: Record<string, unknown>, key: string): string | null {
	const value = rec[key];
	return typeof value === "string" ? value : null;
}

export function maskFioForTechnician152Fz(rawName: string | null): string | null {
	if (!rawName || !rawName.trim()) return null;
	const trimmed = rawName.trim();
	const parts = trimmed.split(/\s+/);
	if (parts.length <= 1) return trimmed;
	const alreadyMasked = parts.slice(1).every((part) => /^[А-ЯЁA-Z]\.?$/u.test(part));
	if (alreadyMasked) return trimmed;
	const lastName = parts[0] ?? "";
	const initials = parts
		.slice(1)
		.map((part) => `${part.charAt(0).toUpperCase()}.`)
		.join(" ");
	return `${lastName} ${initials}`.trim();
}

export function toLabOrderData(raw: unknown): LabOrderData | null {
	const unwrapped = unwrapApiEnvelope(raw);
	const rec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!rec) return null;
	const id = readOptionalStringProp(rec, "id");
	if (!id) return null;
	const rawInitials = readNullableString(rec, "patientInitials");
	const rawFullName = readNullableString(rec, "patientFullName");
	const safeInitials = maskFioForTechnician152Fz(rawInitials ?? rawFullName);
	return {
		id,
		orderNumber: readNullableString(rec, "orderNumber"),
		patientInitials: safeInitials,
		patientFullName: safeInitials,
		toothFdi: readNullableString(rec, "toothFdi"),
		material: readNullableString(rec, "material"),
		colorVita: readNullableString(rec, "colorVita"),
		status: readOptionalStringProp(rec, "status") ?? "sent",
		clinicalNotes: readNullableString(rec, "clinicalNotes"),
		attachedImageUrl: readNullableString(rec, "attachedImageUrl"),
		dueDate: readNullableString(rec, "dueDate"),
		createdAt: readOptionalStringProp(rec, "createdAt") ?? "",
	};
}

export function useGuestLabPortalState(token: string) {
	const [order, setOrder] = useState<LabOrderData | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [isUpdating, setIsUpdating] = useState(false);
	const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
	const [showCourierWaybill, setShowCourierWaybill] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setIsLoading(true);
		setError(null);
		void (async () => {
			try {
				const res = await fetch(`/api/portal/lab-order/${encodeURIComponent(token)}`);
				if (!res.ok) throw new Error(labOrderLoadFailureText(res.status));
				const rawData: unknown = unwrapApiEnvelope(await res.json());
				const parsedOrder = toLabOrderData(rawData);
				if (!parsedOrder) throw new Error(labOrderLoadFailureText(res.status));
				if (!cancelled) setOrder(parsedOrder);
			} catch (e: unknown) {
				const errStatus = typeof e === "object" && e !== null && "status" in e && typeof e.status === "number" ? e.status : null;
				showToast(actionFailureToast("Ошибка выполнения операции", errStatus), "error");
				if (!cancelled) setError(e instanceof Error ? e.message : NETWORK_FAILURE_TEXT);
			} finally {
				if (!cancelled) setIsLoading(false);
			}
		})();
		return () => { cancelled = true; };
	}, [token]);

	const updateStatus = async (newStatus: string, comments?: string) => {
		if (!token || !order) return;
		try {
			setIsUpdating(true);
			const res = await fetch(`/api/portal/lab-order/${encodeURIComponent(token)}/status`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: newStatus, ...(comments ? { labComments: comments } : {}) }),
			});
			if (!res.ok) throw new Error(statusSaveFailureText(res.status));
			const rawStatusRes: unknown = await res.json();
			const unwrappedStatus = unwrapApiEnvelope(rawStatusRes);
			const statusRec = isPlainRecord(unwrappedStatus)
				? unwrappedStatus
				: isPlainRecord(rawStatusRes)
					? rawStatusRes
					: null;
			const confirmedStatus = statusRec ? readOptionalStringProp(statusRec, "status") : undefined;
			const topSuccess = isPlainRecord(rawStatusRes) ? rawStatusRes.success : undefined;
			const isConfirmed = (statusRec && statusRec.success === true) || topSuccess === true;
			if (!statusRec || !isConfirmed || typeof confirmedStatus !== "string") {
				throw new Error("Клиника не подтвердила смену статуса. Обновите страницу и повторите попытку.");
			}
			setOrder({ ...order, status: confirmedStatus });
			if (newStatus === "shipped") {
				setShowCourierWaybill(true);
				showToast("Статус заказа: отправлен курьером в клинику. Накладная готова к печати", "success");
			} else if (newStatus === "in_progress") {
				showToast("Заказ взят в работу зуботехнической лабораторией", "success");
			} else if (newStatus === "refitting") {
				showToast("Заказ переведён в статус «На переделке / доработке»", "info");
			} else {
				showToast("Статус заказа сохранён, врач увидит его в расписании клиники", "success");
			}
		} catch (e: unknown) {
			showToast(e instanceof Error ? e.message : statusSaveFailureText(0), "error");
		} finally {
			setIsUpdating(false);
		}
	};

	const uploadPhoto = async (file: File) => {
		if (!file || !token || !order) return;
		if (!file.type.startsWith("image/")) {
			showToast("Пожалуйста, выберите файл изображения (JPG, PNG, WebP).", "error");
			return;
		}
		if (file.size > 15 * 1024 * 1024) {
			showToast("Размер снимка превышает 15 МБ.", "error");
			return;
		}
		setIsUploadingPhoto(true);
		try {
			const dataUrl = await new Promise<string>((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => {
					if (typeof reader.result === "string") resolve(reader.result);
					else reject(new Error("Не удалось прочитать изображение"));
				};
				reader.onerror = reject;
				reader.readAsDataURL(file);
			});
			const res = await fetch(`/api/portal/lab-order/${encodeURIComponent(token)}/photo`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ attachedImageUrl: dataUrl }),
			});
			if (!res.ok) throw new Error("Не удалось загрузить фото работы в клинику.");
			setOrder({ ...order, attachedImageUrl: dataUrl });
			showToast("Фотография работы успешно передана врачу в клинику!", "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Ошибка загрузки фотографии", "error");
		} finally {
			setIsUploadingPhoto(false);
		}
	};

	return {
		order,
		isLoading,
		error,
		isUpdating,
		isUploadingPhoto,
		showCourierWaybill,
		setShowCourierWaybill,
		updateStatus,
		uploadPhoto,
	};
}
