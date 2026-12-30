/**
 * agentSettingsAndMemoryRoutes.ts — Clinical Copilot Settings, Memory & BYOK Validation
 * Mandate 8b: Submodule decomposed from monolith agentRoutes.ts (< 250 lines).
 * Memory Contract SSOT: Fixes HTTP 400 by supporting both string and AiMemoryFact objects.
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { getSettingDefinition } from "@dental/shared";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	maskApiKey,
	validateSsrfSafeAiBaseUrl,
	validateUniversalApiKeyLive,
} from "../../ai/agentRouterClient.js";
import {
	getDoctorPreferencesFromDb,
	saveDoctorPreferencesInDb,
} from "../../db/doctorPreferencesQuery.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import {
	getCopilotByokStatusFromVault,
	saveCopilotByokKeyInVault,
} from "./copilotByokVault.js";

function sanitizeCopilotSettingsForClient(
	rawSettings: unknown,
	vaultStatus?: { configured: boolean; apiKeyMasked: string | null },
): Record<string, unknown> | null {
	if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
		if (vaultStatus?.configured) {
			return {
				hasByokApiKey: true,
				apiKeyMasked: vaultStatus.apiKeyMasked,
			};
		}
		return null;
	}
	const source = toPlainRecord(rawSettings);
	const { byokApiKey, ...rest } = source;
	const result: Record<string, unknown> = { ...rest };
	if (vaultStatus?.configured) {
		result.hasByokApiKey = true;
		if (vaultStatus.apiKeyMasked) {
			result.apiKeyMasked = vaultStatus.apiKeyMasked;
		}
	} else if (typeof byokApiKey === "string" && byokApiKey.trim().length > 0) {
		result.hasByokApiKey = true;
		result.apiKeyMasked = maskApiKey(byokApiKey.trim());
	} else {
		result.hasByokApiKey = false;
	}
	return result;
}

const memoryFactItemSchema = z.union([
	z.string().max(2000),
	z
		.object({
			id: z.string().max(128).optional(),
			category: z.string().max(100).optional(),
			fact: z.string().max(2000),
			createdAt: z.string().max(64).optional(),
		})
		.strict(),
]);

const granularPermissionsPatchSchema = z
	.object({
		autoApproveFileReads: z.boolean().optional(),
		autoApproveFileWrites: z.boolean().optional(),
		autoApproveClinicalMutations: z.boolean().optional(),
		autoApproveFinancialDrafts: z.boolean().optional(),
		autoApproveExternalSoftware: z.boolean().optional(),
	})
	.strict();

const aiProviderIdSchema = z.string().transform((raw, ctx) => {
	const def = getSettingDefinition("ai.llm.provider");
	if (!def) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "Реестр настроек не содержит определение ai.llm.provider.",
		});
		return z.NEVER;
	}
	const parsed = def.schema.safeParse(raw);
	if (!parsed.success || typeof parsed.data !== "string") {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: parsed.success
				? "Укажите корректный идентификатор провайдера ИИ."
				: (parsed.error.issues[0]?.message ??
					"Укажите корректный идентификатор провайдера ИИ."),
		});
		return z.NEVER;
	}
	return parsed.data;
});

const copilotSettingsPatchSchema = z
	.object({
		trustLevel: z.enum(["confirm_all", "balanced", "autonomous"]).optional(),
		provider: aiProviderIdSchema.optional(),
		model: z.string().max(200).optional(),
		modelRoutingMode: z.enum(["server_managed", "custom_byok"]).optional(),
		byokProvider: aiProviderIdSchema.optional(),
		byokApiKey: z.string().max(500).optional(),
		byokModel: z.string().max(200).optional(),
		byokBaseUrl: z.string().max(500).optional(),
		speedMode: z.enum(["turbo", "deep_reasoning"]).optional(),
		showThinkingProcess: z.boolean().optional(),
		showTypingAnimation: z.boolean().optional(),
		clinicalSpecialization: z.enum(["therapy", "orthopedics", "surgery", "orthodontics", "perio", "pediatric"]).optional(),
		diaryTemplate: z.enum(["soap", "treatment_diary", "clinical_protocol", "express"]).optional(),
		customDoctorInstructions: z.string().max(8000).optional(),
		granularPermissions: granularPermissionsPatchSchema.optional(),
		temperature: z.number().min(0).max(2).optional(),
		contextLimitTokens: z.number().int().positive().optional(),
		runtimeMode: z.enum(["web_browser", "desktop_native", "android_capacitor", "chairside_tablet", "mobile_tablet"]).optional(),
		interactionMode: z.enum(["agent", "chat"]).optional(),
		speechEngine: z.enum(["gemini_live", "whisper", "web_speech"]).optional(),
		autoSaveDrafts: z.boolean().optional(),
		webSpeechSensitivity: z.enum(["high", "normal", "low"]).optional(),
		maskPhiData: z.boolean().optional(),
		hasByokApiKey: z.boolean().optional(),
		apiKeyMasked: z.string().max(200).nullable().optional(),
		globalDictationHotkey: z.string().max(100).optional(),
		autoMicOnAppointmentOpen: z.boolean().optional(),
		ttsAutoSpeak: z.boolean().optional(),
		localDropzonePath: z.string().max(500).optional(),
		gloveModeTouchTarget: z.boolean().optional(),
		screenWakeLock: z.boolean().optional(),
		hapticFeedbackEnabled: z.boolean().optional(),
		pinnedThreadIds: z.array(z.string().max(128)).max(200).optional(),
	})
	.strict();

class AgentSettingsHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "AgentSettingsError"),
		);
		this.name = "AgentSettingsHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleAgentSettingsMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof AgentSettingsHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

export async function registerAgentSettingsAndMemoryRoutes(
	server: FastifyInstance,
): Promise<void> {
	// ─── POST /api/agent/validate-key ──────────────────────────────────────────
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/validate-key",
		permission: "agent.write",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ request, reply }) => {
			const bodySchema = z
				.object({
					provider: aiProviderIdSchema,
					apiKey: z.string().optional().default(""),
					model: z.string().optional(),
					baseUrl: z.string().optional(),
				})
				.strict();

			const parseResult = bodySchema.safeParse(request.body ?? {});
			if (!parseResult.success) {
				return reply.code(400).send({
					valid: false,
					message: "Некорректные параметры валидации API-ключа",
					details: parseResult.error.format(),
				});
			}

			const { provider, apiKey, model, baseUrl } = parseResult.data;
			const isLocalKeylessProvider = provider === "ollama" || provider === "local_ollama";
			if (!isLocalKeylessProvider && apiKey.trim().length === 0) {
				return reply.code(400).send({
					valid: false,
					message: "API-ключ обязателен для выбранного провайдера",
				});
			}
			if (baseUrl) {
				const ssrfCheck = await validateSsrfSafeAiBaseUrl(baseUrl, { provider });
				if (!ssrfCheck.valid) {
					return reply.code(400).send({
						valid: false,
						error: "ValidationError",
						message: ssrfCheck.error ?? "Недопустимый URL провайдера ИИ",
					});
				}
			}

			const validation = await validateUniversalApiKeyLive(
				provider,
				apiKey,
				model,
				baseUrl,
			);

			return reply.code(200).send(validation);
		},
	});

	// ─── GET /api/agent/memory ──────────────────────────────────────────────────
	defineTenantQuery(server, {
		path: "/api/agent/memory",
		permission: "agent.read",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		query: async ({ tx, principal, request, reply }) => {
			try {
				const record = await getDoctorPreferencesFromDb(
					principal.organizationId,
					principal.userId || null,
					tx,
				);
				const prefs = toPlainRecord(record?.preferences);
				const memoryFacts = Array.isArray(prefs.copilotMemoryFacts)
					? prefs.copilotMemoryFacts
					: [];

				return { memoryFacts };
			} catch (err) {
				request.log.error({ err }, "[agentSettingsAndMemoryRoutes] Failed to read memory facts from DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось загрузить память ИИ-ассистента.",
				});
			}
		},
	});

	// ─── PUT /api/agent/memory ──────────────────────────────────────────────────
	const memoryBodySchema = z
		.object({
			memoryFacts: z.array(memoryFactItemSchema).max(200),
		})
		.strict();

	defineTenantMutation(server, {
		method: "PUT",
		path: "/api/agent/memory",
		permission: "agent.write",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "required_header",
		onHandlerError: handleAgentSettingsMutationError,
		execute: async ({ tx, principal, request }) => {
			const parseResult = memoryBodySchema.safeParse(request.body ?? {});
			if (!parseResult.success) {
				throw new AgentSettingsHttpError(400, {
					error: "ValidationError",
					message: "Некорректный формат фактов клинической памяти",
					details: parseResult.error.format(),
				});
			}

			const current = await getDoctorPreferencesFromDb(
				principal.organizationId,
				principal.userId || null,
				tx,
			);
			const existingPrefs = toPlainRecord(current?.preferences);
			const nextPrefs = {
				...existingPrefs,
				copilotMemoryFacts: parseResult.data.memoryFacts,
			};

			await saveDoctorPreferencesInDb(
				principal.organizationId,
				principal.userId || null,
				nextPrefs,
				current?.specialty || "therapist",
				tx,
			);

			return {
				success: true,
				memoryFacts: parseResult.data.memoryFacts,
			};
		},
	});

	// ─── GET /api/agent/settings ────────────────────────────────────────────────
	defineTenantQuery(server, {
		path: "/api/agent/settings",
		permission: "agent.read",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		query: async ({ tx, principal }) => {
			const record = await getDoctorPreferencesFromDb(
				principal.organizationId,
				principal.userId || null,
				tx,
			);
			const vaultStatus = await getCopilotByokStatusFromVault({
				organizationId: principal.organizationId,
				userId: principal.userId || null,
				tx,
			});
			const prefs = toPlainRecord(record?.preferences);
			const settings = sanitizeCopilotSettingsForClient(prefs.copilotSettings, vaultStatus);

			return {
				ok: true,
				settings,
				specialty: record?.specialty || "therapist",
			};
		},
	});

	// ─── PUT /api/agent/settings ────────────────────────────────────────────────
	const settingsBodySchema = z
		.object({
			settings: copilotSettingsPatchSchema,
			specialty: z.string().max(100).optional(),
		})
		.strict();

	defineTenantMutation(server, {
		method: "PUT",
		path: "/api/agent/settings",
		permission: "agent.write",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "required_header",
		onHandlerError: handleAgentSettingsMutationError,
		execute: async ({ tx, principal, request }) => {
			const parseResult = settingsBodySchema.safeParse(request.body ?? {});
			if (!parseResult.success) {
				throw new AgentSettingsHttpError(400, {
					error: "ValidationError",
					message: "Некорректный формат настроек копайлота",
					details: parseResult.error.format(),
				});
			}

			const {
				byokApiKey: incomingByokApiKey,
				apiKeyMasked: _ignoredMasked,
				hasByokApiKey: _ignoredHasKey,
				...incomingRest
			} = parseResult.data.settings;

			const current = await getDoctorPreferencesFromDb(
				principal.organizationId,
				principal.userId || null,
				tx,
			);
			const existingPrefs = toPlainRecord(current?.preferences);
			const currentSettings = toPlainRecord(existingPrefs.copilotSettings);
			const existingProvider =
				typeof currentSettings.byokProvider === "string"
					? currentSettings.byokProvider
					: typeof currentSettings.provider === "string"
						? currentSettings.provider
						: undefined;
			const ssrfProvider = incomingRest.byokProvider ?? incomingRest.provider ?? existingProvider;

			if (typeof incomingRest.byokBaseUrl === "string" && incomingRest.byokBaseUrl.trim().length > 0) {
				const ssrfCheck = await validateSsrfSafeAiBaseUrl(incomingRest.byokBaseUrl.trim(), {
					provider: ssrfProvider,
				});
				if (!ssrfCheck.valid) {
					throw new AgentSettingsHttpError(400, {
						error: "ValidationError",
						message: ssrfCheck.error ?? "Недопустимый URL провайдера ИИ",
					});
				}
			}

			const nextCopilotSettings: Record<string, unknown> = {
				...currentSettings,
				...incomingRest,
			};
			// Гарантия BYOK Vault SSOT: plaintext ключ никогда не остаётся в JSONB doctor_preferences
			delete nextCopilotSettings.byokApiKey;

			if (typeof incomingByokApiKey === "string") {
				const vaultSave = await saveCopilotByokKeyInVault({
					organizationId: principal.organizationId,
					userId: principal.userId || null,
					apiKey: incomingByokApiKey,
					tx,
				});
				nextCopilotSettings.hasByokApiKey = vaultSave.configured;
				if (vaultSave.apiKeyMasked) {
					nextCopilotSettings.apiKeyMasked = vaultSave.apiKeyMasked;
				} else {
					delete nextCopilotSettings.apiKeyMasked;
				}
			} else if (typeof currentSettings.byokApiKey === "string" && currentSettings.byokApiKey.trim().length > 0) {
				const migrated = await saveCopilotByokKeyInVault({
					organizationId: principal.organizationId,
					userId: principal.userId || null,
					apiKey: currentSettings.byokApiKey,
					tx,
				});
				nextCopilotSettings.hasByokApiKey = migrated.configured;
				if (migrated.apiKeyMasked) {
					nextCopilotSettings.apiKeyMasked = migrated.apiKeyMasked;
				}
			}

			const nextPrefs = {
				...existingPrefs,
				copilotSettings: nextCopilotSettings,
			};

			const saved = await saveDoctorPreferencesInDb(
				principal.organizationId,
				principal.userId || null,
				nextPrefs,
				parseResult.data.specialty || current?.specialty || "therapist",
				tx,
			);

			const vaultStatus = await getCopilotByokStatusFromVault({
				organizationId: principal.organizationId,
				userId: principal.userId || null,
				tx,
			});
			const savedPrefs = toPlainRecord(saved.preferences);
			return {
				ok: true,
				settings: sanitizeCopilotSettingsForClient(savedPrefs.copilotSettings, vaultStatus),
			};
		},
	});
};
