/**
 * Clinic Operating Expenses & P&L API Integration Tests.
 */

import { strict as assert } from "node:assert";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { cashBoxes, organizations, users } from "../db/schema.js";
import { registerExpensesRoutes } from "./expenses.js";
import { fixtureUuid } from "../tests/support/fixtureOrganizations.js";

const ORG_ID_1 = fixtureUuid("expensesRoutes", 1);
const ORG_ID_2 = fixtureUuid("expensesRoutes", 2);
const ADMIN_USER_ID = fixtureUuid("expensesRoutes", 3);
const ADMIN_USER_ID_2 = fixtureUuid("expensesRoutes", 4);
const DOCTOR_USER_ID = fixtureUuid("expensesRoutes", 5);

const tokenByUser = new Map<string, string>();

async function buildTestApp() {
	process.env.NODE_ENV = "test";
	const app = Fastify();
	await app.register(registerExpensesRoutes);
	await app.ready();
	return app;
}

function createStaffHeaders(organizationId: string, userId = organizationId === ORG_ID_2 ? ADMIN_USER_ID_2 : ADMIN_USER_ID, _role = "admin") {
	const token = tokenByUser.get(`${organizationId}:${userId}`);
	assert.ok(token, `Missing issued staff session for ${organizationId}:${userId}`);
	return {
		"x-dente-staff-token": token,
	};
}

