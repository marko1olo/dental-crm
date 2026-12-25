import { Readable } from "node:stream";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
	batchRepriceServicesInDb,
	bulkAdjustPricelistInDb,
	getServiceCatalogBatchForOrganization,
	ServiceCatalogStorageDisabledError,
} from "../../db/pricelistQuery.js";
import type { TenantDb } from "../../db/rls.js";
import { requireOrganizationId } from "../../security/identity.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { formatPricelistCsvHeader, formatPricelistCsvRow } from "./spreadsheetImport.js";
import {
	batchRepriceBodySchema,
	type BulkPriceAdjustBody,
	pricelistExportQuerySchema,
} from "./types.js";

const PRICELIST_EXPORT_BATCH_SIZE = 500;
const PRICELIST_JSON_EXPORT_MAX_ITEMS = 10_000;

export async function handleExportPricelist(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const queryParse = pricelistExportQuerySchema.safeParse(request.query ?? {});
	if (!queryParse.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры экспорта прейскуранта",
			details: queryParse.error.issues,
		});
	}
	const query = queryParse.data;
	const filterOpts = {
		...(query.category && query.category !== "all" ? { category: query.category } : {}),
		...(query.activeOnly !== undefined ? { activeOnly: query.activeOnly } : {}),
	};

	if (query.format === "json") {
		const exportedAt = new Date().toISOString();
		reply.code(200);
		reply.header("Content-Type", "application/json; charset=utf-8");
		const jsonStream = Readable.from(
			(async function* () {
				yield `{"success":true,"organizationId":${JSON.stringify(orgId)},"exportedAt":${JSON.stringify(exportedAt)},"items":[`;
				let afterId: string | undefined;
				let totalCount = 0;
				let truncated = false;
				let isFirst = true;
				while (totalCount < PRICELIST_JSON_EXPORT_MAX_ITEMS) {
					const remaining = PRICELIST_JSON_EXPORT_MAX_ITEMS - totalCount;
					const page = await getServiceCatalogBatchForOrganization(orgId, {
						...filterOpts,
						afterId,
						limit: Math.min(PRICELIST_EXPORT_BATCH_SIZE, remaining),
					});
					for (const item of page.items) {
						yield `${isFirst ? "" : ","}${JSON.stringify(item)}`;
						isFirst = false;
						totalCount += 1;
					}
					if (!page.nextCursorId) break;
					afterId = page.nextCursorId;
					if (totalCount >= PRICELIST_JSON_EXPORT_MAX_ITEMS) {
						truncated = true;
					}
				}
				yield `],"totalCount":${totalCount},"truncated":${truncated}}`;
			})(),
		);
		return reply.send(jsonStream);
	}

	const todayStr = todayDateKeyInTimeZone(
		resolveValidIanaTimeZone(await clinicTimeZone(orgId)),
	);
	reply.header("Content-Type", "text/csv; charset=utf-8");
	reply.header("Content-Disposition", `attachment; filename="dente_pricelist_${todayStr}.csv"`);

	const csvStream = Readable.from(
		(async function* () {
			yield `\uFEFF${formatPricelistCsvHeader()}`;
			let afterId: string | undefined;
			while (true) {
				const page = await getServiceCatalogBatchForOrganization(orgId, {
					...filterOpts,
					afterId,
					limit: PRICELIST_EXPORT_BATCH_SIZE,
				});
				if (page.items.length > 0) {
					yield `\r\n${page.items.map(formatPricelistCsvRow).join("\r\n")}`;
				}
				if (!page.nextCursorId) break;
				afterId = page.nextCursorId;
			}
		})(),
	);

	return reply.send(csvStream);
}

export async function handleBulkAdjustPricelist(
	tx: TenantDb,
	organizationId: string,
	body: BulkPriceAdjustBody,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	try {
		const result = await bulkAdjustPricelistInDb(tx, organizationId, body);
		return reply.code(200).send(result);
	} catch (error) {
		if (error instanceof ServiceCatalogStorageDisabledError) {
			return reply.code(503).send({
				error: "ServiceCatalogStorageDisabled",
				message:
					"Хранилище прейскуранта отключено: настройте базу данных для сохранения изменений.",
			});
		}
		if (error instanceof RangeError) {
			return reply.code(400).send({
				error: "PricelistValidationError",
				message: error.message,
			});
		}
		request.log.error({ err: error }, "Ошибка при массовой индексации прейскуранта");
		return reply.code(500).send({
			error: "PricelistBulkAdjustError",
			message: "Не удалось выполнить массовую корректировку цен прейскуранта.",
		});
	}
}

export async function handleBatchReprice(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const parseResult = batchRepriceBodySchema.safeParse(request.body ?? {});
	if (!parseResult.success) {
		return reply.code(400).send({
			error: "PricelistValidationError",
			message: "Некорректные параметры пакетной переоценки услуг.",
		});
	}

	try {
		const result = await batchRepriceServicesInDb(orgId, parseResult.data, tx);
		return reply.code(200).send(result);
	} catch (error) {
		if (error instanceof ServiceCatalogStorageDisabledError) {
			return reply.code(503).send({
				error: "ServiceCatalogStorageDisabled",
				message: "Хранилище прейскуранта отключено: настройте базу данных для сохранения изменений.",
			});
		}
		if (error instanceof RangeError) {
			return reply.code(400).send({
				error: "PricelistValidationError",
				message: error.message,
			});
		}
		request.log.error({ err: error }, "Ошибка при пакетной переоценке услуг");
		return reply.code(500).send({
			error: "PricelistBatchRepriceError",
			message: "Не удалось выполнить пакетную переоценку услуг.",
		});
	}
}
