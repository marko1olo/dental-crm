import { sign } from "node:crypto";
import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";
import {
	CloudRelayServer,
	createCloudRelayServer,
	generateEd25519KeyPair,
} from "../src/index.js";

const TENANT_ID = "123e4567-e89b-42d3-a456-426614174000";
const SLUG = "b5-fail-closed-clinic";

interface SignedReservation {
	readonly rawBody: string;
	readonly signature: string;
	readonly timestamp: string;
}

function signReservationBody(
	rawBody: string,
	privateKeyPem: string,
): SignedReservation {
	const timestamp = String(Date.now());
	const canonical = Buffer.from(
		`DENTE_CP_RESERVE_SLUG:${timestamp}:${rawBody}`,
		"utf8",
	);
	const signature = sign(null, canonical, privateKeyPem).toString("base64url");
	return { rawBody, signature, timestamp };
}

describe("B5 S5-P1 — control-plane slug reservation is fail-closed on missing config key", () => {
	let server: CloudRelayServer | null = null;

	afterEach(async () => {
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("rejects a body-supplied key with 403 when no config key is set (fail-closed)", async () => {
		const attackerKeys = generateEd25519KeyPair();
		server = createCloudRelayServer({
			// S09-2: explicit RAM opt-in — these tests exercise relay logic, not PG wiring.
			controlPlaneAllowInMemory: true,
			// Intentionally no clinicPublicKeys for TENANT_ID: attack scenario.
			silentLogs: true,
		});
		const addr = await server.start();

		const body = JSON.stringify({
			tenantId: TENANT_ID,
			clinicSlug: SLUG,
			tunnelPublicKeyEd25519: attackerKeys.publicKeyPem,
		});
		const signed = signReservationBody(body, attackerKeys.privateKeyPem);

		const res = await fetch(
			`http://${addr.host}:${addr.port}/api/control-plane/tenants/reserve-slug`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-dente-node-signature": signed.signature,
					"x-dente-node-timestamp": signed.timestamp,
				},
				body: signed.rawBody,
				signal: AbortSignal.timeout(5000),
			},
		);
		assert.ok(
			res.status === 401 || res.status === 403,
			`Expected 401/403 with no config key, got ${res.status}`,
		);
		const payload: unknown = await res.json();
		assert.ok(
			typeof payload === "object" && payload !== null && "error" in payload,
			"Expected a JSON error payload",
		);
	});

	it("accepts a valid config-key signature with 201 (regression)", async () => {
		const clinicKeys = generateEd25519KeyPair();
		server = createCloudRelayServer({
			// S09-2: explicit RAM opt-in — these tests exercise relay logic, not PG wiring.
			controlPlaneAllowInMemory: true,
			clinicPublicKeys: { [TENANT_ID]: clinicKeys.publicKeyPem },
			silentLogs: true,
		});
		const addr = await server.start();

		const body = JSON.stringify({
			tenantId: TENANT_ID,
			clinicSlug: SLUG,
		});
		const signed = signReservationBody(body, clinicKeys.privateKeyPem);

		const res = await fetch(
			`http://${addr.host}:${addr.port}/api/control-plane/tenants/reserve-slug`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-dente-node-signature": signed.signature,
					"x-dente-node-timestamp": signed.timestamp,
				},
				body: signed.rawBody,
				signal: AbortSignal.timeout(5000),
			},
		);
		assert.equal(res.status, 201);
	});
});
