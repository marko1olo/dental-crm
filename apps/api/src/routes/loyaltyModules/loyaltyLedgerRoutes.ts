import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { bonusTransactions, users } from "../../db/schema.js";
import {
	redeemPointsBodySchema,
	holdPointsBodySchema,
	confirmHoldBodySchema,
	releaseHoldBodySchema,
} from "@dental/shared";
import { executeBonusRedeem, executeBonusHold, executeBonusConfirm, executeBonusRelease } from "./bonusRedemptionService.js";
import { extractIdempotencyKey, isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";

const LOYALTY_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_READ_PERMISSION = {
	anyOf: ["patients.read", "finance.read", "communications.read"],
} as const;
const LOYALTY_WRITE_PERMISSION = {
	anyOf: ["patients.write", "finance.write"],
} as const;

const patientIdParamSchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID"),
	})
	.strict();

export async function registerLoyaltyLedgerRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		path: "/api/loyalty/transactions/:patientId",
		permission: LOYALTY_READ_PERMISSION,
		authOptions: LOYALTY_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const paramsParsed = patientIdParamSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const { patientId } = paramsParsed.data;

			const rows = await tx
				.select({
					id: bonusTransactions.id,
					amountPoints: bonusTransactions.amountPoints,
					balanceAfterPoints: bonusTransactions.balanceAfterPoints,
					type: bonusTransactions.type,
					description: bonusTransactions.description,
					expiresAt: bonusTransactions.expiresAt,
					createdAt: bonusTransactions.createdAt,
					staffName: users.fullName,
				})
				.from(bonusTransactions)
				.leftJoin(
					users,
					and(
						eq(users.id, bonusTransactions.createdById),
						eq(users.organizationId, orgId),
					),
				)
				.where(and(eq(bonusTransactions.organizationId, orgId), eq(bonusTransactions.patientId, patientId)))
				.orderBy(desc(bonusTransactions.createdAt))
				.limit(100);

			const holdRows = await tx
				.select({
					id: bonusTransactions.id,
					amountPoints: bonusTransactions.amountPoints,
					description: bonusTransactions.description,
					createdAt: bonusTransactions.createdAt,
				})
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, orgId),
						eq(bonusTransactions.patientId, patientId),
						eq(bonusTransactions.type, "hold_payment"),
					),
				)
				.orderBy(desc(bonusTransactions.createdAt))
				.limit(100);

			const settledRows =
				holdRows.length > 0
					? await tx
							.select({
								clientMutationId: bonusTransactions.clientMutationId,
								description: bonusTransactions.description,
							})
							.from(bonusTransactions)
							.where(
								and(
									eq(bonusTransactions.organizationId, orgId),
									eq(bonusTransactions.patientId, patientId),
									inArray(bonusTransactions.type, ["redemption_payment", "hold_released"]),
								),
							)
					: [];

			const activeHolds = holdRows
				.filter((hold) => {
					const marker = `[hold:${hold.id}]`;
					const confirmMut = `confirm:${hold.id}`;
					const releaseMut = `release:${hold.id}`;
					return !settledRows.some(
						(s) =>
							s.clientMutationId === confirmMut ||
							s.clientMutationId === releaseMut ||
							(typeof s.description === "string" && s.description.includes(marker)),
					);
				})
				.map((hold) => ({
					id: hold.id,
					amountPoints: Math.abs(Number(hold.amountPoints)),
					description: hold.description,
					createdAt: hold.createdAt.toISOString(),
				}));

			return reply.send({
				patientId,
				transactions: rows.map((r) => ({
					id: r.id,
					amountPoints: Number(r.amountPoints),
					balanceAfterPoints: Number(r.balanceAfterPoints),
					type: r.type,
					description: r.description,
					staffName: r.staffName ?? null,
					expiresAt: r.expiresAt?.toISOString() || null,
					createdAt: r.createdAt.toISOString(),
				})),
				activeHolds,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/redeem",
		permission: LOYALTY_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "domain_managed",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = redeemPointsBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры списания", errors: parsed.error.format() });

			const res = await executeBonusRedeem({
				orgId,
				...parsed.data,
				createdById: principal.userId ?? null,
				clientMutationId: idempotencyKey ?? undefined,
				txClient: tx,
			});
			if ("notFound" in res) return reply.status(404).send({ message: "Пациент не найден" });
			if ("invalidInvoice" in res) return reply.status(res.code ?? 400).send({ message: res.message });
			if ("limitExceeded" in res) return reply.status(400).send({ message: `Превышен лимит (${res.maxAllowedPoints} б.)`, maxAllowedPoints: res.maxAllowedPoints });
			if ("insufficientPoints" in res) return reply.status(400).send({ message: `Недостаточно баллов (${res.activePoints})`, activePoints: res.activePoints });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
			}
			return reply.status(200).send(res);
		},
	});

	/**
	 * Two-Phase Hold: Phase 1 - Резервирование баллов до печати фискального чека
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/hold",
		permission: LOYALTY_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = holdPointsBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры холдирования", errors: parsed.error.format() });

			const res = await executeBonusHold({
				orgId,
				...parsed.data,
				createdById: principal.userId ?? null,
				clientMutationId: idempotencyKey ?? undefined,
				txClient: tx,
			});
			if ("notFound" in res) return reply.status(404).send({ message: "Пациент не найден" });
			if ("invalidInvoice" in res) return reply.status(res.code ?? 400).send({ message: res.message });
			if ("limitExceeded" in res) return reply.status(400).send({ message: `Превышен лимит (${res.maxAllowedPoints} б.)`, maxAllowedPoints: res.maxAllowedPoints });
			if ("insufficientPoints" in res) return reply.status(400).send({ message: `Недостаточно баллов (${res.activePoints})`, activePoints: res.activePoints });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
			}
			return reply.status(200).send(res);
		},
	});

	/**
	 * Two-Phase Hold: Phase 2A - Подтверждение списания после успешной фискализации
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/confirm",
		permission: LOYALTY_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = confirmHoldBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры подтверждения", errors: parsed.error.format() });

			const res = await executeBonusConfirm({
				orgId,
				...parsed.data,
				createdById: principal.userId ?? null,
				clientMutationId: idempotencyKey ?? undefined,
				txClient: tx,
			});
			if ("holdNotFound" in res) return reply.status(404).send({ message: res.message });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
			}
			return reply.status(200).send(res);
		},
	});

	/**
	 * Two-Phase Hold: Phase 2B - Откат резерва при ошибке фискального регистратора
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/release",
		permission: LOYALTY_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = releaseHoldBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры снятия резерва", errors: parsed.error.format() });

			const res = await executeBonusRelease({
				orgId,
				...parsed.data,
				createdById: principal.userId ?? null,
				clientMutationId: idempotencyKey ?? undefined,
				txClient: tx,
			});
			if ("holdNotFound" in res) return reply.status(404).send({ message: res.message });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
			}
			return reply.status(200).send(res);
		},
	});
}
