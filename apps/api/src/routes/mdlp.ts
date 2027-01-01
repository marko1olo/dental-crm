import { nonNegativeMoneyRubSchema } from "@dental/shared";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import type { TenantDb } from "../db/rls.js";
import { isTrainingSandboxRecordInTx } from "../services/finance/trainingSandboxIsolation.js";
import { mdlpDisposalService } from "../services/mdlp/index.js";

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
		schemaCode: z.enum(["10531", "531"]).optional(),
		registrarDeviceId: z.string().trim().max(64).optional().nullable(),
		items: z.array(mdlpDisposeBodySchema).min(1, "Не указаны медикаменты для вывода из оборота."),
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

export async function registerMdlpRoutes(app: FastifyInstance): Promise<void> {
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
	 * POST /api/mdlp/batch-disposal
	 * Batch write-off for medical care under Schema 10531 (RV) or 531 (reserve XML).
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
				message: "Некорректные параметры группового списания по схеме 10531/531.",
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
				schemaCode: result.schemaCode,
				disposalDocument: result.schemaDocument,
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
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
	} as const;
	const mdlpWriteAuthOptions = {
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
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
	// Single-item POST /api/mdlp/dispose removed (8v/8aa: batch-only via POST /api/mdlp/batch-disposal)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/mdlp/batch-disposal",
		permission: mdlpWritePermission,
		authOptions: mdlpWriteAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => handleDisposeBatch(tx, organizationId, request, reply),
	});
	// Chairside carpule queue (/api/mdlp/queue*) and Senior Nurse disposal-act routes removed (ROT-061 Wave 2 / 8v/8aa)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/mdlp/items",
		permission: mdlpReadPermission,
		authOptions: mdlpReadAuthOptions,
		handler: async ({ tx, organizationId, request, reply }) => handleItems(tx, organizationId, request, reply),
	});
}

export const mdlpRoutes: FastifyPluginAsync = registerMdlpRoutes;
