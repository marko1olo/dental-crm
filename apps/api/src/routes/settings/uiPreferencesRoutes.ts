import {
	uiPreferencesInputSchema,
	uiPreferencesSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import * as schema from "../../db/schema.js";
import {
	getUiPreferencesFromDb,
	saveUiPreferencesInDb,
	stampedUiPreferencesSavedAt,
	UiPreferencesConcurrentSaveError,
} from "../../db/settingsQuery.js";
import { parseSettingsPayload } from "./helpers.js";
import { useInMemory } from "../../db/settings/types.js";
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
		},
		handler: async ({ tx, principal, organizationId }) => {
			if (!principal.userId) {
				return { preferences: null };
			}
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
			// Личные настройки экрана (users.ui_preferences) доступны любому сотруднику с личной сессией;
			// общеклинические настройки защищены settings.write в отдельных маршрутах.
			customCheck: async (principal, _request, reply) => {
				if (!principal.userId) {
					reply.code(401).send({
						error: "StaffAuthRequired",
						message: "Требуется личная авторизация сотрудника.",
					});
					return false;
				}
				return true;
			},
		},
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		bodyLimit: 32_768,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: (err, reply) => {
			if (err instanceof UiPreferencesConcurrentSaveError) {
				reply.request.log.error(
					{ err },
					"[настройки] настройки рабочего места не сохранены",
				);
				reply.code(409).send({
					error: "UiPreferencesConcurrentSave",
					reason: "concurrent_ui_preferences_save",
					message: uiPreferencesConcurrentSaveMessage,
				});
				return true;
			}
			return false;
		},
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
			if (!userId) {
				reply.code(401);
				return {
					error: "StaffAuthRequired",
					message: "Требуется личная авторизация сотрудника.",
				};
			}
			if (!useInMemory()) {
				const [ownUser] = await tx
					.select({ id: schema.users.id })
					.from(schema.users)
					.where(
						and(
							eq(schema.users.id, userId),
							eq(schema.users.organizationId, orgId),
						),
					)
					.limit(1);
				if (!ownUser) {
					reply.code(401);
					return {
						error: "StaffAuthRequired",
						message: "Сотрудник не найден в текущей клинике.",
					};
				}
			}
			const outcome = await saveUiPreferencesInDb(orgId, updated, userId, tx);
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
