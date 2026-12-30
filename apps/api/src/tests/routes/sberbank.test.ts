import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	organizations,
	patients,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { registerSberbankPayRoute } from "../../routes/sberbankRoutes/sberbankPayRoute.js";
import { registerSberbankStatusRoutes } from "../../routes/sberbankRoutes/sberbankStatusRoute.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ИНТЕГРАЦИЯ СБЕРБАНКА.
 *
 * Маршруты собираются на настоящем Fastify-экземпляре с теми же хуками tenant
 * context, что и приложение. Авторизация проходит через подписанный токен
 * сотрудника, поэтому проверка конфигурации не маскирует отсутствие прав.
 * Запуск: node --import tsx --test src/tests/routes/sberbank.test.ts
 */

const TEST_NS = "sberbankRouteConfiguration";
const ORG_ID = fixtureUuid(TEST_NS, 1);
const USER_ID = fixtureUuid(TEST_NS, 2);
const PATIENT_ID = fixtureUuid(TEST_NS, 3);
const FOREIGN_ORG_ID = fixtureUuid(TEST_NS, 11);
const FOREIGN_PATIENT_ID = fixtureUuid(TEST_NS, 13);
const ORDER_ID = "sberbank-unconfigured-order";
const FOREIGN_ORDER_ID = "sberbank-foreign-tenant-order";

type SberbankEnvironment = {
	terminalUser: string | undefined;
	terminalPassword: string | undefined;
	terminalToken: string | undefined;
	appUrl: string | undefined;
	publicWebUrl: string | undefined;
	frontendUrl: string | undefined;
};

const TEST_APP_URL = "https://clinic-test.example.invalid";

function isDatabaseUnavailable(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	const cause =
		typeof error === "object" && error !== null && "cause" in error
			? (error as { cause?: unknown }).cause
			: undefined;
	const causeMessage =
		cause instanceof Error ? cause.message : String(cause ?? "");
	return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|getaddrinfo|Connection terminated|Client has encountered a connection error|password authentication failed|database "[^"]*" does not exist|role "[^"]*" does not exist/i.test(
		`${message} ${causeMessage}`,
	);
}

function clearSberbankConfiguration(): SberbankEnvironment {
	const environment = {
		terminalUser: process.env.SBERBANK_TERMINAL_USER,
		terminalPassword: process.env.SBERBANK_TERMINAL_PASSWORD,
		terminalToken: process.env.SBERBANK_TERMINAL_TOKEN,
		appUrl: process.env.APP_URL,
		publicWebUrl: process.env.PUBLIC_WEB_URL,
		frontendUrl: process.env.FRONTEND_URL,
	};
	delete process.env.SBERBANK_TERMINAL_USER;
	delete process.env.SBERBANK_TERMINAL_PASSWORD;
	delete process.env.SBERBANK_TERMINAL_TOKEN;
	process.env.APP_URL = TEST_APP_URL;
	delete process.env.PUBLIC_WEB_URL;
	delete process.env.FRONTEND_URL;
	return environment;
}

function restoreSberbankConfiguration(environment: SberbankEnvironment): void {
	if (environment.terminalUser === undefined) {
		delete process.env.SBERBANK_TERMINAL_USER;
	} else {
		process.env.SBERBANK_TERMINAL_USER = environment.terminalUser;
	}
	if (environment.terminalPassword === undefined) {
		delete process.env.SBERBANK_TERMINAL_PASSWORD;
	} else {
		process.env.SBERBANK_TERMINAL_PASSWORD = environment.terminalPassword;
	}
	if (environment.terminalToken === undefined) {
		delete process.env.SBERBANK_TERMINAL_TOKEN;
	} else {
		process.env.SBERBANK_TERMINAL_TOKEN = environment.terminalToken;
	}
	if (environment.appUrl === undefined) {
		delete process.env.APP_URL;
	} else {
		process.env.APP_URL = environment.appUrl;
	}
	if (environment.publicWebUrl === undefined) {
		delete process.env.PUBLIC_WEB_URL;
	} else {
		process.env.PUBLIC_WEB_URL = environment.publicWebUrl;
	}
	if (environment.frontendUrl === undefined) {
		delete process.env.FRONTEND_URL;
	} else {
		process.env.FRONTEND_URL = environment.frontendUrl;
	}
}

function assertDatabaseAvailable(databaseAvailable: boolean): void {
	assert.equal(databaseAvailable, true, "PostgreSQL 18 test database must be available");
}

