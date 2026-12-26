/**
 * СТОРОЖ ТЕЛА /api/imaging/ai-analysis.
 *
 * Раньше: bare cast `request.body as { imageBase64?: string }` — null/non-object
 * не проверялись как у соседних imaging-маршрутов через parseImagingPayload.
 * Missing imageBase64 message сохранён: 400 { error: "Missing imageBase64" }.
 *
 * Auth-first: requireClinicalReadAccess до parse. В NODE_ENV=test + unguarded
 * reads без секрета → пропуск в body-gate (как speech access proofs).
 * Не ходим в AI: только ветки 400 до analyzeVisiographImage.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import { registerImagingRoutes } from "../../routes/imaging.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const VISIOGRAPH_NS = "visiographBodyTest";
const VISIOGRAPH_TEST_ORG_ID = fixtureUuid(VISIOGRAPH_NS, 1);
const VISIOGRAPH_TEST_USER_ID = fixtureUuid(VISIOGRAPH_NS, 2);

describe("Imaging AI Analysis — body guard (null → 400, не 500)", () => {
	let app: FastifyInstance;
	let staffToken = "";
	let clinicToken = "";

	before(async () => {
		await purgeFixtureOrganizations([VISIOGRAPH_TEST_ORG_ID]);
		await withTenantWriteCtx(VISIOGRAPH_TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: VISIOGRAPH_TEST_ORG_ID,
					name: "Visiograph Body Guard Test Clinic",
				})
				.onConflictDoNothing({ target: organizations.id });
			await tx
				.insert(users)
				.values({
					id: VISIOGRAPH_TEST_USER_ID,
					organizationId: VISIOGRAPH_TEST_ORG_ID,
					fullName: "Тестовый Врач Визиографа",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing({ target: users.id });
			const issued = await issueStaffSession({
				organizationId: VISIOGRAPH_TEST_ORG_ID,
				user: {
					id: VISIOGRAPH_TEST_USER_ID,
					fullName: "Тестовый Врач Визиографа",
					role: "doctor",
				},
				tx,
			});
			staffToken = issued.staffToken;
		});
		clinicToken = signToken(
			{ organizationId: VISIOGRAPH_TEST_ORG_ID },
			authTokenSecret(),
			3600,
		);

		app = createTenantTestApp();
		await registerImagingRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([VISIOGRAPH_TEST_ORG_ID]);
	});

	async function postVisiograph(
		opts: { body?: unknown; rawPayload?: string | Buffer | null } = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
		};
		const injectOpts: {
			method: "POST";
			url: string;
			headers: Record<string, string>;
			// biome-ignore lint/suspicious/noExplicitAny: automated suppression
			payload?: any;
		} = {
			method: "POST",
			url: "/api/imaging/ai-analysis",
			headers,
		};
		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (opts.body !== undefined) {
			injectOpts.payload = opts.body;
		}
		const response = await app.inject(injectOpts);
		let json: Record<string, unknown> = {};
		try {
			json = JSON.parse(response.body) as Record<string, unknown>;
		} catch {
			json = {};
		}
		return { statusCode: response.statusCode, json, body: response.body };
	}

	test("JSON null body → 400 Missing imageBase64, не 500", async () => {
		const refused = await postVisiograph({ rawPayload: "null" });
		assert.equal(
			refused.statusCode,
			400,
			`null body дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "Missing imageBase64");
	});

	test("пустое {} → 400 Missing imageBase64, не 500", async () => {
		const refused = await postVisiograph({ body: {} });
		assert.equal(
			refused.statusCode,
			400,
			`пустой body дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "Missing imageBase64");
	});

	test("imageBase64 пустая строка → 400 Missing imageBase64", async () => {
		const refused = await postVisiograph({ body: { imageBase64: "" } });
		assert.equal(
			refused.statusCode,
			400,
			`пустая imageBase64 дала HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.equal(refused.json.error, "Missing imageBase64");
	});

	test("imageBase64 пробелы → 400 Missing imageBase64", async () => {
		const refused = await postVisiograph({ body: { imageBase64: "   " } });
		assert.equal(
			refused.statusCode,
			400,
			`пробелы imageBase64 дали HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.equal(refused.json.error, "Missing imageBase64");
	});

	test("JSON array body → 400 Missing imageBase64, не 500", async () => {
		const refused = await postVisiograph({ rawPayload: "[]" });
		assert.equal(
			refused.statusCode,
			400,
			`array body дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "Missing imageBase64");
	});
});
