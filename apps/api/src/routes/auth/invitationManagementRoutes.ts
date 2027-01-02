import crypto from "node:crypto";
import { isValidUuid } from "@dental/shared";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	organizations,
	userInvitations,
	users,
} from "../../db/schema.js";
import { ADMIN_ROLES } from "../../security/identity.js";
import {
	readUnderBypass,
	replyPreTenantPolicyFailure,
} from "./tokenHelpers.js";
import { authPinSchema } from "./types.js";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const inviteIdParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор приглашения."),
	})
	.strict();

export const previewInviteQuerySchema = z
	.object({
		token: z.string().trim().min(1),
	})
	.strict();

export const acceptInviteFlexibleBodySchema = z
	.object({
		token: z.string().trim().min(1),
		fullName: z.string().trim().min(1),
		password: z.string().min(1),
		pinCode: z.string().trim().optional(),
	})
	.strict()
	.superRefine((data, ctx) => {
		if (data.password.length < 8) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["password"],
				message: "Пароль должен быть не короче 8 символов.",
			});
		}
		if (typeof data.pinCode === "string" && data.pinCode.length > 0) {
			const pinCheck = authPinSchema.safeParse(data.pinCode);
			if (!pinCheck.success) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["pinCode"],
					message: "PIN должен состоять из 4–12 цифр.",
				});
			}
		}
	});

export function isPgUniqueViolation(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	if ("code" in err && err.code === "23505") return true;
	if (
		"cause" in err &&
		err.cause &&
		typeof err.cause === "object" &&
		"code" in err.cause &&
		err.cause.code === "23505"
	) {
		return true;
	}
	return false;
}

