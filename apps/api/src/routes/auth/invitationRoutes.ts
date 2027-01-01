import crypto from "node:crypto";
import { isValidUuid, staffRoleSchema } from "@dental/shared";
import { and, eq, gt, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	organizations,
	userInvitations,
	users,
} from "../../db/schema.js";
import { verifyActiveStaffSession } from "../../security/identity.js";
import {
	signTokenWithKeyRing,
	verifyTokenWithKeyRing,
} from "../../security/keyRing.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { safeLogError } from "../../observability/logger.js";
import {
	acceptInviteFlexibleBodySchema,
	classifyInviteForAcceptance,
	formatInviteDto,
	hashInviteToken,
	INVITE_TTL_MS,
	type InviteTerminalRejection,
	isAdminRole,
	isPgUniqueViolation,
	readInviteStaffToken,
	registerInvitationManagementRoutes,
} from "./invitationManagementRoutes.js";
import {
	authSchemaMessage,
	readUnderBypass,
	replyPreTenantPolicyFailure,
} from "./tokenHelpers.js";
import { createInviteBodySchema } from "./types.js";

export function registerInvitationRoutes(app: FastifyInstance): void {
	registerInvitationManagementRoutes(app);

	// ─── SaaS Create Invite ──────────────────────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/invites/create",
		rateLimit: { max: 10, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const staffToken = readInviteStaffToken(request);
			let staffPayload: Record<string, unknown> | null = null;
			try {
				staffPayload = staffToken ? verifyTokenWithKeyRing(staffToken) : null;
			} catch (err: unknown) {
				request.log.warn(
					{ err: safeLogError(err) },
					"Failed to verify staff token on invite create",
				);
				staffPayload = null;
			}

			if (staffPayload && typeof staffPayload.userId === "string") {
				const sessionOk = await verifyActiveStaffSession(
					request,
					reply,
					typeof staffPayload.organizationId === "string"
						? staffPayload.organizationId
						: null,
					staffPayload.userId,
					typeof staffPayload.sessionId === "string"
						? staffPayload.sessionId
						: null,
				);
				if (!sessionOk) return;
			} else {
				staffPayload = null;
			}

			const invitingRole = String(staffPayload?.role ?? "").toLowerCase();
			const invOrgId =
				typeof staffPayload?.organizationId === "string"
					? staffPayload.organizationId
					: "";
			if (!invOrgId || !isAdminRole(invitingRole)) {
				return reply.code(403).send({
					error: "Forbidden",
					message:
						"Приглашать сотрудников может владелец клиники или администратор.",
				});
			}

			// AUTH first, then body — same order as set-password/set-pin.
			const parsedBody = createInviteBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				return reply
					.code(400)
					.send({ error: "ValidationError", message: "Укажите email и роль." });
			}
			const { email, role } = parsedBody.data;

			const parsedRole = staffRoleSchema.exclude(["admin"]).safeParse(role);
			if (!parsedRole.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Такой должности в программе нет. Выберите её из списка на экране приглашения.",
				});
			}

			// S14-1: Назначать владельца клиники может только владелец.
			if (parsedRole.data === "owner" && invitingRole !== "owner") {
				return reply.code(403).send({
					error: "Forbidden",
					message:
						"Назначать владельца клиники может только владелец. Попросите владельца выполнить приглашение.",
				});
			}

			const normalizedEmail = email.toLowerCase().trim();
			const now = new Date();
			const tokenUuid = crypto.randomUUID();
			const tokenHash = hashInviteToken(tokenUuid);
			const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
			const actorUserId =
				typeof staffPayload?.userId === "string" ? staffPayload.userId : null;

			let createOutcome:
				| { readonly status: "user_exists" }
				| { readonly status: "archived_user_exists" }
				| { readonly status: "invite_exists" }
				| {
						readonly status: "created";
						readonly invite: ReturnType<typeof formatInviteDto> | null;
				  };
			try {
				createOutcome = await withTenantWriteCtx(invOrgId, async (tx) => {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(${`invite_create:${invOrgId}:${normalizedEmail}`}))`,
					);
					const [existingUser] = await tx
						.select({ id: users.id, isActive: users.isActive })
						.from(users)
						.where(
							and(
								eq(users.organizationId, invOrgId),
								sql`lower(trim(${users.email})) = ${normalizedEmail}`,
							),
						)
						.limit(1);
					if (existingUser) {
						return existingUser.isActive === false
							? { status: "archived_user_exists" as const }
							: { status: "user_exists" as const };
					}

					const existingInvite = await tx
						.select({ id: userInvitations.id })
						.from(userInvitations)
						.where(
							and(
								eq(userInvitations.organizationId, invOrgId),
								sql`lower(trim(${userInvitations.email})) = ${normalizedEmail}`,
								eq(userInvitations.status, "pending"),
								gt(userInvitations.expiresAt, now),
							),
						)
						.limit(1);
					if (existingInvite.length > 0) {
						return { status: "invite_exists" as const };
					}

					const [insertedInvite] = await tx
						.insert(userInvitations)
						.values({
							organizationId: invOrgId,
							email: normalizedEmail,
							role: parsedRole.data,
							inviteToken: tokenHash,
							expiresAt,
							status: "pending",
						})
						.returning({
							id: userInvitations.id,
							email: userInvitations.email,
							role: userInvitations.role,
							status: userInvitations.status,
							expiresAt: userInvitations.expiresAt,
							createdAt: userInvitations.createdAt,
						});

					await tx.insert(auditEvents).values({
						organizationId: invOrgId,
						actorUserId,
						entityType: "user_invitation",
						entityId: insertedInvite?.id ?? invOrgId,
						action: "invite_created",
						reason: `Создано приглашение на роль ${parsedRole.data}`,
					});
					return {
						status: "created" as const,
						invite: insertedInvite ? formatInviteDto(insertedInvite, now) : null,
					};
				});
			} catch (err: unknown) {
				if (isPgUniqueViolation(err)) {
					return reply.code(409).send({
						error: "InviteAlreadyExists",
						code: "invite_exists",
						message: "Для этой почты уже есть активное приглашение.",
					});
				}
				throw err;
			}

			if (createOutcome.status === "archived_user_exists") {
				return reply.code(409).send({
					error: "ArchivedUserExists",
					code: "archived_user_exists",
					message:
						"Сотрудник с этой почтой находится в архиве клиники. Восстановите его в разделе «Персонал → Архив».",
				});
			}
			if (createOutcome.status === "user_exists") {
				return reply.code(409).send({
					error: "UserAlreadyExists",
					code: "user_exists",
					message: "Сотрудник с этой почтой уже работает в клинике.",
				});
			}
			if (createOutcome.status === "invite_exists") {
				return reply.code(409).send({
					error: "InviteAlreadyExists",
					code: "invite_exists",
					message:
						"Для этой почты уже есть активное приглашение. Обновите ссылку или отзовите его в списке ниже.",
				});
			}

			return reply.send({
				ok: true,
				inviteLink: `/#/auth/accept-invite?token=${tokenUuid}`,
				...(createOutcome.invite ? { invite: createOutcome.invite } : {}),
			});
		},
	});

	// ─── SaaS Accept Invite ──────────────────────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/invites/accept",
		rateLimit: { max: 10, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const parsed = acceptInviteFlexibleBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				const message = authSchemaMessage(parsed.error, "Заполните все поля.", [
					{
						match: "Пароль должен быть не короче 8 символов.",
						message: "Пароль должен быть не короче 8 символов.",
					},
					{
						match: "PIN должен состоять из 4–12 цифр.",
						message: "PIN должен состоять из 4–12 цифр.",
					},
				]);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const { token, fullName, password, pinCode } = parsed.data;

			const tokenHash = hashInviteToken(token);
			const now = new Date();
			const inviteLookup = await readUnderBypass((tx) =>
				tx
					.select()
					.from(userInvitations)
					.where(
						isValidUuid(token)
							? or(
									eq(userInvitations.inviteToken, tokenHash),
									eq(userInvitations.inviteToken, token),
								)
							: eq(userInvitations.inviteToken, tokenHash),
					)
					.limit(1),
			);
			if (!inviteLookup.row && !inviteLookup.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"invite-accept:lookup-invitation",
				);
			}
			const invite = inviteLookup.row;
			const preCheck = classifyInviteForAcceptance(invite, now);
			if (!preCheck.ok || !invite) {
				const rejection = preCheck.ok
					? classifyInviteForAcceptance(undefined, now)
					: preCheck;
				if (!rejection.ok) {
					return reply.code(rejection.httpStatus).send({
						error: rejection.error,
						code: rejection.status,
						message: rejection.message,
					});
				}
				return reply.code(404).send({
					error: "InviteNotFound",
					code: "not_found",
					message: "Ссылка-приглашение не найдена.",
				});
			}

			// Хеши считаются до транзакции: pbkdf2 не должен держать соединение пула.
			const passwordHash = await hashCredential(password);
			const normalizedPin = pinCode?.trim() ?? "";
			const pinCodeHash = normalizedPin
				? await hashCredential(normalizedPin)
				: null;
			const normalizedInviteEmail = invite.email.toLowerCase().trim();

			type AcceptTxOutcome =
				| {
						readonly kind: "accepted";
						readonly user: typeof users.$inferSelect;
						readonly clinicName: string | null;
						readonly staffToken: string;
				  }
				| { readonly kind: "user_exists" }
				| { readonly kind: "archived_user_exists" }
				| {
						readonly kind: "race_rejected";
						readonly rejection: InviteTerminalRejection;
				  }
				| { readonly kind: "insert_failed" };

			let accepted: AcceptTxOutcome;
			try {
				accepted = await withTenantWriteCtx(invite.organizationId, async (tx) => {
					// Сериализуем конкурентное принятие инвайтов для того же email внутри клиники
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(${`invite_accept:${invite.organizationId}:${normalizedInviteEmail}`}))`,
					);
					const [existingUser] = await tx
						.select({ id: users.id, isActive: users.isActive })
						.from(users)
						.where(
							and(
								eq(users.organizationId, invite.organizationId),
								sql`lower(trim(${users.email})) = ${normalizedInviteEmail}`,
							),
						)
						.limit(1);
					if (existingUser) {
						return existingUser.isActive === false
							? { kind: "archived_user_exists" as const }
							: { kind: "user_exists" as const };
					}

					const claimNow = new Date();
					const claimed = await tx
						.update(userInvitations)
						.set({ status: "accepted" })
						.where(
							and(
								eq(userInvitations.id, invite.id),
								eq(userInvitations.status, "pending"),
								gt(userInvitations.expiresAt, claimNow),
							),
						)
						.returning({ id: userInvitations.id });

					if (!claimed.length) {
						const [latest] = await tx
							.select({
								status: userInvitations.status,
								expiresAt: userInvitations.expiresAt,
							})
							.from(userInvitations)
							.where(eq(userInvitations.id, invite.id))
							.limit(1);
						const classified = classifyInviteForAcceptance(latest, claimNow);
						if (!classified.ok) {
							return { kind: "race_rejected" as const, rejection: classified };
						}
						return {
							kind: "race_rejected" as const,
							rejection: {
								ok: false,
								httpStatus: 409,
								status: "accepted",
								error: "InviteAlreadyAccepted",
								message:
									"Это приглашение уже использовано. Войдите в систему по своей почте и паролю.",
							},
						};
					}

					const initialSessionId = crypto.randomUUID();
					const [createdUser] = await tx
						.insert(users)
						.values({
							organizationId: invite.organizationId,
							fullName,
							role: invite.role,
							email: normalizedInviteEmail,
							passwordHash,
							pinCodeHash,
							currentSessionId: initialSessionId,
							isActive: true,
						})
						.returning();
					if (!createdUser) {
						await tx
							.update(userInvitations)
							.set({ status: "pending" })
							.where(eq(userInvitations.id, invite.id));
						return { kind: "insert_failed" as const };
					}

					await tx.insert(auditEvents).values({
						organizationId: createdUser.organizationId,
						actorUserId: createdUser.id,
						entityType: "user_invitation",
						entityId: invite.id,
						action: "invite_accepted",
						reason: `Принято приглашение сотрудника ${createdUser.fullName}`,
					});

					const [org] = await tx
						.select({ name: organizations.name })
						.from(organizations)
						.where(eq(organizations.id, createdUser.organizationId))
						.limit(1);
					const issuedSession = await issueStaffSession({
						organizationId: createdUser.organizationId,
						user: createdUser,
						ttlSeconds: 60 * 60 * 24 * 7,
						sessionId: initialSessionId,
						request,
						tx,
						updateUserCurrentSession: false,
					});
					return {
						kind: "accepted" as const,
						user: createdUser,
						clinicName: org?.name ?? null,
						staffToken: issuedSession.staffToken,
					};
				});
			} catch (err: unknown) {
				if (isPgUniqueViolation(err)) {
					return reply.code(409).send({
						error: "UserAlreadyExists",
						code: "user_exists",
						message:
							"Сотрудник с этой почтой уже зарегистрирован в клинике. Попробуйте войти в систему.",
					});
				}
				throw err;
			}

			if (accepted.kind === "archived_user_exists") {
				return reply.code(409).send({
					error: "ArchivedUserExists",
					code: "archived_user_exists",
					message:
						"Профиль с этой почтой находится в архиве клиники. Попросите администратора восстановить его в разделе «Персонал → Архив».",
				});
			}
			if (accepted.kind === "user_exists") {
				return reply.code(409).send({
					error: "UserAlreadyExists",
					code: "user_exists",
					message:
						"Сотрудник с этой почтой уже зарегистрирован в клинике. Войдите в систему по почте и паролю.",
				});
			}
			if (accepted.kind === "race_rejected") {
				return reply.code(accepted.rejection.httpStatus).send({
					error: accepted.rejection.error,
					code: accepted.rejection.status,
					message: accepted.rejection.message,
				});
			}
			if (accepted.kind !== "accepted") {
				return reply.code(500).send({
					error: "InternalError",
					message: "Не удалось создать профиль сотрудника. Повторите попытку.",
				});
			}

			const { user, clinicName, staffToken } = accepted;
			const { token: clinicToken } = signTokenWithKeyRing(
				{
					organizationId: user.organizationId,
					clinicName: clinicName ?? "Clinic",
				},
				60 * 60 * 24 * 7,
			);
			return reply.send({
				ok: true,
				organizationId: user.organizationId,
				clinicToken,
				staffToken,
				user: {
					id: user.id,
					organizationId: user.organizationId,
					fullName: user.fullName,
					role: user.role,
					email: user.email,
				},
			});
		},
	});
}