describe("Sberbank Acquiring Routes", () => {
	let app: FastifyInstance;
	let staffToken = "";
	let databaseAvailable = true;
	let originalSberbankEnvironment: SberbankEnvironment;

	before(async () => {
		originalSberbankEnvironment = clearSberbankConfiguration();
		app = await createIdempotentTenantTestApp();
		await registerSberbankRoutes(app);
		await app.ready();
		staffToken = signToken(
			{ organizationId: ORG_ID, userId: USER_ID, role: "owner" },
			authTokenSecret(),
		);

		try {
			await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({ id: ORG_ID, name: "Sberbank Route Test Clinic" })
					.onConflictDoNothing();
				await db
					.insert(users)
					.values({
						id: USER_ID,
						organizationId: ORG_ID,
						fullName: "Sberbank Route Test Owner",
						role: "owner",
					})
					.onConflictDoNothing();
				await db
					.insert(patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Sberbank Route Test Patient",
					})
					.onConflictDoNothing();
				await db
					.insert(sberbankTransactions)
					.values({
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						orderId: ORDER_ID,
						amountKopecks: 1500n,
						status: "pending",
					})
					.onConflictDoNothing();
			});
			await withFixtureTenant(FOREIGN_ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({ id: FOREIGN_ORG_ID, name: "Sberbank Foreign Test Clinic" })
					.onConflictDoNothing();
				await db
					.insert(patients)
					.values({
						id: FOREIGN_PATIENT_ID,
						organizationId: FOREIGN_ORG_ID,
						fullName: "Sberbank Foreign Test Patient",
					})
					.onConflictDoNothing();
				await db
					.insert(sberbankTransactions)
					.values({
						organizationId: FOREIGN_ORG_ID,
						patientId: FOREIGN_PATIENT_ID,
						orderId: FOREIGN_ORDER_ID,
						amountKopecks: 9900n,
						status: "pending",
					})
					.onConflictDoNothing();
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		}
		await app.close();
		restoreSberbankConfiguration(originalSberbankEnvironment);
	});

	test("rejects missing patient or amount before authorization", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { "idempotency-key": randomUUID() },
			payload: { amountKopecks: 150000 },
		});
		assert.equal(response.statusCode, 400, response.body);
	});

	test("returns 501 when Sberbank credentials are not configured", async () => {
		assertDatabaseAvailable(databaseAvailable);

		const response = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": randomUUID(),
			},
			payload: { patientId: PATIENT_ID, amountKopecks: 150000 },
		});
		assert.equal(response.statusCode, 501, response.body);
		assert.equal(response.json().error, "PaymentGatewayNotConfigured");
		assert.equal(
			response.json().message,
			"Платёжный шлюз Сбербанка не настроен в настройках клиники.",
		);
	});

	test("status route returns 501 after finding a tenant-scoped transaction", async () => {
		assertDatabaseAvailable(databaseAvailable);

		const response = await app.inject({
			method: "GET",
			url: `/api/sberbank/status/${ORDER_ID}`,
			headers: { "x-dente-staff-token": staffToken },
		});
		assert.equal(response.statusCode, 501, response.body);
		assert.equal(response.json().error, "PaymentGatewayNotConfigured");
		assert.equal(
			response.json().message,
			"Платёжный шлюз Сбербанка не настроен в настройках клиники.",
		);
		assert.equal(
			app.hasRoute({ method: "POST", url: "/api/sberbank/status/:orderId" }),
			false,
		);
	});

	test("status and cancel-or-reconcile reject missing and foreign orderId BEFORE gateway lookup", async () => {
		assertDatabaseAvailable(databaseAvailable);

		let statusGatewayCalls = 0;
		const spyApp = await createIdempotentTenantTestApp();
		await registerSberbankStatusRoutes(spyApp, {
			createClient: () => ({
				getOrderStatusExtended: async () => {
					statusGatewayCalls += 1;
					return { orderStatus: 2 };
				},
			}),
		});
		await registerSberbankPayRoute(spyApp, {
			createClient: () => ({
				registerOrder: async () => {
					throw new Error("https://secret-user:super-pass@sber.invalid boom");
				},
			}),
		});
		await spyApp.ready();

		try {
			for (const targetOrderId of ["nonexistent-order-id", FOREIGN_ORDER_ID]) {
				const statusRes = await spyApp.inject({
					method: "GET",
					url: `/api/sberbank/status/${targetOrderId}`,
					headers: { "x-dente-staff-token": staffToken },
				});
				assert.equal(statusRes.statusCode, 404, statusRes.body);
				assert.equal(statusRes.json().error, "TransactionNotFound");

				const cancelRes = await app.inject({
					method: "POST",
					url: "/api/sberbank/cancel-or-reconcile",
					headers: {
						"x-dente-staff-token": staffToken,
						"idempotency-key": randomUUID(),
					},
					payload: { orderId: targetOrderId },
				});
				assert.equal(cancelRes.statusCode, 404, cancelRes.body);
				assert.equal(cancelRes.json().error, "TransactionNotFound");
			}
			assert.equal(statusGatewayCalls, 0);

			// Own transaction calls gateway and redacts thrown technical error details
			const throwStatusApp = await createIdempotentTenantTestApp();
			await registerSberbankStatusRoutes(throwStatusApp, {
				createClient: () => ({
					getOrderStatusExtended: async () => {
						throw new Error("https://secret-user:super-pass@sber.invalid boom");
					},
				}),
			});
			await throwStatusApp.ready();
			try {
				const errStatusRes = await throwStatusApp.inject({
					method: "GET",
					url: `/api/sberbank/status/${ORDER_ID}`,
					headers: { "x-dente-staff-token": staffToken },
				});
				assert.equal(errStatusRes.statusCode, 500, errStatusRes.body);
				assert.equal(errStatusRes.json().error, "SberbankError");
				assert.equal(errStatusRes.body.includes("secret-user"), false);
				assert.equal(errStatusRes.body.includes("super-pass"), false);
				assert.equal(errStatusRes.body.includes("boom"), false);
			} finally {
				await throwStatusApp.close();
			}

			const errPayRes = await spyApp.inject({
				method: "POST",
				url: "/api/sberbank/pay",
				headers: {
					"x-dente-staff-token": staffToken,
					"idempotency-key": randomUUID(),
				},
				payload: { patientId: PATIENT_ID, amountKopecks: 150000 },
			});
			assert.equal(errPayRes.statusCode, 500, errPayRes.body);
			assert.equal(errPayRes.json().error, "SberbankError");
			assert.equal(errPayRes.body.includes("secret-user"), false);
			assert.equal(errPayRes.body.includes("super-pass"), false);
			assert.equal(errPayRes.body.includes("boom"), false);

			const incompletePayApp = await createIdempotentTenantTestApp();
			await registerSberbankPayRoute(incompletePayApp, {
				createClient: () => ({
					registerOrder: async () => ({
						errorMessage: "SQLCONN internal error",
					}),
				}),
			});
			await incompletePayApp.ready();
			try {
				const incompleteRes = await incompletePayApp.inject({
					method: "POST",
					url: "/api/sberbank/pay",
					headers: {
						"x-dente-staff-token": staffToken,
						"idempotency-key": randomUUID(),
					},
					payload: { patientId: PATIENT_ID, amountKopecks: 150000 },
				});
				assert.equal(incompleteRes.statusCode, 500, incompleteRes.body);
				assert.equal(incompleteRes.json().error, "SberbankError");
				assert.equal(incompleteRes.body.includes("SQLCONN"), false);
				assert.equal(incompleteRes.body.includes("internal error"), false);
			} finally {
				await incompletePayApp.close();
			}
		} finally {
			await spyApp.close();
		}
	});

	test("[W12-FIN-05] POST /api/sberbank/pay validates invoiceId BEFORE gateway check", async () => {
		assertDatabaseAvailable(databaseAvailable);

		const response = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: PATIENT_ID,
				invoiceId: fixtureUuid(TEST_NS, 999),
				amountKopecks: 150000,
			},
		});
		assert.equal(response.statusCode, 404, response.body);
		assert.equal(response.json().error, "InvoiceNotFound");
	});

	test("POST /api/sberbank/pay returns 500 ReturnUrlNotConfigured when APP_URL is absent", async () => {
		assertDatabaseAvailable(databaseAvailable);
		const savedAppUrl = process.env.APP_URL;
		delete process.env.APP_URL;
		try {
			const response = await app.inject({
				method: "POST",
				url: "/api/sberbank/pay",
				headers: {
					"x-dente-staff-token": staffToken,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_ID,
					amountKopecks: 150000,
				},
			});
			assert.equal(response.statusCode, 500, response.body);
			assert.equal(response.json().error, "ReturnUrlNotConfigured");
		} finally {
			if (savedAppUrl === undefined) delete process.env.APP_URL;
			else process.env.APP_URL = savedAppUrl;
		}
	});
});
