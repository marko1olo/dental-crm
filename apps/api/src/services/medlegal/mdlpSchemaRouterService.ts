import crypto from "node:crypto";
import {
	formatShortEntityCode,
	generateMdlpCanonicalSchemaPayload,
	generateUuidV7,
	type CanonicalMdlpSchemaCode,
	type MdlpBatchRouteBody,
	type MdlpCanonicalItem,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicHardwareDevices,
	clinics,
	mdlpOutboxTable,
} from "../../db/schema.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	defaultCrptTransport,
	type MdlpTransportFn,
} from "../daemons/mdlpOutboxDaemon.js";
import type { MdlpOutboxRecord } from "../mdlp/mdlpOutboxService.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const mdlpRouterLogger = createApiLogger("mdlpSchemaRouterService");

export interface MdlpBatchRouteOutcome {
	outboxId: string;
	schemaCode: CanonicalMdlpSchemaCode;
	status: "pending" | "queued_offline_pending_gateway";
	registrarDeviceId: string | null;
	offlineHoldReason: string | null;
	docNum: string;
	docDate: string;
	xmlContent: string;
}

export function resolveMdlpSchemaForReason(input: {
	disposalReason: MdlpBatchRouteBody["disposalReason"];
	emergencyManualMode: boolean;
}): { schemaCode: CanonicalMdlpSchemaCode; withdrawalType: number } {
	if (
		input.disposalReason === "defect" ||
		input.disposalReason === "expired" ||
		input.disposalReason === "damage"
	) {
		return { schemaCode: "552", withdrawalType: 13 };
	}
	if (input.disposalReason === "registrar_emergency" || input.emergencyManualMode) {
		return { schemaCode: "531", withdrawalType: 13 };
	}
	return { schemaCode: "10531", withdrawalType: 1 };
}

function validateLanRegistrarUrl(rawUrl: string, allowLoopback: boolean): string | null {
	const trimmed = rawUrl.trim();
	if (!trimmed || !URL.canParse(trimmed)) return null;
	const parsed = new URL(trimmed);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return null;
	}
	if (parsed.username || parsed.password) {
		return null;
	}
	const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (
		!host ||
		host === "169.254.169.254" ||
		host === "100.100.100.200" ||
		host === "metadata.google.internal" ||
		host.endsWith(".metadata.google.internal")
	) {
		return null;
	}
	const isLoopback =
		host === "localhost" ||
		host === "0.0.0.0" ||
		host === "::1" ||
		host.startsWith("127.");
	if (isLoopback && !allowLoopback) {
		return null;
	}
	return parsed.toString().replace(/\/+$/, "");
}

function isRegistrarEndpointConfigured(device: {
	protocolTemplate: string;
	executablePath: string;
} | null): boolean {
	const envUrl = process.env.MDLP_REGISTRAR_URL?.trim();
	if (envUrl && validateLanRegistrarUrl(envUrl, true)) {
		return true;
	}
	if (!device) return false;
	const candidate = (device.protocolTemplate || device.executablePath || "").trim();
	if (candidate.startsWith("rv://")) return true;
	return Boolean(validateLanRegistrarUrl(candidate, false));
}

function isCrptTokenConfigured(): boolean {
	return Boolean(
		process.env.MDLP_CLIENT_TOKEN?.trim() || process.env.CRPT_API_KEY?.trim(),
	);
}

/**
 * Маршрутизирует пакетное выбытие препаратов МДЛП строго по каноническим схемам:
 * - 10531 (штатное медицинское выбытие через аппаратный Регистратор Выбытия / РВ),
 * - 531 (аварийное ручное выбытие при недоступности РВ под УКЭП и с актом),
 * - 552 (списание брака / просрочки / боя, withdrawal_type = 13).
 * При отсутствии шлюза ЦРПТ или локального РВ ставит задачу честно в статус
 * `queued_offline_pending_gateway` без имитации успешного завершения.
 */
export async function routeAndCreateMdlpOutboxInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: MdlpBatchRouteBody,
): Promise<MdlpBatchRouteOutcome> {
	const { schemaCode, withdrawalType } = resolveMdlpSchemaForReason({
		disposalReason: body.disposalReason,
		emergencyManualMode: body.emergencyManualMode,
	});

	if (schemaCode === "531" && (!body.emergencyActReason || body.emergencyActReason.trim().length < 5)) {
		throw new MedLegalDomainError(
			409,
			"MdlpEmergencyReasonRequired",
			"Для аварийной схемы 531 (обход неисправного РВ) укажите причину в emergencyActReason (не менее 5 символов).",
		);
	}

	let registrarDevice: {
		id: string;
		protocolTemplate: string;
		executablePath: string;
	} | null = null;

	if (body.registrarDeviceId) {
		const [device] = await tx
			.select({
				id: clinicHardwareDevices.id,
				protocolTemplate: clinicHardwareDevices.protocolTemplate,
				executablePath: clinicHardwareDevices.executablePath,
			})
			.from(clinicHardwareDevices)
			.where(
				and(
					eq(clinicHardwareDevices.organizationId, organizationId),
					eq(clinicHardwareDevices.id, body.registrarDeviceId),
					eq(clinicHardwareDevices.isActive, true),
				),
			)
			.limit(1);
		if (!device) {
			throw new MedLegalDomainError(
				404,
				"MdlpRegistrarDeviceNotFound",
				"Указанный регистратор выбытия (РВ) не найден среди активного оборудования клиники.",
			);
		}
		registrarDevice = device;
	} else if (schemaCode === "10531") {
		const devices = await tx
			.select({
				id: clinicHardwareDevices.id,
				category: clinicHardwareDevices.category,
				presetId: clinicHardwareDevices.presetId,
				protocolTemplate: clinicHardwareDevices.protocolTemplate,
				executablePath: clinicHardwareDevices.executablePath,
			})
			.from(clinicHardwareDevices)
			.where(
				and(
					eq(clinicHardwareDevices.organizationId, organizationId),
					eq(clinicHardwareDevices.isActive, true),
				),
			)
			.orderBy(desc(clinicHardwareDevices.updatedAt))
			.limit(25);
		const matched = devices.find((d) => {
			const c = d.category.toLowerCase();
			const p = d.presetId.toLowerCase();
			return c.includes("mdlp") || c.includes("registrar") || p.includes("mdlp");
		});
		if (matched) {
			registrarDevice = {
				id: matched.id,
				protocolTemplate: matched.protocolTemplate,
				executablePath: matched.executablePath,
			};
		}
	}

	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const now = new Date();
	const tz = resolveValidIanaTimeZone(clinicRow?.timezone);
	const docDate = body.docDate?.trim() || todayDateKeyInTimeZone(tz, now);
	const docNum =
		body.docNum?.trim() ||
		`MDLP-${schemaCode}-${formatShortEntityCode(generateUuidV7(), 8)}`;

	const items: MdlpCanonicalItem[] = body.items.map((item) => ({
		sgtin: item.sgtin,
		gtin: item.gtin ?? item.sgtin.slice(0, 14),
		serialNumber: item.serialNumber ?? item.sgtin.slice(14),
		costKopecks: item.costKopecks ?? null,
		series: item.series ?? null,
		tradeName: item.tradeName ?? null,
		inn: item.inn ?? null,
	}));

	const schemaDoc = generateMdlpCanonicalSchemaPayload({
		schemaCode,
		subjectId: organizationId,
		operationDate: now.toISOString(),
		docNum,
		docDate,
		withdrawalType,
		withdrawalReasonCode: body.disposalReason,
		registrarDeviceId: registrarDevice?.id ?? null,
		patientId: body.patientId ?? null,
		visitId: body.visitId ?? null,
		doctorId: body.doctorId ?? null,
		notes: body.emergencyActReason ?? `МДЛП Схема ${schemaCode}`,
		items,
	});

	const gatewayReady =
		schemaCode === "10531"
			? isRegistrarEndpointConfigured(registrarDevice) || isCrptTokenConfigured()
			: isCrptTokenConfigured();

	const initialStatus: "pending" | "queued_offline_pending_gateway" = gatewayReady
		? "pending"
		: "queued_offline_pending_gateway";
	const offlineHoldReason = gatewayReady
		? null
		: schemaCode === "10531"
			? "Локальный Регистратор Выбытия (РВ) или шлюз ЦРПТ не настроен: операция отложена без имитации отправки."
			: `Шлюз ЦРПТ не настроен для схемы ${schemaCode}: операция поставлена в офлайн-очередь.`;

	const sortedSgtins = items.map((item) => item.sgtin).sort().join("|");
	const explicitDocNum = body.docNum?.trim() || "";
	const idempotencyMaterial = explicitDocNum
		? `${organizationId}:${schemaCode}:${explicitDocNum}:${sortedSgtins}`
		: `${organizationId}:${schemaCode}:${docDate}:${body.visitId ?? ""}:${body.patientId ?? ""}:${body.disposalReason}:${sortedSgtins}`;
	const idempotencyDigest = crypto
		.createHash("sha256")
		.update(idempotencyMaterial)
		.digest("hex")
		.slice(0, 24);
	const idempotencyKey = `mdlp_${schemaCode}_${idempotencyDigest}`;
	const [inserted] = await tx
		.insert(mdlpOutboxTable)
		.values({
			organizationId,
			entityType: body.visitId ? "visit" : "manual_batch",
			entityId: body.visitId ?? null,
			documentType: schemaCode,
			mdlpSchemaCode: schemaCode,
			registrarDeviceId: registrarDevice?.id ?? null,
			offlineHoldReason,
			idempotencyKey,
			payload: {
				organizationId,
				visitId: body.visitId ?? null,
				patientId: body.patientId ?? null,
				doctorId: body.doctorId ?? null,
				disposalReason: body.disposalReason,
				emergencyActReason: body.emergencyActReason ?? null,
				docNum,
				docDate,
				withdrawalType,
				schemaCode,
				items,
				schemaDoc,
			},
			status: initialStatus,
			attempts: 0,
			maxAttempts: 5,
			nextRetryAt: now,
		})
		.onConflictDoNothing({ target: mdlpOutboxTable.idempotencyKey })
		.returning();

	if (!inserted) {
		const [existing] = await tx
			.select()
			.from(mdlpOutboxTable)
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					eq(mdlpOutboxTable.idempotencyKey, idempotencyKey),
				),
			)
			.limit(1);
		if (!existing) {
			throw new MedLegalDomainError(
				409,
				"MdlpOutboxIdempotencyConflict",
				"Задача МДЛП с таким ключом идемпотентности уже зарегистрирована.",
			);
		}
		const existingPayload = isPlainRecord(existing.payload) ? existing.payload : {};
		const existingSchemaDoc = isPlainRecord(existingPayload.schemaDoc)
			? existingPayload.schemaDoc
			: null;
		const existingStatus: "pending" | "queued_offline_pending_gateway" =
			existing.status === "queued_offline_pending_gateway"
				? "queued_offline_pending_gateway"
				: "pending";
		return {
			outboxId: existing.id,
			schemaCode,
			status: existingStatus,
			registrarDeviceId: existing.registrarDeviceId ?? null,
			offlineHoldReason: existing.offlineHoldReason ?? null,
			docNum:
				typeof existingPayload.docNum === "string"
					? existingPayload.docNum
					: docNum,
			docDate:
				typeof existingPayload.docDate === "string"
					? existingPayload.docDate
					: docDate,
			xmlContent:
				existingSchemaDoc && typeof existingSchemaDoc.xmlContent === "string"
					? existingSchemaDoc.xmlContent
					: schemaDoc.xmlContent,
		};
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "mdlp_outbox",
			entityId: inserted.id,
			action: `MDLP_ROUTED_SCHEMA_${schemaCode}`,
			reason: `Причина=${body.disposalReason}, статус=${initialStatus}, позиций=${items.length}`,
			actorUserId,
		},
		tx,
	);

	return {
		outboxId: inserted.id,
		schemaCode,
		status: initialStatus,
		registrarDeviceId: registrarDevice?.id ?? null,
		offlineHoldReason,
		docNum,
		docDate,
		xmlContent: schemaDoc.xmlContent,
	};
}

