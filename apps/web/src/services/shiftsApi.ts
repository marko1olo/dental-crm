import { generateUuidV7 } from "@dental/shared";
import {
	isPlainRecord,
	safeReadJsonRecord,
	sanitizeServerErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";

export type ShiftSummaryChannel = "telegram" | "journal" | "email";

export interface DispatchDoctorShiftSummaryParams {
	readonly doctorFullName?: string | undefined;
	readonly doctorSpecialtyRu?: string | undefined;
	readonly shiftDateLabel?: string | undefined;
	readonly channel?: ShiftSummaryChannel | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}

export interface DispatchDoctorShiftSummaryResult {
	readonly ok: boolean;
	readonly delivered: boolean;
	readonly configured: boolean | null;
	readonly toastLevel: "success" | "warning" | "error";
	readonly message: string;
}

/**
 * Dispatches shift summary to backend (server computes authoritative revenue/counts from PG18).
 * Never reports success unless `res.ok && payload.delivered === true`.
 */
export async function dispatchDoctorShiftSummary(
	params: DispatchDoctorShiftSummaryParams,
): Promise<DispatchDoctorShiftSummaryResult> {
	const channel: ShiftSummaryChannel = params.channel ?? "telegram";
	const fetchFn = params.fetchImpl ?? fetch;
	const trimmedDoctorName = params.doctorFullName?.trim() ?? "";
	const trimmedSpecialty = params.doctorSpecialtyRu?.trim() ?? "";
	const trimmedShiftDate = params.shiftDateLabel?.trim() ?? "";
	const idempotencyKey = params.idempotencyKey?.trim() || generateUuidV7();
	try {
		const res = await fetchFn("/api/shifts/send-shift-summary", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify({
				...(trimmedDoctorName ? { doctorFullName: trimmedDoctorName } : {}),
				...(trimmedSpecialty ? { doctorSpecialtyRu: trimmedSpecialty } : {}),
				...(trimmedShiftDate ? { shiftDateLabel: trimmedShiftDate } : {}),
				channel,
			}),
		});
		const rawPayload = await safeReadJsonRecord(res, "shiftsApi");
		const unwrapped = rawPayload !== null ? unwrapApiEnvelope(rawPayload) : null;
		const data = isPlainRecord(unwrapped) ? unwrapped : rawPayload;
		const serverMessageRaw = data && typeof data.message === "string" ? data.message : null;
		const cleanMessage = sanitizeServerErrorMessage(serverMessageRaw, "");

		if (!res.ok) {
			if (res.status === 501) {
				const fallback501 =
					channel === "email"
						? "Отправка сводки смены по электронной почте пока не подключена."
						: "Сохранение текстовой сводки смены в серверный журнал пока не подключено.";
				return {
					ok: false,
					delivered: false,
					configured: false,
					toastLevel: "warning",
					message: cleanMessage || fallback501,
				};
			}
			return {
				ok: false,
				delivered: false,
				configured: null,
				toastLevel: "error",
				message: cleanMessage || "Не удалось отправить сводку смены. Попробуйте ещё раз.",
			};
		}

		if (data === null || typeof data.delivered !== "boolean") {
			return {
				ok: false,
				delivered: false,
				configured: null,
				toastLevel: "error",
				message: "Сервер вернул некорректный ответ при отправке сводки. Повторите попытку позже.",
			};
		}

		if (data.delivered === true) {
			return {
				ok: true,
				delivered: true,
				configured: typeof data.configured === "boolean" ? data.configured : true,
				toastLevel: "success",
				message: cleanMessage || "Сводка смены отправлена руководству в Telegram",
			};
		}

		const isConfigured = typeof data.configured === "boolean" ? data.configured : null;
		if (isConfigured === false) {
			return {
				ok: false,
				delivered: false,
				configured: false,
				toastLevel: "warning",
				message:
					cleanMessage ||
					"Telegram-канал клиники не настроен. Подключите бота и укажите чат руководства в настройках.",
			};
		}

		return {
			ok: false,
			delivered: false,
			configured: isConfigured,
			toastLevel: "error",
			message:
				cleanMessage ||
				"Не удалось доставить сводку в Telegram. Проверьте настройки канала и повторите отправку.",
		};
	} catch (err: unknown) {
		clientLogger.warn("[shiftsApi] Failed to send shift summary", err, {
			module: "shiftsApi",
			channel,
		});
		return {
			ok: false,
			delivered: false,
			configured: null,
			toastLevel: "error",
			message: "Не удалось отправить сводку смены — нет связи с сервером. Проверьте подключение и попробуйте ещё раз.",
		};
	}
}
