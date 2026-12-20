import {
	consolidateMultiCurrencySchema,
	updateClinicCurrencySchema,
	upsertCurrencyExchangeSnapshotSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	consolidateMultiCurrencyInTx,
	CurrencyImmutableAfterTransactionsError,
	getClinicCurrencySettingsInTx,
	listCurrencyExchangeSnapshotsInTx,
	MissingExchangeSnapshotError,
	updateClinicCurrencyInTx,
	upsertCurrencyExchangeSnapshotInTx,
} from "../../services/currency/currencyExchangeService.js";

export async function registerCurrencyRoutes(
	app: FastifyInstance,
): Promise<void> {
	const readAuth = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;

	// Мандат 8bo: сырой adminSecret не открывает мутации валюты — смена валюты
	// клиники необратима (CurrencyImmutableAfterTransactionsError) и требует
	// живой staff-сессии с правом settings.write.
	const writeAuth = {
		requireStaffToken: true,
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/clinic/currency",
		permission: { anyOf: ["settings.read", "finance.read", "analytics.read"] },
		authOptions: readAuth,
		handler: async ({ tx, organizationId }) =>
			getClinicCurrencySettingsInTx(tx, organizationId),
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/clinic/currency",
		permission: "settings.write",
		authOptions: writeAuth,
		idempotency: "optional_header",
		bodySchema: updateClinicCurrencySchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				return await updateClinicCurrencyInTx(tx, organizationId, body);
			} catch (error) {
				if (error instanceof CurrencyImmutableAfterTransactionsError) {
					reply.code(409);
					return {
						error: error.errorCode,
						message: error.message,
					};
				}
				throw error;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/currency/exchange-snapshots",
		permission: { anyOf: ["settings.read", "analytics.read"] },
		authOptions: readAuth,
		handler: async ({ tx, organizationId }) => {
			const snapshots = await listCurrencyExchangeSnapshotsInTx(
				tx,
				organizationId,
			);
			return { snapshots };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/currency/exchange-snapshots",
		permission: "settings.write",
		authOptions: writeAuth,
		idempotency: "optional_header",
		bodySchema: upsertCurrencyExchangeSnapshotSchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			const snapshot = await upsertCurrencyExchangeSnapshotInTx(
				tx,
				organizationId,
				body,
			);
			reply.code(201);
			return { snapshot };
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/currency/consolidate",
		permission: { anyOf: ["analytics.read", "settings.read"] },
		authOptions: readAuth,
		bodySchema: consolidateMultiCurrencySchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				return await consolidateMultiCurrencyInTx(tx, organizationId, body);
			} catch (error) {
				if (error instanceof MissingExchangeSnapshotError) {
					reply.code(error.statusCode);
					return {
						error: error.errorCode,
						message: error.message,
					};
				}
				throw error;
			}
		},
	});
}
