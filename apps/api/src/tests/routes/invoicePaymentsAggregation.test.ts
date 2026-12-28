/**
 * apps/api/src/tests/routes/invoicePaymentsAggregation.test.ts
 *
 * Verification of Mandate 8bm: exact payment aggregation and kopecks calculations
 * in GET /api/invoices (handleListInvoices).
 * Proves:
 * 1. An unpaid invoice returns totalAmountKopecks, paidAmountKopecks = 0, remainingAmountKopecks = total.
 * 2. A partially paid invoice accurately aggregates payments.amount_kopecks, returning
 *    exact paidAmountKopecks and remainingAmountKopecks (no naive status === 'paid' ternary).
 * 3. Multiple partial payments sum up accurately.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { invoiceItems, organizations, patientInvoices, patients, payments, users } from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { handleListInvoices } from "../../routes/invoiceRoutes/handlers/listInvoicesHandler.js";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

function createMockReply() {
	let statusCode = 200;
	let sentBody: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		code(c: number) {
			statusCode = c;
			return reply;
		},
		header(name: string, value: string | number | boolean) {
			headers[name] = String(value);
			return reply;
		},
		send(data: unknown) {
			sentBody = data;
			return reply;
		},
		get headers() {
			return headers;
		},
		get statusCode() {
			return statusCode;
		},
		get sentBody() {
			return sentBody as {
				success?: boolean;
				error?: string;
				message?: string;
				lineItems?: Array<{
					id: string;
					quantity: number;
					unitPriceRub: number;
					discountRub: number;
					totalAmountRub: number;
					toothNumber?: number;
				}>;
				items?: Array<{ id: string; quantity: number }>;
				invoices: Array<{
					id: string;
					totalAmountRub: number;
					totalAmountKopecks: number;
					paidAmountRub: number;
					paidAmountKopecks: number;
					remainingAmountRub: number;
					remainingAmountKopecks: number;
					status: string;
					items?: Array<{ id: string; quantity: number; toothNumber?: number }>;
					lineItems?: Array<{
						id: string;
						quantity: number;
						unitPriceRub: number;
						discountRub: number;
						totalAmountRub: number;
						toothNumber?: number;
					}>;
				}>;
			};
		},
		sent: false,
	};
	return reply;
}

describe("Invoice Payments Aggregation SSOT (Mandate 8bm)", () => {
	it("accurately aggregates partial and full payments for invoices in list", async () => {
		const orgId = fixtureUuid("invAgg", 1);
		const patientId = fixtureUuid("invAgg", 2);
		const invoiceId = fixtureUuid("invAgg", 3);
		const payment1Id = fixtureUuid("invAgg", 4);
		const payment2Id = fixtureUuid("invAgg", 5);
		const staffUserId = fixtureUuid("invAgg", 6);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Финансовых Агрегаций Тест",
				});
				await tx.insert(users).values({
					id: staffUserId,
					organizationId: orgId,
					fullName: "Владелец Агрегации",
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Кузнецов Артем Валерьевич",
					phone: "+79219998877",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					status: "issued",
					totalPriceKopecks: 500000n,
				});
			});

			const staffSession = await issueStaffSession({
				organizationId: orgId,
				user: {
					id: staffUserId,
					fullName: "Владелец Агрегации",
					role: "owner",
				},
			});

			const headers = {
				"x-dente-clinic-token": signToken(
					{ organizationId: orgId },
					authTokenSecret(),
				),
				"x-dente-staff-token": staffSession.staffToken,
			};

			const listReq = {
				organizationId: orgId,
				query: { patientId },
				headers,
				log: { warn: () => {}, info: () => {}, error: () => {} },
			};

			// Phase 1: Unpaid invoice
			const reply1 = createMockReply();
			await handleListInvoices(listReq as never, reply1 as never);

			assert.equal(reply1.statusCode, 200);
			assert.equal(reply1.headers["X-Has-More"], "false");
			const inv1 = reply1.sentBody.invoices.find((i) => i.id === invoiceId);
			assert.ok(inv1, "Invoice must be found in list");
			assert.equal(inv1.totalAmountRub, 5000);
			assert.equal(inv1.totalAmountKopecks, 500000);
			assert.equal(inv1.paidAmountRub, 0);
			assert.equal(inv1.paidAmountKopecks, 0);
			assert.equal(inv1.remainingAmountRub, 5000);
			assert.equal(inv1.remainingAmountKopecks, 500000);

			// Phase 2: Insert partial payment 2000.00 Rub (200,000 kopecks)
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(payments).values({
					id: payment1Id,
					organizationId: orgId,
					patientId,
					documentId: invoiceId,
					amountKopecks: 200000n,
					status: "paid",
					method: "cash",
				});
			});

			const reply2 = createMockReply();
			await handleListInvoices(listReq as never, reply2 as never);

			const inv2 = reply2.sentBody.invoices.find((i) => i.id === invoiceId);
			assert.ok(inv2, "Invoice must be found in list after partial payment");
			assert.equal(inv2.totalAmountRub, 5000);
			assert.equal(inv2.totalAmountKopecks, 500000);
			assert.equal(inv2.paidAmountRub, 2000, "Must reflect partial paid amount in Rub");
			assert.equal(inv2.paidAmountKopecks, 200000, "Must reflect partial paid amount in kopecks");
			assert.equal(inv2.remainingAmountRub, 3000, "Must calculate remaining amount in Rub");
			assert.equal(inv2.remainingAmountKopecks, 300000, "Must calculate remaining amount in kopecks");

			// Phase 3: Insert second payment 3000.00 Rub (300,000 kopecks)
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(payments).values({
					id: payment2Id,
					organizationId: orgId,
					patientId,
					documentId: invoiceId,
					amountKopecks: 300000n,
					status: "paid",
					method: "card",
				});
			});

			const reply3 = createMockReply();
			await handleListInvoices(listReq as never, reply3 as never);

			const inv3 = reply3.sentBody.invoices.find((i) => i.id === invoiceId);
			assert.ok(inv3, "Invoice must be found in list after full payment");
			assert.equal(inv3.totalAmountRub, 5000);
			assert.equal(inv3.totalAmountKopecks, 500000);
			assert.equal(inv3.paidAmountRub, 5000, "Must reflect full paid amount in Rub");
			assert.equal(inv3.paidAmountKopecks, 500000, "Must reflect full paid amount in kopecks");
			assert.equal(inv3.remainingAmountRub, 0, "Remaining must be 0 after full payment");
			assert.equal(inv3.remainingAmountKopecks, 0, "Remaining kopecks must be 0");

			// Phase 4: Explicit lineItems & strict quantity/toothCode parsing (no silent || 1)
			const validItemId = fixtureUuid("invAgg", 7);
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(invoiceItems).values({
					id: validItemId,
					organizationId: orgId,
					invoiceId,
					name: "Лечение каналов",
					quantity: "2.50",
					unitPriceKopecks: 100000n,
					totalPriceKopecks: 225000n,
					toothCode: "16",
				});
			});

			const reply4 = createMockReply();
			await handleListInvoices(listReq as never, reply4 as never);
			assert.equal(reply4.statusCode, 200);
			assert.equal(reply4.sentBody.lineItems?.length, 1);
			assert.equal(reply4.sentBody.items?.length, 1);
			const line4 = reply4.sentBody.lineItems?.[0];
			assert.ok(line4);
			assert.equal(line4.quantity, 2.5);
			assert.equal(line4.unitPriceRub, 1000);
			assert.equal(line4.discountRub, 250);
			assert.equal(line4.totalAmountRub, 2250);
			assert.equal(line4.toothNumber, 16);
			const inv4 = reply4.sentBody.invoices.find((i) => i.id === invoiceId);
			assert.equal(inv4?.lineItems?.length, 1);
			assert.equal(inv4?.items?.length, 1);

			// Malformed toothCode ("16abc") must yield undefined toothNumber
			const badToothItemId = fixtureUuid("invAgg", 8);
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(invoiceItems).values({
					id: badToothItemId,
					organizationId: orgId,
					invoiceId,
					name: "Консультация",
					quantity: "1.00",
					unitPriceKopecks: 50000n,
					totalPriceKopecks: 50000n,
					toothCode: "16abc",
				});
			});
			const reply4b = createMockReply();
			await handleListInvoices(listReq as never, reply4b as never);
			assert.equal(reply4b.statusCode, 200);
			const badToothLine = reply4b.sentBody.lineItems?.find((li) => li.id === badToothItemId);
			assert.equal(badToothLine?.toothNumber, undefined);

			// Corrupted non-positive quantity ("0.00") must warn and return 500 DataIntegrityError (never silently coerce to 1)
			const badQtyItemId = fixtureUuid("invAgg", 9);
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(invoiceItems).values({
					id: badQtyItemId,
					organizationId: orgId,
					invoiceId,
					name: "Битая позиция",
					quantity: "0.00",
					unitPriceKopecks: 50000n,
					totalPriceKopecks: 50000n,
				});
			});
			const warnings: unknown[] = [];
			const warnReq = {
				...listReq,
				log: { warn: (...args: unknown[]) => { warnings.push(args); }, info: () => {}, error: () => {} },
			};
			const reply5 = createMockReply();
			await handleListInvoices(warnReq as never, reply5 as never);
			assert.equal(reply5.statusCode, 500);
			assert.equal(reply5.sentBody.error, "DataIntegrityError");
			assert.equal(warnings.length, 1);

			await withFixtureTenant(orgId, async (tx) => {
				await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId));
			});
		} finally {
			invalidateStaffSessionCache(staffUserId, orgId);
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
