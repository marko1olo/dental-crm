import {
	createCarpuleQueueItem,
	getAllAnesthetics,
	kopecksToRubles,
	nonNegativeMoneyRubSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import type { TenantDb } from "../db/rls.js";
import { isTrainingSandboxRecordInTx } from "../services/finance/trainingSandboxIsolation.js";
import { mdlpDisposalService, mdlpQueueService, MdlpQueueService } from "../services/mdlp/index.js";

// ─── Input Validation Schemas ───────────────────────────────────────────────

const mdlpScanBodySchema = z
	.object({
		rawBarcode: z.string().trim().optional(),
		barcode: z.string().trim().optional(),
		searchHint: z.string().trim().optional().nullable(),
		autoRegister: z.boolean().optional().default(true),
	})
	.strict()
	.refine((data) => Boolean(data.rawBarcode || data.barcode), {
		message: "Строка штрихкода DataMatrix (rawBarcode или barcode) обязательна для сканирования.",
	});

const mdlpDisposeBodySchema = z
	.object({
		sgtin: z.string().trim().optional().nullable(),
		rawBarcode: z.string().trim().optional().nullable(),
		barcode: z.string().trim().optional().nullable(),
		gtin: z.string().trim().optional().nullable(),
		serialNumber: z.string().trim().optional().nullable(),
		series: z.string().trim().optional().nullable(),
		lot: z.string().trim().optional().nullable(),
		patientId: z.string().uuid("Некорректный UUID пациента.").optional().nullable(),
		patientName: z.string().trim().optional().nullable(),
		visitId: z.string().uuid("Некорректный UUID приёма/визита.").optional().nullable(),
		doctorId: z.string().uuid("Некорректный UUID врача.").optional().nullable(),
		doctorName: z.string().trim().optional().nullable(),
		docNum: z.string().trim().optional().nullable(),
		docDate: z.string().trim().optional().nullable(),
		costRub: nonNegativeMoneyRubSchema.optional().nullable(),
		costKopecks: z.number().int().nonnegative().optional().nullable(),
		reason: z.string().trim().optional().nullable(),
	})
	.strict();

const mdlpBatchDisposeBodySchema = z
	.object({
		docNum: z.string().trim().optional().nullable(),
		docDate: z.string().trim().optional().nullable(),
		patientId: z.string().uuid().optional().nullable(),
		patientName: z.string().trim().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		doctorId: z.string().uuid().optional().nullable(),
		doctorName: z.string().trim().optional().nullable(),
		reason: z.string().trim().optional().nullable(),
		approverRole: z
			.enum(["senior_nurse", "doctor", "administrator", "authorized_staff"])
			.optional()
			.nullable(),
		approverName: z.string().trim().optional().nullable(),
		paperJournalAcknowledged: z.boolean().optional().default(true),
		useQueue: z.boolean().optional().default(false),
		items: z.array(mdlpDisposeBodySchema).optional(),
	})
	.strict();

const mdlpQueueAddBodySchema = z
	.object({
		rawBarcode: z.string().trim().min(1, "Штрихкод DataMatrix обязателен."),
		costRub: nonNegativeMoneyRubSchema.optional().nullable(),
		costKopecks: z.number().int().nonnegative().optional().nullable(),
		patientId: z.string().uuid().optional().nullable(),
		patientName: z.string().trim().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		doctorId: z.string().uuid().optional().nullable(),
		doctorName: z.string().trim().optional().nullable(),
		cabinetId: z.string().trim().optional().nullable(),
	})
	.strict();

const mdlpQueueRemoveBodySchema = z
	.object({
		itemId: z.string().trim().min(1, "Идентификатор позиции в очереди обязателен."),
	})
	.strict();

const mdlpActItemSchema = z
	.object({
		id: z.string().trim().optional(),
		rawBarcode: z.string().trim().optional().nullable(),
		sgtin: z.string().trim().optional().nullable(),
		gtin: z.string().trim().optional().nullable(),
		serialNumber: z.string().trim().optional().nullable(),
		series: z.string().trim().optional().nullable(),
		expirationDate: z.string().trim().optional().nullable(),
		costRub: nonNegativeMoneyRubSchema.optional().nullable(),
		costKopecks: z.number().int().nonnegative().optional().nullable(),
		tradeName: z.string().trim().optional().nullable(),
		inn: z.string().trim().optional().nullable(),
		patientId: z.string().uuid().optional().nullable(),
		patientName: z.string().trim().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		doctorId: z.string().uuid().optional().nullable(),
		doctorName: z.string().trim().optional().nullable(),
		cabinetId: z.string().trim().optional().nullable(),
		status: z.string().trim().optional().nullable(),
	})
	.strict();

const mdlpActGenerateBodySchema = z
	.object({
		actNumber: z.string().trim().optional(),
		actDate: z.string().trim().optional(),
		organizationName: z.string().trim().optional(),
		organizationInn: z.string().trim().optional(),
		organizationAddress: z.string().trim().optional(),
		departmentName: z.string().trim().optional(),
		cabinetName: z.string().trim().optional(),
		seniorNurseName: z.string().trim().optional(),
		chiefDoctorName: z.string().trim().optional(),
		dentistName: z.string().trim().optional(),
		approverRole: z
			.enum(["senior_nurse", "doctor", "administrator", "authorized_staff"])
			.optional(),
		approverName: z.string().trim().optional(),
		approvedByFullName: z.string().trim().optional(),
		approvedByPositionRu: z.string().trim().optional(),
		paperJournalAcknowledged: z.boolean().optional().default(true),
		crptReceiptNumber: z.string().trim().optional(),
		notes: z.string().trim().optional(),
		useQueue: z.boolean().optional().default(true),
		items: z.array(mdlpActItemSchema).optional(),
	})
	.strict();

const mdlpItemsQuerySchema = z
	.object({
		status: z.enum(["in_stock", "disposed", "all"]).optional().default("all"),
		search: z.string().trim().optional().nullable(),
		patientId: z.string().uuid().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		limit: z.coerce.number().int().min(1).max(200).optional().default(50),
		cursor: z.string().trim().max(120).optional(),
	})
	.strict();

// ─── Route Registration ─────────────────────────────────────────────────────

export interface MdlpRoutesOptions {
	/**
	 * Explicit DI option for unit/route tests without provisioned DB organizations.
	 * Production callers leave this undefined so DB errors propagate normally.
	 */
	readonly allowInMemoryQueueFallback?: boolean | undefined;
}

export async function registerMdlpRoutes(
	app: FastifyInstance,
	opts?: MdlpRoutesOptions,
): Promise<void> {
	const queueService =
		opts?.allowInMemoryQueueFallback !== undefined
			? new MdlpQueueService({ allowInMemoryFallback: opts.allowInMemoryQueueFallback })
			: mdlpQueueService;
	const formatSafeMdlpErrorMessage = (err: unknown, fallback: string): string => {
		if (err && typeof err === "object" && "code" in err && typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code)) {
			return fallback;
		}
		return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
	};
	/**
	 * POST /api/mdlp/scan
	 * Verify GS1 DataMatrix barcode, check checksum, registration, expiration, and recognize drug.
	 */
	const handleScan = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpScanBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры сканирования DataMatrix",
				details: parsedBody.error.format(),
			});
		}

		const barcodeStr = parsedBody.data.rawBarcode ?? parsedBody.data.barcode ?? "";
		const { autoRegister } = parsedBody.data;

		try {
			const result = await mdlpDisposalService.scanBarcode(orgId, barcodeStr, autoRegister, tx);
			return reply.send({
				success: true,
				parsed: result.parsed,
				isRegistered: result.isRegistered,
				isDisposed: result.isDisposed,
				status: result.status,
				item: result.item,
			});
		} catch (err: unknown) {
			request.log.warn({ err, orgId }, "MDLP scan failed");
			const message = formatSafeMdlpErrorMessage(err, "Ошибка проверки кода маркировки");
			return reply.status(422).send({
				success: false,
				error: "InvalidDataMatrixBarcode",
				message,
			});
		}
	};

	/**
	 * POST /api/mdlp/dispose
	 * Record single medicine disposal under official MDLP Schema 10560.
	 */
	const handleDispose = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpDisposeBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные данные для списания медикамента по схеме 10560.",
				details: parsedBody.error.format(),
			});
		}

		try {
			const isSandbox = await isTrainingSandboxRecordInTx(tx, orgId, {
				patientId: parsedBody.data.patientId,
				visitId: parsedBody.data.visitId,
			});
			if (isSandbox) {
				return reply.status(403).send({
					success: false,
					error: "TrainingSandboxBlocked",
					message: "Учебная карточка песочницы не подлежит выбытию в системе маркировки МДЛП.",
				});
			}

			const disposePayload = {
				...parsedBody.data,
				costRub: parsedBody.data.costRub ?? null,
				costKopecks: parsedBody.data.costKopecks ?? null,
			};
			const result = await mdlpDisposalService.disposeSingle(orgId, disposePayload, tx);
			return reply.send({
				success: true,
				message: result.message,
				sgtin: parsedBody.data.sgtin ?? result.schema10560Document.items[0]?.sgtin,
				disposalDocument: result.schema10560Document,
				item: result.items[0] ?? null,
				crptReceiptNumber: result.crptReceiptNumber,
			});
		} catch (err: unknown) {
			request.log.warn({ err, orgId }, "MDLP single disposal failed");
			const message = formatSafeMdlpErrorMessage(err, "Не удалось списать препарат. Повторите попытку.");
			return reply.status(400).send({
				error: "DisposalError",
				message,
			});
		}
	};

	/**
	 * POST /api/mdlp/dispose-batch
	 * Batch write-off under Schema 10560 (from explicit array or from current queue).
	 */
	const handleDisposeBatch = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpBatchDisposeBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры группового списания по схеме 10560.",
				details: parsedBody.error.format(),
			});
		}

		try {
			const batchTargets: Array<{
				patientId?: string | null | undefined;
				visitId?: string | null | undefined;
			}> = [
				{
					patientId: parsedBody.data.patientId,
					visitId: parsedBody.data.visitId,
				},
				...(parsedBody.data.items ?? []).map((item) => ({
					patientId: item.patientId ?? parsedBody.data.patientId,
					visitId: item.visitId ?? parsedBody.data.visitId,
				})),
			];
			let isSandbox = false;
			for (const target of batchTargets) {
				if (!target.patientId && !target.visitId) continue;
				if (await isTrainingSandboxRecordInTx(tx, orgId, target)) {
					isSandbox = true;
					break;
				}
			}
			if (isSandbox) {
				return reply.status(403).send({
					success: false,
					error: "TrainingSandboxBlocked",
					message: "Учебная карточка песочницы не подлежит пакетному выбытию в МДЛП.",
				});
			}

			const batchPayload = {
				...parsedBody.data,
				items: parsedBody.data.items?.map((item) => ({
					...item,
					costRub: item.costRub ?? null,
					costKopecks: item.costKopecks ?? null,
				})),
			};
			const result = await mdlpDisposalService.disposeBatch(orgId, batchPayload, tx);
			return reply.send({
				success: true,
				message: result.message,
				disposedCount: result.disposedCount,
				disposalDocument: result.schema10560Document,
				items: result.items,
				crptReceiptNumber: result.crptReceiptNumber,
			});
		} catch (err: unknown) {
			request.log.warn({ err, orgId }, "MDLP batch disposal failed");
			const message = formatSafeMdlpErrorMessage(err, "Не удалось выполнить пакетное списание. Повторите попытку.");
			return reply.status(400).send({
				error: "BatchDisposalError",
				message,
			});
		}
	};

	/**
	 * GET /api/mdlp/queue
	 * Get current carpule disposal queue for organization.
	 */
	const handleGetQueue = async (
		tx: TenantDb,
		orgId: string,
		_request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const result = await queueService.getQueueAsync(orgId, {}, tx);
		return reply.send({
			success: true,
			...result,
			queue: result.items,
		});
	};

	/**
	 * POST /api/mdlp/queue/add
	 * Add scanned carpule to queue.
	 */
	const handleQueueAdd = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpQueueAddBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры добавления в очередь.",
				details: parsedBody.error.format(),
			});
		}

		const result = await queueService.addToQueueAsync(
			orgId,
			{
				...parsedBody.data,
				costRub: parsedBody.data.costRub ?? null,
				costKopecks: parsedBody.data.costKopecks ?? null,
			},
			tx,
		);
		return reply.send(result);
	};

	/**
	 * POST /api/mdlp/queue/remove
	 * Remove carpule from queue.
	 */
	const handleQueueRemove = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpQueueRemoveBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры удаления из очереди.",
			});
		}

		const result = await queueService.removeFromQueueAsync(orgId, parsedBody.data.itemId, tx);
		return reply.send(result);
	};

	/**
	 * POST /api/mdlp/queue/clear
	 * Clear entire queue for organization.
	 */
	const handleQueueClear = async (
		tx: TenantDb,
		orgId: string,
		_request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const result = await queueService.clearQueueAsync(orgId, tx);
		return reply.send(result);
	};

	/**
	 * GET /api/mdlp/catalog/anesthetics
	 * Returns full dental anesthetics catalog.
	 */
	const handleGetAnestheticsCatalog = async (
		_orgId: string,
		_request: FastifyRequest,
		reply: FastifyReply,
	) => {
		return reply.send({
			success: true,
			catalog: getAllAnesthetics(),
		});
	};

	/**
	 * POST /api/mdlp/disposal-act
	 * Generates printable Senior Nurse Medication Disposal Act HTML & structured data.
	 */
	const handleGenerateAct = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedBody = mdlpActGenerateBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры акта списания.",
				details: parsedBody.error.format(),
			});
		}

		const itemsMapped = parsedBody.data.items?.map((it) =>
			createCarpuleQueueItem(it.rawBarcode || it.sgtin || "", {
				costRub:
					it.costRub !== undefined && it.costRub !== null
						? it.costRub
						: it.costKopecks !== undefined && it.costKopecks !== null
							? kopecksToRubles(it.costKopecks)
							: null,
				patientId: it.patientId ?? undefined,
				patientName: it.patientName ?? undefined,
				visitId: it.visitId ?? undefined,
				doctorId: it.doctorId ?? undefined,
				doctorName: it.doctorName ?? undefined,
				cabinetId: it.cabinetId ?? undefined,
			}),
		);

		const result = await mdlpDisposalService.generateDisposalAct(
			orgId,
			{
				...parsedBody.data,
				items: itemsMapped,
			},
			tx,
		);
		return reply.send({
			success: true,
			actData: result.actData,
			html: result.html,
		});
	};

	/**
	 * GET /api/mdlp/items
	 * List scanned and tracked medications from database.
	 */
	const handleItems = async (
		tx: TenantDb,
		orgId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const queryParsed = mdlpItemsQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры фильтрации списка медикаментов.",
				details: queryParsed.error.format(),
			});
		}

		const { total, items } = await mdlpDisposalService.listItems(orgId, queryParsed.data, tx);
		return reply.send({
			success: true,
			total,
			items,
			limit: queryParsed.data.limit,
			cursor: queryParsed.data.cursor ?? null,
		});
	};

	/**
	 * GET /api/mdlp/status
	 * Real health-check of MDLP / Chestny Znak gateway connection status.
	 */
	const handleStatus = async (
		orgId: string,
		_request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const statusInfo = await mdlpDisposalService.getStatus(orgId);
		return reply.send({
			success: true,
			...statusInfo,
		});
	};

	const mdlpReadPermission = { anyOf: ["inventory.read", "clinical.read", "workstation.read"] } as const;
	const mdlpWritePermission = { anyOf: ["inventory.write", "clinical.write", "workstation.write"] } as const;
	const mdlpReadAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;
	const mdlpWriteAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;

	// Register canonical /api/mdlp/* routes
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/mdlp/status",
		permission: mdlpReadPermission,
		authOptions: mdlpReadAuthOptions,
		handler: async ({ organizationId, request, reply }) => handleStatus(organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/scan",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleScan(tx, organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/dispose",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleDispose(tx, organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/batch-disposal",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleDisposeBatch(tx, organizationId, request, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/mdlp/queue",
		permission: mdlpReadPermission,
		authOptions: mdlpReadAuthOptions,
		handler: async ({ tx, organizationId, request, reply }) => handleGetQueue(tx, organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/queue/add",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleQueueAdd(tx, organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/queue/remove",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleQueueRemove(tx, organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/queue/clear",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleQueueClear(tx, organizationId, request, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/mdlp/catalog/anesthetics",
		permission: mdlpReadPermission,
		authOptions: mdlpReadAuthOptions,
		handler: async ({ organizationId, request, reply }) => handleGetAnestheticsCatalog(organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/disposal-act",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleGenerateAct(tx, organizationId, request, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/mdlp/items",
		permission: mdlpReadPermission,
		authOptions: mdlpReadAuthOptions,
		handler: async ({ tx, organizationId, request, reply }) => handleItems(tx, organizationId, request, reply),
	});
}

export const mdlpRoutes: FastifyPluginAsync = registerMdlpRoutes;
