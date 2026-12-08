import { and, eq, gt, ilike, or, type SQL } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withGlobalCatalogReadTx } from "../../security/publicTokenResolver.js";
import { mkbCategories } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { getMkbCategoriesQuerySchema } from "./outpatientTypes.js";

const logger = createApiLogger("outpatientMkb");

const mkbKeysetCursorSchema = z.object({
	o: z.number().int(),
	c: z.string().min(1).max(32),
});

function encodeMkbCursor(order: number, code: string): string {
	return Buffer.from(JSON.stringify({ o: order, c: code }), "utf8").toString("base64url");
}

function decodeMkbCursor(raw: string | undefined): { o: number; c: string } | null {
	if (!raw) return null;
	try {
		const parsedJson: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
		const validated = mkbKeysetCursorSchema.safeParse(parsedJson);
		return validated.success ? validated.data : null;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "[outpatientMkb] Invalid MKB pagination cursor");
		return null;
	}
}

export async function getMkbCategoriesTreeHandler(request: FastifyRequest, reply: FastifyReply) {
	const parsed = getMkbCategoriesQuerySchema.safeParse(request.query);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры поиска МКБ-10",
			details: parsed.error.issues,
		});
	}

	const conditions: (SQL | undefined)[] = [];
	const isDentalOnly = parsed.data.dentalOnly === "true" || parsed.data.dentalOnly === "1";

	if (isDentalOnly) {
		conditions.push(
			or(
				eq(mkbCategories.isDentalSpecialty, true),
				eq(mkbCategories.id, "K00-K14"),
				eq(mkbCategories.parentId, "K00-K14"),
				ilike(mkbCategories.code, "K0%"),
				ilike(mkbCategories.code, "K10%"),
				ilike(mkbCategories.code, "K11%"),
				ilike(mkbCategories.code, "K12%"),
				ilike(mkbCategories.code, "K13%"),
				ilike(mkbCategories.code, "K14%"),
			),
		);
	}

	if (parsed.data.parentId !== undefined) {
		conditions.push(eq(mkbCategories.parentId, parsed.data.parentId));
	}

	if (parsed.data.search && parsed.data.search.trim().length > 0) {
		const s = `%${parsed.data.search.trim()}%`;
		conditions.push(or(ilike(mkbCategories.code, s), ilike(mkbCategories.name, s)));
	}

	const filtered = conditions.filter((c): c is SQL => c !== undefined);
	const limit = parsed.data.limit;
	const decodedCursor = decodeMkbCursor(parsed.data.cursor);
	if (parsed.data.cursor && !decodedCursor) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный курсор пагинации МКБ-10",
		});
	}

	const { items, nextCursor, hasMore } = await withGlobalCatalogReadTx(async (tx) => {
		let keysetBoundary = decodedCursor;
		if (!keysetBoundary && parsed.data.offset > 0) {
			const skipProbe = await tx
				.select({ order: mkbCategories.order, code: mkbCategories.code })
				.from(mkbCategories)
				.where(filtered.length > 0 ? and(...filtered) : undefined)
				.orderBy(mkbCategories.order, mkbCategories.code)
				.limit(parsed.data.offset);
			const lastSkipped = skipProbe.at(-1);
			if (skipProbe.length < parsed.data.offset) {
				return { items: [], nextCursor: null, hasMore: false };
			}
			if (lastSkipped) {
				keysetBoundary = { o: lastSkipped.order, c: lastSkipped.code };
			}
		}

		const pageWhere = [...filtered];
		if (keysetBoundary) {
			const keysetCond = or(
				gt(mkbCategories.order, keysetBoundary.o),
				and(
					eq(mkbCategories.order, keysetBoundary.o),
					gt(mkbCategories.code, keysetBoundary.c),
				),
			);
			if (keysetCond) pageWhere.push(keysetCond);
		}
		const finalWhere = pageWhere.filter((c): c is SQL => c !== undefined);

		const fetched = await tx
			.select()
			.from(mkbCategories)
			.where(finalWhere.length > 0 ? and(...finalWhere) : undefined)
			.orderBy(mkbCategories.order, mkbCategories.code)
			.limit(limit + 1);

		const pageHasMore = fetched.length > limit;
		const sliced = pageHasMore ? fetched.slice(0, limit) : fetched;
		const lastItem = sliced.at(-1);
		const computedNextCursor =
			pageHasMore && lastItem ? encodeMkbCursor(lastItem.order, lastItem.code) : null;

		return {
			items: sliced,
			nextCursor: computedNextCursor,
			hasMore: pageHasMore,
		};
	});

	return reply.send({
		count: items.length,
		dentalOnly: isDentalOnly,
		items,
		nextCursor,
		hasMore,
	});
}
