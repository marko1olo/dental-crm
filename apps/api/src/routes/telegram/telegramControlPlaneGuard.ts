import { isDemoOrganizationId, isValidUuid } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { safeLogError } from "../../observability/logger.js";
import {
	isDevelopmentDemoClinicToken,
	isDevelopmentDemoShowcaseAllowed as isDemoShowcaseMode,
	unguardedBypassAllowed,
} from "../../security/bypass.js";
import {
	ADMIN_ROLES,
	getRequestIdentity,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";

export const telegramSecretHeader = "x-telegram-bot-api-secret-token";
export const denteAdminSecretHeader = "x-dente-admin-secret";
export const telegramLinkCodeRateLimitWindowMs = 10 * 60_000;
export const telegramLinkCodeRejectedAttemptLimit = 5;

export function configuredTelegramAdminSecret(): string | null {
	return process.env.DENTE_TELEGRAM_ADMIN_SECRET?.trim() || null;
}

export function isExplicitlyUnguardedControlPlaneAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE");
}

export async function requireTelegramControlPlaneAccess(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const clinicHeader = request.headers["x-dente-clinic-token"];
	const clinicToken = Array.isArray(clinicHeader) ? clinicHeader[0] : clinicHeader;
	const identity = getRequestIdentity(request);
	if (
		isDemoShowcaseMode() &&
		isDemoOrganizationId(identity.organizationId) &&
		isDevelopmentDemoClinicToken(clinicToken)
	) {
		return;
	}
	const isMutation =
		request.method.toUpperCase() !== "GET" &&
		request.method.toUpperCase() !== "HEAD";

	if (identity.verified && identity.organizationId) {
		if (identity.userId) {
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				identity.organizationId,
				identity.userId,
				identity.sessionId,
			);
			if (!sessionOk) return;

			const role = (identity.role ?? "").trim().toLowerCase();
			if ((ADMIN_ROLES as readonly string[]).includes(role)) {
				return;
			}

			if (role === "doctor") {
				if (!isValidUuid(identity.organizationId)) {
					return reply.code(403).send({
						error: "TelegramControlPlaneForbidden",
						message:
							"Настраивать Telegram-бот и тариф в клинике с командой может только руководитель или администратор.",
					});
				}
				let clinicMode: string | null = null;
				try {
					const orgId = identity.organizationId;
					clinicMode = await withTenantReadCtx(orgId, async (tx) => {
						const [orgRow] = await tx
							.select({ clinicMode: organizations.clinicMode })
							.from(organizations)
							.where(eq(organizations.id, orgId))
							.limit(1);
						return orgRow?.clinicMode ?? null;
					});
				} catch (err: unknown) {
					request.log.warn(
						{ err: safeLogError(err), organizationId: identity.organizationId },
						"[telegramControlPlaneGuard] Failed to read clinicMode (fail-closed 503)",
					);
					return reply.code(503).send({
						error: "TelegramAccessCheckUnavailable",
						message:
							"Не удалось проверить режим работы клиники для настройки Telegram. Повторите запрос позже.",
					});
				}

				if (clinicMode === "solo_doctor") {
					return;
				}
				return reply.code(403).send({
					error: "TelegramControlPlaneForbidden",
					message:
						"Настраивать Telegram-бот и тариф в клинике с командой может только руководитель или администратор.",
				});
			}

			return reply.code(403).send({
				error: "TelegramControlPlaneForbidden",
				message:
					"Недостаточно прав для управления настройками Telegram-бота клиники.",
			});
		}

		if (isMutation) {
			return reply.code(403).send({
				error: "TelegramStaffAuthRequired",
				message:
					"Для изменения настроек Telegram-бота и тарифа требуется личный вход владельца или администратора клиники.",
			});
		}
		return;
	}

	const adminSecret = configuredTelegramAdminSecret();
	if (!adminSecret) {
		if (isExplicitlyUnguardedControlPlaneAllowed()) {
			return;
		}
		return reply.code(503).send({
			error: "TelegramAdminSecretMissing",
			message:
				"На сервере не задан секрет администратора для управления Telegram. Для локального стенда можно явно включить режим без проверки в серверных настройках.",
		});
	}
	const providedSecret = request.headers[denteAdminSecretHeader];
	const normalizedProvidedSecret = Array.isArray(providedSecret)
		? providedSecret[0]
		: providedSecret;
	if (
		!timingSafeSecretEqual(
			typeof normalizedProvidedSecret === "string"
				? normalizedProvidedSecret
				: null,
			adminSecret,
		)
	) {
		return reply.code(403).send({
			error: "TelegramAdminSecretRequired",
			message:
				"Для управления Telegram нужен действующий секрет администратора клиники.",
		});
	}
}

export function configuredSendTimeoutMs(): number {
	const raw = process.env.DENTE_TELEGRAM_SEND_TIMEOUT_MS?.trim();
	if (!raw) return 12_000;
	const parsed = Number(raw);
	return Number.isFinite(parsed)
		? Math.max(1000, Math.min(60_000, parsed))
		: 12_000;
}