describe("Expenses & P&L API Routes", () => {
	before(async () => {
		await withTenantWriteCtx(ORG_ID_1, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID_1, name: "Test Expenses Org 1" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_USER_ID,
					organizationId: ORG_ID_1,
					fullName: "Тестовый Управляющий",
					role: "admin",
					email: "admin-exp-fx1@clinic.invalid",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_USER_ID,
					organizationId: ORG_ID_1,
					fullName: "Тестовый Доктор",
					role: "doctor",
					email: "doctor-exp-fx1@clinic.invalid",
				})
				.onConflictDoNothing();
		});
		await withTenantWriteCtx(ORG_ID_2, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID_2, name: "Test Expenses Org 2" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_USER_ID_2,
					organizationId: ORG_ID_2,
					fullName: "Тестовый Управляющий 2",
					role: "admin",
					email: "admin-exp-fx2@clinic.invalid",
				})
				.onConflictDoNothing();
		});
		const admin1Session = await issueStaffSession({
			organizationId: ORG_ID_1,
			user: { id: ADMIN_USER_ID, fullName: "Тестовый Управляющий", role: "admin" },
		});
		tokenByUser.set(`${ORG_ID_1}:${ADMIN_USER_ID}`, admin1Session.staffToken);
		const doctor1Session = await issueStaffSession({
			organizationId: ORG_ID_1,
			user: { id: DOCTOR_USER_ID, fullName: "Тестовый Доктор", role: "doctor" },
		});
		tokenByUser.set(`${ORG_ID_1}:${DOCTOR_USER_ID}`, doctor1Session.staffToken);
		const admin2Session = await issueStaffSession({
			organizationId: ORG_ID_2,
			user: { id: ADMIN_USER_ID_2, fullName: "Тестовый Управляющий 2", role: "admin" },
		});
		tokenByUser.set(`${ORG_ID_2}:${ADMIN_USER_ID_2}`, admin2Session.staffToken);
	});
	it("creates a new operating expense via POST /api/expenses", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		const res = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers,
			payload: {
				organizationId: ORG_ID_1,
				category: "rent",
				amountKopecks: 20000000, // 200,000 RUB
				expenseDate: "2026-08-01",
				vendorName: "ООО Аренда Плюс",
				periodicity: "monthly",
				paymentMethod: "cashless_invoice",
			},
		});

		if (res.statusCode !== 201) {
			console.error("POST /api/expenses failed with:", res.body);
		}
		assert.equal(res.statusCode, 201);
		const json = res.json();
		assert.equal(json.success, true);
		assert.equal(json.data.category, "rent");
		assert.equal(json.data.amountKopecks, 20000000);
		assert.equal(json.data.organizationId, ORG_ID_1);
		assert.ok(json.data.id);
	});

	it("rejects a cash expense exceeding the cash box balance with 400 InsufficientFunds (LG-1)", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		// Основная (наличная) касса: остаток 100 000 ₽.
		await withTenantWriteCtx(ORG_ID_1, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 10_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_ID_1), eq(cashBoxes.type, "main")));
		});

		const res = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers,
			payload: {
				organizationId: ORG_ID_1,
				category: "rent",
				amountKopecks: 50_000_000, // 500 000 ₽ — больше остатка
				expenseDate: "2026-12-01",
				paymentMethod: "cash",
			},
		});

		assert.equal(res.statusCode, 400);
		const json = res.json();
		assert.equal(json.error, "InsufficientFunds");
		assert.ok(json.message.includes("100000.00"), "в сообщении — доступная сумма");
		assert.ok(json.message.includes("500000.00"), "в сообщении — запрошенная сумма");

		// Ящик не изменился: минус невозможен.
		const [box] = await withTenantWriteCtx(ORG_ID_1, async (tx) =>
			tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_ID_1), eq(cashBoxes.type, "main")))
				.limit(1),
		);
		assert.ok(box, "основная касса должна существовать после ensureOrganizationCashBoxes");
		assert.equal(BigInt(box.balanceKopecks ?? 0n), 10_000_000n);
	});

	it("still allows a cashless expense exceeding the box balance (LG-2 out of scope)", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		const res = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers,
			payload: {
				organizationId: ORG_ID_1,
				category: "rent",
				amountKopecks: 50_000_000,
				expenseDate: "2026-12-01",
				paymentMethod: "cashless_invoice",
			},
		});

		assert.equal(res.statusCode, 201);
	});

	it("lists operating expenses via GET /api/expenses with category filter and strict tenant isolation", async () => {
		const app = await buildTestApp();
		const headersOrg1 = createStaffHeaders(ORG_ID_1);
		const headersOrg2 = createStaffHeaders(ORG_ID_2);

		// Add supplies expense for org1
		await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: headersOrg1,
			payload: {
				category: "supplies",
				amountKopecks: 5000000, // 50,000 RUB
				expenseDate: "2026-08-05",
				vendorName: "Дентал Маркет",
			},
		});

		// Add supplies expense for org2
		await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: headersOrg2,
			payload: {
				category: "supplies",
				amountKopecks: 8000000,
				expenseDate: "2026-08-06",
				vendorName: "Орг 2 Поставщик",
			},
		});

		// Org 1 lists expenses
		const res1 = await app.inject({
			method: "GET",
			url: "/api/expenses?category=supplies",
			headers: headersOrg1,
		});

		assert.equal(res1.statusCode, 200);
		const json1 = res1.json();
		assert.ok(Array.isArray(json1.data));
		assert.ok(json1.data.length >= 1);
		assert.ok(json1.data.every((e: { organizationId: string }) => e.organizationId === ORG_ID_1));

		// Org 2 lists expenses
		const res2 = await app.inject({
			method: "GET",
			url: "/api/expenses?category=supplies",
			headers: headersOrg2,
		});
		assert.equal(res2.statusCode, 200);
		const json2 = res2.json();
		assert.ok(json2.data.every((e: { organizationId: string }) => e.organizationId === ORG_ID_2));
	});

	it("computes monthly P&L summary via GET /api/expenses/summary", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		const res = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-08&revenueRub=500000",
			headers,
		});

		assert.equal(res.statusCode, 200);
		const json = res.json();
		assert.ok(json.data.summary);
		assert.ok(json.data.profit);
		assert.equal(json.data.profit.revenueRub, 500000);
		assert.equal(typeof json.data.profit.netProfitRub, "number");
		assert.equal(typeof json.data.profit.profitMarginPercent, "number");
	});

	it("deletes an expense via DELETE /api/expenses/:id and prevents BOLA/IDOR cross-tenant deletion", async () => {
		const app = await buildTestApp();
		const headersOrg1 = createStaffHeaders(ORG_ID_1);
		const headersOrg2 = createStaffHeaders(ORG_ID_2);

		// Create in Org 1
		const createRes = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: headersOrg1,
			payload: {
				category: "marketing",
				amountKopecks: 3000000,
				expenseDate: "2026-08-10",
			},
		});
		const expenseId = createRes.json().data.id;

		// Attempt deletion from Org 2 -> should return 404 (IDOR prevented)
		const idorDelRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: headersOrg2,
		});
		assert.equal(idorDelRes.statusCode, 404);

		// Attempt deletion by doctor -> should return 403 Forbidden (RBAC / Mandate 8v)
		const doctorHeaders = createStaffHeaders(ORG_ID_1, DOCTOR_USER_ID, "doctor");
		const doctorDelRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: doctorHeaders,
		});
		assert.equal(doctorDelRes.statusCode, 403);

		// Delete from Org 1 by admin -> 200
		const delRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: headersOrg1,
		});
		assert.equal(delRes.statusCode, 200);
		assert.equal(delRes.json().success, true);

		// Verify audit trail entry was recorded in audit_events [SEC-06]
		const { auditEvents } = await import("../db/schema.js");
		const { eq: eqAudit, and: andAudit } = await import("drizzle-orm");
		const [auditEntry] = await withTenantReadCtx(ORG_ID_1, async (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					andAudit(
						eqAudit(auditEvents.organizationId, ORG_ID_1),
						eqAudit(auditEvents.entityId, expenseId),
						eqAudit(auditEvents.action, "delete_expense"),
					),
				)
				.limit(1),
		);
		assert.ok(auditEntry, "Audit event must be recorded for deleted expense");
		assert.equal(auditEntry.actorUserId, ADMIN_USER_ID);

		// Delete again -> 404
		const delAgainRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: headersOrg1,
		});
		assert.equal(delAgainRes.statusCode, 404);
	});

	it("filters expenses by effective expenseDate in metadata via startDate/endDate", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		// Create an expense dated in July 2026
		await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers,
			payload: {
				category: "utilities",
				amountKopecks: 1500000,
				expenseDate: "2026-07-15",
				description: "Электроэнергия Июль",
			},
		});

		// Query specifically for July range
		const resJuly = await app.inject({
			method: "GET",
			url: "/api/expenses?startDate=2026-07-01&endDate=2026-07-31",
			headers,
		});

		assert.equal(resJuly.statusCode, 200);
		const julyData = resJuly.json().data;
		assert.ok(julyData.length >= 1);
		assert.ok(julyData.some((e: { expenseDate: string }) => e.expenseDate === "2026-07-15"));

		// Query for June range -> July expense must NOT be included
		const resJune = await app.inject({
			method: "GET",
			url: "/api/expenses?startDate=2026-06-01&endDate=2026-06-30",
			headers,
		});

		assert.equal(resJune.statusCode, 200);
		const juneData = resJune.json().data;
		assert.ok(!juneData.some((e: { expenseDate: string }) => e.expenseDate === "2026-07-15"));
	});

	it("computes monthly P&L summary with auto revenue when revenueRub is omitted", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(ORG_ID_1);

		const res = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-08",
			headers,
		});

		assert.equal(res.statusCode, 200);
		const json = res.json();
		assert.ok(json.data.summary);
		assert.ok(json.data.profit);
		assert.equal(typeof json.data.profit.revenueRub, "number");
		assert.equal(typeof json.data.profit.netProfitRub, "number");
	});
});

