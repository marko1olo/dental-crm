import { useCallback, useRef } from "react";
import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { isPlainRecord } from "../../../../utils/typeGuards";
import { logger } from "../../../../utils/logger";
import { showToast } from "../../../GlobalToast";
import type { DentalLabOrderData } from "../../labMath";
import { is3DScanUrl } from "../../LabAttachScanModal";
import { copyLabPortalLink, executeLabPayFromCashbox } from "./labOrderActionHelpers";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";

export function useLabOrderActions(
	fetchOrders: () => Promise<void>,
	onOpenReadyPrompt: (order: Partial<DentalLabOrderData>) => void,
) {
	const inFlightSetRef = useRef(new Set<string>());

	const handleStatusChange = useCallback(async (orderId: string, newStatus: string, notes?: string) => {
		const lockKey = `status-${orderId}`;
		if (inFlightSetRef.current.has(lockKey)) return;
		inFlightSetRef.current.add(lockKey);
		try {
			const payload: Record<string, string> = { status: newStatus, stage: newStatus };
			if (notes) {
				payload.clinicalNotes = notes;
				payload.remakeReason = notes;
			}
			const res = await fetch(`/api/lab/orders/${orderId}`, {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify(payload),
			});
			if (!res.ok) throw new Error("Не удалось обновить статус заказа — проверьте связь и нажмите кнопку ещё раз");
			showToast("Статус заказа обновился", "success");
			void fetchOrders();
			if (typeof window !== "undefined") {
				emitClinicEvent("lab:order-status-changed", { orderId, status: newStatus });
			}
			if (["ready", "ready_in_clinic", "shipped", "delivered", "received"].includes(newStatus)) {
				if (typeof window !== "undefined") {
					emitClinicEvent("lab:order-ready", { orderId, status: newStatus });
				}
				onOpenReadyPrompt({ id: orderId, status: newStatus });
			}
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось обновить статус заказа — попробуйте ещё раз", "error");
		} finally {
			inFlightSetRef.current.delete(lockKey);
		}
	}, [fetchOrders, onOpenReadyPrompt]);

	const handlePayFromCashbox = useCallback(async (order: DentalLabOrderData) => {
		if (!order.id) return;
		const lockKey = `pay-${order.id}`;
		if (inFlightSetRef.current.has(lockKey)) return;
		inFlightSetRef.current.add(lockKey);
		try {
			await executeLabPayFromCashbox(order, fetchOrders);
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось оплатить заказ — проверьте кассу и попробуйте ещё раз", "error");
		} finally {
			inFlightSetRef.current.delete(lockKey);
		}
	}, [fetchOrders]);

	const handleMarkInstalled = useCallback(async (order: DentalLabOrderData) => {
		if (!order.id) return;
		const lockKey = `install-${order.id}`;
		if (inFlightSetRef.current.has(lockKey)) return;
		inFlightSetRef.current.add(lockKey);
		try {
			const res = await fetch(`/api/lab/orders/${order.id}/mark-installed`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify({}),
			});
			if (!res.ok) throw new Error("Не удалось отметить установку — проверьте связь и попробуйте ещё раз");
			showToast("Работу отметили как установленную пациенту", "success");
			if (typeof window !== "undefined") {
				const teeth = order.selectedTeeth?.length ? order.selectedTeeth : String(order.toothFdi || "").split(/[\s,;-]+/).map(Number).filter((n) => n >= 11 && n <= 85);
				for (const t of teeth) {
					emitClinicEvent("odontogram:quick-tooth-apply", { toothNumber: t, state: "Crown", patientId: order.patientId });
				}
			}
			void fetchOrders();
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось отметить установку — заказ остался в прежнем статусе, попробуйте ещё раз", "error");
		} finally {
			inFlightSetRef.current.delete(lockKey);
		}
	}, [fetchOrders]);

	const handleSaveAttachedFile = useCallback(async (orderId: string, url: string, onCloseModal: () => void) => {
		const lockKey = `attach-${orderId}`;
		if (inFlightSetRef.current.has(lockKey)) return;
		inFlightSetRef.current.add(lockKey);
		try {
			const res = await fetch(`/api/lab/orders/${orderId}`, {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify({ attachedImageUrl: url.trim() }),
			});
			if (!res.ok) throw new Error("Не удалось прикрепить файл — проверьте формат и попробуйте ещё раз");
			showToast(is3DScanUrl(url) ? "3D-скан прикрепили к заказу" : "Фото прикуса прикрепили к заказу", "success");
			onCloseModal();
			void fetchOrders();
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось прикрепить файл — попробуйте ещё раз", "error");
		} finally {
			inFlightSetRef.current.delete(lockKey);
		}
	}, [fetchOrders]);

	const copyPortalLink = useCallback((token?: string) => {
		copyLabPortalLink(token);
	}, []);

	const handleBatchStatusChange = useCallback(async (orderIds: string[], newStatus: string, notes?: string) => {
		if (orderIds.length === 0) return;
		const lockKey = `batch-${newStatus}-${[...orderIds].sort().join(",")}`;
		if (inFlightSetRef.current.has(lockKey)) return;
		inFlightSetRef.current.add(lockKey);
		try {
			const res = await fetch("/api/lab/orders/batch-status", {
				method: "PATCH",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify({
					orderIds,
					status: newStatus,
					stage: newStatus,
					notes: notes ?? "Передали заказы курьеру лаборатории",
				}),
			});
			if (!res.ok) {
				let serverMessage = "Не удалось обновить статус выбранных заказов — проверьте связь и повторите";
				try {
					const rawErrBody: unknown = await res.json();
					const unwrappedErr = unwrapApiEnvelope(rawErrBody);
					const errObj = isPlainRecord(unwrappedErr) ? unwrappedErr : isPlainRecord(rawErrBody) ? rawErrBody : null;
					if (errObj && typeof errObj.message === "string" && errObj.message.trim()) {
						serverMessage = errObj.message;
					}
				} catch (parseErr: unknown) {
					logger.warn("[useLabOrderActions] Failed to parse batch-status error JSON", parseErr);
				}
				throw new Error(serverMessage);
			}
			const rawData: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(rawData);
			const dataRec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawData) ? rawData : null;
			const updatedCount = typeof dataRec?.updatedCount === "number" ? dataRec.updatedCount : 0;
			const skippedCount = typeof dataRec?.skippedCount === "number" ? dataRec.skippedCount : 0;
			if (updatedCount === 0 && skippedCount > 0) {
				showToast(`Не обновлено ни одного заказа (пропущено: ${skippedCount})`, "warning");
			} else if (skippedCount > 0) {
				showToast(`Обновлено заказов: ${updatedCount}, пропущено: ${skippedCount}`, "warning");
			} else {
				showToast(`Передали курьеру заказов: ${updatedCount}`, "success");
			}
			void fetchOrders();
			if (typeof window !== "undefined" && updatedCount > 0) {
				emitClinicEvent("lab:orders-batch-updated", { orderIds, status: newStatus });
			}
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось обновить выбранные заказы — повторите попытку", "error");
		} finally {
			inFlightSetRef.current.delete(lockKey);
		}
	}, [fetchOrders]);

	return { handleStatusChange, handleBatchStatusChange, handlePayFromCashbox, handleMarkInstalled, handleSaveAttachedFile, copyPortalLink };
}
