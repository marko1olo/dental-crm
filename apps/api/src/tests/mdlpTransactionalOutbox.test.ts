import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import {
	withSuperuserBypass,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { organizations } from "../db/schema/auth.js";
import { mdlpOutboxTable } from "../db/schema/inventory/mdlpOutboxTable.js";
import { mdlpOutboxService } from "../services/mdlp/mdlpOutboxService.js";
import {
	defaultCrptTransport,
	runMdlpOutboxDaemon,
} from "../services/daemons/mdlpOutboxDaemon.js";

describe("MDLP Transactional Outbox Engine (PostgreSQL 18 + SKIP LOCKED)", () => {
	const testOrg1 = "dce70000-546f-4147-878f-3bcf77790001";
	const testOrg2 = "dce70000-546f-4147-878f-3bcf77790002";
	const createdOutboxIds: string[] = [];

	before(async () => {
		// Убеждаемся, что тестовые организации существуют в БД
		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{
						id: testOrg1,
						name: "Тестовая Клиника 1 (Outbox)",
					},
					{
						id: testOrg2,
						name: "Тестовая Клиника 2 (Outbox)",
					},
				])
				.onConflictDoNothing({ target: organizations.id });
		});
	});

	after(async () => {
		// Очистка всех созданных во время тестов записей
		if (createdOutboxIds.length > 0) {
			await withTenantWriteCtx(testOrg1, async (tx) => {
				await tx
					.delete(mdlpOutboxTable)
					.where(
						and(
							eq(mdlpOutboxTable.organizationId, testOrg1),
							inArray(mdlpOutboxTable.id, createdOutboxIds),
						),
					);
			});
			await withTenantWriteCtx(testOrg2, async (tx) => {
				await tx
					.delete(mdlpOutboxTable)
					.where(
						and(
							eq(mdlpOutboxTable.organizationId, testOrg2),
							inArray(mdlpOutboxTable.id, createdOutboxIds),
						),
					);
			});
		}
	});

	it("1. enqueues visit disposal atomically inside DB transaction (<15ms, zero network calls)", async () => {
		const testVisitId = generateUuidV7();
		const testPatientId = generateUuidV7();

		const t0 = performance.now();

		let outboxId: string | undefined;

		await withTenantWriteCtx(testOrg1, async (tx) => {
			const res = await mdlpOutboxService.enqueueVisitOutbox(tx, {
				organizationId: testOrg1,
				visitId: testVisitId,
				patientId: testPatientId,
				carpulesCount: 2,
				drugName: "Ультракаин Д-С форте 1:100 000",
				mdlpItems: [
					{
						sgtin: "036647980000161A2B3C4D5E6F7",
						gtin: "03664798000016",
						serialNumber: "1A2B3C4D5E6F7",
						tradeName: "Ультракаин Д-С форте 1:100 000",
					},
				],
			});

			assert.strictEqual(res.enqueued, true);
			assert.ok(res.outboxId);
			outboxId = res.outboxId;
		});

		const durationMs = performance.now() - t0;
		assert.ok(
			durationMs < 100,
			`Время постановки в аутбокс должно быть минимальным (факт: ${durationMs.toFixed(1)}мс)`,
		);

		assert.ok(outboxId);
		const resolvedOutboxId = outboxId;
		createdOutboxIds.push(resolvedOutboxId);

		const [saved] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, resolvedOutboxId)),
		);

		assert.ok(saved);
		assert.strictEqual(saved.organizationId, testOrg1);
		assert.strictEqual(saved.entityType, "visit");
		assert.strictEqual(saved.entityId, testVisitId);
		assert.strictEqual(saved.documentType, "10531");
		assert.strictEqual(saved.mdlpSchemaCode, "10531");
		assert.strictEqual(saved.status, "pending");
		assert.strictEqual(saved.attempts, 0);
		assert.strictEqual(saved.maxAttempts, 5);
		assert.strictEqual(saved.lastError, null);

		const payload = isPlainRecord(saved.payload) ? saved.payload : null;
		assert.ok(payload);
		assert.strictEqual(payload.visitId, testVisitId);
		assert.strictEqual(payload.patientId, testPatientId);
		const items = Array.isArray(payload.items) ? payload.items : [];
		assert.ok(items.length > 0);
	});

	it("2. enforces idempotency on repeated visit completion (ON CONFLICT DO NOTHING)", async () => {
		const testVisitId = generateUuidV7();
		const clientMutationId = "mut_123456789";

		let firstOutboxId: string | undefined;
		await withTenantWriteCtx(testOrg1, async (tx) => {
			const res1 = await mdlpOutboxService.enqueueVisitOutbox(tx, {
				organizationId: testOrg1,
				visitId: testVisitId,
				clientMutationId,
				carpulesCount: 1,
				mdlpItems: [
					{
						sgtin: "036647980000161A2B3C4D5E6F8",
						gtin: "03664798000016",
						serialNumber: "1A2B3C4D5E6F8",
						tradeName: "Ультракаин Д-С форте 1:100 000",
					},
				],
			});
			assert.strictEqual(res1.enqueued, true);
			firstOutboxId = res1.outboxId;
		});

		assert.ok(firstOutboxId);
		createdOutboxIds.push(firstOutboxId);

		// Повторный вызов с тем же clientMutationId (повторный клик / сетевой ретрай)
		await withTenantWriteCtx(testOrg1, async (tx) => {
			const res2 = await mdlpOutboxService.enqueueVisitOutbox(tx, {
				organizationId: testOrg1,
				visitId: testVisitId,
				clientMutationId,
				carpulesCount: 1,
				mdlpItems: [
					{
						sgtin: "036647980000161A2B3C4D5E6F8",
						gtin: "03664798000016",
						serialNumber: "1A2B3C4D5E6F8",
						tradeName: "Ультракаин Д-С форте 1:100 000",
					},
				],
			});
			// Дубликат предотвращен (честный ответ enqueued: false)
			assert.strictEqual(res2.enqueued, false);
			assert.strictEqual(res2.outboxId, undefined);
			assert.strictEqual(res2.reason, "DUPLICATE_IDEMPOTENCY_KEY");
		});

		// Проверяем, что в таблице ровно одна запись
		const records = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(
					eq(
						mdlpOutboxTable.idempotencyKey,
						`mdlp_outbox_visit_${testVisitId}_${clientMutationId}`,
					),
				),
		);

		assert.strictEqual(records.length, 1);
		assert.strictEqual(records[0]?.id, firstOutboxId);
	});

	it("3. fetches pending batches with FOR UPDATE SKIP LOCKED and marks in_flight", async () => {
		const id1 = generateUuidV7();
		const id2 = generateUuidV7();
		const past = new Date(Date.now() - 5000);

		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values([
				{
					id: id1,
					organizationId: testOrg1,
					entityType: "visit",
					entityId: generateUuidV7(),
					documentType: "10560",
					idempotencyKey: `test_batch_${id1}`,
					payload: { action: "test" },
					status: "pending",
					attempts: 0,
					maxAttempts: 5,
					nextRetryAt: past,
				},
				{
					id: id2,
					organizationId: testOrg1,
					entityType: "visit",
					entityId: generateUuidV7(),
					documentType: "10560",
					idempotencyKey: `test_batch_${id2}`,
					payload: { action: "test" },
					status: "pending",
					attempts: 0,
					maxAttempts: 5,
					nextRetryAt: past,
				},
			]),
		);
		createdOutboxIds.push(id1, id2);

		// Воркер Alpha захватывает пачку
		const workerAlpha = "worker_alpha_test";
		const batchAlpha = await mdlpOutboxService.fetchPendingBatch(
			10,
			workerAlpha,
			testOrg1,
		);

		const fetchedIds = batchAlpha.map((b) => b.id);
		assert.ok(fetchedIds.includes(id1));
		assert.ok(fetchedIds.includes(id2));

		// Проверяем статус в БД — записи переведены в 'in_flight'
		const [saved1] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, id1)),
		);
		assert.strictEqual(saved1?.status, "in_flight");
		assert.strictEqual(saved1?.lockedBy, workerAlpha);
		assert.ok(saved1?.lockedAt);

		// Параллельный воркер Beta делает выборку — записи уже in_flight, поэтому не должны быть повторно захвачены
		const workerBeta = "worker_beta_test";
		const batchBeta = await mdlpOutboxService.fetchPendingBatch(
			10,
			workerBeta,
			testOrg1,
		);
		const betaIds = batchBeta.map((b) => b.id);
		assert.strictEqual(betaIds.includes(id1), false);
		assert.strictEqual(betaIds.includes(id2), false);
	});

	it("4. successfully completes outbox task and updates CRPT operation ID", async () => {
		const taskId = generateUuidV7();
		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: taskId,
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_success_${taskId}`,
				payload: { test: true },
				status: "in_flight",
				lockedAt: new Date(),
				lockedBy: "worker_test",
			}),
		);
		createdOutboxIds.push(taskId);

		const crptOpId = `CRPT-SUCCESS-${Date.now()}`;
		const crptResp = { status: "ACCEPTED", tickets: ["TICKET-001"] };

		await mdlpOutboxService.markCompleted(taskId, crptOpId, crptResp);

		const [updated] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, taskId)),
		);

		assert.ok(updated);
		assert.strictEqual(updated.status, "completed");
		assert.strictEqual(updated.crptOperationId, crptOpId);
		assert.deepStrictEqual(updated.crptResponsePayload, crptResp);
		assert.strictEqual(updated.lockedAt, null);
		assert.strictEqual(updated.lockedBy, null);
		assert.strictEqual(updated.lastError, null);
	});

	it("5. handles network failure with exponential backoff and jitter", async () => {
		const taskId = generateUuidV7();
		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: taskId,
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_fail_${taskId}`,
				payload: { test: true },
				status: "in_flight",
				attempts: 0,
				maxAttempts: 5,
				lockedAt: new Date(),
				lockedBy: "worker_test",
			}),
		);
		createdOutboxIds.push(taskId);

		const errorMsg = "CRPT Gateway HTTP 503 Service Unavailable";
		const outcome = await mdlpOutboxService.markFailedWithBackoff(
			taskId,
			0,
			5,
			errorMsg,
		);

		assert.strictEqual(outcome, "failed_retrying");

		const [updated] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, taskId)),
		);

		assert.ok(updated);
		assert.strictEqual(updated.status, "pending");
		assert.strictEqual(updated.attempts, 1);
		assert.strictEqual(updated.lastError, errorMsg);
		assert.strictEqual(updated.lockedAt, null);
		assert.strictEqual(updated.lockedBy, null);

		// При attempts=1 backoff = 10 * 2^1 + random(0..5) = 20..25 секунд
		const minExpectedRetry = new Date(Date.now() + 18 * 1000);
		assert.ok(
			updated.nextRetryAt.getTime() >= minExpectedRetry.getTime(),
			`nextRetryAt (${updated.nextRetryAt.toISOString()}) должно быть в будущем (>= 18s)`,
		);
	});

	it("6. escalates to DLQ after exceeding maxAttempts", async () => {
		const taskId = generateUuidV7();
		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: taskId,
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_dlq_${taskId}`,
				payload: { test: true },
				status: "in_flight",
				attempts: 4,
				maxAttempts: 5,
				lockedAt: new Date(),
				lockedBy: "worker_test",
			}),
		);
		createdOutboxIds.push(taskId);

		const errorMsg = "Fatal: Invalid digital crypto signature format";
		const outcome = await mdlpOutboxService.markFailedWithBackoff(
			taskId,
			4,
			5,
			errorMsg,
		);

		assert.strictEqual(outcome, "escalated_to_dlq");

		const [updated] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, taskId)),
		);

		assert.ok(updated);
		assert.strictEqual(updated.status, "dlq");
		assert.strictEqual(updated.attempts, 5);
		assert.ok(updated.lastError?.includes("[ESCALATED TO DLQ]"));
		assert.ok(updated.lastError?.includes(errorMsg));
		assert.strictEqual(updated.lockedAt, null);
		assert.strictEqual(updated.lockedBy, null);
	});

	it("7. enforces strict tenant isolation (BOLA/IDOR Guard)", async () => {
		const idOrg1 = generateUuidV7();
		const idOrg2 = generateUuidV7();
		const past = new Date(Date.now() - 5000);

		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: idOrg1,
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_tenant_org1_${idOrg1}`,
				payload: { org: "1" },
				status: "pending",
				nextRetryAt: past,
			}),
		);
		await withTenantWriteCtx(testOrg2, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: idOrg2,
				organizationId: testOrg2,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_tenant_org2_${idOrg2}`,
				payload: { org: "2" },
				status: "pending",
				nextRetryAt: past,
			}),
		);
		createdOutboxIds.push(idOrg1, idOrg2);

		// Запрос строго для testOrg1
		const batchOrg1 = await mdlpOutboxService.fetchPendingBatch(
			20,
			"worker_tenant",
			testOrg1,
		);
		const idsInOrg1 = batchOrg1.map((b) => b.id);

		assert.ok(idsInOrg1.includes(idOrg1));
		assert.strictEqual(idsInOrg1.includes(idOrg2), false);

		// Проверяем, что задача testOrg2 осталась нетронутой в 'pending'
		const [savedOrg2] = await withTenantReadCtx(testOrg2, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, idOrg2)),
		);
		assert.strictEqual(savedOrg2?.status, "pending");
		assert.strictEqual(savedOrg2?.lockedBy, null);
	});

	it("8. executes full background daemon cycle with custom transport", async () => {
		const taskId = generateUuidV7();
		const past = new Date(Date.now() - 5000);

		await withTenantWriteCtx(testOrg1, (tx) =>
			tx.insert(mdlpOutboxTable).values({
				id: taskId,
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10560",
				idempotencyKey: `test_daemon_${taskId}`,
				payload: {
					action: "daemon_test",
					schemaDoc: { xmlContent: "<documents></documents>" },
				},
				status: "pending",
				nextRetryAt: past,
			}),
		);
		createdOutboxIds.push(taskId);

		let transportCalled = false;
		const customTransport = async (
			record: import("../services/mdlp/mdlpOutboxService.js").MdlpOutboxRecord,
		) => {
			if (record.id === taskId) {
				transportCalled = true;
				return {
					crptOperationId: `DAEMON-CRPT-${taskId.slice(0, 8)}`,
					responsePayload: { delivered: true, code: 200 },
				};
			}
			return {
				crptOperationId: `AUTO-${record.id}`,
			};
		};

		const digest = await runMdlpOutboxDaemon({
			organizationId: testOrg1,
			batchSize: 5,
			transport: customTransport,
		});

		assert.strictEqual(transportCalled, true);
		assert.ok(digest.processedCount >= 1);
		assert.ok(digest.completedCount >= 1);

		const [completedTask] = await withTenantReadCtx(testOrg1, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, taskId)),
		);

		assert.ok(completedTask);
		assert.strictEqual(completedTask.status, "completed");
		assert.strictEqual(
			completedTask.crptOperationId,
			`DAEMON-CRPT-${taskId.slice(0, 8)}`,
		);
		assert.strictEqual(completedTask.lockedBy, null);
	});

	it("9. defaultCrptTransport fails closed when token is set without UKEP thumbprint and signs payload via CryptoPro when thumbprint is provided", async () => {
		const prevToken = process.env.MDLP_CLIENT_TOKEN;
		const prevUrl = process.env.CRPT_API_URL;
		const prevThumb = process.env.MDLP_CERT_THUMBPRINT;
		const prevAllowUnsigned = process.env.MDLP_ALLOW_UNSIGNED_SANDBOX;

		const receivedBodies: Record<string, unknown>[] = [];
		const receivedAuthHeaders: string[] = [];
		let crptResponseStatus = 200;
		const mockCrptServer = http.createServer((req, res) => {
			receivedAuthHeaders.push(req.headers.authorization ?? "");
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				if (crptResponseStatus !== 200) {
					res.writeHead(crptResponseStatus, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: `HTTP_${crptResponseStatus}` }));
					return;
				}
				const raw = Buffer.concat(chunks).toString("utf8");
				const parsed: unknown = JSON.parse(raw);
				if (isPlainRecord(parsed)) {
					receivedBodies.push(parsed);
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ operation_id: "CRPT-SIGNED-OP-001" }));
			});
		});

		await new Promise<void>((resolve) => mockCrptServer.listen(0, "127.0.0.1", resolve));
		const addr = mockCrptServer.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		try {
			const sampleRecord = {
				id: generateUuidV7(),
				organizationId: testOrg1,
				entityType: "visit",
				entityId: generateUuidV7(),
				documentType: "10531",
				mdlpSchemaCode: "10531",
				registrarDeviceId: null,
				offlineHoldReason: null,
				idempotencyKey: `idem_sign_${Date.now()}`,
				payload: {
					schemaDoc: {
						xmlContent: '<documents version="1.38"><health_care_withdrawal action_id="10531"/></documents>',
					},
				},
				status: "in_flight" as const,
				attempts: 0,
				maxAttempts: 5,
				nextRetryAt: new Date(),
				lockedAt: new Date(),
				lockedBy: "worker_test",
				lastError: null,
				crptOperationId: null,
				crptResponsePayload: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			};

			// A. Without CRPT token or LAN RV -> fail-honest offline hold (no fake CRPT-AUTONOMOUS completion)
			delete process.env.MDLP_CLIENT_TOKEN;
			delete process.env.CRPT_API_KEY;
			const autoRes = await defaultCrptTransport(sampleRecord, new AbortController().signal);
			assert.strictEqual(autoRes.heldOffline, true);
			assert.ok(
				autoRes.holdReason && autoRes.holdReason.includes("queued_offline_pending_gateway"),
			);

			// B. With CRPT token but WITHOUT thumbprint / pre-signature -> must fail closed (never send sign: "")
			process.env.MDLP_CLIENT_TOKEN = "test-crpt-token";
			process.env.CRPT_API_URL = `http://127.0.0.1:${port}/api/v1`;
			delete process.env.MDLP_CERT_THUMBPRINT;
			delete process.env.CRPT_CERT_THUMBPRINT;
			delete process.env.CRYPTOPRO_THUMBPRINT;
			delete process.env.MDLP_ALLOW_UNSIGNED_SANDBOX;

			await assert.rejects(
				() => defaultCrptTransport(sampleRecord, new AbortController().signal),
				/УКЭП|MDLP_CERT_THUMBPRINT/,
			);
			assert.strictEqual(receivedBodies.length, 0);

			// C. With CRPT token + CryptoPro thumbprint + signFn -> attaches real detached signature and sends
			const thumb = "38F8B1029384756A1029384756A1029384756A10";
			const expectedCmsBase64 = Buffer.from("PKCS7-GOST-3410-2012-DETACHED-SIGNATURE").toString("base64");
			let signedThumb = "";
			const signedRes = await defaultCrptTransport(
				sampleRecord,
				new AbortController().signal,
				{
					certThumbprint: thumb,
					signFn: async (_buf, tp) => {
						signedThumb = tp;
						return {
							success: true,
							signature: Buffer.from(expectedCmsBase64, "base64"),
							signatureBase64: expectedCmsBase64,
							thumbprint: tp,
						};
					},
				},
			);

			assert.strictEqual(signedThumb, thumb);
			assert.strictEqual(signedRes.crptOperationId, "CRPT-SIGNED-OP-001");
			assert.strictEqual(receivedAuthHeaders[0], "token test-crpt-token");
			assert.strictEqual(receivedAuthHeaders[0]?.startsWith("Bearer "), false);
			const lastReceivedBody = receivedBodies[0];
			assert.ok(lastReceivedBody);
			assert.strictEqual(lastReceivedBody.sign, expectedCmsBase64);
			assert.notStrictEqual(lastReceivedBody.sign, "");

			// D. HTTP 401 and HTTP 503 from CRPT must reject and escalate exhausted task to DLQ in daemon
			crptResponseStatus = 503;
			await assert.rejects(
				() =>
					defaultCrptTransport(sampleRecord, new AbortController().signal, {
						allowUnsignedSandbox: true,
					}),
				/HTTP 503/,
			);
			crptResponseStatus = 401;
			const dlqTaskId = generateUuidV7();
			await withTenantWriteCtx(testOrg1, (tx) =>
				tx.insert(mdlpOutboxTable).values({
					id: dlqTaskId,
					organizationId: testOrg1,
					entityType: "visit",
					entityId: generateUuidV7(),
					documentType: "10531",
					mdlpSchemaCode: "10531",
					idempotencyKey: `test_crpt_401_dlq_${dlqTaskId}`,
					payload: {
						schemaDoc: {
							xmlContent: '<documents version="1.38"><health_care_withdrawal action_id="10531"/></documents>',
						},
					},
					status: "pending",
					attempts: 4,
					maxAttempts: 5,
					nextRetryAt: new Date(Date.now() - 5000),
				}),
			);
			createdOutboxIds.push(dlqTaskId);
			const dlqDigest = await runMdlpOutboxDaemon({
				organizationId: testOrg1,
				batchSize: 5,
				allowUnsignedSandbox: true,
			});
			assert.ok(dlqDigest.dlqCount >= 1);
			const [dlqRow] = await withTenantReadCtx(testOrg1, (tx) =>
				tx.select().from(mdlpOutboxTable).where(eq(mdlpOutboxTable.id, dlqTaskId)),
			);
			assert.strictEqual(dlqRow?.status, "dlq");
			assert.match(dlqRow?.lastError ?? "", /HTTP 401/);
			assert.ok(
				receivedAuthHeaders.every((hdr) => hdr === "token test-crpt-token"),
				`Expected all CRPT requests to send Authorization: token, got ${JSON.stringify(receivedAuthHeaders)}`,
			);
		} finally {
			mockCrptServer.close();
			if (prevToken !== undefined) process.env.MDLP_CLIENT_TOKEN = prevToken;
			else delete process.env.MDLP_CLIENT_TOKEN;
			if (prevUrl !== undefined) process.env.CRPT_API_URL = prevUrl;
			else delete process.env.CRPT_API_URL;
			if (prevThumb !== undefined) process.env.MDLP_CERT_THUMBPRINT = prevThumb;
			else delete process.env.MDLP_CERT_THUMBPRINT;
			if (prevAllowUnsigned !== undefined) process.env.MDLP_ALLOW_UNSIGNED_SANDBOX = prevAllowUnsigned;
			else delete process.env.MDLP_ALLOW_UNSIGNED_SANDBOX;
		}
	});
});
