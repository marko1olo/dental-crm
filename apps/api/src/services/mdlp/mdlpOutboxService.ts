import { createHash, randomBytes, randomInt } from "node:crypto";
import {
	type CanonicalMdlpSchemaCode,
	formatShortEntityCode,
	generateMdlpCanonicalSchemaPayload,
	generateUuidV7,
	kopecksToRubles,
	type MdlpCanonicalSchemaDocument,
	type MdlpDisposalItem,
	type MdlpSchema10560Document,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { clinics, mdlpItems } from "../../db/schema.js";
import { mdlpOutboxTable } from "../../db/schema/inventory/mdlpOutboxTable.js";
import { isTrainingSandboxRecordInTx } from "../finance/trainingSandboxIsolation.js";
import type { DbExecutor } from "../treatmentConsumables/types.js";
import { mdlpLogger } from "./logger.js";

export interface EnqueueVisitOutboxParams {
	organizationId: string;
	visitId: string;
	patientId?: string | null | undefined;
	doctorId?: string | null | undefined;
	carpulesCount?: number | null | undefined;
	drugName?: string | null | undefined;
	deductions?: Array<{
		inventoryItemId?: string | undefined;
		itemName?: string | undefined;
		quantityDeducted?: number | undefined;
		unit?: string | undefined;
		category?: string | undefined;
	}> | undefined;
	mdlpItems?: Array<{
		rawBarcode?: string | null | undefined;
		sgtin?: string | null | undefined;
		gtin?: string | null | undefined;
		serialNumber?: string | null | undefined;
		costRub?: number | null | undefined;
		tradeName?: string | null | undefined;
		inn?: string | null | undefined;
		series?: string | null | undefined;
	}> | undefined;
	clientMutationId?: string | null | undefined;
}

export type MdlpOutboxRecord = {
	id: string;
	organizationId: string;
	entityType: string;
	entityId: string | null;
	documentType: string;
	mdlpSchemaCode: string;
	registrarDeviceId: string | null;
	offlineHoldReason: string | null;
	idempotencyKey: string;
	payload: Record<string, unknown>;
	status:
		| "pending"
		| "queued_offline_pending_gateway"
		| "blocked_awaiting_701_acceptance"
		| "in_flight"
		| "completed"
		| "failed"
		| "dlq";
	attempts: number;
	maxAttempts: number;
	nextRetryAt: Date;
	lockedAt: Date | null;
	lockedBy: string | null;
	lastError: string | null;
	crptOperationId: string | null;
	crptResponsePayload: Record<string, unknown> | null;
	createdAt: Date;
	updatedAt: Date;
	[key: string]: unknown;
};

export interface EnqueueDisposalOutboxParams {
	organizationId: string;
	docNum: string;
	docDate: string;
	schemaCode?: CanonicalMdlpSchemaCode | undefined;
	registrarDeviceId?: string | null | undefined;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	doctorId?: string | null | undefined;
	reason?: string | null | undefined;
	disposalItems: MdlpDisposalItem[];
	schemaDoc: MdlpCanonicalSchemaDocument | MdlpSchema10560Document;
}

const OUTBOX_ENTITY_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * mdlpOutboxService — Transactional Outbox Engine для МДЛП «Честный Знак».
 * 1. Атомарная вставка в транзакции завершения визита (время выполнения <15мс, 0 HTTP-вызовов).
 * 2. Выборка пачек с пессимистической блокировкой FOR UPDATE SKIP LOCKED для параллельных воркеров.
 * 3. Экспоненциальный джиттер ретраев и эскалация в DLQ после исчерпания maxAttempts.
 */
export class MdlpOutboxService {
	/**
	 * Атомарно ставит задачу выбытия медикаментов в mdlp_outbox внутри транзакции tx.
	 * Вызывается при автосписании визита (BOM) или явном списании карпул анестетиков.
	 */
	public async enqueueVisitOutbox(
		tx: DbExecutor,
		params: EnqueueVisitOutboxParams,
	): Promise<{ enqueued: boolean; outboxId?: string | undefined; reason?: string | undefined }> {
		const {
			organizationId,
			visitId,
			patientId = null,
			doctorId = null,
			carpulesCount = null,
			drugName = null,
			deductions = [],
			mdlpItems: explicitMdlpItems = [],
			clientMutationId = null,
		} = params;

		if (await isTrainingSandboxRecordInTx(tx, organizationId, { visitId, patientId })) {
			return { enqueued: false, reason: "TRAINING_SANDBOX_SKIPPED" };
		}

		// 1. Проверяем, есть ли уже привязанные к этому визиту маркированные препараты в mdlp_items
		const attachedMdlpRows = await tx
			.select()
			.from(mdlpItems)
			.where(
				and(
					eq(mdlpItems.organizationId, organizationId),
					eq(mdlpItems.visitId, visitId),
				),
			);

		const itemsForDisposal: MdlpDisposalItem[] = [];

		// Добавляем строки из mdlp_items
		for (const row of attachedMdlpRows) {
			if (row.sgtin) {
				itemsForDisposal.push({
					sgtin: row.sgtin,
					gtin: row.gtin ?? row.sgtin.slice(0, 14),
					serialNumber: row.serialNumber ?? row.sgtin.slice(14),
					series: row.series,
					lot: row.series,
					expirationDate: row.expirationDate,
					costRub:
						row.costKopecks != null
							? kopecksToRubles(Number(row.costKopecks))
							: null,
					tradeName: row.tradeName,
					inn: row.inn,
				});
			}
		}

		// Добавляем явно переданные маркированные упаковки
		for (const it of explicitMdlpItems) {
			const sgtin = it.sgtin || (it.gtin && it.serialNumber ? `${it.gtin}${it.serialNumber}` : null);
			if (sgtin && !itemsForDisposal.some((existing) => existing.sgtin === sgtin)) {
				itemsForDisposal.push({
					sgtin,
					gtin: it.gtin ?? sgtin.slice(0, 14),
					serialNumber: it.serialNumber ?? sgtin.slice(14),
					series: it.series ?? null,
					lot: it.series ?? null,
					costRub: it.costRub ?? null,
					tradeName: it.tradeName ?? null,
					inn: it.inn ?? null,
				});
			}
		}

		// Проверяем списанные анестетики / карпулы в BOM
		const hasAnesthesiaDeduction = deductions.some((d) => {
			const cat = (d.category || "").toLowerCase();
			const unit = (d.unit || "").toLowerCase();
			const name = (d.itemName || "").toLowerCase();
			return (
				cat === "anesthesia" ||
				unit === "carpule" ||
				unit === "карпула" ||
				name.includes("артикаин") ||
				name.includes("мепивакаин") ||
				name.includes("убистезин") ||
				name.includes("септонест")
			);
		});

		const count = (carpulesCount && carpulesCount > 0) ? carpulesCount : (hasAnesthesiaDeduction ? 1 : 0);

		// Если маркированные препараты не были привязаны по SGTIN, но было списание анестетика/карпул:
		// Подтягиваем из доступных в клинике queued-карпул организации
		if (itemsForDisposal.length === 0 && count > 0) {
			const availableQueued = await tx
				.select()
				.from(mdlpItems)
				.where(
					and(
						eq(mdlpItems.organizationId, organizationId),
						eq(mdlpItems.status, "queued"),
					),
				)
				.orderBy(asc(mdlpItems.id))
				.limit(count)
				.for("update", { skipLocked: true });

			for (const q of availableQueued) {
				if (q.sgtin) {
					itemsForDisposal.push({
						sgtin: q.sgtin,
						gtin: q.gtin ?? q.sgtin.slice(0, 14),
						serialNumber: q.serialNumber ?? q.sgtin.slice(14),
						series: q.series,
						lot: q.series,
						expirationDate: q.expirationDate,
						costRub:
							q.costKopecks != null
								? kopecksToRubles(Number(q.costKopecks))
								: null,
						tradeName: q.tradeName,
						inn: q.inn,
					});
					// Привязываем эту карпулу к визиту
					await tx
						.update(mdlpItems)
						.set({
							visitId,
							patientId: patientId ?? q.patientId,
							doctorId: doctorId ?? q.doctorId,
							status: "disposed",
							disposedAt: new Date(),
							disposalType: "1",
							disposalReason: "Оказание медицинской помощи (Схема 10531)",
							updatedAt: new Date(),
						})
						.where(eq(mdlpItems.id, q.id));
				}
			}
		}

		if (itemsForDisposal.length === 0) {
			return { enqueued: false, reason: "Нет маркированных препаратов для выбытия в МДЛП" };
		}

		const now = new Date();
		const [clinicRow] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.limit(1);
		const resolvedClinicTz = resolveValidIanaTimeZone(clinicRow?.timezone);
		const docNum = `VI-${formatShortEntityCode(visitId, 8)}`;
		const docDate = todayDateKeyInTimeZone(resolvedClinicTz, now);

		// Генерируем официальную структуру документа Схемы 10531 (штатный вывод из оборота для медпомощи)
		const schemaDoc = generateMdlpCanonicalSchemaPayload({
			schemaCode: "10531",
			subjectId: organizationId,
			operationDate: now.toISOString(),
			docNum,
			docDate,
			withdrawalType: 1,
			withdrawalReasonCode: "medical_care",
			patientId: patientId ?? null,
			visitId,
			doctorId: doctorId ?? null,
			items: itemsForDisposal.map((item) => ({
				sgtin: item.sgtin,
				gtin: item.gtin,
				serialNumber: item.serialNumber,
				costKopecks:
					item.costRub != null ? rublesToKopecks(item.costRub) : null,
				series: item.series ?? null,
				lot: item.lot ?? null,
				expirationDate: item.expirationDate ?? null,
				tradeName: item.tradeName ?? null,
				inn: item.inn ?? null,
			})),
			notes: "Оказание стоматологической помощи (Схема 10531 / Вывод из оборота)",
		});

		const idempotencyKey = clientMutationId
			? `mdlp_outbox_visit_${visitId}_${clientMutationId}`
			: `mdlp_outbox_visit_${visitId}`;

		const payload = {
			organizationId,
			visitId,
			patientId,
			doctorId,
			docNum,
			docDate,
			withdrawalType: 1,
			schemaCode: "10531",
			items: itemsForDisposal,
			schemaDoc,
		};

		// Атомарная вставка в mdlp_outbox с защитой от дубликатов (ON CONFLICT DO NOTHING)
		const [inserted] = await tx
			.insert(mdlpOutboxTable)
			.values({
				organizationId,
				entityType: "visit",
				entityId: visitId,
				documentType: "10531",
				mdlpSchemaCode: "10531",
				idempotencyKey,
				payload,
				status: "pending",
				attempts: 0,
				maxAttempts: 5,
				nextRetryAt: now,
			})
			.onConflictDoNothing({ target: mdlpOutboxTable.idempotencyKey })
			.returning({ id: mdlpOutboxTable.id });

		if (!inserted) {
			mdlpLogger.info(
				`[mdlpOutboxService] Duplicate outbox task ignored for visit ${visitId} (idempotencyKey: ${idempotencyKey})`,
			);
			return {
				enqueued: false,
				outboxId: undefined,
				reason: "DUPLICATE_IDEMPOTENCY_KEY",
			};
		}

		mdlpLogger.info(
			`[mdlpOutboxService] Outbox task registered for visit ${visitId} (idempotencyKey: ${idempotencyKey}, items: ${itemsForDisposal.length})`,
		);

		return {
			enqueued: true,
			outboxId: inserted.id,
		};
	}

	/**
	 * Атомарно ставит задачу отправки документа МДЛП (10531/531/552 или legacy 10560 -> 552)
	 * в mdlp_outbox ВНУТРИ транзакции disposeBatch — тот же транзакционный outbox-паттерн,
	 * что и enqueueVisitOutbox для визитного списания.
	 */
	public async enqueueDisposalOutbox(
		tx: DbExecutor,
		params: EnqueueDisposalOutboxParams,
	): Promise<{ enqueued: boolean; outboxId?: string | undefined; reason?: string | undefined }> {
		const { organizationId, docNum, docDate, disposalItems, schemaDoc } = params;

		if (disposalItems.length === 0) {
			return { enqueued: false, reason: "Нет маркированных препаратов для выбытия в МДЛП" };
		}

		if (
			await isTrainingSandboxRecordInTx(tx, organizationId, {
				patientId: params.patientId ?? null,
				visitId: params.visitId ?? null,
			})
		) {
			return { enqueued: false, reason: "TRAINING_SANDBOX_SKIPPED" };
		}

		const resolvedSchemaCode: CanonicalMdlpSchemaCode =
			params.schemaCode ??
			("schemaCode" in schemaDoc ? schemaDoc.schemaCode : "552");
		const payloadSchemaCode = "schemaCode" in schemaDoc ? schemaDoc.schemaCode : "10560";

		// Один SGTIN может быть выведен из оборота только один раз (guard disposeBatch),
		// поэтому ключ стабилен: повторный вызов с тем же документом и составом позиций
		// вырождается в ON CONFLICT DO NOTHING.
		const sgtinsSignature = disposalItems.map((item) => item.sgtin).sort().join(",");
		const itemsHash = createHash("sha256")
			.update(`${organizationId}:${docNum}:${sgtinsSignature}`)
			.digest("hex")
			.slice(0, 24);
		const safeDocNum = docNum.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "DOC";
		const idempotencyKey = `mdlp_outbox_${resolvedSchemaCode}_${formatShortEntityCode(organizationId, 8)}_${safeDocNum}_${itemsHash}`;

		const payload = {
			organizationId,
			docNum,
			docDate,
			patientId: params.patientId ?? null,
			visitId: params.visitId ?? null,
			doctorId: params.doctorId ?? null,
			registrarDeviceId: params.registrarDeviceId ?? null,
			// Canonical routes pass schemaCode 10531/531/552 matching chk_mdlp_outbox_schema_code.
			// Legacy 10560 callers keep payload.schemaCode="10560" with column code "552".
			schemaCode: payloadSchemaCode,
			items: disposalItems,
			schemaDoc,
		};

		const visitId = params.visitId?.trim() ? params.visitId : null;
		const [inserted] = await tx
			.insert(mdlpOutboxTable)
			.values({
				organizationId,
				entityType: visitId ? "visit" : "manual_batch",
				// entityId — uuid-колонка: не-uuid идентификатор визита не роняет постановку
				entityId: visitId && OUTBOX_ENTITY_UUID_RE.test(visitId) ? visitId : null,
				documentType: resolvedSchemaCode,
				mdlpSchemaCode: resolvedSchemaCode,
				idempotencyKey,
				payload,
				status: "pending",
				attempts: 0,
				maxAttempts: 5,
				nextRetryAt: new Date(),
			})
			.onConflictDoNothing({ target: mdlpOutboxTable.idempotencyKey })
			.returning({ id: mdlpOutboxTable.id });

		if (!inserted) {
			mdlpLogger.info(
				`[mdlpOutboxService] Duplicate outbox disposal ignored for doc ${docNum} (idempotencyKey: ${idempotencyKey})`,
			);
			return {
				enqueued: false,
				outboxId: undefined,
				reason: "DUPLICATE_IDEMPOTENCY_KEY",
			};
		}

		mdlpLogger.info(
			`[mdlpOutboxService] Outbox task registered for disposal doc ${docNum} (idempotencyKey: ${idempotencyKey}, items: ${disposalItems.length})`,
		);

		return {
			enqueued: true,
			outboxId: inserted.id,
		};
	}

	private async resolveOutboxOrganizationId(
		id: string,
		organizationId?: string | undefined,
	): Promise<string | null> {
		if (organizationId && organizationId.trim().length > 0) {
			return organizationId;
		}
		return withCrossTenantInfra(async (tx) => {
			const [row] = await tx
				.select({ organizationId: mdlpOutboxTable.organizationId })
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, id))
				.limit(1);
			return row?.organizationId ?? null;
		});
	}

	/**
	 * Выборка пачки заданий для фонового демона с пессимистической блокировкой
	 * FOR UPDATE SKIP LOCKED для предотвращения гонок между несколькими процессами/воркерами.
	 */
	public async fetchPendingBatch(
		limit = 20,
		workerId = `worker_${process.pid}_${randomBytes(4).toString("hex")}`,
		organizationId?: string | undefined,
	): Promise<MdlpOutboxRecord[]> {
		if (limit <= 0) return [];
		const now = new Date();

		const runForOrg = async (
			tx: DbExecutor,
			scopeOrgId: string,
			batchLimit: number,
		): Promise<MdlpOutboxRecord[]> => {
			const rows = await tx.execute<MdlpOutboxRecord>(sql`
				SELECT 
					id,
					organization_id as "organizationId",
					entity_type as "entityType",
					entity_id as "entityId",
					document_type as "documentType",
					mdlp_schema_code as "mdlpSchemaCode",
					registrar_device_id as "registrarDeviceId",
					offline_hold_reason as "offlineHoldReason",
					idempotency_key as "idempotencyKey",
					payload,
					status,
					attempts,
					max_attempts as "maxAttempts",
					next_retry_at as "nextRetryAt",
					locked_at as "lockedAt",
					locked_by as "lockedBy",
					last_error as "lastError",
					crpt_operation_id as "crptOperationId",
					crpt_response_payload as "crptResponsePayload",
					created_at as "createdAt",
					updated_at as "updatedAt"
				FROM mdlp_outbox
				WHERE status = 'pending' AND next_retry_at <= ${now} AND organization_id = ${scopeOrgId}::uuid
				ORDER BY next_retry_at ASC
				LIMIT ${batchLimit}
				FOR UPDATE SKIP LOCKED
			`);

			const records = rows.rows || [];
			if (records.length === 0) return [];

			const ids = records.map((r) => r.id);

			// Атомарно переводим выбранные записи в статус 'in_flight' с отметкой воркера
			await tx
				.update(mdlpOutboxTable)
				.set({
					status: "in_flight",
					lockedAt: now,
					lockedBy: workerId,
					updatedAt: now,
				})
				.where(
					and(
						eq(mdlpOutboxTable.organizationId, scopeOrgId),
						inArray(mdlpOutboxTable.id, ids),
					),
				);

			return records.map((r) => ({
				...r,
				status: "in_flight" as const,
				lockedAt: now,
				lockedBy: workerId,
			}));
		};

		if (organizationId) {
			return await withTenantWriteCtx(organizationId, (tx) =>
				runForOrg(tx, organizationId, limit),
			);
		}
		// Lightweight 1-query peek over (status, next_retry_at) index so idle workers
		// never fan out into O(N_orgs) empty READ WRITE transactions every tick.
		const peekLimit = Math.max(16, Math.min(limit * 2, 100));
		const candidateOrgIds = await withCrossTenantInfra(async (tx) => {
			const pendingRows = await tx
				.select({ organizationId: mdlpOutboxTable.organizationId })
				.from(mdlpOutboxTable)
				.where(
					and(
						eq(mdlpOutboxTable.status, "pending"),
						lte(mdlpOutboxTable.nextRetryAt, now),
					),
				)
				.orderBy(asc(mdlpOutboxTable.nextRetryAt), asc(mdlpOutboxTable.id))
				.limit(peekLimit);

			const seen = new Set<string>();
			const ordered: string[] = [];
			for (const row of pendingRows) {
				if (!seen.has(row.organizationId)) {
					seen.add(row.organizationId);
					ordered.push(row.organizationId);
				}
			}
			return ordered;
		});
		if (candidateOrgIds.length === 0) return [];

		const collected: MdlpOutboxRecord[] = [];
		for (const orgId of candidateOrgIds) {
			if (collected.length >= limit) break;
			const rows = await withTenantWriteCtx(orgId, (tx) =>
				runForOrg(tx, orgId, limit - collected.length),
			);
			collected.push(...rows);
		}
		return collected;
	}

	/**
	 * Успешное завершение отправки в Честный Знак / ЦРПТ.
	 */
	public async markCompleted(
		id: string,
		crptOperationId: string,
		crptResponsePayload?: Record<string, unknown> | undefined,
		organizationId?: string | undefined,
	): Promise<void> {
		const targetOrgId = await this.resolveOutboxOrganizationId(id, organizationId);
		if (!targetOrgId) return;

		const now = new Date();
		await withTenantWriteCtx(targetOrgId, (tx) =>
			tx
				.update(mdlpOutboxTable)
				.set({
					status: "completed",
					crptOperationId,
					crptResponsePayload: crptResponsePayload ?? null,
					lockedAt: null,
					lockedBy: null,
					lastError: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(mdlpOutboxTable.id, id),
						eq(mdlpOutboxTable.organizationId, targetOrgId),
					),
				)
				.returning({ id: mdlpOutboxTable.id }),
		);
	}

	/**
	 * Переводит задачу в честный статус ожидания шлюза/РВ без фейкового завершения.
	 */
	public async markOfflineHold(
		id: string,
		holdReason: string,
		organizationId?: string | undefined,
	): Promise<void> {
		const targetOrgId = await this.resolveOutboxOrganizationId(id, organizationId);
		if (!targetOrgId) return;

		const now = new Date();
		await withTenantWriteCtx(targetOrgId, (tx) =>
			tx
				.update(mdlpOutboxTable)
				.set({
					status: "queued_offline_pending_gateway",
					offlineHoldReason: holdReason,
					lockedAt: null,
					lockedBy: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(mdlpOutboxTable.id, id),
						eq(mdlpOutboxTable.organizationId, targetOrgId),
					),
				)
				.returning({ id: mdlpOutboxTable.id }),
		);
	}

	/**
	 * Фиксация ошибки при отправке в ЦРПТ с расчетом экспоненциального джиттера ретрая
	 * или переводом в DLQ при исчерпании попыток (attempts >= maxAttempts).
	 */
	public async markFailedWithBackoff(
		id: string,
		currentAttempts: number,
		maxAttempts: number,
		errorMessage: string,
		organizationId?: string | undefined,
	): Promise<"failed_retrying" | "escalated_to_dlq"> {
		const newAttempts = currentAttempts + 1;
		const now = new Date();
		const targetOrgId = await this.resolveOutboxOrganizationId(id, organizationId);

		if (newAttempts >= maxAttempts) {
			if (targetOrgId) {
				await withTenantWriteCtx(targetOrgId, (tx) =>
					tx
						.update(mdlpOutboxTable)
						.set({
							status: "dlq",
							attempts: newAttempts,
							lastError: `[ESCALATED TO DLQ] ${errorMessage}`,
							lockedAt: null,
							lockedBy: null,
							updatedAt: now,
						})
						.where(
							and(
								eq(mdlpOutboxTable.id, id),
								eq(mdlpOutboxTable.organizationId, targetOrgId),
							),
						)
						.returning({ id: mdlpOutboxTable.id }),
				);
			}

			mdlpLogger.error(
				`[mdlpOutboxService] Outbox task ${id} escalated to DLQ after ${newAttempts} attempts: ${errorMessage}`,
			);
			return "escalated_to_dlq";
		}

		// Расчет экспоненциального джиттера: min(3600, 10 * 2^attempts) + randomInt(0..5) сек
		const backoffSeconds =
			Math.min(3600, 10 * Math.pow(2, newAttempts)) + randomInt(0, 5);

		if (targetOrgId) {
			await withTenantWriteCtx(targetOrgId, async (tx) => {
				const attemptNow = new Date();
				const nextRetryAt = new Date(attemptNow.getTime() + backoffSeconds * 1000);
				return tx
					.update(mdlpOutboxTable)
					.set({
						status: "pending",
						attempts: newAttempts,
						nextRetryAt,
						lastError: errorMessage,
						lockedAt: null,
						lockedBy: null,
						updatedAt: attemptNow,
					})
					.where(
						and(
							eq(mdlpOutboxTable.id, id),
							eq(mdlpOutboxTable.organizationId, targetOrgId),
						),
					)
					.returning({ id: mdlpOutboxTable.id });
			});
		}

		mdlpLogger.warn(
			`[mdlpOutboxService] Outbox task ${id} failed (attempt ${newAttempts}/${maxAttempts}), retry scheduled in ${backoffSeconds}s: ${errorMessage}`,
		);
		return "failed_retrying";
	}
}

export const mdlpOutboxService = new MdlpOutboxService();