export function hashInviteToken(rawToken: string): string {
	return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function isAdminRole(role: string | null | undefined): boolean {
	const normalized = String(role ?? "").toLowerCase();
	return ADMIN_ROLES.some((allowed) => allowed === normalized);
}

export type InviteEffectiveStatus = "pending" | "accepted" | "revoked" | "expired";

export function resolveEffectiveInviteStatus(
	status: string,
	expiresAt: Date,
	now: Date,
): InviteEffectiveStatus {
	if (status === "accepted") return "accepted";
	if (status === "revoked") return "revoked";
	if (status === "expired" || now > expiresAt) return "expired";
	return "pending";
}

export function formatInviteDto(
	row: {
		id: string;
		email: string;
		role: string;
		status: string;
		expiresAt: Date;
		createdAt: Date;
	},
	now: Date,
) {
	return {
		id: row.id,
		email: row.email,
		role: row.role,
		status: resolveEffectiveInviteStatus(row.status, row.expiresAt, now),
		expiresAt: row.expiresAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
	};
}

export type InviteTerminalRejection = {
	readonly ok: false;
	readonly httpStatus: 404 | 409 | 410;
	readonly status: "not_found" | "accepted" | "revoked" | "expired";
	readonly error:
		| "InviteNotFound"
		| "InviteAlreadyAccepted"
		| "InviteRevoked"
		| "InviteExpired";
	readonly message: string;
};

export function classifyInviteForAcceptance(
	invite: { status: string; expiresAt: Date } | undefined,
	now: Date,
): { readonly ok: true } | InviteTerminalRejection {
	if (!invite) {
		return {
			ok: false,
			httpStatus: 404,
			status: "not_found",
			error: "InviteNotFound",
			message:
				"Ссылка-приглашение не найдена. Проверьте адрес или запросите новую ссылку у администратора.",
		};
	}
	const effective = resolveEffectiveInviteStatus(invite.status, invite.expiresAt, now);
	if (effective === "accepted") {
		return {
			ok: false,
			httpStatus: 409,
			status: "accepted",
			error: "InviteAlreadyAccepted",
			message:
				"Это приглашение уже использовано. Войдите в систему по своей почте и паролю.",
		};
	}
	if (effective === "revoked") {
		return {
			ok: false,
			httpStatus: 410,
			status: "revoked",
			error: "InviteRevoked",
			message: "Приглашение отозвано администратором. Запросите новую ссылку.",
		};
	}
	if (effective === "expired") {
		return {
			ok: false,
			httpStatus: 410,
			status: "expired",
			error: "InviteExpired",
			message:
				"Срок действия приглашения истёк. Запросите новую ссылку у администратора.",
		};
	}
	return { ok: true };
}

export function readInviteStaffToken(request: FastifyRequest): string | undefined {
	const staffHeader = request.headers["x-dente-staff-token"];
	const fromCustom = Array.isArray(staffHeader) ? staffHeader[0] : staffHeader;
	if (fromCustom) return fromCustom;
	const authHeader = request.headers.authorization;
	const authValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
	if (authValue && authValue.toLowerCase().startsWith("bearer ")) {
		return authValue.slice(7).trim() || undefined;
	}
	return undefined;
}

export function redactReissuedInviteResponse(response: unknown): unknown {
	if (typeof response !== "object" || response === null || Array.isArray(response)) {
		return null;
	}
	const out: Record<string, unknown> = { ...response };
	if ("inviteLink" in out) {
		out.inviteLink = null;
		out.redacted = true;
	}
	return out;
}

export function registerInvitationManagementRoutes(app: FastifyInstance): void {
	// ─── List Pending Invitations (Admin) ───────────────────────────────────────
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/auth/invites",
		permission: {
			customCheck: (principal) => isAdminRole(principal.role),
		},
		authOptions: { requireStaffToken: true },
		handler: async ({ tx, organizationId }) => {
			const now = new Date();
			const rows = await tx
				.select({
					id: userInvitations.id,
					email: userInvitations.email,
					role: userInvitations.role,
					status: userInvitations.status,
					expiresAt: userInvitations.expiresAt,
					createdAt: userInvitations.createdAt,
				})
				.from(userInvitations)
				.where(
					and(
						eq(userInvitations.organizationId, organizationId),
						eq(userInvitations.status, "pending"),
					),
				)
				.orderBy(desc(userInvitations.createdAt))
				.limit(50);

			return {
				ok: true,
				invites: rows.map((row) => formatInviteDto(row, now)),
			};
		},
	});

	// ─── Revoke Pending Invitation (Admin) ──────────────────────────────────────
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/auth/invites/:id",
		permission: {
			customCheck: (principal) => isAdminRole(principal.role),
		},
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: inviteIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор приглашения.",
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			const [existing] = await tx
				.select({
					id: userInvitations.id,
					email: userInvitations.email,
					role: userInvitations.role,
					status: userInvitations.status,
				})
				.from(userInvitations)
				.where(
					and(
						eq(userInvitations.organizationId, organizationId),
						eq(userInvitations.id, params.id),
					),
				)
				.limit(1);

			if (!existing) {
				reply.code(404);
				return {
					error: "InviteNotFound",
					code: "not_found",
					message: "Приглашение не найдено.",
				};
			}

			const actorRole = String(principal.role ?? "").toLowerCase();
			if (existing.role.toLowerCase() === "owner" && actorRole !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Отозвать приглашение для роли владельца может только владелец клиники.",
				};
			}

			if (existing.status === "accepted") {
				reply.code(409);
				return {
					error: "InviteAlreadyAccepted",
					code: "accepted",
					message: "Приглашение уже принято — отозвать его нельзя.",
				};
			}

			if (existing.status === "revoked") {
				return {
					ok: true,
					id: existing.id,
					status: "revoked" as const,
					alreadyRevoked: true,
				};
			}

			await tx
				.update(userInvitations)
				.set({ status: "revoked" })
				.where(
					and(
						eq(userInvitations.organizationId, organizationId),
						eq(userInvitations.id, existing.id),
					),
				);

			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "user_invitation",
				entityId: existing.id,
				action: "invite_revoked",
				reason: `Отозвано приглашение для ${existing.email} (${existing.role})`,
			});

			return {
				ok: true,
				id: existing.id,
				status: "revoked" as const,
			};
		},
	});

	// ─── Reissue Pending / Expired Invitation Link (Admin) ──────────────────────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/auth/invites/:id/reissue",
		permission: {
			customCheck: (principal) => isAdminRole(principal.role),
		},
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		redactResponseForIdempotency: redactReissuedInviteResponse,
		paramsSchema: inviteIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор приглашения.",
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			const [existing] = await tx
				.select({
					id: userInvitations.id,
					email: userInvitations.email,
					role: userInvitations.role,
					status: userInvitations.status,
				})
				.from(userInvitations)
				.where(
					and(
						eq(userInvitations.organizationId, organizationId),
						eq(userInvitations.id, params.id),
					),
				)
				.limit(1);

			if (!existing) {
				reply.code(404);
				return {
					error: "InviteNotFound",
					code: "not_found",
					message: "Приглашение не найдено.",
				};
			}

			if (existing.status === "accepted") {
				reply.code(409);
				return {
					error: "InviteAlreadyAccepted",
					code: "accepted",
					message: "Приглашение уже принято — обновить ссылку нельзя.",
				};
			}

			if (existing.status === "revoked") {
				reply.code(409);
				return {
					error: "InviteRevoked",
					code: "revoked",
					message: "Приглашение отозвано. Создайте новое приглашение.",
				};
			}

			const actorRole = String(principal.role ?? "").toLowerCase();
			if (existing.role === "owner" && actorRole !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Обновлять ссылку для роли владельца может только владелец клиники.",
				};
			}

			const normalizedEmail = existing.email.toLowerCase().trim();
			const [existingUser] = await tx
				.select({ id: users.id, isActive: users.isActive })
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						sql`lower(trim(${users.email})) = ${normalizedEmail}`,
					),
				)
				.limit(1);

			if (existingUser) {
				reply.code(409);
				if (existingUser.isActive === false) {
					return {
						error: "ArchivedUserExists",
						code: "archived_user_exists",
						message:
							"Сотрудник с этой почтой находится в архиве клиники. Восстановите его в разделе «Персонал → Архив».",
					};
				}
				return {
					error: "UserAlreadyExists",
					code: "user_exists",
					message: "Сотрудник с этой почтой уже работает в клинике.",
				};
			}

			const now = new Date();
			const newTokenUuid = crypto.randomUUID();
			const newTokenHash = hashInviteToken(newTokenUuid);
			const nextExpiresAt = new Date(now.getTime() + INVITE_TTL_MS);

			const [updated] = await tx
				.update(userInvitations)
				.set({
					inviteToken: newTokenHash,
					expiresAt: nextExpiresAt,
					status: "pending",
				})
				.where(
					and(
						eq(userInvitations.organizationId, organizationId),
						eq(userInvitations.id, existing.id),
					),
				)
				.returning({
					id: userInvitations.id,
					email: userInvitations.email,
					role: userInvitations.role,
					status: userInvitations.status,
					expiresAt: userInvitations.expiresAt,
					createdAt: userInvitations.createdAt,
				});

			if (!updated) {
				reply.code(404);
				return {
					error: "InviteNotFound",
					code: "not_found",
					message: "Приглашение не найдено.",
				};
			}

			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "user_invitation",
				entityId: updated.id,
				action: "invite_reissued",
				reason: `Обновлена ссылка приглашения для ${updated.email} (${updated.role})`,
			});

			return {
				ok: true,
				inviteLink: `/#/auth/accept-invite?token=${newTokenUuid}`,
				invite: formatInviteDto(updated, now),
			};
		},
	});

	// ─── Public Invite Preview (Pre-Accept Status Inspection) ───────────────────
	definePublicRoute(app, {
		method: "GET",
		path: "/api/auth/invites/preview",
		rateLimit: { max: 30, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const parsedQuery = previewInviteQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					ok: false,
					status: "not_found",
					code: "not_found",
					error: "ValidationError",
					message: "В ссылке не указан код приглашения.",
				});
			}

			const rawToken = parsedQuery.data.token;
			const tokenHash = hashInviteToken(rawToken);
			const now = new Date();

			const inviteLookup = await readUnderBypass((tx) =>
				tx
					.select({
						id: userInvitations.id,
						organizationId: userInvitations.organizationId,
						email: userInvitations.email,
						role: userInvitations.role,
						status: userInvitations.status,
						expiresAt: userInvitations.expiresAt,
					})
					.from(userInvitations)
					.where(
						isValidUuid(rawToken)
							? or(
									eq(userInvitations.inviteToken, tokenHash),
									eq(userInvitations.inviteToken, rawToken),
								)
							: eq(userInvitations.inviteToken, tokenHash),
					)
					.limit(1),
			);

			if (!inviteLookup.row && !inviteLookup.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"invite-preview:lookup-invitation",
				);
			}

			const invite = inviteLookup.row;
			const clinicName = invite
				? await withTenantReadCtx(invite.organizationId, async (tx) => {
						const [org] = await tx
							.select({ name: organizations.name })
							.from(organizations)
							.where(eq(organizations.id, invite.organizationId))
							.limit(1);
						return org?.name ?? null;
					})
				: null;

			const classification = classifyInviteForAcceptance(invite, now);
			if (!classification.ok) {
				return reply.code(classification.httpStatus).send({
					ok: false,
					status: classification.status,
					code: classification.status,
					error: classification.error,
					clinicName,
					...(classification.status === "expired" && invite
						? { expiresAt: invite.expiresAt.toISOString() }
						: {}),
					message: classification.message,
				});
			}

			return reply.code(200).send({
				ok: true,
				status: "valid",
				code: "valid",
				clinicName,
				role: invite?.role ?? null,
				email: invite?.email ?? null,
				expiresAt: invite ? invite.expiresAt.toISOString() : null,
			});
		},
	});
}
