/**
 * receiptQueueHandlers.ts — KKT Device Diagnostics & Fiscal Queue Retry Endpoints.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../../db/client.js";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import type { KktTransportPort } from "../../../di/types.js";
import { isLocalhostKktAllowedByEnv } from "../../../security/bypass.js";
import {
	requireClinicalMutationContext,
	requireClinicalReadContext,
} from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { fiscalReceiptQueue } from "../../../db/schema.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../../../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	isNotSandboxFiscalQueueSql,
	isTrainingSandboxRecordInTx,
} from "../../../services/finance/trainingSandboxIsolation.js";
import {
	fiscalQueueIdParamSchema,
	fiscalQueueQuerySchema,
	kktDeviceTestConnectionSchema,
} from "./types.js";

export interface FiscalQueueHandlersDeps {
	readonly kktPrinter?: KktTransportPort | undefined;
	readonly allowLoopbackKkt?: boolean | undefined;
}

export async function handleKktDeviceStatus(
	request: FastifyRequest,
	reply: FastifyReply,
	deps?: FiscalQueueHandlersDeps,
): Promise<void> {
	const ctx = await requireClinicalReadContext(request, reply, "kkt device status");
	if (!ctx) return;

	const printer =
		deps?.kktPrinter ??
		getApiContainerForRequest(request)?.infra.kktPrinter ??
		LanKktDriverService;
	const status = await printer.checkDeviceStatus();
	return reply.status(200).send({
		success: true,
		status,
	});
}

const FORBIDDEN_SSRF_PORTS = new Set([
	22, 23, 25, 53, 80, 110, 143, 389, 443, 445, 3306, 5432, 5672, 6379, 8080, 9000, 9200, 27017,
]);

function isSafeKktHostAndPort(
	rawHost: string,
	port: number,
	allowLoopbackKkt?: boolean,
): { safe: boolean; reason?: string } {
	const host = rawHost.trim().toLowerCase();
	if (!host || host.length > 255) {
		return { safe: false, reason: "Некорректный адрес хоста ККТ." };
	}
	// Block cloud metadata & link-local / zero / IPv6 loopback metadata targets
	if (
		host === "0.0.0.0" ||
		host.startsWith("169.254.") ||
		host === "metadata.google.internal" ||
		host.endsWith(".internal") ||
		host === "::" ||
		host === "::1" ||
		host.startsWith("fe80:")
	) {
		return { safe: false, reason: "Запрещено обращение к служебным и metadata-адресам (SSRF защита)." };
	}
	if (FORBIDDEN_SSRF_PORTS.has(port)) {
		return { safe: false, reason: `Порт ${port} заблокирован политикой безопасности (не является портом ККТ).` };
	}
	const isLoopback = host === "127.0.0.1" || host === "localhost";
	const isPrivateLan =
		/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
		/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
		/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host) ||
		host.endsWith(".local");
	const loopbackAllowed = allowLoopbackKkt ?? isLocalhostKktAllowedByEnv();
	if (isLoopback && !loopbackAllowed) {
		return { safe: false, reason: "Loopback-адрес ККТ запрещён в production без ALLOW_LOCALHOST_KKT=1." };
	}
	if (!isLoopback && !isPrivateLan) {
		return { safe: false, reason: "Разрешено подключение только к локальной подсети клиники (RFC 1918 / .local)." };
	}
	return { safe: true };
}

export async function handleKktTestConnection(
	request: FastifyRequest,
	reply: FastifyReply,
	deps?: FiscalQueueHandlersDeps,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "kkt test connection");
	if (!ctx) return;

	const parsed = kktDeviceTestConnectionSchema.safeParse(request.body || {});
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры подключения к ККТ",
		});
	}

	const container = getApiContainerForRequest(request);
	const allowLoopback = deps?.allowLoopbackKkt ?? container?.policies.allowLoopbackKkt;
	const { host, port, timeoutMs } = parsed.data;
	const hostCheck = isSafeKktHostAndPort(host, port, allowLoopback);
	if (!hostCheck.safe) {
		return reply.status(400).send({
			error: "InvalidKktTarget",
			message: hostCheck.reason || "Недопустимый адрес или порт ККТ",
		});
	}

	const printer = deps?.kktPrinter ?? container?.infra.kktPrinter ?? LanKktDriverService;
	const result = await printer.pingSocket(host, port, timeoutMs);

	return reply.status(200).send({
		success: result.reachable,
		host,
		port,
		latencyMs: result.latencyMs,
		error: result.error || null,
	});
}

export async function handleFiscalQueueList(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
): Promise<void> {
	const ctx =
		externalCtx ??
		(await requireClinicalReadContext(request, reply, "fiscal queue read"));
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const parsedQuery = fiscalQueueQuerySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры запроса очереди фискальных чеков.",
			details: parsedQuery.error.issues,
		});
	}
	const requestedStatus = parsedQuery.data.status;
	const limit = parsedQuery.data.limit;

	const statusFilter =
		requestedStatus === "all"
			? undefined
			: requestedStatus
				? eq(fiscalReceiptQueue.status, requestedStatus)
				: inArray(fiscalReceiptQueue.status, [
						"pending_print",
						"hardware_offline",
						"offline_pending",
					]);

	const conditions = [eq(fiscalReceiptQueue.organizationId, orgId), isNotSandboxFiscalQueueSql()];
	if (statusFilter) {
		conditions.push(statusFilter);
	}

	const queryQueue = (tx: TenantDb) =>
		tx
			.select()
			.from(fiscalReceiptQueue)
			.where(and(...conditions))
			.orderBy(desc(fiscalReceiptQueue.createdAt))
			.limit(limit);
	const items = externalCtx
		? await queryQueue(externalCtx.tx)
		: await withTenantReadCtx(orgId, queryQueue);

	return reply.status(200).send({
		items,
		total: items.length,
	});
}

export async function handleFiscalQueueRetry(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal queue retry");
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const parsedParams = fiscalQueueIdParamSchema.safeParse(request.params);
	if (!parsedParams.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректный UUID записи фискальной очереди",
		});
	}
	const { id } = parsedParams.data;

	const isSandboxItem = await withTenantReadCtx(orgId, async (tx) => {
		const [row] = await tx
			.select({
				visitId: fiscalReceiptQueue.visitId,
				paymentId: fiscalReceiptQueue.paymentId,
				payloadJson: fiscalReceiptQueue.payloadJson,
			})
			.from(fiscalReceiptQueue)
			.where(and(eq(fiscalReceiptQueue.organizationId, orgId), eq(fiscalReceiptQueue.id, id)))
			.limit(1);
		if (!row) return false;
		const payloadPatientId =
			row.payloadJson && typeof row.payloadJson === "object" && "patientId" in row.payloadJson
				? String(Reflect.get(row.payloadJson, "patientId") ?? "") || null
				: null;
		const payloadFlag =
			row.payloadJson && typeof row.payloadJson === "object" && "isTrainingSandbox" in row.payloadJson
				? Reflect.get(row.payloadJson, "isTrainingSandbox") === true
				: false;
		if (payloadFlag) return true;
		return isTrainingSandboxRecordInTx(tx, orgId, {
			visitId: row.visitId,
			paymentId: row.paymentId,
			patientId: payloadPatientId,
		});
	});
	if (isSandboxItem) {
		return reply.status(403).send({
			error: "TrainingSandboxBlocked",
			message: "Учебные чеки песочницы не подлежат отправке на ККТ.",
		});
	}

	const result = await FiscalQueueRetryWorker.retrySingleReceipt(orgId, id);

	if (result.error === "QueueItemNotFound" || (!result.item && !result.success)) {
		return reply.status(404).send({
			error: "QueueItemNotFound",
			message: "Запись очереди фискализации не найдена",
		});
	}

	return reply.status(200).send({
		success: result.success,
		status: result.status,
		retryCount: result.retryCount,
		item: result.item,
		...(result.error ? { error: result.error } : {}),
	});
}

export async function handleFiscalQueueRetryAll(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal queue retry-all");
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const result = await FiscalQueueRetryWorker.flushOrganizationQueue(orgId, undefined, {
		ignoreBackoff: true,
	});

	return reply.status(200).send({
		success: true,
		totalProcessed: result.totalProcessed,
		processedCount: result.totalProcessed,
		printedCount: result.printedCount,
		failedCount: result.failedCount,
		deviceStatus: result.deviceStatus,
	});
}

export async function handleFiscalQueueAutoRetryStart(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal auto retry start");
	if (!ctx) return;

	FiscalQueueRetryWorker.startAutoRetryLoop(ctx.organizationId);

	return reply.status(200).send({
		success: true,
		message: "Фоновый авто-повтор печати чеков запущен (интервал: 30с).",
	});
}

export async function handleFiscalQueueAutoRetryStop(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal auto retry stop");
	if (!ctx) return;

	FiscalQueueRetryWorker.stopAutoRetryLoop(ctx.organizationId);

	return reply.status(200).send({
		success: true,
		message: "Фоновый авто-повтор печати чеков остановлен.",
	});
}
