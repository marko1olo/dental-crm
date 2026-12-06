import {
	ConfiguratorApplyBatchInputSchema,
	ConfiguratorRollbackInputSchema,
} from "@dental/shared";
import { z } from "zod";
import {
	applySettingsDiffBatch,
	previewSettingsDiff,
	rollbackConfiguratorBatch,
	searchClinicSettingsForActor,
	type ConfiguratorActorContext,
} from "../c1c4/configuratorService.js";
import { zodToJsonSchema, type DentalToolContext, type DentalToolEntry } from "../dentalTools/types.js";

function buildActorFromContext(
	context: DentalToolContext,
): ConfiguratorActorContext {
	return {
		organizationId: context.organizationId,
		userId: context.userId ?? context.doctorId ?? context.organizationId,
		userRole: context.userRole ?? "doctor",
		branchId: context.branchId ?? null,
		isSoloDoctor: context.userRole === "doctor" && !context.branchId ? false : undefined,
	};
}

const searchAndReadSettingsSchema = z
	.object({
		query: z.string().trim().max(120).optional(),
		limit: z.number().int().min(1).max(30).default(15),
	})
	.strict();

export const searchAndReadClinicSettingsTool: DentalToolEntry<
	typeof searchAndReadSettingsSchema
> = {
	name: "search_and_read_clinic_settings",
	description:
		"Поиск и чтение текущих эффективных настроек клиники из SETTINGS_REGISTRY с учётом прав роли (без секретов).",
	titleRu: "Поиск настроек клиники",
	schema: searchAndReadSettingsSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "search_and_read_clinic_settings",
			description:
				"Поиск и чтение текущих эффективных настроек клиники из SETTINGS_REGISTRY с учётом прав роли (без секретов).",
			parameters: zodToJsonSchema(searchAndReadSettingsSchema),
		},
	},
	async handler(args, context) {
		const items = await searchClinicSettingsForActor({
			actor: buildActorFromContext(context),
			query: args.query,
			limit: args.limit,
		});
		return {
			count: items.length,
			settings: items,
		};
	},
};

export const applyClinicSettingsBatchTool: DentalToolEntry<
	typeof ConfiguratorApplyBatchInputSchema
> = {
	name: "apply_clinic_settings_batch",
	description:
		"Пакетное изменение настроек клиники (с предпросмотром diff и записью в журнал аудита для отката). Всегда требует подтверждения.",
	titleRu: "Применение пакета настроек",
	schema: ConfiguratorApplyBatchInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "apply_clinic_settings_batch",
			description:
				"Пакетное изменение настроек клиники (с предпросмотром diff и записью в журнал аудита для отката). Всегда требует подтверждения.",
			parameters: zodToJsonSchema(ConfiguratorApplyBatchInputSchema),
		},
	},
	async handler(args, context) {
		const actor = buildActorFromContext(context);
		if (context.requireConfirmation && !args.confirmToken) {
			const preview = await previewSettingsDiff({
				actor,
				payload: {
					patches: args.patches,
					reason: args.reason,
				},
			});
			return {
				requiresConfirmation: true,
				preview,
				messageRu: `Готов предпросмотр ${preview.diffs.length} параметров (изменений: ${preview.changedCount}). Требуется подтверждение врача/руководителя.`,
			};
		}
		return applySettingsDiffBatch({
			actor,
			payload: args,
		});
	},
};

export const rollbackClinicSettingsBatchTool: DentalToolEntry<
	typeof ConfiguratorRollbackInputSchema
> = {
	name: "rollback_clinic_settings_batch",
	description:
		"Откат пакета изменений настроек по ID батча или записи аудита.",
	titleRu: "Откат настроек клиники",
	schema: ConfiguratorRollbackInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "rollback_clinic_settings_batch",
			description:
				"Откат пакета изменений настроек по ID батча или записи аудита.",
			parameters: zodToJsonSchema(ConfiguratorRollbackInputSchema),
		},
	},
	async handler(args, context) {
		return rollbackConfiguratorBatch({
			actor: buildActorFromContext(context),
			payload: args,
		});
	},
};

const requestSecretInputSchema = z
	.object({
		secretKey: z.string().trim().min(2).max(120),
		providerGroup: z
			.enum([
				"ai",
				"messengers",
				"telephony",
				"acquiring",
				"backup",
				"gov",
				"lookup",
				"network",
				"mcp",
			])
			.default("network"),
		allowedEgressHosts: z.array(z.string().trim().min(1).max(255)).max(20).default([]),
		labelRu: z.string().trim().min(2).max(160),
	})
	.strict();

export const requestSecretInputTool: DentalToolEntry<
	typeof requestSecretInputSchema
> = {
	name: "request_secret_input",
	description:
		"Запрашивает безопасный ввод API-ключа или пароля через защищённую форму сейфа секретов (НИКОГДА не просить токен текстом в чате).",
	titleRu: "Безопасный ввод секрета",
	schema: requestSecretInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "request_secret_input",
			description:
				"Запрашивает безопасный ввод API-ключа или пароля через защищённую форму сейфа секретов (НИКОГДА не просить токен текстом в чате).",
			parameters: zodToJsonSchema(requestSecretInputSchema),
		},
	},
	async handler(args) {
		return {
			uiAction: "open_secret_vault_prompt",
			secretKey: args.secretKey,
			providerGroup: args.providerGroup,
			allowedEgressHosts: args.allowedEgressHosts,
			labelRu: args.labelRu,
			messageRu: `Откройте защищённую форму ввода секрета «${args.labelRu}». Значение будет зашифровано и не попадёт в историю переписки.`,
		};
	},
};
