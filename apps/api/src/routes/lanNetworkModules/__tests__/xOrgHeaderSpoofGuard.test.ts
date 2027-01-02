import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import Fastify from "fastify";
import { authTokenSecret } from "../../../security/authSecret.js";
import { buildInternalAuthHeaders } from "../../../services/lanMeshModules/lanMeshEnvelope.pure.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import { registerFiscalReceiptRoutes } from "../../fiscal/receiptRoutes/index.js";
import { registerLanMeshDiscoveryAndAutoJoinRoutes } from "../lanMeshDiscoveryAndAutoJoinRoutes.js";
import { registerLanMeshSyncRoutes } from "../lanMeshSyncRoutes.js";
import {
	clearAutoJoinRateLimitsForTest,
	clearPairingNoncesForTest,
} from "../lanPairingStoreAndRoutes.js";

const ORG_A = "01950000-0000-7000-8000-0000000000a1";
const ORG_B = "01950000-0000-7000-8000-0000000000b2";

interface RouteSchemaHeaders {
	readonly properties?: Readonly<Record<string, unknown>> | undefined;
}

describe("x-organization-id schema purge and BOLA spoof rejection", () => {
	afterEach(() => {
		clearAutoJoinRateLimitsForTest();
		clearPairingNoncesForTest();
	});

	it("omits legacy x-organization-id/organizationid from route schemas and rejects cross-tenant spoofing", async () => {
		const capturedSchemas = new Map<string, RouteSchemaHeaders>();
		const app = Fastify({ logger: false });
		app.addHook("onRoute", (routeOptions) => {
			const rawHeaders: unknown = routeOptions.schema?.headers;
			if (rawHeaders && typeof rawHeaders === "object") {
				const props: unknown = Reflect.get(rawHeaders, "properties");
				if (props && typeof props === "object") {
					const mapped: Record<string, unknown> = {};
					for (const [k, v] of Object.entries(props)) {
						mapped[k] = v;
					}
					capturedSchemas.set(`${String(routeOptions.method)} ${routeOptions.url}`, {
						properties: mapped,
					});
				}
			}
		});

		try {
			registerLanMeshDiscoveryAndAutoJoinRoutes(app);
			registerLanMeshSyncRoutes(app);
			await registerFiscalReceiptRoutes(app);
			await app.ready();

			for (const key of [
				"POST /api/network/mesh/auto-join/verify",
				"POST /api/network/lan-mesh/handshake",
				"POST /api/fiscal/receipts",
				"POST /api/fiscal/validate",
				"POST /api/fiscal/refund",
				"POST /api/fiscal/devices/test-connection",
			]) {
				const schema = capturedSchemas.get(key);
				assert.ok(schema, `Expected header schema registered for ${key}`);
				const props = schema.properties ?? {};
				assert.equal("x-organization-id" in props, false, `${key} must not expose x-organization-id`);
				assert.equal("organizationid" in props, false, `${key} must not expose organizationid`);
			}

			const clinicTokenOrgA = signToken(
				{ organizationId: ORG_A, role: "clinic" },
				authTokenSecret(),
				3600,
			);
			const clinicTokenOrgB = signToken(
				{ organizationId: ORG_B, role: "clinic" },
				authTokenSecret(),
				3600,
			);
			const staffTokenOrgA = signToken(
				{
					userId: "01950000-0000-7000-8000-0000000000f1",
					organizationId: ORG_A,
					role: "admin",
					fullName: "Тест Администратор",
					sessionId: "01950000-0000-7000-8000-0000000000e1",
				},
				authTokenSecret(),
				3600,
			);

			// 1a. Authenticated orgA sending x-organization-id=orgB and payload clinicId=orgB on lan-mesh/handshake
			// MUST ignore x-organization-id (never switch tenant to orgB) and reject foreign clinicId
			const handshakeSpoof = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/handshake",
				headers: buildInternalAuthHeaders(ORG_A, "node-spoof-a", {
					"idempotency-key": "01950000-0000-7000-8000-000000000101",
					"x-organization-id": ORG_B,
				}),
				payload: {
					nodeId: "node-spoof",
					clinicId: ORG_B,
					role: "doctor",
					ip: "127.0.0.1",
					port: 4443,
					peerList: [],
					appVersion: "1.0.0",
					schemaVersion: "1",
				},
			});
			assert.equal(handshakeSpoof.statusCode, 200);
			const handshakeJson: unknown = handshakeSpoof.json();
			assert.equal(
				handshakeJson && typeof handshakeJson === "object"
					? Reflect.get(handshakeJson, "ok")
					: undefined,
				false,
				"Handshake from foreign clinicId must NOT be accepted even with spoofed x-organization-id=ORG_B",
			);
			const compat: unknown =
				handshakeJson && typeof handshakeJson === "object"
					? Reflect.get(handshakeJson, "compatibility")
					: undefined;
			const badge: unknown =
				compat && typeof compat === "object" ? Reflect.get(compat, "warningBadge") : undefined;
			assert.equal(
				badge && typeof badge === "object" ? Reflect.get(badge, "code") : undefined,
				"CLINIC_MISMATCH",
			);
			const localResp: unknown =
				handshakeJson && typeof handshakeJson === "object"
					? Reflect.get(handshakeJson, "handshake")
					: undefined;
			assert.equal(
				localResp && typeof localResp === "object"
					? Reflect.get(localResp, "clinicId")
					: undefined,
				ORG_A,
				"Handshake MUST stay pinned to signed token ORG_A, ignoring spoofed x-organization-id=ORG_B",
			);

			// 1b. Cross-tenant clinic token + staff token mismatch -> 403 CrossTenantTokenMismatch
			const mixedTokenSpoof = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/handshake",
				headers: {
					"x-dente-clinic-token": clinicTokenOrgB,
					"x-dente-staff-token": staffTokenOrgA,
					"idempotency-key": "01950000-0000-7000-8000-000000000105",
				},
				payload: {
					nodeId: "node-spoof",
					clinicId: ORG_B,
					role: "doctor",
					ip: "127.0.0.1",
					port: 4443,
					peerList: [],
					appVersion: "1.0.0",
					schemaVersion: "1",
				},
			});
			assert.equal(mixedTokenSpoof.statusCode, 403);

			// 2. Authenticated orgA attempting to spoof orgB via x-organization-id + body on auto-join/verify
			const autoJoinSpoof = await app.inject({
				method: "POST",
				url: "/api/network/mesh/auto-join/verify",
				headers: {
					authorization: `Bearer ${clinicTokenOrgA}`,
					"idempotency-key": "01950000-0000-7000-8000-000000000102",
					"x-organization-id": ORG_B,
					organizationid: ORG_B,
				},
				payload: {
					pin: "123456",
					organizationId: ORG_B,
				},
			});
			assert.equal(autoJoinSpoof.statusCode, 403);

			// 3. Unauthenticated request carrying only spoofed x-organization-id (no body orgId, no active pairing)
			const unauthHeaderOnly = await app.inject({
				method: "POST",
				url: "/api/network/mesh/auto-join/verify",
				headers: {
					"idempotency-key": "01950000-0000-7000-8000-000000000103",
					"x-organization-id": ORG_B,
					organizationid: ORG_B,
				},
				payload: {
					pin: "654321",
				},
			});
			assert.ok(
				unauthHeaderOnly.statusCode === 400 || unauthHeaderOnly.statusCode === 403,
				`Expected 400/403 without verified orgId, got ${unauthHeaderOnly.statusCode}`,
			);
			assert.equal(unauthHeaderOnly.body.includes(ORG_B), false);

			// 4. Authenticated staff orgA with mismatched clinic token orgB on fiscal/validate -> 403
			const fiscalSpoof = await app.inject({
				method: "POST",
				url: "/api/fiscal/validate",
				headers: {
					"x-dente-clinic-token": clinicTokenOrgB,
					"x-dente-staff-token": staffTokenOrgA,
				},
				payload: {},
			});
			assert.equal(fiscalSpoof.statusCode, 403);

			// 5. Authenticated staff orgA with mismatched clinic token orgB on fiscal/receipts -> 403
			const fiscalReceiptSpoof = await app.inject({
				method: "POST",
				url: "/api/fiscal/receipts",
				headers: {
					"x-dente-clinic-token": clinicTokenOrgB,
					"x-dente-staff-token": staffTokenOrgA,
					"idempotency-key": "01950000-0000-7000-8000-000000000104",
				},
				payload: {},
			});
			assert.equal(fiscalReceiptSpoof.statusCode, 403);
			assert.equal(fiscalReceiptSpoof.body.includes(ORG_B), false);
		} finally {
			await app.close();
		}
	});
});
