import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/rls.js";
import {
	seedBaseline804nServicesInDb,
	ServiceCatalogStorageDisabledError,
} from "../../db/pricelistQuery.js";
import { requireOrganizationId } from "../../security/identity.js";
import {
	commitBatchImportItems,
	PricelistDuplicateCodeConflictError,
} from "./catalogOperations.js";
import {
	pricelistBatchImportBodySchema,
	seedBodySchema,
} from "./types.js";

export async function handleBatchImport(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const parseResult = pricelistBatchImportBodySchema.safeParse(request.body ?? {});
	if (!parseResult.success) {
		return reply.code(400).send({
			error: "PricelistValidationError",
			message: "Некорректный формат позиций прейскуранта для импорта.",
			issues: parseResult.error.issues,
		});
	}

	const { items, collisionStrategy } = parseResult.data;
	try {
		const { createdCount, updatedCount, skippedCount } =
			await commitBatchImportItems(orgId, items, collisionStrategy, tx);

		return reply.code(200).send({
			success: true,
			committedCount: createdCount + updatedCount,
			createdCount,
			updatedCount,
			skippedCount,
		});
	} catch (error) {
		if (error instanceof PricelistDuplicateCodeConflictError) {
			reply.code(409);
			return {
				error: error.errorCode,
				message: error.message,
				conflictingCodes: error.conflictingCodes,
			};
		}
		if (error instanceof ServiceCatalogStorageDisabledError) {
			reply.code(503);
			return {
				error: "ServiceCatalogStorageDisabled",
				message: "Хранилище прейскуранта отключено: настройте постоянную базу данных.",
			};
		}
		request.log.error({ err: error }, "Ошибка транзакции при пакетном импорте прейскуранта");
		reply.code(500);
		return {
			error: "PricelistBatchImportError",
			message: "Ошибка транзакционного импорта прейскуранта.",
		};
	}
}

export async function handleSeedBaseline804n(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const parseResult = seedBodySchema.safeParse(request.body ?? {});
	if (!parseResult.success) {
		return reply.code(400).send({
			error: "PricelistValidationError",
			message: "Некорректный формат параметров наполнения прейскуранта.",
		});
	}

	const replace = Boolean(parseResult.data.replace);
	try {
		const result = await seedBaseline804nServicesInDb(orgId, { replace }, tx);
		return reply.code(200).send(result);
	} catch (error) {
		if (error instanceof ServiceCatalogStorageDisabledError) {
			return reply.code(503).send({
				error: "ServiceCatalogStorageDisabled",
				message: "Хранилище прейскуранта отключено: настройте базу данных для сохранения услуг.",
			});
		}
		request.log.error({ err: error }, "Ошибка при наполнении базового прейскуранта");
		return reply.code(500).send({
			error: "PricelistSeedBaselineError",
			message: "Не удалось наполнить базовый прейскурант.",
		});
	}
}

export const handleSeedStandardCatalog = handleSeedBaseline804n;