async function markOutboxFailedWithBackoff(
	organizationId: string,
	outboxId: string,
	errorMsg: string,
): Promise<"failed" | "dlq"> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [locked] = await tx
			.select({
				id: mdlpOutboxTable.id,
				attempts: mdlpOutboxTable.attempts,
				maxAttempts: mdlpOutboxTable.maxAttempts,
			})
			.from(mdlpOutboxTable)
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					eq(mdlpOutboxTable.id, outboxId),
				),
			)
			.orderBy(asc(mdlpOutboxTable.id))
			.for("update")
			.limit(1);
		if (!locked) return "failed";
		const nextAttempts = locked.attempts + 1;
		const escalatedToDlq = nextAttempts >= locked.maxAttempts;
		const backoffSeconds = Math.min(3600, 30 * 2 ** Math.min(locked.attempts, 6));
		const now = new Date();
		const nextRetryAt = new Date(now.getTime() + backoffSeconds * 1000);
		await tx
			.update(mdlpOutboxTable)
			.set({
				status: escalatedToDlq ? "dlq" : "failed",
				attempts: nextAttempts,
				nextRetryAt,
				lastError: errorMsg.slice(0, 500),
				lockedAt: null,
				lockedBy: null,
				updatedAt: now,
			})
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					eq(mdlpOutboxTable.id, outboxId),
				),
			);
		return escalatedToDlq ? "dlq" : "failed";
	});
}

