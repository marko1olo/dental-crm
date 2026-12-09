import {
	uiPreferencesInputSchema,
	uiPreferencesSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getUiPreferencesFromDb,
	saveUiPreferencesInDb,
	stampedUiPreferencesSavedAt,
	UiPreferencesConcurrentSaveError,
} from "../../db/settingsQuery.js";
import {
	parseSettingsPayload,
	requireSettingsMutationAccess,
} from "./helpers.js";
import {
	uiPreferencesConcurrentSaveMessage,
	uiPreferencesStaleSaveMessage,
	uiPreferencesValidationMessage,
} from "./types.js";

export function registerUiPreferencesRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/preferences",
		permission: {
			anyOf: ["settings.read", "schedule.read", "clinical.read", "patients.read"],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, principal, organizationId }) => {
			const prefs = await getUiPreferencesFromDb(
				organizationId,
				principal.userId,
				tx,
			);
			return { preferences: prefs ? uiPreferencesSchema.parse(prefs) : null };
		},
	});

	/**
	 * Сохранение настроек рабочего места. Отвечает тем, что ДЕЙСТВИТЕЛЬНО лежит в
	 * хранилище, а не пересказом присланного тела.
	 */
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/preferences",
		permission: {
			customCheck: async (_principal, request, reply) => {
				const orgId = await requireSettingsMutationAccess(request, reply);
				return Boolean(orgId);
			},
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const input = parseSettingsPayload(uiPreferencesInputSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: uiPreferencesValidationMessage,
				};
			}
			const updated = {
				...input,
				version: 1 as const,
				savedAt: stampedUiPreferencesSavedAt(input.savedAt),
			};
			const userId = principal.userId;
			let outcome: Awaited<ReturnType<typeof saveUiPreferencesInDb>>;
			try {
				outcome = await saveUiPreferencesInDb(orgId, updated, userId, tx);
			} catch (error) {
				// Проигранная сверка прежнего значения — не ошибка оператора и не сбой
				// базы: писали одновременно. Отвечать 500 значило бы отправить человека к
				// администратору вместо того, чтобы обновить страницу и повторить правку.
				if (error instanceof UiPreferencesConcurrentSaveError) {
					request.log.error(
						{ err: error },
						"[настройки] настройки рабочего места не сохранены",
					);
					reply.code(409);
					return {
						error: "UiPreferencesConcurrentSave",
						reason: "concurrent_ui_preferences_save",
						message: uiPreferencesConcurrentSaveMessage,
					};
				}
				throw error;
			}
			if (!outcome.applied) {
				// Действующее значение приложено к отказу: клиенту не нужен второй запрос,
				// чтобы показать человеку, чем именно перебита его копия.
				reply.code(409);
				return {
					error: "UiPreferencesStaleSave",
					reason: "stale_ui_preferences_copy",
					message: uiPreferencesStaleSaveMessage,
					preferences: uiPreferencesSchema.parse(outcome.stored),
				};
			}
			return uiPreferencesSchema.parse(outcome.stored);
		},
	});
}
