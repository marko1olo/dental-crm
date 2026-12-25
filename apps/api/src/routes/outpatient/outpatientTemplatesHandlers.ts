import { and, eq, gt, ilike, or, sql, type SQL } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withGlobalCatalogReadTx } from "../../security/publicTokenResolver.js";
import { outpatientTemplateCategories, outpatientTemplates } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { escapeIlikeWildcards, outpatientTemplatesFilterSchema } from "./outpatientTypes.js";

const logger = createApiLogger("outpatientTemplates");

const templateKeysetCursorSchema = z.object({
	o: z.number().int(),
	id: z.number().int(),
});

function encodeTemplateCursor(order: number, id: number): string {
	return Buffer.from(JSON.stringify({ o: order, id }), "utf8").toString("base64url");
}

function decodeTemplateCursor(raw: string | undefined): { o: number; id: number } | null {
	if (!raw) return null;
	try {
		const parsedJson: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
		const validated = templateKeysetCursorSchema.safeParse(parsedJson);
		return validated.success ? validated.data : null;
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err) },
			"[outpatientTemplates] Invalid template pagination cursor",
		);
		return null;
	}
}

export async function handleGetOutpatientTemplates(request: FastifyRequest, reply: FastifyReply) {
	const parsed = outpatientTemplatesFilterSchema.safeParse(request.query);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры фильтрации клинических протоколов",
			details: parsed.error.issues,
		});
	}

	const conditions: (SQL | undefined)[] = [];
	if (parsed.data.categoryId !== undefined) {
		conditions.push(eq(outpatientTemplates.categoryId, parsed.data.categoryId));
	}
	if (parsed.data.mkbCode) {
		conditions.push(ilike(outpatientTemplates.mkbCode, `%${escapeIlikeWildcards(parsed.data.mkbCode.trim())}%`));
	}
	if (parsed.data.search && parsed.data.search.trim().length > 0) {
		const s = `%${escapeIlikeWildcards(parsed.data.search.trim())}%`;
		conditions.push(
			or(
				ilike(outpatientTemplates.name, s),
				sql`(${outpatientTemplates.contentJson}->>'text') ILIKE ${s}`,
			),
		);
	}

	const filtered = conditions.filter((c): c is SQL => c !== undefined);
	const limit = parsed.data.limit;
	const decodedCursor = decodeTemplateCursor(parsed.data.cursor);
	if (parsed.data.cursor && !decodedCursor) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный курсор пагинации клинических протоколов",
		});
	}

	const { categories, templates, nextCursor, hasMore } = await withGlobalCatalogReadTx(async (tx) => {
		const cats = await tx
			.select()
			.from(outpatientTemplateCategories)
			.orderBy(outpatientTemplateCategories.order, outpatientTemplateCategories.id);

		let keysetBoundary = decodedCursor;
		if (!keysetBoundary && parsed.data.offset > 0) {
			const [lastSkipped] = await tx
				.select({ order: outpatientTemplates.order, id: outpatientTemplates.id })
				.from(outpatientTemplates)
				.where(filtered.length > 0 ? and(...filtered) : undefined)
				.orderBy(outpatientTemplates.order, outpatientTemplates.id)
				.offset(parsed.data.offset - 1)
				.limit(1);
			if (!lastSkipped) {
				return { categories: cats, templates: [], nextCursor: null, hasMore: false };
			}
			keysetBoundary = { o: lastSkipped.order, id: lastSkipped.id };
		}

		const pageWhere = [...filtered];
		if (keysetBoundary) {
			const keysetCond = or(
				gt(outpatientTemplates.order, keysetBoundary.o),
				and(
					eq(outpatientTemplates.order, keysetBoundary.o),
					gt(outpatientTemplates.id, keysetBoundary.id),
				),
			);
			if (keysetCond) pageWhere.push(keysetCond);
		}
		const finalWhere = pageWhere.filter((c): c is SQL => c !== undefined);

		const fetched = await tx
			.select({
				id: outpatientTemplates.id,
				categoryId: outpatientTemplates.categoryId,
				categoryName: outpatientTemplateCategories.name,
				categorySpecialty: outpatientTemplateCategories.specialty,
				name: outpatientTemplates.name,
				contentJson: outpatientTemplates.contentJson,
				mkbCode: outpatientTemplates.mkbCode,
				order: outpatientTemplates.order,
			})
			.from(outpatientTemplates)
			.leftJoin(
				outpatientTemplateCategories,
				eq(outpatientTemplates.categoryId, outpatientTemplateCategories.id),
			)
			.where(finalWhere.length > 0 ? and(...finalWhere) : undefined)
			.orderBy(outpatientTemplates.order, outpatientTemplates.id)
			.limit(limit + 1);

		const pageHasMore = fetched.length > limit;
		const sliced = pageHasMore ? fetched.slice(0, limit) : fetched;
		const lastTemplate = sliced.at(-1);
		const computedNextCursor =
			pageHasMore && lastTemplate
				? encodeTemplateCursor(lastTemplate.order, lastTemplate.id)
				: null;

		return {
			categories: cats,
			templates: sliced,
			nextCursor: computedNextCursor,
			hasMore: pageHasMore,
		};
	});

	return reply.send({
		count: templates.length,
		categories,
		templates,
		nextCursor,
		hasMore,
	});
}
