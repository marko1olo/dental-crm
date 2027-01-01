/**
 * visitConsumablesRoutes.ts — Маршруты списания расходных материалов по приёму пациента.
 * Реализует Мандаты 8e (Врачебная автономия) и 8n (Суверенитет масштаба: соло-врач и небольшая клиника):
 * - Мягкий овердрафт: нулевой остаток на складе никогда не блокирует завершение приёма, акты и оплату (200 OK).
 * - Валидация Idempotency-Key (UUID / UUIDv7) от повторных списаний при даблкликах.
 * - 1-клик списание стандартного набора терапевта без микро-валидации граммов и миллилитров.
 * Декомпозирован по стандарту /decomposer (строго <= 250 строк).
 */

import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	isValidUuid,
	kopecksToRubles,
	rublesToKopecks,
	toExactKopecks,
	treatmentConsumableDeductionRecordSchema,
	treatmentConsumableDeductionWarningSchema,
	type TreatmentConsumableDeductionRecord,
	type TreatmentConsumableDeductionWarning,
} from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
	type VerifiedPrincipal,
} from "../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	chairs,
	inventoryTransactions,
	treatmentConsumableDeductions,
	visits,
} from "../../db/schema.js";
import { TreatmentConsumablesService } from "../../services/treatmentConsumablesService.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { executeFefoBatchDeduction } from "../inventory/writeOffModules/writeOffFefoExecution.js";

const VISIT_CONSUMABLES_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const consumablesItemSchema = z
	.object({
		inventoryItemId: z.string().min(1).optional(),
		id: z.string().min(1).optional(),
		name: z.string().optional(),
		quantity: z.number().finite().positive().optional(),
		notes: z.string().optional(),
		reason: z.string().optional(),
		unitCostRub: z.number().finite().nonnegative().optional(),
		unitCostKopecks: z.number().int().nonnegative().optional(),
	})
	.strict();

const visitConsumablesBodySchema = z
	.object({
		items: z.array(consumablesItemSchema).optional(),
		bundleType: z
			.enum(["standard_kit", "therapy", "surgery", "orthopedic", "hygiene"])
			.optional(),
		standardKit: z.boolean().optional(),
		carpulesCount: z.number().finite().positive().optional(),
		drugName: z.string().optional(),
		notes: z.string().optional(),
		allowOverdraft: z.boolean().optional(),
		protocolId: z.string().optional(),
		idempotencyKey: z.string().optional(),
		clientMutationId: z.string().optional(),
	})
	.strict();

function extractTargetVisitId(rawParams: unknown): string | null {
	if (typeof rawParams !== "object" || rawParams === null) return null;
	const idVal = Reflect.get(rawParams, "id");
	if (typeof idVal === "string" && idVal.length > 0) return idVal;
	const visitIdVal = Reflect.get(rawParams, "visitId");
	return typeof visitIdVal === "string" && visitIdVal.length > 0 ? visitIdVal : null;
}

function extractAndValidateIdempotencyKey(
	request: FastifyRequest,
	rawBody: unknown,
): { valid: boolean; key: string | null; error?: string } {
	const rawKey =
		request.headers["idempotency-key"] ??
		request.headers["x-idempotency-key"] ??
		request.headers["x-idempotence-key"] ??
		(rawBody && typeof rawBody === "object"
			? Reflect.get(rawBody, "idempotencyKey") ??
			  Reflect.get(rawBody, "clientMutationId")
			: null);

	const keyStr = Array.isArray(rawKey) ? rawKey[0] : rawKey;
	if (keyStr && typeof keyStr === "string" && keyStr.trim()) {
		const trimmed = keyStr.trim();
		if (!isValidUuid(trimmed)) {
			return {
				valid: false,
				key: null,
				error: "Заголовок Idempotency-Key / X-Idempotency-Key должен содержать валидный UUID (рекомендуется UUIDv7)",
			};
		}
		return { valid: true, key: trimmed };
	}
	return { valid: true, key: null };
}

