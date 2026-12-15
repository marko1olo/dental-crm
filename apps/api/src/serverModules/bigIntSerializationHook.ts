/**
 * bigIntSerializationHook.ts — Global zero-allocation fast-path Fastify `preSerialization` hook (MINE-46).
 *
 * Prevents HTTP 500 `TypeError: Do not know how to serialize a BigInt` across all Fastify routes
 * after H-53 (`mode: "bigint"` across 230 PostgreSQL bigint columns) without monkey-patching
 * `BigInt.prototype.toJSON`:
 * - Fast path: if `containsBigInt(payload)` is false, returns the original `payload` reference (`===`)
 *   with zero cloning allocations.
 * - BigInt path: transforms bigint values via `serializeBigIntsForFastifyPayload(payload)`
 *   (safe integers -> JS `number`, values beyond `±Number.MAX_SAFE_INTEGER` -> exact base-10 `string`).
 * - Idempotent registration via Fastify decorator inheritance so child plugin scopes never attach duplicate hooks.
 */

import type { FastifyInstance } from "fastify";
import {
	containsBigInt,
	serializeBigIntsForFastifyPayload,
} from "../lib/moneyBigint.js";

export { containsBigInt, serializeBigIntsForFastifyPayload };

const BIGINT_PRESERIALIZATION_DECORATOR = "_denteBigIntPreSerializationRegistered";

export function registerBigIntPreSerializationHook(app: FastifyInstance): void {
	if (app.hasDecorator(BIGINT_PRESERIALIZATION_DECORATOR)) {
		return;
	}
	app.decorate(BIGINT_PRESERIALIZATION_DECORATOR, true);

	app.addHook("preSerialization", async (_request, _reply, payload) => {
		if (!containsBigInt(payload)) {
			return payload;
		}
		return serializeBigIntsForFastifyPayload(payload);
	});
}
