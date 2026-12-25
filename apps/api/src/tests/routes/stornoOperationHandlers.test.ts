import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	handleStornoRequest,
	StornoDomainError,
} from "../../routes/inventory/storno/stornoOperationHandlers.js";

function createTestAppWithThrowingStorno(
	orgId: string,
	errToThrow: unknown,
) {
	const errorLogs: unknown[] = [];
	const warnLogs: unknown[] = [];

	const app = Fastify({ logger: false });
	const throwingExecutor: Parameters<typeof handleStornoRequest>[4] = Object.assign(
		Object.create(null),
		{
			select: () => {
				throw errToThrow;
			},
		},
	);

	app.post("/test-storno", async (request, reply) => {
		const origError = request.log.error.bind(request.log);
		const origWarn = request.log.warn.bind(request.log);
		request.log.error = (...args: Parameters<typeof origError>) => {
			errorLogs.push(args);
		};
		request.log.warn = (...args: Parameters<typeof origWarn>) => {
			warnLogs.push(args);
		};
		return handleStornoRequest(orgId, request.body, request, reply, throwingExecutor);
	});

	return { app, errorLogs, warnLogs };
}

describe("stornoOperationHandlers error sanitization & domain error preservation", () => {
	const orgId = "11111111-2222-4333-8444-555555555555";
	const itemId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

	it("logs internal PG/Drizzle error and never leaks raw err.message in 500 HTTP response", async () => {
		const leakedSecret =
			'ERROR: insert or update on table "inventory_transactions" violates foreign key constraint "fk_internal_secret" (host=10.0.0.5)';
		const { app, errorLogs } = createTestAppWithThrowingStorno(orgId, new Error(leakedSecret));

		try {
			const res = await app.inject({
				method: "POST",
				url: "/test-storno",
				payload: { items: [{ inventoryItemId: itemId, quantity: 2 }] },
			});

			assert.equal(res.statusCode, 500);
			assert.equal(errorLogs.length, 1, "Must log full internal error via request.log.error");

			const body = res.json<{ error?: string; message?: string }>();
			assert.equal(body.error, "StornoFailed");
			assert.ok(typeof body.message === "string" && body.message.length > 0);
			assert.equal(body.message.includes("inventory_transactions"), false, "Must not leak PG table name");
			assert.equal(body.message.includes("fk_internal_secret"), false, "Must not leak PG constraint");
			assert.equal(body.message.includes("10.0.0.5"), false, "Must not leak internal host");
			assert.equal(body.message.includes(leakedSecret), false, "Must not echo raw err.message");
		} finally {
			await app.close();
		}
	});

	it("preserves explicit StornoDomainError status codes (400/404/409) and safe public messages", async () => {
		const domainErr = new StornoDomainError(
			409,
			"StornoConflict",
			"Эта позиция уже возвращена на склад ранее.",
		);
		const { app, warnLogs } = createTestAppWithThrowingStorno(orgId, domainErr);

		try {
			const res = await app.inject({
				method: "POST",
				url: "/test-storno",
				payload: { items: [{ inventoryItemId: itemId, quantity: 1 }] },
			});

			assert.equal(res.statusCode, 409);
			assert.equal(warnLogs.length, 1);
			const body = res.json<{ error?: string; message?: string }>();
			assert.equal(body.error, "StornoConflict");
			assert.equal(body.message, "Эта позиция уже возвращена на склад ранее.");
		} finally {
			await app.close();
		}
	});

	it("maps PostgreSQL 22P02 invalid UUID syntax to 400 ValidationError without leaking PG text", async () => {
		const pgErr = Object.assign(
			new Error('invalid input syntax for type uuid: "not-a-uuid"'),
			{ code: "22P02" },
		);
		const { app, warnLogs } = createTestAppWithThrowingStorno(orgId, pgErr);

		try {
			const res = await app.inject({
				method: "POST",
				url: "/test-storno",
				payload: { items: [{ inventoryItemId: "not-a-uuid", quantity: 1 }] },
			});

			assert.equal(res.statusCode, 400);
			assert.equal(warnLogs.length, 1);
			const body = res.json<{ error?: string; message?: string }>();
			assert.equal(body.error, "ValidationError");
			assert.equal(body.message?.includes("invalid input syntax"), false);
			assert.equal(body.message?.includes("not-a-uuid"), false);
		} finally {
			await app.close();
		}
	});
});