async function handlePostVisitConsumables(
	principal: VerifiedPrincipal | null,
	orgId: string,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const targetVisitId = extractTargetVisitId(request.params);
	if (!targetVisitId || !isValidUuid(targetVisitId)) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор приёма (ожидается UUID)",
		});
	}

	const idemCheck = extractAndValidateIdempotencyKey(request, request.body);
	if (!idemCheck.valid) {
		return reply.status(400).send({
			error: "InvalidIdempotencyKey",
			message: idemCheck.error,
		});
	}

	const parsedBody = visitConsumablesBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры списания расходных материалов.",
			issues: parsedBody.error.issues,
		});
	}

	const body = parsedBody.data;
	const idempotencyKey = idemCheck.key;
	const clientMutationId =
		typeof body.clientMutationId === "string" && body.clientMutationId.trim().length > 0
			? body.clientMutationId.trim()
			: null;
	const effectiveIdemKey = idempotencyKey || clientMutationId || null;
	const doctorUserId = principal?.userId ?? request.user?.id ?? null;

	try {
		if (effectiveIdemKey) {
			const [existingDeduction] = await tx
				.select()
				.from(treatmentConsumableDeductions)
				.where(
					and(
						eq(treatmentConsumableDeductions.organizationId, orgId),
						eq(treatmentConsumableDeductions.treatmentReferenceId, effectiveIdemKey),
					),
				)
				.limit(1);

			if (existingDeduction) {
				if (existingDeduction.visitId !== targetVisitId) {
					reply.header("X-Idempotency-Key", effectiveIdemKey);
					return reply.status(409).send({
						error: "IdempotencyKeyMismatch",
						message:
							"Этот ключ идемпотентности уже использован для другого приёма.",
					});
				}
				const prevDeductions = Array.isArray(existingDeduction.deductions)
					? existingDeduction.deductions
					: [];
				const prevWarnings = Array.isArray(existingDeduction.warnings)
					? existingDeduction.warnings
					: [];
				reply.header("X-Idempotency-Key", effectiveIdemKey);
				return reply.status(200).send({
					success: true,
					visitId: targetVisitId,
					alreadyProcessed: true,
					isOverdraft: existingDeduction.isOverdraft,
					hasOverdraft: existingDeduction.isOverdraft,
					deductions: prevDeductions,
					items: prevDeductions,
					warnings: [
						...prevWarnings,
						{
							type: "already_processed",
							message: `Списание по ключу «${effectiveIdemKey}» уже провели ранее (повторный запрос пропущен).`,
						},
					],
					message: `Списание материалов по ключу «${effectiveIdemKey}» уже проведено ранее.`,
				});
			}
		}

			const [visit] = await tx
				.select({
					id: visits.id,
					clinicId: chairs.clinicId,
				})
				.from(visits)
				.leftJoin(
					appointments,
					and(
						eq(appointments.id, visits.appointmentId),
						eq(appointments.organizationId, orgId),
					),
				)
				.leftJoin(
					chairs,
					and(
						eq(chairs.id, appointments.chairId),
						eq(chairs.organizationId, orgId),
					),
				)
				.where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)))
				.limit(1);

			if (!visit) {
				return reply.status(404).send({
					error: "VisitNotFound",
					message: `Приём ${targetVisitId} не найден в текущей организации`,
				});
			}

			let innerResult: unknown;

			if (body.bundleType === "surgery") {
				innerResult = await TreatmentConsumablesService.quickWriteoffSurgery(tx, {
					organizationId: orgId,
					clinicId: visit.clinicId ?? null,
					visitId: targetVisitId,
					userId: doctorUserId,
					notes: body.notes ?? null,
				});
			} else if (body.bundleType === "hygiene" || body.bundleType === "therapy") {
				innerResult = await TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
					organizationId: orgId,
					visitType: body.bundleType,
					visitId: targetVisitId,
					userId: doctorUserId,
					notes: body.notes ?? null,
				});
			} else if (body.bundleType === "orthopedic") {
				innerResult = await TreatmentConsumablesService.quickWriteoffOrthopedicProtocol(tx, {
					organizationId: orgId,
					protocolId: body.protocolId ?? "orthopedics_prep",
					visitId: targetVisitId,
					userId: doctorUserId,
					notes: body.notes ?? "Списание материалов по ортопедическому протоколу",
				});
			} else if (typeof body.carpulesCount === "number" && body.carpulesCount > 0) {
				const carpulesCount = body.carpulesCount;
				innerResult = await TreatmentConsumablesService.quickWriteoffCarpules(tx, {
					organizationId: orgId,
					visitId: targetVisitId,
					carpulesCount,
					...(body.drugName ? { drugName: body.drugName } : {}),
					userId: doctorUserId,
					notes: body.notes ?? null,
				});
			} else if (Array.isArray(body.items) && body.items.length > 0) {
				const itemsToDeduct = body.items.map((it) => {
					const unitCostKopecks =
						it.unitCostKopecks !== undefined
							? toExactKopecks(it.unitCostKopecks)
							: it.unitCostRub !== undefined
								? rublesToKopecks(it.unitCostRub)
								: toExactKopecks(0);

					return {
						inventoryItemId: it.inventoryItemId || it.id,
						name: it.name,
						quantity: it.quantity ?? 1,
						notes: it.notes || it.reason || body.notes || `Расходные материалы по приёму ${targetVisitId}`,
						unitCostKopecks,
						unitCostRub: String(kopecksToRubles(unitCostKopecks)),
						allowOverdraft: body.allowOverdraft ?? true,
					};
				});

				const deductionResults = await executeFefoBatchDeduction(tx, {
					organizationId: orgId,
					items: itemsToDeduct,
					visitId: targetVisitId,
					allowOverdraftDefault: body.allowOverdraft ?? true,
					effectiveUserId: doctorUserId,
					commonReason: body.notes,
				});

				const hasOverdraft = deductionResults.some((r) => r.isOverdraft);
				innerResult = {
					success: true,
					visitId: targetVisitId,
					count: deductionResults.length,
					items: deductionResults,
					hasOverdraft,
					isOverdraft: hasOverdraft,
					warning: hasOverdraft
						? "Недостаточно остатков на складе — списание прошло в минус, приём завершён."
						: undefined,
				};
			} else {
				// По умолчанию: Автоматическое списание стандартного набора терапевта
				innerResult = await TreatmentConsumablesService.quickWriteoffStandardKit(tx, {
					organizationId: orgId,
					visitId: targetVisitId,
					userId: doctorUserId,
					notes: body.notes ?? "Стандартный набор расходных материалов терапевта",
				});
			}

			// Регистрация в реестре treatment_consumable_deductions в той же атомарной транзакции (Мандат 8bo)
			if (effectiveIdemKey) {
				const resObj =
					innerResult && typeof innerResult === "object" ? innerResult : null;
				const isOverdraftVal = Boolean(
					resObj
						? (Reflect.get(resObj, "isOverdraft") ?? Reflect.get(resObj, "hasOverdraft"))
						: false,
				);
				const rawDeductions = resObj
					? (Reflect.get(resObj, "items") ?? Reflect.get(resObj, "deductions") ?? [])
					: [];
				const rawWarnings = resObj ? (Reflect.get(resObj, "warnings") ?? []) : [];
				const savedDeductions: TreatmentConsumableDeductionRecord[] = Array.isArray(rawDeductions)
					? rawDeductions
							.map((d) => treatmentConsumableDeductionRecordSchema.safeParse(d))
							.filter(
								(p): p is { success: true; data: TreatmentConsumableDeductionRecord } =>
									p.success,
							)
							.map((p) => p.data)
					: [];
				const savedWarnings: TreatmentConsumableDeductionWarning[] = Array.isArray(rawWarnings)
					? rawWarnings
							.map((w) => treatmentConsumableDeductionWarningSchema.safeParse(w))
							.filter(
								(p): p is { success: true; data: TreatmentConsumableDeductionWarning } =>
									p.success,
							)
							.map((p) => p.data)
					: [];

				await tx
					.insert(treatmentConsumableDeductions)
					.values({
						organizationId: orgId,
						treatmentReferenceId: effectiveIdemKey,
						visitId: targetVisitId,
						doctorId: doctorUserId,
						status: "completed",
						isOverdraft: isOverdraftVal,
						deductions: savedDeductions,
						warnings: savedWarnings,
						notes: body.notes ?? null,
					})
					.onConflictDoNothing();
			}

		onTenantTxCommit(() => {
			void enqueueVisitUnitMarginRecompute(
				orgId,
				targetVisitId,
				"visit_consumables_deducted",
			);
			wsBroker.broadcastToOrganization(orgId, {
				type: "INVENTORY_STOCK_CHANGED",
				payload: {
					visitId: targetVisitId,
					action: "consumables_deducted",
				},
			});
		});

		if (effectiveIdemKey) {
			reply.header("X-Idempotency-Key", effectiveIdemKey);
		}

		return reply.status(200).send(innerResult);
	} catch (error: unknown) {
		request.log.error(
			{ err: error, visitId: targetVisitId },
			"Failed to deduct visit consumables",
		);
		return reply.status(500).send({
			error: "ConsumablesDeductionFailed",
			message: "Не удалось списать расходные материалы. Повторите попытку позже.",
		});
	}
}