/**
 * Отправка задачи МДЛП в локальный LAN РВ (схема 10531) или ЦРПТ (531/552 или 10531 fallback)
 * с обязательной отсоединённой УКЭП (ГОСТ) строго ВНЕ TX БД.
 */
export async function dispatchMdlpOutboxOffTx(
	organizationId: string,
	outboxId: string,
	options?: {
		crptTransport?: MdlpTransportFn | undefined;
		certThumbprint?: string | undefined;
		certPin?: string | undefined;
	},
): Promise<{
	outboxId: string;
	status: "completed" | "queued_offline_pending_gateway" | "failed";
	crptOperationId: string | null;
	offlineHoldReason: string | null;
}> {
	const claimWorkerId = `mdlp_router_${process.pid}_${formatShortEntityCode(generateUuidV7(), 8)}`;
	const snap = await withTenantWriteCtx(organizationId, async (tx) => {
		const [existing] = await tx
			.select({ id: mdlpOutboxTable.id, status: mdlpOutboxTable.status })
			.from(mdlpOutboxTable)
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					eq(mdlpOutboxTable.id, outboxId),
				),
			)
			.orderBy(asc(mdlpOutboxTable.id))
			.for("update")
			.limit(1);
		if (!existing) {
			throw new MedLegalDomainError(404, "MdlpOutboxNotFound", "Задача МДЛП не найдена.");
		}
		const claimableStatuses: Array<typeof mdlpOutboxTable.$inferSelect.status> = [
			"pending",
			"failed",
			"queued_offline_pending_gateway",
		];
		const [claimed] = await tx
			.update(mdlpOutboxTable)
			.set({
				status: "in_flight",
				lockedAt: new Date(),
				lockedBy: claimWorkerId,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					eq(mdlpOutboxTable.id, outboxId),
					inArray(mdlpOutboxTable.status, claimableStatuses),
				),
			)
			.returning();
		if (!claimed) {
			throw new MedLegalDomainError(
				409,
				"MdlpOutboxAlreadyProcessingOrCompleted",
				`Задача МДЛП уже находится в статусе «${existing.status}» и не может быть отправлена повторно.`,
			);
		}
		let registrar: { protocolTemplate: string; executablePath: string } | null = null;
		if (claimed.registrarDeviceId) {
			const [dev] = await tx
				.select({
					protocolTemplate: clinicHardwareDevices.protocolTemplate,
					executablePath: clinicHardwareDevices.executablePath,
				})
				.from(clinicHardwareDevices)
				.where(
					and(
						eq(clinicHardwareDevices.organizationId, organizationId),
						eq(clinicHardwareDevices.id, claimed.registrarDeviceId),
					),
				)
				.limit(1);
			registrar = dev ?? null;
		}
		return { row: claimed, registrar };
	});

	const { row, registrar } = snap;
	const schemaCode = row.mdlpSchemaCode || row.documentType || "10531";
	const token = process.env.MDLP_CLIENT_TOKEN?.trim() || process.env.CRPT_API_KEY?.trim() || "";
	const envRegistrarUrl = process.env.MDLP_REGISTRAR_URL?.trim() || "";
	const safeEnvRegistrarUrl = envRegistrarUrl
		? validateLanRegistrarUrl(envRegistrarUrl, true)
		: null;
	const safeDeviceRegistrarUrl =
		!envRegistrarUrl && registrar?.protocolTemplate
			? validateLanRegistrarUrl(registrar.protocolTemplate, false)
			: null;
	const lanRegistrarUrl = safeEnvRegistrarUrl ?? safeDeviceRegistrarUrl ?? "";
	const lanRegistrarToken = process.env.MDLP_REGISTRAR_TOKEN?.trim() || "";

	const payloadRec = isPlainRecord(row.payload) ? row.payload : {};
	const schemaDoc = isPlainRecord(payloadRec.schemaDoc)
		? payloadRec.schemaDoc
		: null;
	const xmlContent =
		schemaDoc && typeof schemaDoc.xmlContent === "string"
			? schemaDoc.xmlContent
			: "";

	if (schemaCode === "10531" && lanRegistrarUrl) {
		try {
			const headers: Record<string, string> = { "Content-Type": "application/json" };
			if (lanRegistrarToken) {
				headers.Authorization = `Bearer ${lanRegistrarToken}`;
			}
			const resp = await outboundCircuitBreakerRegistry.fetchWithCircuit(
				"mdlp_lan_rv",
				`${lanRegistrarUrl}/v1/documents/10531`,
				{
					method: "POST",
					headers,
					body: JSON.stringify({
						outboxId: row.id,
						schemaCode: "10531",
						xmlBase64: Buffer.from(xmlContent, "utf-8").toString("base64"),
					}),
				},
				{ requestTimeoutMs: 10_000 },
			);
			if (!resp.ok) {
				const errText = await resp.text();
				mdlpRouterLogger.warn({ outboxId: row.id, status: resp.status }, "LAN RV rejected 10531");
				await markOutboxFailedWithBackoff(
					organizationId,
					row.id,
					`LAN РВ HTTP ${resp.status}: ${errText.slice(0, 250)}`,
				);
				return {
					outboxId: row.id,
					status: "failed",
					crptOperationId: null,
					offlineHoldReason: null,
				};
			}
			let raw: unknown;
			try {
				raw = await resp.json();
			} catch (jsonErr: unknown) {
				const parseMsg = jsonErr instanceof Error ? jsonErr.message : String(jsonErr);
				mdlpRouterLogger.warn({ outboxId: row.id, err: parseMsg }, "LAN RV returned invalid JSON");
				await markOutboxFailedWithBackoff(
					organizationId,
					row.id,
					`LAN РВ вернул некорректный JSON: ${parseMsg}`,
				);
				return {
					outboxId: row.id,
					status: "failed",
					crptOperationId: null,
					offlineHoldReason: null,
				};
			}
			const opId =
				isPlainRecord(raw) &&
				typeof raw.operationId === "string" &&
				raw.operationId.trim().length > 0
					? raw.operationId.trim()
					: null;
			if (!opId) {
				mdlpRouterLogger.warn({ outboxId: row.id }, "LAN RV HTTP 200 without operationId");
				await markOutboxFailedWithBackoff(
					organizationId,
					row.id,
					"LAN РВ вернул HTTP 200 без идентификатора операции operationId.",
				);
				return {
					outboxId: row.id,
					status: "failed",
					crptOperationId: null,
					offlineHoldReason: null,
				};
			}
			await withTenantWriteCtx(organizationId, async (tx) => {
				await tx
					.update(mdlpOutboxTable)
					.set({
						status: "completed",
						crptOperationId: opId,
						offlineHoldReason: null,
						lastError: null,
						lockedAt: null,
						lockedBy: null,
						updatedAt: new Date(),
					})
					.where(and(eq(mdlpOutboxTable.organizationId, organizationId), eq(mdlpOutboxTable.id, row.id)));
			});
			return {
				outboxId: row.id,
				status: "completed",
				crptOperationId: opId,
				offlineHoldReason: null,
			};
		} catch (lanErr: unknown) {
			const msg = lanErr instanceof Error ? lanErr.message : String(lanErr);
			mdlpRouterLogger.warn({ outboxId: row.id, err: msg }, "LAN RV dispatch error");
			await markOutboxFailedWithBackoff(organizationId, row.id, `Ошибка LAN РВ: ${msg}`);
			return {
				outboxId: row.id,
				status: "failed",
				crptOperationId: null,
				offlineHoldReason: null,
			};
		}
	}

	if (!token && !options?.crptTransport) {
		const holdReason = `Шлюз ЦРПТ / локальный РВ не настроен для схемы ${schemaCode} (ожидает подключения без фейковой финализации).`;
		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(mdlpOutboxTable)
				.set({
					status: "queued_offline_pending_gateway",
					offlineHoldReason: holdReason,
					lockedAt: null,
					lockedBy: null,
					updatedAt: new Date(),
				})
				.where(and(eq(mdlpOutboxTable.organizationId, organizationId), eq(mdlpOutboxTable.id, row.id)));
		});
		return {
			outboxId: row.id,
			status: "queued_offline_pending_gateway",
			crptOperationId: null,
			offlineHoldReason: holdReason,
		};
	}

	const transportRecord: MdlpOutboxRecord = {
		id: row.id,
		organizationId: row.organizationId,
		entityType: row.entityType,
		entityId: row.entityId,
		documentType: row.documentType,
		mdlpSchemaCode: row.mdlpSchemaCode,
		registrarDeviceId: row.registrarDeviceId,
		offlineHoldReason: row.offlineHoldReason,
		idempotencyKey: row.idempotencyKey,
		payload: payloadRec,
		status: "in_flight",
		attempts: row.attempts,
		maxAttempts: row.maxAttempts,
		nextRetryAt: row.nextRetryAt,
		lockedAt: row.lockedAt,
		lockedBy: row.lockedBy,
		lastError: row.lastError,
		crptOperationId: row.crptOperationId,
		crptResponsePayload: isPlainRecord(row.crptResponsePayload)
			? row.crptResponsePayload
			: null,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};

	const controller = new AbortController();
	const timeoutId = setTimeout(() => {
		controller.abort(new Error(`Таймаут отправки схемы ${schemaCode} в ЦРПТ (12000 мс)`));
	}, 12_000);
	timeoutId.unref();

	try {
		const transport =
			options?.crptTransport ??
			((rec: MdlpOutboxRecord, sig: AbortSignal) =>
				defaultCrptTransport(rec, sig, {
					certThumbprint: options?.certThumbprint,
					certPin: options?.certPin,
				}));

		const result = await transport(transportRecord, controller.signal);
		if (result.heldOffline) {
			const holdReason =
				result.holdReason ??
				`Шлюз ЦРПТ не настроен для схемы ${schemaCode} — ожидание подключения.`;
			await withTenantWriteCtx(organizationId, async (tx) => {
				await tx
					.update(mdlpOutboxTable)
					.set({
						status: "queued_offline_pending_gateway",
						offlineHoldReason: holdReason,
						lockedAt: null,
						lockedBy: null,
						updatedAt: new Date(),
					})
					.where(and(eq(mdlpOutboxTable.organizationId, organizationId), eq(mdlpOutboxTable.id, row.id)));
			});
			return {
				outboxId: row.id,
				status: "queued_offline_pending_gateway",
				crptOperationId: null,
				offlineHoldReason: holdReason,
			};
		}

		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(mdlpOutboxTable)
				.set({
					status: "completed",
					crptOperationId: result.crptOperationId,
					crptResponsePayload: result.responsePayload ?? null,
					offlineHoldReason: null,
					lastError: null,
					lockedAt: null,
					lockedBy: null,
					updatedAt: new Date(),
				})
				.where(and(eq(mdlpOutboxTable.organizationId, organizationId), eq(mdlpOutboxTable.id, row.id)));

			await recordAuditEventInDb(
				organizationId,
				{
					entityType: "mdlp_outbox",
					entityId: row.id,
					action: `MDLP_CRPT_DISPATCHED_${schemaCode}`,
					reason: `Операция ЦРПТ: ${result.crptOperationId}`,
					actorUserId: null,
				},
				tx,
			);
		});

		return {
			outboxId: row.id,
			status: "completed",
			crptOperationId: result.crptOperationId,
			offlineHoldReason: null,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		await markOutboxFailedWithBackoff(organizationId, row.id, msg);
		if (msg.includes("УКЭП") || msg.includes("thumbprint")) {
			throw new MedLegalDomainError(409, "MdlpUkepThumbprintRequired", msg);
		}
		throw new MedLegalDomainError(502, "MdlpCrptGatewayRejected", msg);
	} finally {
		clearTimeout(timeoutId);
	}
}
