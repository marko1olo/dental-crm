import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinicWorkflows, organizations, users } from "../../db/schema.js";
import { registerClinicWorkflowsRoutes } from "../../routes/clinicWorkflows.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE_NS = "clinicWorkflows";
const ORG_A = fixtureUuid(FIXTURE_NS, 1);
const ORG_B = fixtureUuid(FIXTURE_NS, 2);
const OWNER_A_ID = fixtureUuid(FIXTURE_NS, 11);
const OWNER_B_ID = fixtureUuid(FIXTURE_NS, 12);
const WORKFLOW_ID_A = fixtureUuid(FIXTURE_NS, 21);
const TEST_SECRET = "w".repeat(48);

describe("Clinic Workflows API Routes (PG18 FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicTokenA: string;
	let clinicTokenB: string;
	let staffTokenA: string;
	let staffTokenB: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Сценариев А",
			});
			await tx.insert(users).values({
				id: OWNER_A_ID,
				organizationId: ORG_A,
				fullName: "Владелец Сценариев А",
				role: "owner",
				isActive: true,
				email: "owner-a.workflows-b225@clinic.local",
			});
			await tx.insert(clinicWorkflows).values({
				id: WORKFLOW_ID_A,
				organizationId: ORG_A,
				name: "Приветственное сообщение",
				trigger: "patient_registered",
				definition: { step: 1, action: "send_sms" },
				active: true,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Сценариев Б",
			});
			await tx.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B,
				fullName: "Владелец Сценариев Б",
				role: "owner",
				isActive: true,
				email: "owner-b.workflows-b225@clinic.local",
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B }, TEST_SECRET, 3600);
		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A_ID,
					fullName: "Владелец Сценариев А",
					role: "owner",
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: OWNER_B_ID,
					fullName: "Владелец Сценариев Б",
					role: "owner",
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerClinicWorkflowsRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A);
		invalidateStaffSessionCache(OWNER_B_ID, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("GET /api/clinic/workflows requires auth / rejects unauth spoofed headers with 401", async () => {
		const bareRes = await app.inject({
			method: "GET",
			url: "/api/clinic/workflows",
		});
		assert.equal(bareRes.statusCode, 401, bareRes.body);

		const spoofRes = await app.inject({
			method: "GET",
			url: "/api/clinic/workflows",
			headers: {
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
			},
		});
		assert.equal(spoofRes.statusCode, 401, spoofRes.body);
	});

	test("POST /api/clinic/workflows rejects spoofed x-organization-id (401) and bare clinic token (401 StaffAuthRequired), creates workflow for staff token", async () => {
		const unverifiedRes = await app.inject({
			method: "POST",
			url: "/api/clinic/workflows",
			headers: {
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
				"content-type": "application/json",
			},
			payload: {
				name: "Автоматический опрос",
				definition: { type: "survey" },
			},
		});
		assert.equal(unverifiedRes.statusCode, 401, unverifiedRes.body);

		const bareClinicRes = await app.inject({
			method: "POST",
			url: "/api/clinic/workflows",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				"idempotency-key": generateUuidV7(),
				"content-type": "application/json",
			},
			payload: {
				name: "Автоматический опрос",
				definition: { type: "survey" },
			},
		});
		assert.equal(bareClinicRes.statusCode, 401, bareClinicRes.body);
		assert.equal(bareClinicRes.json().error, "StaffAuthRequired");

		const response = await app.inject({
			method: "POST",
			url: "/api/clinic/workflows",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"idempotency-key": generateUuidV7(),
				"content-type": "application/json",
			},
			payload: {
				name: "Автоматический опрос",
				definition: { type: "survey" },
			},
		});
		assert.equal(response.statusCode, 201, response.body);
		const body = response.json();
		assert.equal(body.workflow.organizationId, ORG_A);
		assert.equal(body.workflow.name, "Автоматический опрос");
		assert.equal(body.workflow.trigger, "manual");
		assert.equal(body.workflow.active, false);

		const listRes = await app.inject({
			method: "GET",
			url: "/api/clinic/workflows",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
			},
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listBody = listRes.json();
		assert.equal(listBody.workflows.length, 2);
	});

	test("OTHER_ORG signed session + spoofed x-organization-id cannot read, mutate, or delete ORG_A workflows (FORCE RLS)", async () => {
		const spoofHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenB,
			[STAFF_TOKEN_HEADER]: staffTokenB,
			"x-organization-id": ORG_A,
			organizationid: ORG_A,
		};

		const listRes = await app.inject({
			method: "GET",
			url: "/api/clinic/workflows",
			headers: spoofHeaders,
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		assert.equal(listRes.body.includes(WORKFLOW_ID_A), false);
		assert.equal(listRes.body.includes("Приветственное сообщение"), false);
		assert.equal(listRes.body.includes(ORG_A), false);

		const toggleRes = await app.inject({
			method: "POST",
			url: `/api/clinic/workflows/${WORKFLOW_ID_A}/toggle`,
			headers: {
				...spoofHeaders,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { active: false },
		});
		assert.equal(toggleRes.statusCode, 404, toggleRes.body);

		const deleteRes = await app.inject({
			method: "DELETE",
			url: `/api/clinic/workflows/${WORKFLOW_ID_A}`,
			headers: spoofHeaders,
		});
		assert.equal(deleteRes.statusCode, 404, deleteRes.body);

		const spoofName = "Сценарий Чужой Клиники B225";
		const createRes = await app.inject({
			method: "POST",
			url: "/api/clinic/workflows",
			headers: {
				...spoofHeaders,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { name: spoofName, definition: { action: "noop" } },
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		assert.equal(createRes.json().workflow.organizationId, ORG_B);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["clinic_workflows"] },
			async (tx) => {
				const leakedA = await tx
					.select({ id: clinicWorkflows.id })
					.from(clinicWorkflows)
					.where(eq(clinicWorkflows.id, WORKFLOW_ID_A));
				assert.equal(leakedA.length, 0);

				const ownB = await tx
					.select({ organizationId: clinicWorkflows.organizationId })
					.from(clinicWorkflows)
					.where(eq(clinicWorkflows.name, spoofName));
				assert.equal(ownB.length, 1);
				assert.equal(ownB[0]?.organizationId, ORG_B);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["clinic_workflows"] },
			async (tx) => {
				const intactA = await tx
					.select({ id: clinicWorkflows.id, active: clinicWorkflows.active })
					.from(clinicWorkflows)
					.where(eq(clinicWorkflows.id, WORKFLOW_ID_A));
				assert.equal(intactA.length, 1);
				assert.equal(intactA[0]?.active, true);

				const leakedB = await tx
					.select({ id: clinicWorkflows.id })
					.from(clinicWorkflows)
					.where(
						and(
							eq(clinicWorkflows.organizationId, ORG_A),
							eq(clinicWorkflows.name, spoofName),
						),
					);
				assert.equal(leakedB.length, 0);
			},
		);
	});
});
