import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { cleanPhoneDigits } from "../../../utils/formatters";

export type VerificationMethod = "sms" | "flash_call";

export interface SendOtpResult {
	success: boolean;
	message: string;
	cooldownSeconds?: number | undefined;
	challengeId?: string | undefined;
}

/**
 * Requests phone verification code from backend /api/public/booking/send-otp
 */
export async function sendOtpVerificationRequest(
	phone: string,
	method: VerificationMethod = "sms",
	organizationId?: string | null,
	apiBaseUrl: string = "/api/public/booking",
): Promise<SendOtpResult> {
	try {
		const idempotencyKey = generateUuidV7();
		const res = await fetch(`${apiBaseUrl}/send-otp`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify({
				phone: cleanPhoneDigits(phone),
				method,
				organizationId: organizationId ?? undefined,
			}),
		});

		let raw: unknown = {};
		try {
			raw = await res.json();
		} catch (parseErr) {
			clientLogger.warn("[bookingOtpEngine] send-otp response JSON parse failed", {
				status: res.status,
				error: String(parseErr),
			});
		}
		const unwrapped = unwrapApiEnvelope(raw);
		const rec = isPlainRecord(unwrapped) ? unwrapped : null;
		const errorText = rec && typeof rec.error === "string" ? rec.error : undefined;
		const messageText = rec && typeof rec.message === "string" ? rec.message : undefined;
		const cooldownSeconds =
			rec && typeof rec.cooldownSeconds === "number" && Number.isFinite(rec.cooldownSeconds)
				? rec.cooldownSeconds
				: undefined;
		const challengeId =
			rec && typeof rec.challengeId === "string" ? rec.challengeId : undefined;

		if (!res.ok) {
			return {
				success: false,
				message: errorText || messageText || "Не удалось отправить код подтверждения",
				cooldownSeconds,
			};
		}

		return {
			success: true,
			message: messageText || "Код подтверждения отправлен",
			cooldownSeconds: cooldownSeconds ?? 60,
			challengeId,
		};
	} catch (networkErr: unknown) {
		clientLogger.warn("[bookingOtpEngine] send-otp network failure", networkErr);
		return {
			success: false,
			message: "Сбой сети при отправке кода подтверждения. Пожалуйста, проверьте подключение.",
			cooldownSeconds: 15,
		};
	}
}
