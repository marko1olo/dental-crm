import assert from "node:assert/strict";
import * as http from "node:http";
import { after, afterEach, describe, test } from "node:test";
import { LanMeshService, resetLanMeshServiceForTest } from "../../lanMeshService.js";
import {
	buildInternalAuthHeaders,
	buildSubnetCandidateIps,
	buildSyncMutationEnvelope,
	generateUuidV7,
	parseLanMeshRole,
	parseMeshHandshakeEnvelope,
	toSyncEntityKind,
} from "../lanMeshEnvelope.pure.js";

describe("lanMeshModules 6G: pure envelope/crypto & HTTP handshake/queue flush integration", () => {
	let activeServer: http.Server | null = null;
	let service: LanMeshService | null = null;

	afterEach(async () => {
		if (service) {
			service.stop();
			service = null;
		}
		resetLanMeshServiceForTest();
		if (activeServer) {
			await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
			activeServer = null;
		}
	});

	after(() => {
		resetLanMeshServiceForTest();
	});

	test("generateUuidV7 produces RFC 9562 v7 UUIDs and toSyncEntityKind normalizes aliases", () => {
		const id1 = generateUuidV7();
		const id2 = generateUuidV7();
		assert.match(
			id1,
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		assert.notEqual(id1, id2);

		assert.equal(toSyncEntityKind("tooth_status"), "odontogram_state");
		assert.equal(toSyncEntityKind("receipt"), "payment");
		assert.equal(toSyncEntityKind("diary"), "visit_diary");
		assert.equal(toSyncEntityKind("service"), "treatment_item");
		assert.equal(toSyncEntityKind("unknown_entity"), "patient");
	});

	test("parseLanMeshRole and parseMeshHandshakeEnvelope reject invalid/spoofed payloads without casts", () => {
		assert.equal(parseLanMeshRole("master"), "master");
		assert.equal(parseLanMeshRole(" doctor "), "doctor");
		assert.equal(parseLanMeshRole("superuser"), undefined);
		assert.equal(parseLanMeshRole(undefined), undefined);

		const validPayload = {
			handshake: {
				nodeId: "master-1",
				clinicId: "clinic-1",
				appVersion: "1.0.0",
				schemaVersion: 200,
				role: "master",
				ip: "192.168.1.10",
				port: 4100,
				peerList: [],
			},
		};
		const parsed = parseMeshHandshakeEnvelope(validPayload);
		assert.ok(parsed);
		assert.equal(parsed.nodeId, "master-1");

		assert.equal(parseMeshHandshakeEnvelope({ handshake: { nodeId: "only-id" } }), null);
		assert.equal(
			parseMeshHandshakeEnvelope({
				handshake: {
					...validPayload.handshake,
					unexpectedField: "injection",
				},
			}),
			null,
		);
		assert.equal(parseMeshHandshakeEnvelope(null), null);
	});

	test("buildSubnetCandidateIps, buildInternalAuthHeaders, and buildSyncMutationEnvelope build deterministic metadata", () => {
		const ips = buildSubnetCandidateIps("192.168.50.42");
		assert.equal(ips[0], "127.0.0.1");
		assert.equal(ips[1], "192.168.50.1");
		assert.equal(ips.includes("192.168.50.42"), false);
		assert.equal(ips.includes("192.168.50.254"), true);

		const headers = buildInternalAuthHeaders("clinic-a", "node-a", {
			"Content-Type": "application/json",
		});
		assert.equal(typeof headers["x-dente-clinic-token"], "string");
		assert.match(String(headers["Idempotency-Key"]), /^[0-9a-f-]{36}$/);

		const envelope = buildSyncMutationEnvelope("node-a", {
			id: "mut-1",
			entityKind: "odontogram",
			entityId: "patient-1",
			action: "upsert",
			payload: { tooth: 16, state: "filled" },
			timestamp: 1_700_000_000_000,
			attempts: 0,
			idempotencyKey: "idem-1",
			originNodeId: "node-a",
		});
		assert.equal(envelope.entityKind, "odontogram_state");
		assert.equal(envelope.action, "update");
		assert.equal(envelope.payloadHash.length > 10, true);
	});

	test("satellite performs HTTP handshake and flushes offline queue to Master HTTP server", async () => {
		let receivedAuthHeader = "";
		let receivedMutationsCount = 0;

		activeServer = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				if (req.url === "/api/network/lan-mesh/handshake") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							ok: true,
							handshake: {
								nodeId: "master-http-1",
								clinicId: "clinic-mesh-6g",
								appVersion: "2.4.0",
								schemaVersion: 200,
								role: "master",
								ip: "127.0.0.1",
								port: port,
								peerList: [],
							},
						}),
					);
					return;
				}
				if (req.url === "/api/network/lan-mesh/mutations") {
					receivedAuthHeader = String(req.headers["x-dente-clinic-token"] ?? "");
					const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
					if (body && typeof body === "object" && "mutations" in body && Array.isArray(body.mutations)) {
						receivedMutationsCount += body.mutations.length;
					}
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: true }));
					return;
				}
				res.writeHead(404);
				res.end();
			});
		});

		await new Promise<void>((resolve) => activeServer?.listen(0, "127.0.0.1", () => resolve()));
		const addr = activeServer.address();
		assert.ok(addr && typeof addr === "object");
		const port = addr.port;

		service = new LanMeshService({
			nodeId: "doc-sat-1",
			clinicId: "clinic-mesh-6g",
			role: "doctor",
			appVersion: "2.4.0",
			schemaVersion: 200,
			apiPort: 4190,
		});

		// Queue mutation while master is offline
		const queued = await service.submitMutation({
			entityKind: "appointment",
			entityId: "apt-6g-1",
			action: "create",
			payload: { status: "confirmed" },
		});
		assert.equal(queued.queuedOffline, true);
		assert.equal(service.getStatusBadge().queuedMutationsCount, 1);

		// Perform real HTTP handshake with mock master
		const handshakeOk = await service.performHandshakeWithPeer("127.0.0.1", port);
		assert.equal(handshakeOk, true);
		assert.equal(service.getTopology().getMasterNode()?.nodeId, "master-http-1");

		// Flush offline queue over real HTTP POST
		const flushed = await service.flushOfflineMutationQueue();
		assert.equal(flushed, 1);
		assert.equal(receivedMutationsCount, 1);
		assert.ok(receivedAuthHeader.length > 20);
		assert.equal(service.getStatusBadge().queuedMutationsCount, 0);
	});

	test("LanMeshService signs and verifies master lease heartbeats without predictable clinicId secret", () => {
		const prevMeshSecret = process.env.DENTE_MESH_SECRET;
		delete process.env.DENTE_MESH_SECRET;
		try {
			const master = new LanMeshService({
				nodeId: "master-lease-1",
				clinicId: "clinic-mesh-secret-test",
				role: "master",
				appVersion: "2.4.0",
				schemaVersion: 364,
				apiPort: 4191,
			});
			const lease = master.getTopology().createLeaseHeartbeat(1_767_000_000_000);
			assert.ok(lease.signature.length >= 32);

			const satellite = new LanMeshService({
				nodeId: "sat-lease-1",
				clinicId: "clinic-mesh-secret-test",
				role: "doctor",
				appVersion: "2.4.0",
				schemaVersion: 364,
				apiPort: 4192,
			});
			const verified = satellite.getTopology().processMasterLeaseHeartbeat(lease, undefined, 1_767_000_001_000);
			assert.equal(verified.accepted, true);
		} finally {
			if (prevMeshSecret === undefined) delete process.env.DENTE_MESH_SECRET;
			else process.env.DENTE_MESH_SECRET = prevMeshSecret;
		}
	});
});
