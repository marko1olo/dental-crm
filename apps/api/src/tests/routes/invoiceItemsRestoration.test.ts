/**
 * apps/api/src/tests/routes/invoiceItemsRestoration.test.ts
 *
 * Verification of Invoice Line Items Restoration & Persistence in PostgreSQL 18.
 * Proves:
 * 1. POST /api/invoices stores line items in treatment_items and returns them in invoice.items.
 * 2. GET /api/invoices/:id returns all line items attached to the invoice.
 * 3. GET /api/invoices includes line items on each invoice in the list.
 */

import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { organizations, patients, users } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { registerInvoiceCrudRoutes } from "../../routes/invoiceRoutes/invoiceCrudHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

function parseJsonRecord(rawBody: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(rawBody);
	assert.ok(isPlainRecord(parsed), "Expected JSON response body to be an object");
	return parsed;
}

describe("Invoice Line Items Restoration & Persistence SSOT", () => {
	it("creates invoice with line items, restores them on GET by ID, and lists them in invoices list", async () => {
		const orgId = fixtureUuid("invRestore", 1);
		const patientId = fixtureUuid("invRestore", 2);
		const staffUserId = fixtureUuid("invRestore", 3);

		const adminSecret = randomBytes(32).toString("base64url");
		process.env.DENTE_CLINICAL_ADMIN_SECRET = adminSecret;

		const headers = {
			"x-dente-clinic-token": signToken(
				{ organizationId: orgId },
				authTokenSecret(),
			),
			"x-dente-staff-token": signToken(
				{ organizationId: orgId, userId: staffUserId, role: "owner" },
				authTokenSecret(),
			),
			"x-dente-admin-secret": adminSecret,
		};

		await purgeFixtureOrganizations([orgId]);
		const app = createTenantTestApp();
		await registerInvoiceCrudRoutes(app);
		await app.ready();

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Счетов и Позиций Тест",
				});
				await tx.insert(users).values({
					id: staffUserId,
					organizationId: orgId,
					fullName: "Соколов Врач Владелец",
					email: "inv-restore-owner@dente.local",
					role: "owner",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Соколов Дмитрий Игоревич",
					phone: "+79110002233",
				});
			});

			const createRes = await app.inject({
				method: "POST",
				url: "/api/invoices",
				headers,
				payload: {
					patientId,
					items: [
						{
							title: "Лечение кариеса эмали 1.6",
							priceRub: 3500,
							quantity: 1,
							toothCode: "16",
						},
						{
							title: "Анестезия инфильтрационная Артикаин",
							priceRub: 800,
							quantity: 1,
						},
					],
				},
			});
			const createBody = parseJsonRecord(createRes.body);

			assert.equal(createRes.statusCode, 201, "Must create invoice with 201 Created");
			assert.equal(createBody.success, true);
			assert.equal(createBody.itemsCount, 2, "Must report 2 items created");
			assert.ok(isPlainRecord(createBody.invoice), "invoice must be an object");
			const createdInvoice = createBody.invoice;
			assert.ok(Array.isArray(createdInvoice.items), "invoice.items must be an array");
			assert.equal(createdInvoice.items.length, 2, "Must return 2 items inside invoice");
			const firstCreatedItem = createdInvoice.items[0];
			assert.ok(isPlainRecord(firstCreatedItem));
			assert.equal(firstCreatedItem.title, "Лечение кариеса эмали 1.6");
			assert.match(
				String(firstCreatedItem.id ?? ""),
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
				"Invoice item ID must be a real database UUID (not synthetic inv-item-*)",
			);
			assert.equal(createdInvoice.totalAmountRub, 4300, "Must calculate total sum 4300 ₽");

			const invoiceId = String(createdInvoice.id ?? "");
			assert.ok(invoiceId);

			// GET /api/invoices/:id
			const getRes = await app.inject({
				method: "GET",
				url: `/api/invoices/${invoiceId}`,
				headers,
			});
			const getBody = parseJsonRecord(getRes.body);

			assert.equal(getRes.statusCode, 200, "Must retrieve invoice with 200 OK");
			assert.ok(Array.isArray(getBody.items), "GET invoice must include items array");
			assert.equal(getBody.items.length, 2, "Must retrieve all 2 line items from treatment_items");
			const firstGotItem = getBody.items[0];
			assert.ok(isPlainRecord(firstGotItem));
			assert.equal(firstGotItem.title, "Лечение кариеса эмали 1.6");

			// GET /api/invoices (list)
			const listRes = await app.inject({
				method: "GET",
				url: "/api/invoices",
				query: { patientId },
				headers,
			});
			const listBody = parseJsonRecord(listRes.body);

			assert.equal(listRes.statusCode, 200);
			assert.ok(Array.isArray(listBody.invoices));
			const foundInvoice = listBody.invoices.find(
				(inv): inv is Record<string, unknown> => isPlainRecord(inv) && inv.id === invoiceId,
			);
			assert.ok(foundInvoice, "Must find invoice in list");
			assert.ok(Array.isArray(foundInvoice.items), "Invoice in list must have items array");
			assert.equal(foundInvoice.items.length, 2, "Invoice in list must have 2 items attached");
		} finally {
			await app.close();
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
