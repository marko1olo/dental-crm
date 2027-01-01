import crypto from "node:crypto";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	chairs,
	clinics,
	organizations,
	users,
} from "../../db/schema.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import {
	checkAnyOrganizationExistsUnderSetupLockInTx,
	findRegistrationDuplicateUnderLockInTx,
	withCrossTenantInfra,
} from "../../security/publicTokenResolver.js";
import { resetRateLimit } from "../../security/rateLimit.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import {
	authAdminKeyFromRecord,
	authBodyRecord,
	authSchemaMessage,
	configuredAdminSetupKey,
	readUnderBypass,
	replyPreTenantPolicyFailure,
} from "./tokenHelpers.js";
import {
	registerBodySchema,
	setupInitBodySchema,
} from "./types.js";

function isPgUniqueViolation(err: unknown): boolean {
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

export function registerRegistrationRoutes(app: FastifyInstance): void {
	// ─── Initial Clinic Setup (first-run seed credentials) ───────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/setup/init",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const parsed = setupInitBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				// Old if-order: required -> password length -> PIN form.
				// ownerPin object fails union with invalid_type — map by path after priority.
				let message = authSchemaMessage(
					parsed.error,
					"Укажите название клиники, логин и пароль.",
					[
						{
							match: "Пароль должен быть не короче 8 символов.",
							message: "Пароль должен быть не короче 8 символов.",
						},
						{
							match: "PIN должен состоять из 4–12 цифр.",
							message: "PIN должен состоять из 4–12 цифр.",
						},
					],
				);
				const pinPathOnly =
					message === "Укажите название клиники, логин и пароль." &&
					parsed.error.issues.some((issue) => issue.path[0] === "ownerPin") &&
					!parsed.error.issues.some(
						(issue) =>
							issue.path[0] === "clinicName" ||
							issue.path[0] === "email" ||
							issue.path[0] === "password",
					);
				if (pinPathOnly) {
					message = "PIN должен состоять из 4–12 цифр.";
				}
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const {
				clinicName,
				email,
				password,
				ownerName,
				ownerPin,
				clinicMode: requestedClinicMode,
				chairCount: requestedChairCount,
			} = parsed.data;
			const resolvedClinicMode =
				requestedClinicMode ??
				(requestedChairCount !== undefined && requestedChairCount >= 2
					? "small_clinic"
					: "one_chair");
			const resolvedChairCount =
				requestedChairCount ??
				(resolvedClinicMode === "small_clinic" ||
				resolvedClinicMode === "network_clinic"
					? 2
					: 1);

			const loginId = email.toLowerCase().trim();
			const rawBody = authBodyRecord(request.body);
			const headerSetupKeyRaw = request.headers["x-admin-setup-key"];
			const providedSetupKey =
				(Array.isArray(headerSetupKeyRaw) ? headerSetupKeyRaw[0] : headerSetupKeyRaw) ??
				authAdminKeyFromRecord(rawBody);
			const setupKey = configuredAdminSetupKey();
			const hasValidSetupKey =
				!!setupKey && timingSafeSecretEqual(providedSetupKey, setupKey);

			// AUTH-P1-4: при наличии >=1 организации требуется валидный ADMIN_SETUP_KEY
			// (под advisory lock против гонки двух параллельных первичных инициализаций).
			const orgGate = await withCrossTenantInfra(async (tx) => {
				await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('dente_setup_init_lock'))`);
				const existing = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.limit(1);
				return { hasAnyOrg: existing.length > 0 };
			});
			if (orgGate.hasAnyOrg && !hasValidSetupKey) {
				return reply.code(403).send({
					error: "Forbidden",
					message:
						"Первичная настройка уже выполнена. Для создания дополнительной организации требуется ключ администратора.",
				});
			}

			// Check if org with this loginId already exists
			//
			// ОПЕРАЦИЯ «ДО АРЕНДАТОРА»: организации ещё нет, называть арендатора нечем.
			// Без обхода запрос отдавал ноль строк ВСЕГДА, поэтому дубль логина не
			// ловился вовсе и упирался бы в уникальный индекс позже. Обход накрывает
			// ровно этот SELECT одной колонки.
			const duplicate = await readUnderBypass((tx) =>
				tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.loginId, loginId))
					.limit(1),
			);
			if (!duplicate.row && !duplicate.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"setup-init:check-duplicate-login",
				);
			}
			if (duplicate.row) {
				return reply.code(409).send({
					error: "Conflict",
					message: "Организация с таким логином уже существует.",
				});
			}

			const passwordHash = await hashCredential(password);

			// Хеши считаются ДО транзакции: hashCredential — это pbkdf2, и держать на
			// нём соединение из пула нельзя (пул на 10 соединений, см. db/client.ts).
			//
			// БЫЛО: без ownerPin автоматически ставился PIN "0000" — предсказуемый вход
			// владельца в каждой новой клинике. СТАЛО: генерируется случайный PIN и
			// возвращается один раз в ответе, чтобы владелец сразу его сменил.
			let generatedOwnerPin: string | null = null;
			let ownerPinHash: string | null = null;
			if (ownerName) {
				let effectiveOwnerPin = ownerPin;
				if (!effectiveOwnerPin) {
					generatedOwnerPin = String(crypto.randomInt(0, 1_000_000)).padStart(
						6,
						"0",
					);
					effectiveOwnerPin = generatedOwnerPin;
				}
				ownerPinHash = await hashCredential(effectiveOwnerPin);
			}

			// ИДЕНТИФИКАТОР КЛИНИКИ ГЕНЕРИРУЕТСЯ ДО ВСТАВКИ, и им же выставляется
			// контекст арендатора. Курицы и яйца здесь нет: `app.current_tenant` —
			// обычный строковый параметр, он ничем не связан с содержимым таблицы, а
			// политика organizations сверяет `id = current_tenant`. Под таким контекстом
			// создаётся ровно названная строка (замер: с чужим id — 42501), тогда как
			// под обходом запись в organizations не ограничена ничем. Владелец создаётся
			// в ТОЙ ЖЕ транзакции: в WITH CHECK политики users обхода нет, а половинчатой
			// клиники без владельца существовать не должно.
			const organizationId = crypto.randomUUID();
			let created: {
				setupAlreadyInitialized?: boolean | undefined;
				organization: typeof organizations.$inferSelect | null;
				owner: { id: string } | null;
			};
			try {
				created = await withTenantWriteCtx(organizationId, async (tx) => {
					const hasAnyOrg = await checkAnyOrganizationExistsUnderSetupLockInTx(tx);
					if (hasAnyOrg && !hasValidSetupKey) {
						return { setupAlreadyInitialized: true, organization: null, owner: null };
					}

					const [organization] = await tx
						.insert(organizations)
						.values({
							id: organizationId,
							name: clinicName,
							loginId,
							passwordHash,
							email: loginId,
							clinicMode: resolvedClinicMode,
						})
						.returning();
					if (!organization) return { organization: null, owner: null };

					await tx.insert(cashBoxes).values({
						organizationId,
						name: "Основная",
						type: "main",
						balanceKopecks: 0n,
						isMain: true,
						isCashless: false,
						kkmActive: false,
						displayOrder: 1,
					});

					const [clinic] = await tx
						.insert(clinics)
						.values({
							organizationId,
							name: clinicName || "Основная клиника",
						})
						.returning({ id: clinics.id });

					if (clinic) {
						await tx.insert(chairs).values(
							Array.from({ length: resolvedChairCount }, (_, index) => ({
								organizationId,
								clinicId: clinic.id,
								name: `Кабинет ${index + 1}`,
								isActive: true,
							})),
						);
					}

					if (!ownerName || !ownerPinHash) return { organization, owner: null };

					const [ownerUser] = await tx
						.insert(users)
						.values({
							organizationId,
							fullName: ownerName,
							role: "owner",
							email: loginId,
							passwordHash,
							pinCodeHash: ownerPinHash,
							isActive: true,
						})
						.returning({ id: users.id });

					return { organization, owner: ownerUser ?? null };
				});
			} catch (err) {
				if (isPgUniqueViolation(err)) {
					return reply.code(409).send({
						error: "Conflict",
						message: "Организация с таким логином уже существует.",
					});
				}
				throw err;
			}

			if (created.setupAlreadyInitialized) {
				return reply.code(403).send({
					error: "Forbidden",
					message:
						"Первичная настройка уже выполнена. Для создания дополнительной организации требуется ключ администратора.",
				});
			}

			const org = created.organization;
			if (!org) {
				return reply.code(500).send({
					error: "InternalError",
					message: "Не удалось создать организацию.",
				});
			}
			const owner = created.owner;

			const { token } = signTokenWithKeyRing(
				{ organizationId: org.id, clinicName: org.name },
				60 * 60 * 24,
			);

			return reply.code(201).send({
				ok: true,
				clinicToken: token,
				organizationId: org.id,
				ownerUserId: owner?.id ?? null,
				// Показывается ровно один раз, в базе хранится только хеш.
				generatedOwnerPin,
			});
		},
	});

	// ─── SaaS Registration (New Clinic + Owner) ──────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/register",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		schema: {
			description: "Clinic registration (unique loginId/email guarded with advisory lock and duplicate check)",
			headers: {
				type: "object",
				properties: {
					"idempotency-key": { type: "string" },
					"x-idempotency-key": { type: "string" },
				},
			},
		},
		handler: async ({ request, reply }) => {
			const parsed = registerBodySchema.safeParse(request.body ?? {});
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
					{
						match: "Некорректный часовой пояс клиники",
						message: "Некорректный часовой пояс клиники (ожидается IANA-идентификатор).",
					},
				]);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const {
				clinicName,
				ownerName,
				email,
				password,
				ownerPin,
				practiceType = "clinic",
				phone,
				timezone,
				withDemoData = false,
			} = parsed.data;
			const loginId = email.toLowerCase().trim();

			// Обе проверки дублей — операции «до арендатора»: организации ещё нет.
			// Проверка организации без обхода отдавала ноль строк всегда; соседняя
			// проверка пользователя обход уже использовала.
			const duplicateOrg = await readUnderBypass((tx) =>
				tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(sql`lower(trim(${organizations.loginId})) = ${loginId}`)
					.limit(1),
			);
			if (!duplicateOrg.row && !duplicateOrg.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"register:check-duplicate-login",
				);
			}
			if (duplicateOrg.row)
				return reply.code(409).send({
					error: "Conflict",
					message:
						"Клиника или пользователь с таким email уже зарегистрированы — попробуйте войти.",
				});

			const duplicateUser = await readUnderBypass((tx) =>
				tx
					.select({ id: users.id })
					.from(users)
					.where(sql`lower(trim(${users.email})) = ${loginId}`)
					.limit(1),
			);
			if (!duplicateUser.row && !duplicateUser.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"register:check-duplicate-user",
				);
			}
			if (duplicateUser.row)
				return reply.code(409).send({
					error: "Conflict",
					message:
						"Клиника или пользователь с таким email уже зарегистрированы — попробуйте войти.",
				});

			// БЫЛО: PIN владельца всегда '0000' — предсказуемый вход в любую свежую клинику.
			// Хеши считаются до транзакции: pbkdf2 не должен держать соединение пула.
			const passwordHash = await hashCredential(password);
			const generatedOwnerPin = ownerPin
				? null
				: String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
			const effectivePin =
				ownerPin ??
				generatedOwnerPin ??
				String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
			const pinCodeHash = await hashCredential(effectivePin);

			// Идентификатор клиники известен до вставки, поэтому обход здесь не нужен:
			// контекст арендатора разрешает создать ровно эту строку и никакую другую.
			// Клиника и владелец создаются одной транзакцией.
			const organizationId = crypto.randomUUID();
			const isSolo = practiceType === "solo";
			const clinicMode = isSolo ? "solo_doctor" : "small_clinic";

			let created: {
				conflictMessage?: string | undefined;
				organization: typeof organizations.$inferSelect | null;
				owner: typeof users.$inferSelect | null;
				staffToken?: string | undefined;
			};
			try {
				created = await withTenantWriteCtx(organizationId, async (tx) => {
					const duplicateKind = await findRegistrationDuplicateUnderLockInTx(tx, loginId);
					if (duplicateKind === "organization" || duplicateKind === "user") {
						return {
							conflictMessage:
								"Клиника или пользователь с таким email уже зарегистрированы — попробуйте войти.",
							organization: null,
							owner: null,
						};
					}

					const [organization] = await tx
						.insert(organizations)
						.values({
							id: organizationId,
							name: clinicName,
							loginId,
							passwordHash,
							email: loginId,
							clinicMode,
						})
						.returning();
					if (!organization) return { organization: null, owner: null };

					const initialSessionId = crypto.randomUUID();
					const [ownerUser] = await tx
						.insert(users)
						.values({
							organizationId,
							fullName: ownerName,
							role: "owner",
							email: loginId,
							phone: phone?.trim() || null,
							passwordHash,
							pinCodeHash,
							currentSessionId: initialSessionId,
							isActive: true,
							canSignMedicalRecords: true,
							canManageMoney: true,
							canManageImports: true,
						})
						.returning();

					if (!ownerUser) return { organization, owner: null };

					const [clinic] = await tx
						.insert(clinics)
						.values({
							organizationId,
							name: clinicName || (isSolo ? "Кабинет врача" : "Основная клиника"),
							timezone: resolveClinicTimeZone(timezone),
						})
						.returning();

					await tx.insert(cashBoxes).values({
						organizationId,
						name: "Основная",
						type: "main",
						balanceKopecks: 0n,
						isMain: true,
						isCashless: false,
						kkmActive: false,
						displayOrder: 1,
					});

					let createdChairs: Array<{ id: string; name: string }> = [];
					if (clinic) {
						const chairsToInsert = isSolo
							? [
									{
										organizationId,
										clinicId: clinic.id,
										name: "Основной кабинет",
										isActive: true,
									},
								]
							: [
									{
										organizationId,
										clinicId: clinic.id,
										name: "Кабинет 1",
										isActive: true,
									},
									{
										organizationId,
										clinicId: clinic.id,
										name: "Кабинет 2",
										isActive: true,
									},
								];
						createdChairs = await tx
							.insert(chairs)
							.values(chairsToInsert)
							.returning({ id: chairs.id, name: chairs.name });
					}

					const primaryChair = createdChairs[0];
					const shouldSeedDemoData = withDemoData === true && Boolean(primaryChair);
					if (shouldSeedDemoData && primaryChair) {
						const { seedDeepDemoData } = await import(
							"../../services/demo/deepDemoSeeder.js"
						);
						await seedDeepDemoData(tx, {
							organizationId,
							doctorUserId: ownerUser.id,
							primaryChairId: primaryChair.id,
							allowForNewRegistration: true,
						});
					}

					const issued = await issueStaffSession({
						organizationId: organization.id,
						user: ownerUser,
						ttlSeconds: 60 * 60 * 24 * 7,
						sessionId: initialSessionId,
						request,
						tx,
						updateUserCurrentSession: false,
					});

					return { organization, owner: ownerUser, staffToken: issued.staffToken };
				});
			} catch (err) {
				if (isPgUniqueViolation(err)) {
					return reply.code(409).send({
						error: "Conflict",
						message:
							"Клиника или пользователь с таким email уже зарегистрированы — попробуйте войти.",
					});
				}
				throw err;
			}

			if (created.conflictMessage) {
				return reply.code(409).send({
					error: "Conflict",
					message: created.conflictMessage,
				});
			}

			const org = created.organization;
			if (!org)
				return reply.code(500).send({
					error: "InternalError",
					message: "Не удалось создать организацию.",
				});
			const user = created.owner;
			if (!user || !created.staffToken)
				return reply.code(500).send({
					error: "InternalError",
					message: "Не удалось создать профиль владельца.",
				});

			resetRateLimit(request);

			const { token: clinicToken } = signTokenWithKeyRing(
				{ organizationId: org.id, clinicName: org.name },
				60 * 60 * 24 * 7,
			);
			const token = created.staffToken;
			return reply.code(201).send({
				ok: true,
				clinicToken,
				staffToken: token,
				organizationId: org.id,
				userId: user.id,
				generatedOwnerPin,
				practiceType,
				demoDataSeeded: withDemoData === true,
			});
		},
	});
}
