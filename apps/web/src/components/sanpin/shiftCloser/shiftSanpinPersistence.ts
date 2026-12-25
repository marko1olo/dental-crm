import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { isPlainRecord } from "../../../utils/typeGuards.js";
import type {
	PersistShiftSanpinOptions,
	PersistShiftSanpinResult,
	ShiftSanpinAutoCloseResult,
} from "./types.js";

/**
 * Асинхронно персистит результаты закрытия смены в PostgreSQL 18 через канонический API /api/registers/sanpin/shift-close.
 * При отсутствии сети безопасно сохраняет локально в кэш.
 */
export async function persistShiftSanpinAutoClose(
	shiftResult: ShiftSanpinAutoCloseResult,
	options: PersistShiftSanpinOptions = {},
): Promise<PersistShiftSanpinResult> {
	const fetchImpl = options.fetchFn || (typeof window !== "undefined" ? window.fetch.bind(window) : undefined);
	const date = shiftResult.date;
	const digitalStampHash = shiftResult.digitalStampHash;

	try {
		if (typeof window !== "undefined" && window.localStorage) {
			window.localStorage.setItem(`dente_sanpin_shift_${date}`, JSON.stringify(shiftResult));
		}
	} catch (err) {
		clientLogger.warn("Не удалось сохранить черновик закрытия смены СанПиН в localStorage", err, {
			module: "shiftSanpinPersistence",
		});
	}

	if (fetchImpl) {
		try {
			const res = await fetchImpl("/api/registers/sanpin/shift-close", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					date,
					visitsCount: shiftResult.visitsCount,
					traysCount: shiftResult.traysCount,
					operatorStaffFullName: shiftResult.operatorStaffFullName,
					operatorStaffPosition: shiftResult.operatorStaffPosition,
					headNurseSignatureFullName: shiftResult.headNurseSignatureFullName,
					psoBatches: shiftResult.psoBatches,
					form257Records: shiftResult.form257Records,
					waste: shiftResult.waste,
					microclimate: shiftResult.microclimate,
					bactericidal: shiftResult.bactericidal,
					digitalStampHash,
				}),
			});

			if (res.ok) {
				let messageRu: string | null = null;
				try {
					const raw: unknown = await res.json();
					if (isPlainRecord(raw) && typeof raw.messageRu === "string" && raw.messageRu.trim().length > 0) {
						messageRu = raw.messageRu;
					}
				} catch (parseErr) {
					clientLogger.warn("[shiftAutoCloserEngine] Не удалось разобрать JSON-ответ /api/registers/sanpin/shift-close:", parseErr);
				}
				const msg = messageRu || `Смена ${date} зафиксирована в журналах СанПиН.`;
				options.onToast?.(msg, "success");
				return {
					success: true,
					persistedOnline: true,
					date,
					digitalStampHash,
					messageRu: msg,
				};
			}

			clientLogger.warn("[shiftAutoCloserEngine] Сервер отклонил фиксацию смены СанПиН", {
				status: res.status,
				date,
			});
			const errorMsg =
				res.status === 401 || res.status === 403
					? `Нет прав для сохранения смены ${date}. Черновик остался в браузере — войдите в аккаунт и повторите.`
					: `Не удалось сохранить смену ${date} на сервере (код ${res.status}). Черновик остался в браузере — нажмите «Повторить».`;
			options.onToast?.(errorMsg, "error");
			return {
				success: false,
				persistedOnline: false,
				date,
				digitalStampHash,
				messageRu: errorMsg,
			};
		} catch (err) {
			clientLogger.warn("[shiftAutoCloserEngine] Фоновая фиксация смены в API отложена (офлайн-режим):", err);
			const networkMsg = `Не удалось отправить смену ${date} — нет связи с сервером. Черновик остался в браузере — повторите позже.`;
			options.onToast?.(networkMsg, "warning");
			return {
				success: false,
				persistedOnline: false,
				date,
				digitalStampHash,
				messageRu: networkMsg,
			};
		}
	}

	const unavailableMsg = `Не удалось отправить смену ${date} на сервер. Черновик остался в браузере.`;
	options.onToast?.(unavailableMsg, "warning");
	return {
		success: false,
		persistedOnline: false,
		date,
		digitalStampHash,
		messageRu: unavailableMsg,
	};
}
