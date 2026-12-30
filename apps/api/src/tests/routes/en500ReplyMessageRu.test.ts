/**
 * Contract: operator-facing errors and 500 replies on files/waitlist/inventory
 * must carry Cyrillic `message` (message-first UX) and PascalCase machine code,
 * with no English "Failed to …" in reply payloads.
 * Plus strict FORCE RLS & spoofed x-organization-id isolation proofs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db as apiDb } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";
import {
	appointmentWaitlists,
	inventoryItems,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerFilesRoutes } from "../../routes/files.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { handleCreateInventoryItem } from "../../routes/inventory/itemCatalog/itemCatalogMutations.js";
import { registerWaitlistRoutes } from "../../routes/waitlist.js";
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

const CYRILLIC = /[А-Яа-яЁё]/;
const EN_FAILED = /\bFailed to\b/i;

const FIXTURE_NS = "en500ReplyMessageRu";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const USER_ID = fixtureUuid(FIXTURE_NS, 11);
const OTHER_USER_ID = fixtureUuid(FIXTURE_NS, 12);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 21);
const WAITLIST_ID = fixtureUuid(FIXTURE_NS, 31);
const INVENTORY_ITEM_ID = fixtureUuid(FIXTURE_NS, 41);
const TEST_SECRET = "e".repeat(48);

// DI executor stub strictly for triggering the unreachable-in-normal-PG `!created` -> 500 branch
function makeEmptyReturningTx(): TenantDb {
	return new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (prop === "insert") {
				return () => ({
					values: () => ({
						returning: async () => [],
					}),
				});
			}
			return Reflect.get(target, prop, receiver);
		},
	});
}

function parseJsonObject(raw: string): { error?: unknown; message?: unknown } {
	const parsed: unknown = JSON.parse(raw);
	if (typeof parsed === "object" && parsed !== null) {
		return parsed;
	}
	return {};
}

describe("RU error/500 messages (waitlist/files/inventory — live routes)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let authHeaders: Record<string, string>;
	let otherAuthHeaders: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "EN500 RU Clinic Mine",
			});
			await tx.insert(users).values({
				id: USER_ID,
				organizationId: ORG_ID,
				fullName: "Администратор Тест RU",
				role: "admin",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Вложений RU",
				phone: "+79005550021",
			});
			await tx.insert(appointmentWaitlists).values({
				id: WAITLIST_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				patientName: "Пациент Вложений RU",
				patientPhone: "+79005550021",
				status: "active",
				priorityLevel: 1,
			});
			await tx.insert(inventoryItems).values({
				id: INVENTORY_ITEM_ID,
				organizationId: ORG_ID,
				name: "Перчатки смотровые RU",
				stockQuantity: "10",
				currentQty: "10",
				unitCostKopecks: 5000n,
			});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "EN500 RU Clinic Other",
			});
			await tx.insert(users).values({
				id: OTHER_USER_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Администратор Чужой Клиники",
				role: "admin",
				isActive: true,
			});
		});

		const sessionMine = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: USER_ID,
				fullName: "Администратор Тест RU",
				role: "admin",
			},
		});
		const sessionOther = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_USER_ID,
				fullName: "Администратор Чужой Клиники",
				role: "admin",
			},
		});

		authHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sessionMine.staffToken,
		};
		otherAuthHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sessionOther.staffToken,
		};

		app = createTenantTestApp();
		await registerWaitlistRoutes(app);
		await registerFilesRoutes(app);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		app.post("/_test/inventory-create", (req, reply) =>
			handleCreateInventoryItem(
				ORG_ID,
				req.body,
				req,
				reply,
				makeEmptyReturningTx(),
			),
		);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_USER_ID, OTHER_ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("POST /api/waitlist without auth → 401 (not 400 body oracle)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/waitlist",
			headers: {
				"content-type": "application/json",
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
			payload: { patientId: PATIENT_ID, priorityLevel: 1 },
		});
		assert.equal(response.statusCode, 401, response.body);
		assert.notEqual(response.statusCode, 500);
		assert.equal(EN_FAILED.test(response.body), false);
	});

	test("POST /api/waitlist bad body with auth → 400 RU ValidationError ≠ 500", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/waitlist",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...authHeaders,
			},
			payload: [],
		});
		assert.equal(response.statusCode, 400, response.body);
		const body = parseJsonObject(response.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(typeof body.message, "string");
		assert.match(String(body.message), CYRILLIC);
		assert.equal(EN_FAILED.test(response.body), false);
	});

	test("GET & POST /api/patients/:id/attachments → AUTH-first 401 and 400 RU ValidationError on invalid UUID", async () => {
		const unauthPost = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/attachments`,
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
		});
		assert.equal(unauthPost.statusCode, 401, unauthPost.body);
		assert.equal(EN_FAILED.test(unauthPost.body), false);

		const badUuid = await app.inject({
			method: "GET",
			url: "/api/patients/not-a-uuid/attachments",
			headers: authHeaders,
		});
		assert.equal(badUuid.statusCode, 400, badUuid.body);
		const body = parseJsonObject(badUuid.body);
		assert.equal(body.error, "ValidationError");
		assert.match(String(body.message), CYRILLIC);
		assert.equal(EN_FAILED.test(badUuid.body), false);
	});

	test("POST /api/inventory/current without auth → 401 without EN Failed-to leak", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/inventory/current",
			headers: {
				"content-type": "application/json",
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
			payload: { name: "Перчатки нитриловые" },
		});
		assert.equal(response.statusCode, 401, response.body);
		assert.equal(EN_FAILED.test(response.body), false);
	});

	test("handleCreateInventoryItem → RU 400 NameRequired / ExpirationDateInvalid and RU 500 InventoryItemNotSaved", async () => {
		const missingName = await app.inject({
			method: "POST",
			url: "/_test/inventory-create",
			headers: { "content-type": "application/json" },
			payload: { unit: "шт" },
		});
		assert.equal(missingName.statusCode, 400, missingName.body);
		const missingBody = parseJsonObject(missingName.body);
		assert.equal(missingBody.error, "NameRequired");
		assert.match(String(missingBody.message), CYRILLIC);

		const badDate = await app.inject({
			method: "POST",
			url: "/_test/inventory-create",
			headers: { "content-type": "application/json" },
			payload: { name: "Композит A2", expirationDate: "not-a-date" },
		});
		assert.equal(badDate.statusCode, 400, badDate.body);
		const badDateBody = parseJsonObject(badDate.body);
		assert.equal(badDateBody.error, "ExpirationDateInvalid");
		assert.match(String(badDateBody.message), CYRILLIC);

		const notSaved500 = await app.inject({
			method: "POST",
			url: "/_test/inventory-create",
			headers: { "content-type": "application/json" },
			payload: { name: "Композит A2", unit: "шт" },
		});
		assert.equal(notSaved500.statusCode, 500, notSaved500.body);
		const saved500Body = parseJsonObject(notSaved500.body);
		assert.equal(saved500Body.error, "InventoryItemNotSaved");
		assert.match(String(saved500Body.message), CYRILLIC);
		assert.equal(EN_FAILED.test(notSaved500.body), false);
	});

	test("FORCE RLS & spoofed x-organization-id isolation for waitlist, attachments, and inventory", async () => {
		const unauthGetWaitlist = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
		});
		assert.equal(unauthGetWaitlist.statusCode, 401, unauthGetWaitlist.body);

		const spoofHeaders = {
			...otherAuthHeaders,
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const otherWaitlist = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: spoofHeaders,
		});
		assert.equal(otherWaitlist.statusCode, 200, otherWaitlist.body);
		assert.equal(otherWaitlist.body.includes(WAITLIST_ID), false);
		assert.equal(otherWaitlist.body.includes(PATIENT_ID), false);

		const otherAttachments = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/attachments`,
			headers: spoofHeaders,
		});
		assert.equal(otherAttachments.statusCode, 404, otherAttachments.body);

		const otherInvCreate = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_ID}`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...spoofHeaders,
			},
			payload: { name: "Подмена тенанта", unit: "шт" },
		});
		assert.equal(otherInvCreate.statusCode, 403, otherInvCreate.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["patients", "appointment_waitlists", "inventory_items"],
			},
			async (tx) => {
				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_ID));
				assert.equal(leakedPatients.length, 0);

				const leakedWaitlist = await tx
					.select({ id: appointmentWaitlists.id })
					.from(appointmentWaitlists)
					.where(eq(appointmentWaitlists.id, WAITLIST_ID));
				assert.equal(leakedWaitlist.length, 0);

				const leakedInventory = await tx
					.select({ id: inventoryItems.id })
					.from(inventoryItems)
					.where(eq(inventoryItems.id, INVENTORY_ITEM_ID));
				assert.equal(leakedInventory.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["patients", "appointment_waitlists", "inventory_items"],
			},
			async (tx) => {
				const mineWaitlist = await tx
					.select({ id: appointmentWaitlists.id })
					.from(appointmentWaitlists)
					.where(eq(appointmentWaitlists.id, WAITLIST_ID));
				assert.equal(mineWaitlist.length, 1);
			},
		);
	});
});
