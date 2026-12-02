import { scanPriceList, type ColumnMappingConfig } from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getServiceCatalogForOrganization } from "../../db/pricelistQuery.js";
import { requireOrganizationId } from "../../security/identity.js";
import { processScanAndImportCommit } from "./handlersScanAndImportCommit.js";
import { resolveSpreadsheetScanInput } from "./spreadsheetImport.js";
import { pricelistScanAndImportRequestSchema } from "./types.js";

export async function handleScanAndImport(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const parseResult = pricelistScanAndImportRequestSchema.safeParse(request.body ?? {});
	if (!parseResult.success) {
		return reply.code(400).send({
			error: "PricelistValidationError",
			message: "Некорректный формат запроса на сканирование прейскуранта.",
			issues: parseResult.error.issues,
		});
	}

	const {
		fileBase64, rawContent, rawText, filename, selectedSheetIndex,
		customMapping, collisionStrategy, commit, approvedItems,
	} = parseResult.data;

	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	let scanInput: string | string[][] = "";
	try {
		scanInput = await resolveSpreadsheetScanInput({
			fileBase64, rawContent, rawText, filename, selectedSheetIndex, commit, approvedItems,
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : "ошибка чтения";
		if (message.includes("Передайте файл")) {
			return reply.code(400).send({ error: "PricelistValidationError", message });
		}
		request.log.error({ err }, "Ошибка при разборе файла прейскуранта");
		return reply.code(400).send({
			error: "SpreadsheetParseError",
			message: `Не удалось разобрать файл книги прейскуранта: ${message}`,
		});
	}

	const existingCatalog = await getServiceCatalogForOrganization(orgId);
	const cleanedMapping = customMapping
		? (Object.fromEntries(
				Object.entries(customMapping).filter(([, v]) => v !== undefined),
			) as Partial<ColumnMappingConfig>)
		: undefined;

	const scanResult = scanInput
		? scanPriceList(scanInput, { customMapping: cleanedMapping, existingCatalog })
		: {
				success: true,
				totalLines: approvedItems?.length ?? 0,
				detectedFormat: "approved_items",
				items: [],
				stats: {
					total: approvedItems?.length ?? 0,
					validCount: approvedItems?.length ?? 0,
					errorCount: 0,
					exactCodeMatches: 0,
					keywordMatches: 0,
					fallbacks: 0,
					averageConfidence: 1,
				},
			};

	if (!commit) {
		return reply.code(200).send({ success: scanResult.success, scanResult });
	}

	const itemsToCommit = approvedItems && approvedItems.length > 0
		? approvedItems.filter((i) => i.isApproved)
		: scanResult.items.filter((i) => i.validationStatus === "valid" && i.isApproved);

	return processScanAndImportCommit({
		request, reply, orgId, itemsToCommit, collisionStrategy, scanResult,
	});
}