const VISIT_CONSUMABLES_LIMIT = 500;

async function handleGetVisitConsumables(
	orgId: string,
	tx: Parameters<Parameters<typeof import("../../db/rls.js").withTenantReadCtx>[1]>[0],
	rawParams: unknown,
	reply: FastifyReply,
) {
	const targetVisitId = extractTargetVisitId(rawParams);
	if (!targetVisitId || !isValidUuid(targetVisitId)) {
		reply.code(400);
		return {
			error: "ValidationError",
			message: "Некорректный идентификатор приёма (ожидается UUID)",
		};
	}

	const rawTransactions = await tx
		.select()
		.from(inventoryTransactions)
		.where(
			and(
				eq(inventoryTransactions.organizationId, orgId),
				eq(inventoryTransactions.visitId, targetVisitId),
			),
		)
		.orderBy(desc(inventoryTransactions.createdAt))
		.limit(VISIT_CONSUMABLES_LIMIT + 1);
	const hasMore = rawTransactions.length > VISIT_CONSUMABLES_LIMIT;
	const transactions = hasMore
		? rawTransactions.slice(0, VISIT_CONSUMABLES_LIMIT)
		: rawTransactions;

	return {
		visitId: targetVisitId,
		consumables: transactions,
		count: transactions.length,
		hasMore,
		truncated: hasMore,
	};
}

export function registerVisitConsumablesRoutes(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/consumables",
		permission: "clinical.write",
		idempotency: "domain_managed",
		authOptions: VISIT_CONSUMABLES_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, tx, req, reply }) =>
			handlePostVisitConsumables(principal, organizationId, tx, req, reply),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/visits/:visitId/consumables",
		permission: "clinical.read",
		authOptions: VISIT_CONSUMABLES_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetVisitConsumables(organizationId, tx, request.params, reply),
	});
}
