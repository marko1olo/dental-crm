import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { clientLogger } from "../logging/clientLogger";

const PushSubscribeResponseSchema = z
	.object({
		vapidPublicKey: z.string().nullable().optional(),
	})
	.strict();

const PushRevokeResponseSchema = z
	.object({
		revokedCount: z.number().int().nonnegative().optional(),
	})
	.strict();

export interface RegisterPatientPushInput {
	clinicSlug: string;
	portalToken: string;
	endpoint: string;
	p256dh: string;
	auth: string;
}

export interface PatientPushActionResult {
	ok: boolean;
	vapidPublicKey?: string | null | undefined;
	revokedCount?: number | undefined;
	error?: string | undefined;
}

export async function registerPatientServiceWorker(clinicSlug: string): Promise<ServiceWorkerRegistration | null> {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
		return null;
	}
	try {
		return await navigator.serviceWorker.register("/sw-patient.js", {
			scope: `/p/${clinicSlug}/`,
		});
	} catch (err) {
		clientLogger.warn("[patientPushService] SW registration failed", {
			clinicSlug,
			error: String(err),
		});
		return null;
	}
}

export async function subscribePatientWebPush(
	input: RegisterPatientPushInput,
): Promise<PatientPushActionResult> {
	try {
		const res = await fetch(
			`/api/portal/${encodeURIComponent(input.clinicSlug)}/push/subscribe`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${input.portalToken}`,
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({
					platform: "webpush",
					endpoint: input.endpoint,
					p256dh: input.p256dh,
					auth: input.auth,
					userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
				}),
			},
		);

		if (!res.ok) {
			const errPayload = await readApiErrorPayload(res);
			return {
				ok: false,
				error: extractErrorMessageFromPayload(
					errPayload,
					"Не удалось подключить уведомления.",
					res.status,
				),
			};
		}
		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = PushSubscribeResponseSchema.safeParse(unwrapped);
		if (!parsed.success) {
			clientLogger.warn("[patientPushService] Invalid subscribe response payload", {
				issues: parsed.error.issues,
			});
			return {
				ok: false,
				error: "Сервер вернул некорректный ответ при подключении уведомлений.",
			};
		}
		return {
			ok: true,
			vapidPublicKey: parsed.data.vapidPublicKey ?? null,
		};
	} catch (err) {
		clientLogger.warn("[patientPushService] subscribePatientWebPush failed", {
			error: String(err),
		});
		return {
			ok: false,
			error: "Сетевая ошибка при подключении уведомлений.",
		};
	}
}

export async function unsubscribePatientWebPushOnLogout(params: {
	portalToken: string;
	endpoint?: string | undefined;
}): Promise<PatientPushActionResult> {
	try {
		if (
			typeof navigator !== "undefined" &&
			"serviceWorker" in navigator &&
			navigator.serviceWorker.controller
		) {
			navigator.serviceWorker.controller.postMessage({ type: "DENTE_PORTAL_LOGOUT" });
		}

		const res = await fetch("/api/portal/push-subscriptions", {
			method: "DELETE",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${params.portalToken}`,
			},
			body: JSON.stringify(
				params.endpoint ? { endpoint: params.endpoint } : {},
			),
		});

		if (!res.ok) {
			const errPayload = await readApiErrorPayload(res);
			return {
				ok: false,
				error: extractErrorMessageFromPayload(
					errPayload,
					"Не удалось отключить push-подписку.",
					res.status,
				),
			};
		}
		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = PushRevokeResponseSchema.safeParse(unwrapped);
		if (!parsed.success) {
			clientLogger.warn("[patientPushService] Invalid revoke response payload", {
				issues: parsed.error.issues,
			});
			return {
				ok: false,
				error: "Сервер вернул некорректный ответ при отключении уведомлений.",
			};
		}
		return {
			ok: true,
			revokedCount: parsed.data.revokedCount ?? 0,
		};
	} catch (err) {
		clientLogger.warn("[patientPushService] unsubscribePatientWebPushOnLogout failed", {
			error: String(err),
		});
		return {
			ok: false,
			error: "Сетевая ошибка при отключении уведомлений.",
		};
	}
}
