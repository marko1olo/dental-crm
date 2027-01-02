import { createHash, randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { Readable } from "node:stream";
import { after, afterEach, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
	createGeneratedApiClient,
	DenteApiClient,
	DenteApiError,
	unwrapEnvelope,
} from "../../../../packages/shared/src/apiClient/index.js";
import {
	CloudRelayServer,
	createCloudRelayServer,
	encodeBinaryFrame,
	FrameType,
	generateEd25519KeyPair,
} from "../../../cloud-relay/src/index.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { handleInboundBinaryFrame } from "../services/cloudRelay/dcr1FrameDispatcher.js";
import { processJsonTunnelRequest } from "../services/cloudRelay/jsonTunnelExecutor.js";
import { sanitizeTunnelHeaders } from "../services/cloudRelay/relaySecurity.js";
import type { InboundBinaryStream, RelayOutboundMessage } from "../services/cloudRelay/relayTypes.js";
import {
	findDuplicateRoutePairs,
	generateOpenApiArtifacts,
	validateOpenApi31Document,
} from "../../../../scripts/generate-openapi.mjs";
import { db } from "../db/client.js";
import { organizations, users } from "../db/schema.js";
import { idempotencyPlugin } from "../plugins/idempotencyPlugin.js";
import {
	parseInboundCommerceMlSyncXml,
	parseInboundCommerceMlSyncXmlStream,
	registerCommerceMlRoutes,
} from "../routes/commerceMl.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CloudRelayClient } from "../services/cloudRelayClient.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

function createDeterministicBinaryStream(totalBytes: number, chunkSize = 64 * 1024): {
	readonly stream: Readable;
	readonly expectedSha256: string;
} {
	const pattern = Buffer.allocUnsafe(chunkSize);
	for (let i = 0; i < chunkSize; i++) {
		pattern[i] = (i * 17 + 13) & 0xff;
	}
	const hasher = createHash("sha256");
	let countRemain = totalBytes;
	while (countRemain > 0) {
		const take = Math.min(chunkSize, countRemain);
		hasher.update(take === chunkSize ? pattern : pattern.subarray(0, take));
		countRemain -= take;
	}
	const expectedSha256 = hasher.digest("hex");

	let remaining = totalBytes;
	const stream = new Readable({
		read() {
			if (remaining <= 0) {
				this.push(null);
				return;
			}
			const take = Math.min(chunkSize, remaining);
			remaining -= take;
			this.push(take === chunkSize ? pattern : pattern.subarray(0, take));
		},
	});
	return { stream, expectedSha256 };
}

describe("Wave B8: Stateless Edge Cloud Relay (50 MiB), CommerceML SAX & OpenAPI 3.1 SDK", () => {
	const comOrgId = fixtureUuid("b8CmlRoute", 1);
	const comUserId = fixtureUuid("b8CmlRoute", 2);
	let relayServer: CloudRelayServer | null = null;
	let relayClient: CloudRelayClient | null = null;
	let localClinicApp: FastifyInstance | null = null;

	before(async () => {
		await purgeFixtureOrganizations([comOrgId]);
		await withFixtureTenant(comOrgId, async () => {
			await db
				.insert(organizations)
				.values({
					id: comOrgId,
					name: "ООО Сакс Тест",
					loginId: `org_sax_${Date.now()}`,
					inn: "7707083893",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: comUserId,
					organizationId: comOrgId,
					fullName: "Бухгалтер САКС",
					role: "admin",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([comOrgId]);
	});

	afterEach(async () => {
		if (relayClient) {
			relayClient.stop();
			relayClient = null;
		}
		if (relayServer) {
			await relayServer.stop();
			relayServer = null;
		}
		if (localClinicApp) {
			await localClinicApp.close();
			localClinicApp = null;
		}
	});

	it("streams 50 MiB through apps/cloud-relay + CloudRelayClient with Ed25519 signatures and < +15 MiB V8 heap delta", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const clinicId = "clinic-b8-50mb";
		const totalBytes = 50 * 1024 * 1024;
		const { expectedSha256 } = createDeterministicBinaryStream(totalBytes);

		localClinicApp = Fastify({ logger: false });
		localClinicApp.get("/api/portal/scans/volume-50mb.dcm", async (_req, reply) => {
			const { stream } = createDeterministicBinaryStream(totalBytes);
			return reply
				.code(200)
				.header("content-type", "application/octet-stream")
				.send(stream);
		});
		const localUrl = await localClinicApp.listen({ host: "127.0.0.1", port: 0 });

		relayServer = createCloudRelayServer({
			authToken: "b8-edge-secret",
			relayPrivateKeyPem: relayKeys.privateKeyPem,
			relayPublicKeyPem: relayKeys.publicKeyPem,
			clinicPublicKeys: { [clinicId]: clinicKeys.publicKeyPem },
			requireEd25519Signatures: true,
			requestTimeoutMs: 30_000,
			silentLogs: true,
		});
		const relayAddr = await relayServer.start();

		relayClient = new CloudRelayClient(
			{
				enabled: true,
				relayUrl: `ws://${relayAddr.host}:${relayAddr.port}/edge`,
				authToken: "b8-edge-secret",
				clinicId,
				localBaseUrl: localUrl,
				ed25519PrivateKeyPem: clinicKeys.privateKeyPem,
				relayPublicKeyPem: relayKeys.publicKeyPem,
				requireSignedBinaryFrames: true,
			},
			localClinicApp,
		);
		relayClient.start();

		// Wait until clinic edge registers on relay
		const deadline = Date.now() + 3000;
		while (
			(!relayClient.getStatus().isConnected || !relayServer.getRegistry().clinics.get(clinicId)) &&
			Date.now() < deadline
		) {
			await new Promise((r) => setTimeout(r, 20));
		}
		assert.equal(relayClient.getStatus().isConnected, true);
		assert.ok(relayServer.getRegistry().clinics.get(clinicId));

		const heapBefore = process.memoryUsage().heapUsed;
		const res = await fetch(
			`http://${relayAddr.host}:${relayAddr.port}/portal/${clinicId}/api/portal/scans/volume-50mb.dcm`,
			{ signal: AbortSignal.timeout(25_000) },
		);
		assert.equal(res.status, 200);
		assert.ok(res.body);

		const rxHash = createHash("sha256");
		let rxBytes = 0;
		let peakDeltaBytes = 0;
		const reader = res.body.getReader();
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			rxHash.update(value);
			rxBytes += value.byteLength;
			const delta = process.memoryUsage().heapUsed - heapBefore;
			if (delta > peakDeltaBytes) peakDeltaBytes = delta;
		}
		const peakDeltaMiB = peakDeltaBytes / (1024 * 1024);

		assert.equal(rxBytes, totalBytes);
		assert.equal(rxHash.digest("hex"), expectedSha256);
		assert.ok(
			peakDeltaMiB < 15,
			`Expected < +15 MiB V8 heap delta for 50 MiB end-to-end relay stream, got ${peakDeltaMiB.toFixed(2)} MiB`,
		);
	});

	it("CloudRelayClient rejects forged Ed25519 binary frames with 401 InvalidFrameSignature", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const relayKeys = generateEd25519KeyPair();
		const forgedKeys = generateEd25519KeyPair();

		const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
		const addr = wss.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		try {
			const serverResponsePromise = new Promise<Buffer>((resolve, reject) => {
				wss.once("connection", (ws) => {
					ws.on("message", (data, isBinary) => {
						if (!isBinary) return;
						const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
						resolve(buf);
					});
					const forgedFrame = encodeBinaryFrame({
						frameType: FrameType.REQ_HEAD,
						streamId: "forged-req-1",
						seq: 0,
						payload: Buffer.from(
							JSON.stringify({
								id: "forged-req-1",
								clinicId: "clinic-sec",
								method: "GET",
								url: "/health",
								headers: {},
								hasBody: false,
							}),
							"utf8",
						),
						privateKey: forgedKeys.privateKeyPem,
					});
					ws.send(forgedFrame, { binary: true });
				});
				wss.once("error", reject);
			});

			relayClient = new CloudRelayClient({
				enabled: true,
				relayUrl: `ws://127.0.0.1:${port}/edge`,
				authToken: "sec-token",
				clinicId: "clinic-sec",
				ed25519PrivateKeyPem: clinicKeys.privateKeyPem,
				relayPublicKeyPem: relayKeys.publicKeyPem,
				requireSignedBinaryFrames: true,
			});
			relayClient.start();

			const replyFrameBuf = await serverResponsePromise;
			assert.equal(replyFrameBuf.subarray(0, 4).toString("ascii"), "DCR1");
			assert.ok(relayClient.getStatus().lastError?.includes("Invalid Ed25519 frame signature"));
		} finally {
			relayClient?.stop();
			relayClient = null;
			await new Promise<void>((resolve) => wss.close(() => resolve()));
		}
	});

	it("CommerceML SAX parser handles CDATA, XML comments, nested IDs, large catalogs, and blocks XXE", async () => {
		const orgId = fixtureUuid("b8SaxUnit", 1);
		const docId = randomUUID();
		const payId = randomUUID();
		const itemId = randomUUID();

		const trickyXml = `<?xml version="1.0" encoding="UTF-8"?>
<КоммерческаяИнформация ВерсияСхемы="2.09">
  <!-- <Документ><Ид>fake-in-comment</Ид><Номер>999</Номер></Документ> -->
  <ИдПакета><![CDATA[pkg-sax-cdata-001]]></ИдПакета>
  <Документ>
    <Ид>${docId}</Ид>
    <Номер><![CDATA[РН-001 & "Тест" <1С>]]></Номер>
    <Дата>2026-12-01</Дата>
    <Контрагент>
      <Ид>nested-counterparty-must-not-override-doc-id</Ид>
      <Наименование>ООО &quot;Стома &amp; Партнёры&quot;</Наименование>
    </Контрагент>
    <ЗначенияРеквизитов>
      <ЗначениеРеквизита>
        <Наименование>Проведен</Наименование>
        <Значение>false</Значение>
      </ЗначениеРеквизита>
    </ЗначенияРеквизитов>
  </Документ>
  <Предложение>
    <Ид>${itemId}</Ид>
    <Артикул>COMP-FILTEK-3M</Артикул>
    <Количество>12</Количество>
    <Цены>
      <Цена>
        <ЦенаЗаЕдиницу>4250,50</ЦенаЗаЕдиницу>
      </Цена>
    </Цены>
  </Предложение>
  <Оплата>
    <Ид>${payId}</Ид>
    <НомерЧека>ФД-7788</НомерЧека>
    <Статус>reconciled</Статус>
  </Оплата>
</КоммерческаяИнформация>`;

		const parsed = parseInboundCommerceMlSyncXml(trickyXml, orgId);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;

		assert.equal(parsed.payload.syncTransactionId, "pkg-sax-cdata-001");
		assert.equal(parsed.payload.postedDocumentConfirmations.length, 1);
		assert.equal(parsed.payload.postedDocumentConfirmations[0]?.documentId, docId);
		assert.equal(parsed.payload.postedDocumentConfirmations[0]?.documentNumber, 'РН-001 & "Тест" <1С>');
		assert.equal(parsed.payload.postedDocumentConfirmations[0]?.isPosted, false);

		assert.equal(parsed.payload.inventoryStockUpdates.length, 1);
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.itemId, itemId);
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.sku, "COMP-FILTEK-3M");
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.updatedQty, 12);
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.unitCostKopecks, 425050);

		assert.equal(parsed.payload.reconciledPayments.length, 1);
		assert.equal(parsed.payload.reconciledPayments[0]?.paymentId, payId);
		assert.equal(parsed.payload.reconciledPayments[0]?.fiscalReceiptNumber, "ФД-7788");

		// XXE / DOCTYPE entity expansion must be rejected immediately
		const xxeXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<КоммерческаяИнформация><Документ><Ид>d1</Ид><Номер>&xxe;</Номер></Документ></КоммерческаяИнформация>`;
		const xxeRes = parseInboundCommerceMlSyncXml(xxeXml, orgId);
		assert.equal(xxeRes.ok, false);
		if (!xxeRes.ok) {
			assert.match(xxeRes.message, /XXE|DOCTYPE|ENTITY/i);
		}

		// Streaming 2500 catalog offers in 16 KiB chunks
		const offerChunks: string[] = ['<?xml version="1.0" encoding="UTF-8"?><КоммерческаяИнформация>'];
		for (let i = 0; i < 2500; i++) {
			offerChunks.push(
				`<Предложение><Артикул>SKU-${i}</Артикул><Количество>${i + 1}</Количество><ЦенаЗаЕдиницу>150.25</ЦенаЗаЕдиницу></Предложение>`,
			);
		}
		offerChunks.push("</КоммерческаяИнформация>");
		const bigStream = Readable.from(offerChunks.map((s) => Buffer.from(s, "utf8")));
		const bigResult = await parseInboundCommerceMlSyncXmlStream(bigStream, orgId);
		assert.equal(bigResult.ok, true);
		if (bigResult.ok) {
			assert.equal(bigResult.payload.inventoryStockUpdates.length, 2500);
			assert.equal(bigResult.payload.inventoryStockUpdates[2499]?.sku, "SKU-2499");
			assert.equal(bigResult.payload.inventoryStockUpdates[2499]?.unitCostKopecks, 15025);
		}
	});

	it("POST /api/v1/integrations/1c/commerceml/sync rejects XXE and accepts CDATA XML via Fastify inject()", async () => {
		const app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await app.register(registerCommerceMlRoutes);
		await app.ready();

		const token = signToken({ organizationId: comOrgId, userId: comUserId, role: "admin" }, authTokenSecret());
		const headers = {
			"x-dente-staff-token": token,
			"content-type": "application/xml",
		};

		const xxeRes = await app.inject({
			method: "POST",
			url: "/api/v1/integrations/1c/commerceml/sync",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload:
				'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "1">]><КоммерческаяИнформация><Документ><Ид>1</Ид><Номер>&e;</Номер></Документ></КоммерческаяИнформация>',
		});
		assert.equal(xxeRes.statusCode, 400);
		assert.equal(xxeRes.json().error, "InvalidXmlPayload");

		const okRes = await app.inject({
			method: "POST",
			url: "/api/v1/integrations/1c/commerceml/sync",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload:
				'<?xml version="1.0" encoding="UTF-8"?><КоммерческаяИнформация><!-- ignored comment --><Документ><Ид>doc-sax-1</Ид><Номер><![CDATA[1C-№500]]></Номер></Документ></КоммерческаяИнформация>',
		});
		assert.equal(okRes.statusCode, 200);
		assert.equal(okRes.json().success, true);
		assert.equal(okRes.json().processedDocumentsCount, 1);

		await app.close();
	});

	it("OpenAPI 3.1.0 generator produces valid spec with 0 warnings, detects /api/v1 duplicates, and Typed SDK enforces auth order + Idempotency-Key", async () => {
		const artifacts = await generateOpenApiArtifacts();
		assert.equal(artifacts.openapiDoc.openapi, "3.1.0");
		assert.deepEqual(artifacts.validationWarnings, []);
		assert.equal(validateOpenApi31Document(artifacts.openapiDoc).length, 0);
		assert.ok(
			artifacts.stats.totalOperations >= 1200,
			`Expected >= 1200 routeFactories operations, got ${artifacts.stats.totalOperations}`,
		);
		assert.ok(
			artifacts.duplicateReport.length <= 3,
			`Expected <= 3 web-legacy duplicate pairs after B8 cleanup, got ${artifacts.duplicateReport.length}`,
		);

		const sampleDup = findDuplicateRoutePairs([
			{
				method: "GET",
				openApiPath: "/api/v1/inventory/items",
				file: "test.ts",
				line: 1,
			},
			{
				method: "GET",
				openApiPath: "/api/inventory/items",
				file: "test.ts",
				line: 2,
			},
		]);
		assert.equal(sampleDup.length, 1);
		assert.equal(sampleDup[0]?.canonicalPath, "/api/inventory/items");

		// Typed SDK client behavioral checks (token priority, UUIDv7 Idempotency-Key, unwrapEnvelope, error throwing)
		const recordedRequests: Array<{ url: string; headers: Headers; method: string }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			recordedRequests.push({ url, headers, method: init?.method ?? "GET" });

			if (url.endsWith("/api/forbidden")) {
				return new Response(JSON.stringify({ error: "PermissionDenied", message: "Доступ запрещён" }), {
					status: 403,
					headers: { "content-type": "application/json" },
				});
			}

			return new Response(JSON.stringify({ ok: true, data: { patientId: "p-123", count: 2 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};

		const sdk = createGeneratedApiClient(
			new DenteApiClient({
				baseUrl: "http://127.0.0.1:4100",
				getStaffToken: () => "staff-jwt-primary",
				getClinicToken: () => "clinic-token-fallback",
				fetchFn: mockFetch,
			}),
		);

		const resultSchema = z.object({ patientId: z.string(), count: z.number() });
		const okData = await sdk.post("/api/patients", {
			body: { fullName: "Тестов Тест" },
			validate: resultSchema,
		});
		assert.deepEqual(okData, { patientId: "p-123", count: 2 });
		assert.equal(recordedRequests[0]?.headers.get("authorization"), "Bearer staff-jwt-primary");
		const idemKey = recordedRequests[0]?.headers.get("idempotency-key") ?? "";
		assert.match(idemKey, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

		assert.deepEqual(unwrapEnvelope({ data: { ok: 1 } }), { ok: 1 });

		await assert.rejects(
			() => sdk.get("/api/forbidden"),
			(err: unknown) => err instanceof DenteApiError && err.status === 403 && err.code === "PermissionDenied",
		);
	});

	it("F-07: strips forwarded headers, validates DCR1 REQ_END SHA-256/totalBytes, and updates forbidden route message", async () => {
		const sanitized = sanitizeTunnelHeaders({
			"x-forwarded-host": "evil.example",
			"x-forwarded-proto": "http",
			forwarded: "for=1.2.3.4;proto=http",
			"x-forwarded-for": "1.2.3.4",
			"x-real-ip": "1.2.3.4",
			"content-type": "application/json",
		});
		assert.equal("x-forwarded-host" in sanitized, false);
		assert.equal("x-forwarded-proto" in sanitized, false);
		assert.equal("forwarded" in sanitized, false);
		assert.equal("x-forwarded-for" in sanitized, false);
		assert.equal("x-real-ip" in sanitized, false);
		assert.equal(sanitized["content-type"], "application/json");

		const legacyMessages: RelayOutboundMessage[] = [];
		await processJsonTunnelRequest(
			{
				config: { enabled: true, relayUrl: "ws://127.0.0.1:4050", authToken: "t", clinicId: "c1" },
				app: undefined,
				sendMessage: (msg) => legacyMessages.push(msg),
			},
			{
				type: "HTTP_REQUEST",
				id: "r-forbid-1",
				clinicId: "c1",
				method: "GET",
				url: "/api/patients",
				headers: {},
			},
		);
		assert.equal(legacyMessages.length, 1);
		const firstMsg = legacyMessages[0];
		assert.ok(firstMsg && firstMsg.type === "HTTP_RESPONSE");
		assert.equal(firstMsg.statusCode, 403);
		assert.equal(String(firstMsg.body).includes("только к порталу зуботехнической лаборатории"), false);

		// DCR1 REQ_END integrity mismatch rejects stream with 400 StreamIntegrityMismatch over a real loopback WebSocket
		const sentFrames: Buffer[] = [];
		const captureWss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		await new Promise<void>((resolve) => captureWss.once("listening", () => resolve()));
		const captureAddr = captureWss.address();
		const capturePort = typeof captureAddr === "object" && captureAddr ? captureAddr.port : 0;
		const serverAcceptedPromise = new Promise<WebSocket>((resolve) => {
			captureWss.once("connection", (ws) => {
				ws.on("message", (data, isBinary) => {
					if (!isBinary) return;
					sentFrames.push(Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(data as ArrayBuffer));
				});
				resolve(ws);
			});
		});
		const clientWs = new WebSocket(`ws://127.0.0.1:${capturePort}`);
		await new Promise<void>((resolve, reject) => {
			clientWs.once("open", () => resolve());
			clientWs.once("error", reject);
		});
		await serverAcceptedPromise;
		const inboundStreams = new BoundedTtlMap<string, InboundBinaryStream>({
			maxEntries: 16,
			ttlMs: 30_000,
		});
		const relayCtx = {
			getWs: () => clientWs,
			config: { enabled: true, relayUrl: `ws://127.0.0.1:${capturePort}`, authToken: "t", clinicId: "c1" },
			app: Fastify({ logger: false }),
			privateKey: undefined,
			relayPublicKey: undefined,
			inboundStreams,
			setLastError: () => {},
			log: () => ({ debug: () => {}, warn: () => {} }),
		};
		relayCtx.app.post("/api/public/booking/create", async (req) => ({ ok: true, body: req.body }));
		await relayCtx.app.listen({ host: "127.0.0.1", port: 0 });
		try {
			const payloadBuf = Buffer.from(JSON.stringify({ hello: "dente" }), "utf8");
			const badHead = encodeBinaryFrame({
				frameType: FrameType.REQ_HEAD,
				streamId: "req-bad-sha",
				seq: 0,
				payload: Buffer.from(
					JSON.stringify({
						id: "req-bad-sha",
						clinicId: "c1",
						method: "POST",
						url: "/api/public/booking/create",
						headers: { "content-type": "application/json" },
						hasBody: true,
					}),
					"utf8",
				),
			});
			const badChunk = encodeBinaryFrame({
				frameType: FrameType.REQ_CHUNK,
				streamId: "req-bad-sha",
				seq: 1,
				payload: payloadBuf,
			});
			const badEnd = encodeBinaryFrame({
				frameType: FrameType.REQ_END,
				streamId: "req-bad-sha",
				seq: 2,
				payload: Buffer.from(
					JSON.stringify({ totalBytes: payloadBuf.byteLength, sha256: "0".repeat(64) }),
					"utf8",
				),
			});
			await handleInboundBinaryFrame(relayCtx, badHead);
			await handleInboundBinaryFrame(relayCtx, badChunk);
			await handleInboundBinaryFrame(relayCtx, badEnd);
			await new Promise<void>((resolve) => setTimeout(resolve, 60));
			assert.equal(inboundStreams.get("req-bad-sha"), undefined);
			assert.equal(
				sentFrames.some((buf) => buf.toString("utf8").includes("StreamIntegrityMismatch")),
				true,
			);

			// Valid REQ_END matching totalBytes + SHA-256 succeeds
			const goodFramesStart = sentFrames.length;
			const goodHead = encodeBinaryFrame({
				frameType: FrameType.REQ_HEAD,
				streamId: "req-good-sha",
				seq: 0,
				payload: Buffer.from(
					JSON.stringify({
						id: "req-good-sha",
						clinicId: "c1",
						method: "POST",
						url: "/api/public/booking/create",
						headers: { "content-type": "application/json" },
						hasBody: true,
					}),
					"utf8",
				),
			});
			const goodChunk = encodeBinaryFrame({
				frameType: FrameType.REQ_CHUNK,
				streamId: "req-good-sha",
				seq: 1,
				payload: payloadBuf,
			});
			const goodEnd = encodeBinaryFrame({
				frameType: FrameType.REQ_END,
				streamId: "req-good-sha",
				seq: 2,
				payload: Buffer.from(
					JSON.stringify({
						totalBytes: payloadBuf.byteLength,
						sha256: createHash("sha256").update(payloadBuf).digest("hex"),
					}),
					"utf8",
				),
			});
			await handleInboundBinaryFrame(relayCtx, goodHead);
			await handleInboundBinaryFrame(relayCtx, goodChunk);
			await handleInboundBinaryFrame(relayCtx, goodEnd);
			await new Promise<void>((resolve) => setTimeout(resolve, 100));
			const goodOutput = sentFrames.slice(goodFramesStart).map((b) => b.toString("utf8")).join("");
			assert.equal(goodOutput.includes("StreamIntegrityMismatch"), false);
			assert.equal(goodOutput.includes('"statusCode":200'), true);
		} finally {
			clientWs.close();
			await new Promise<void>((resolve) => captureWss.close(() => resolve()));
			await relayCtx.app.close();
		}
	});
});
