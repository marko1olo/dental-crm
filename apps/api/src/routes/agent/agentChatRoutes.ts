/**
 * agentChatRoutes.ts — Autonomous Clinical Dental AI Agent: Chat & SSE ReAct Stream
 * Mandate 8b: Submodule decomposed from monolith agentRoutes.ts (< 300 lines).
 */

import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { getRequestIdentity } from "../../security/identity.js";
import type { TenantDb } from "../../db/client.js";
import {
	buildDeterministicActionReport,
	runAgentHarness,
	type AgentHarnessEvent,
} from "../../ai/agentHarness.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	runWithAiPrivacyContext,
} from "../../ai/privacy/index.js";
import type { AgentStepOutcome, AgentTurnSummary, GranularAgentPermissions } from "../../ai/harness/harnessTypes.js";
import type { AgentRuntimeMode } from "../../ai/dentalTools.js";
import type { AgentRouterChatMessage } from "../../ai/agentRouterClient.js";
import { defaultCopilotActionManager } from "../../ai/copilotActionManager.js";
import { getDoctorPreferencesFromDb } from "../../db/doctorPreferencesQuery.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { copilotMessages, copilotSessions } from "../../db/schema/copilot.js";
import { clinics, organizations } from "../../db/schema/auth.js";
import { patientDrugAllergies, patients } from "../../db/schema/patients.js";
import { getClinicTodayYmd, isValidIanaTimeZone, DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	getSessionTaintLabels,
	markSessionUntrustedTainted,
} from "../../ai/c1c4/untrustedDataGuard.js";
import {
	appendCopilotEventInTx,
	persistSessionTaintedLabels,
	registerActiveCopilotRun,
	unregisterActiveCopilotRun,
} from "../../ai/session/copilotEventLogDb.js";
import { addMessageToDb } from "../../ai/session/copilotMessageDb.js";
import { getOrCreateSessionInDb } from "../../ai/session/copilotSessionDb.js";
import { AI_PROVIDER_ID_SCHEMA, formatEffectiveMaterialStackHint, resolveEffectiveMaterialStack } from "@dental/shared";
import { getDoctorClinicalStyleProfile, getDoctorStylePromptHintForHarness } from "../../ai/memory/doctorClinicalStyleService.js";
import { readClinicMaterialStackLayers } from "../../services/settings/clinicMaterialStackService.js";
import {
	ensureValidUuid,
	isForeignUserSession,
	normalizeOptionalRuntimeMode,
	UUID_REGEX,
} from "../../ai/session/copilotSessionTypes.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
import { createResponseCloseAbortScope } from "../../lib/outboundCircuitBreaker.js";
import { schedulePostTurnMemoryEvaluation } from "../../ai/router/memoryCandidateFilter.js";
import { generateUuidV7 } from "../../services/lanMeshModules/lanMeshEnvelope.pure.js";
import {
	migrateLegacyCopilotByokToVault,
	resolveCopilotByokKeyFromVault,
} from "./copilotByokVault.js";

const tolerantUuid = z.string().optional().transform((val) => {
	if (!val) return undefined;
	const trimmed = val.trim();
	return UUID_REGEX.test(trimmed) ? trimmed : undefined;
});

const agentToolCallSchema = z
	.object({
		id: z.string().optional(),
		type: z.string().optional(),
		function: z
			.object({
				name: z.string().optional(),
				arguments: z.string().optional(),
			})
			.strict()
			.optional(),
	})
	.strict();

const chatMessageSchema = z
	.object({
		role: z.enum(["system", "user", "assistant", "tool"]),
		content: z.string().max(100_000).nullable().optional(),
		name: z.string().optional(),
		tool_call_id: z.string().optional(),
		tool_calls: z.array(agentToolCallSchema).optional(),
	})
	.strict();

const granularPermissionsSchema = z
	.object({
		autoApproveFileReads: z.boolean().optional(),
		autoApproveFileWrites: z.boolean().optional(),
		autoApproveClinicalMutations: z.boolean().optional(),
		autoApproveFinancialDrafts: z.boolean().optional(),
		autoApproveExternalSoftware: z.boolean().optional(),
	})
	.strict();

const uiContextSchema = z
	.object({
		view: z.string().max(80).optional(),
		viewLabel: z.string().max(120).optional(),
		userRole: z.string().max(64).optional(),
		clinicMode: z.string().max(64).optional(),
		isSoloDoctor: z.boolean().optional(),
		clinicTimezone: z.string().max(64).optional(),
		todayDateKey: z.string().max(16).optional(),
		patientBirthDate: z.string().max(16).optional(),
		activeDoctor: z.string().max(160).optional(),
		todayScheduleSummary: z.string().max(600).optional(),
		activeSurfaceSnapshot: z
			.object({
				studioKind: z.string().max(80).optional(),
				subTab: z.string().max(80).optional(),
				entityId: z.string().max(120).optional(),
				entityType: z.string().max(80).optional(),
				periodFilter: z.string().max(80).optional(),
				activeShiftId: z.string().max(120).optional(),
				activeStudyUid: z.string().max(160).optional(),
				lastUiError: z.string().max(400).optional(),
			})
			.strict()
			.optional(),
		toothFormula: z.record(z.string(), z.string().max(120)).optional(),
		diagnosesByTooth: z.record(z.string(), z.string().max(240)).optional(),
		selectedTeeth: z.array(z.number().int().min(11).max(85)).max(52).optional(),
		clinicalEmkContext: z
			.object({
				complaints: z.string().max(1000).optional(),
				anamnesis: z.string().max(1000).optional(),
				objectiveStatus: z.string().max(1000).optional(),
				diagnosis: z.string().max(500).optional(),
				treatmentPlan: z.string().max(1500).optional(),
				recommendations: z.string().max(1000).optional(),
			})
			.strict()
			.optional(),
		focusedEntity: z
			.object({
				kind: z.string().min(1).max(48),
				id: z.string().max(120).nullable().optional(),
				label: z.string().min(1).max(240),
				summary: z.string().max(500).nullable().optional(),
			})
			.strict()
			.nullable()
			.optional(),
		additionalContext: z
			.object({
				treatmentPlansCount: z.number().int().min(0).max(10_000).optional(),
				openTasksCount: z.number().int().min(0).max(10_000).optional(),
				openModalKind: z.string().max(80).optional(),
				openModalSubTab: z.string().max(80).optional(),
				modalStackDepth: z.number().int().min(0).max(20).optional(),
			})
			.passthrough()
			.optional(),
	})
	.strict();

export const agentChatBodySchema = z
	.object({
		messages: z.array(chatMessageSchema).min(1, "Массив сообщений не может быть пустым").max(200, "Слишком длинная история сообщений"),
		patientId: tolerantUuid,
		activeVisitId: tolerantUuid,
		sessionId: z.string().optional(),
		conversationId: z.string().optional(),
		stream: z.boolean().optional().default(false),
		runtimeMode: z.enum(["web_browser", "desktop_native", "android_capacitor", "chairside_tablet", "mobile_tablet"]).optional(),
		interactionMode: z.enum(["agent", "chat"]).optional().default("agent"),
		maskPhiData: z.boolean().optional(),
		enableAutoCompaction: z.boolean().optional(),
		forceCompact: z.boolean().optional(),
		compactThresholdTokens: z.number().int().positive().optional(),
		slidingWindowRetainedTurns: z.number().int().positive().optional(),
		initialSummary: z.string().optional(),
		trustLevel: z.enum(["confirm_all", "balanced", "autonomous"]).optional(),
		granularPermissions: granularPermissionsSchema.optional(),
		customInstructions: z.string().optional(),
		memoryFacts: z.array(z.string().max(2000)).max(200).optional(),
		doctorSpecialization: z.string().optional(),
		speedMode: z.enum(["turbo", "deep_reasoning"]).optional(),
		activeTooth: z.number().int().min(11).max(85).nullable().optional(),
		patientAllergies: z.array(z.string()).optional(),
		allergies: z.array(z.string()).optional(),
		somaticHistory: z.union([z.string(), z.array(z.string())]).optional(),
		fallbackToDeterministicAgent: z.boolean().optional(),
		modelRoutingMode: z.enum(["server_managed", "custom_byok"]).optional(),
		byokProvider: AI_PROVIDER_ID_SCHEMA.optional(),
		byokApiKey: z.string().max(500).optional(),
		byokModel: z.string().optional(),
		byokBaseUrl: z.string().max(500).optional(),
		temperature: z.number().min(0).max(2).optional(),
		contextLimitTokens: z.number().int().positive().optional(),
		showTypingAnimation: z.boolean().optional(),
		localDropzonePath: z.string().max(500).optional(),
		uiContext: uiContextSchema.optional(),
	})
	.strict();

export function formatSseMessage(event: string, data: unknown): string {
	return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function isLoopbackIp(ip: string | undefined): boolean {
	if (!ip) return false;
	const normalized = ip.trim().toLowerCase();
	return (
		normalized === "127.0.0.1" ||
		normalized === "::1" ||
		normalized === "::ffff:127.0.0.1" ||
		normalized === "localhost"
	);
}

export function isDesktopAttested(
	request: FastifyRequest,
	options?: { readonly allowUnattestedDevDesktop?: boolean | undefined },
): boolean {
	const secret = process.env.DENTE_DESKTOP_ATTESTATION_SECRET?.trim();
	if (!secret) {
		return options?.allowUnattestedDevDesktop === true;
	}
	const rawHeader = request.headers["x-dente-loopback-attest"];
	const provided = typeof rawHeader === "string" ? rawHeader.trim() : "";
	if (!provided) return false;
	const a = Buffer.from(provided, "utf8");
	const b = Buffer.from(secret, "utf8");
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

function hasForeignForwardedFor(request: FastifyRequest): boolean {
	const raw = request.headers["x-forwarded-for"];
	const header = Array.isArray(raw) ? raw.join(",") : raw;
	if (typeof header !== "string" || !header.trim()) return false;
	const parts = header
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	return parts.some((ip) => !isLoopbackIp(ip));
}

export function resolveRuntimeMode(
	request: FastifyRequest,
	bodyRuntimeMode?: string,
): AgentRuntimeMode {
	const headerRuntime = request.headers["x-agent-runtime"];
	const capacitorHeader = request.headers["x-capacitor-platform"];
	const requestedMode =
		bodyRuntimeMode ??
		(typeof headerRuntime === "string" ? headerRuntime : undefined);

	if (
		requestedMode === "android_capacitor" ||
		(typeof capacitorHeader === "string" && capacitorHeader.toLowerCase() === "android")
	) {
		return "android_capacitor";
	}

	const serverAllowsDesktop =
		process.env.IS_DESKTOP_EXE === "true" ||
		process.env.WORKSTATION_MODE === "true";
	const remoteIp = request.socket?.remoteAddress;
	if (
		!serverAllowsDesktop ||
		!isLoopbackIp(remoteIp) ||
		hasForeignForwardedFor(request) ||
		!isDesktopAttested(request)
	) {
		return "web_browser";
	}
	if (
		requestedMode === "web_browser" ||
		requestedMode === "chairside_tablet" ||
		requestedMode === "mobile_tablet"
	) {
		return "web_browser";
	}
	return "desktop_native";
}

const rawRecordSchema = z.record(z.string(), z.unknown());
const chatRouteParamsSchema = z.object({ sessionId: z.string().optional() }).strict();

function readOptionalStringProp(obj: Record<string, unknown>, key: string): string | undefined {
	const value = obj[key];
	return typeof value === "string" ? value : undefined;
}

export function normalizeIncomingBody(
	rawBody: unknown,
	params?: { sessionId?: string | undefined } | undefined,
	headers?: FastifyRequest["headers"] | undefined,
): Record<string, unknown> {
	const parsedRaw = rawRecordSchema.safeParse(rawBody);
	const b: Record<string, unknown> = parsedRaw.success ? { ...parsedRaw.data } : {};
	if (!Array.isArray(b.messages)) {
		const text = (
			readOptionalStringProp(b, "content") ??
			readOptionalStringProp(b, "message") ??
			readOptionalStringProp(b, "text") ??
			""
		).trim();
		if (text) {
			b.messages = [{ role: "user", content: text }];
		}
	}
	delete b.content;
	delete b.message;
	delete b.text;

	if (params?.sessionId && !b.sessionId && !b.conversationId) {
		b.sessionId = params.sessionId;
	}
	const accept = headers?.accept;
	if (
		b.stream === undefined &&
		((typeof accept === "string" && accept.includes("text/event-stream")) || Boolean(params?.sessionId))
	) {
		b.stream = true;
	}
	return b;
}

function toAgentRouterMessages(
	messages: z.infer<typeof chatMessageSchema>[],
): AgentRouterChatMessage[] {
	return messages.map((msg) => {
		const mapped: AgentRouterChatMessage = {
			role: msg.role,
		};
		if (msg.content !== undefined) mapped.content = msg.content;
		if (msg.name !== undefined) mapped.name = msg.name;
		if (msg.tool_call_id !== undefined) mapped.tool_call_id = msg.tool_call_id;
		if (msg.tool_calls && msg.tool_calls.length > 0) {
			const toolCalls = msg.tool_calls.flatMap((tc) => {
				if (
					typeof tc.id !== "string" ||
					tc.type !== "function" ||
					!tc.function ||
					typeof tc.function.name !== "string" ||
					typeof tc.function.arguments !== "string"
				) {
					return [];
				}
				return [
					{
						id: tc.id,
						type: "function" as const,
						function: {
							name: tc.function.name,
							arguments: tc.function.arguments,
						},
					},
				];
			});
			if (toolCalls.length > 0) mapped.tool_calls = toolCalls;
		}
		return mapped;
	});
}

function extractMemoryFactStrings(rawFacts: unknown): string[] | undefined {
	if (!Array.isArray(rawFacts) || rawFacts.length === 0) return undefined;
	const facts: string[] = [];
	for (const item of rawFacts) {
		if (typeof item === "string" && item.trim()) {
			facts.push(item.trim());
		} else if (isPlainRecord(item) && typeof item.fact === "string") {
			const factText = item.fact.trim();
			if (factText) facts.push(factText);
		}
	}
	return facts.length > 0 ? facts : undefined;
}

export async function loadAgentChatContextFromDb(params: {
	organizationId: string;
	clinicId?: string | null | undefined;
	doctorId: string | undefined;
	sessionId: string | undefined;
	patientId?: string | undefined;
	incomingMessages: AgentRouterChatMessage[];
	logger: FastifyRequest["log"];
	runReadTx?: (<T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>) | undefined;
}): Promise<{
	mergedMessages: AgentRouterChatMessage[];
	initialSummary: string | undefined;
	defaultTrustLevel: "confirm_all" | "balanced" | "autonomous" | undefined;
	defaultGranularPermissions: GranularAgentPermissions | undefined;
	defaultCustomInstructions: string | undefined;
	defaultMemoryFacts: string[] | undefined;
	defaultDoctorSpecialization: string | undefined;
	defaultSpeedMode: "turbo" | "deep_reasoning" | undefined;
	defaultMaskPhiData: boolean | undefined;
	defaultModelRoutingMode: "server_managed" | "custom_byok" | undefined;
	defaultByokProvider: string | undefined;
	defaultByokApiKey: string | undefined;
	legacyByokToMigrate: string | undefined;
	patientFullName: string | undefined;
	patientBirthDate: string | undefined;
	patientDbAllergies: string[] | undefined;
	clinicMode: string | undefined;
	clinicTimezone: string | undefined;
	defaultByokModel: string | undefined;
	defaultByokBaseUrl: string | undefined;
	defaultTemperature: number | undefined;
	defaultContextLimitTokens: number | undefined;
	defaultShowTypingAnimation: boolean | undefined;
	defaultRuntimeMode: AgentRuntimeMode | undefined;
	previousRuntimeMode: AgentRuntimeMode | undefined;
	defaultLocalDropzonePath: string | undefined;
	doctorStylePrompt: string | undefined;
	taintedLabels: string[];
	sessionAccessDenied?: boolean | undefined;
	sessionDeleted?: boolean | undefined;
}> {
	const result: {
		mergedMessages: AgentRouterChatMessage[];
		initialSummary: string | undefined;
		defaultTrustLevel: "confirm_all" | "balanced" | "autonomous" | undefined;
		defaultGranularPermissions: GranularAgentPermissions | undefined;
		defaultCustomInstructions: string | undefined;
		defaultMemoryFacts: string[] | undefined;
		defaultDoctorSpecialization: string | undefined;
		defaultSpeedMode: "turbo" | "deep_reasoning" | undefined;
		defaultMaskPhiData: boolean | undefined;
		defaultModelRoutingMode: "server_managed" | "custom_byok" | undefined;
		defaultByokProvider: string | undefined;
		defaultByokApiKey: string | undefined;
		legacyByokToMigrate: string | undefined;
		patientFullName: string | undefined;
		patientBirthDate: string | undefined;
		patientDbAllergies: string[] | undefined;
		clinicMode: string | undefined;
		clinicTimezone: string | undefined;
		defaultByokModel: string | undefined;
		defaultByokBaseUrl: string | undefined;
		defaultTemperature: number | undefined;
		defaultContextLimitTokens: number | undefined;
		defaultShowTypingAnimation: boolean | undefined;
		defaultRuntimeMode: AgentRuntimeMode | undefined;
		previousRuntimeMode: AgentRuntimeMode | undefined;
		defaultLocalDropzonePath: string | undefined;
		doctorStylePrompt: string | undefined;
		taintedLabels: string[];
		sessionAccessDenied?: boolean | undefined;
		sessionDeleted?: boolean | undefined;
	} = {
		mergedMessages: params.incomingMessages,
		initialSummary: undefined,
		defaultTrustLevel: undefined,
		defaultGranularPermissions: undefined,
		defaultCustomInstructions: undefined,
		defaultMemoryFacts: undefined,
		defaultDoctorSpecialization: undefined,
		defaultSpeedMode: undefined,
		defaultMaskPhiData: undefined,
		defaultModelRoutingMode: undefined,
		defaultByokProvider: undefined,
		defaultByokApiKey: undefined,
		legacyByokToMigrate: undefined,
		patientFullName: undefined,
		patientBirthDate: undefined,
		patientDbAllergies: undefined,
		clinicMode: undefined,
		clinicTimezone: undefined,
		defaultByokModel: undefined,
		defaultByokBaseUrl: undefined,
		defaultTemperature: undefined,
		defaultContextLimitTokens: undefined,
		defaultShowTypingAnimation: undefined,
		defaultRuntimeMode: undefined,
		previousRuntimeMode: undefined,
		defaultLocalDropzonePath: undefined,
		doctorStylePrompt: undefined,
		taintedLabels: [],
	};

	try {
		const executeRead =
			params.runReadTx ??
			(<T>(fn: (tx: TenantDb) => Promise<T>) =>
				withTenantReadCtx(params.organizationId, fn));
		await executeRead(async (tx) => {
			const prefRecord = await getDoctorPreferencesFromDb(
				params.organizationId,
				params.doctorId ?? null,
				tx,
			);
			const prefs = toPlainRecord(prefRecord?.preferences);
			const copilotSettings = isPlainRecord(prefs.copilotSettings)
				? prefs.copilotSettings
				: undefined;

			const vaultSecret = await resolveCopilotByokKeyFromVault({
				organizationId: params.organizationId,
				userId: params.doctorId ?? null,
				tx,
			});
			if (vaultSecret) {
				result.defaultByokApiKey = vaultSecret.plaintext;
			}

			if (copilotSettings) {
				if (
					copilotSettings.trustLevel === "confirm_all" ||
					copilotSettings.trustLevel === "balanced" ||
					copilotSettings.trustLevel === "autonomous"
				) {
					result.defaultTrustLevel = copilotSettings.trustLevel;
				}
				if (copilotSettings.granularPermissions && typeof copilotSettings.granularPermissions === "object") {
					const parsedPerms = granularPermissionsSchema.safeParse(copilotSettings.granularPermissions);
					if (parsedPerms.success) {
						result.defaultGranularPermissions = parsedPerms.data;
					}
				}
				if (typeof copilotSettings.customDoctorInstructions === "string" && copilotSettings.customDoctorInstructions.trim()) {
					result.defaultCustomInstructions = copilotSettings.customDoctorInstructions.trim();
				}
				if (typeof copilotSettings.clinicalSpecialization === "string" && copilotSettings.clinicalSpecialization.trim()) {
					result.defaultDoctorSpecialization = copilotSettings.clinicalSpecialization.trim();
				}
				if (copilotSettings.speedMode === "turbo" || copilotSettings.speedMode === "deep_reasoning") {
					result.defaultSpeedMode = copilotSettings.speedMode;
				}
				if (typeof copilotSettings.maskPhiData === "boolean") {
					result.defaultMaskPhiData = copilotSettings.maskPhiData;
				}
				if (copilotSettings.modelRoutingMode === "server_managed" || copilotSettings.modelRoutingMode === "custom_byok") {
					result.defaultModelRoutingMode = copilotSettings.modelRoutingMode;
				}
				if (typeof copilotSettings.byokProvider === "string" && copilotSettings.byokProvider.trim()) {
					result.defaultByokProvider = copilotSettings.byokProvider.trim();
				}
				if (typeof copilotSettings.byokApiKey === "string" && copilotSettings.byokApiKey.trim()) {
					const legacyKey = copilotSettings.byokApiKey.trim();
					if (!result.defaultByokApiKey) {
						result.defaultByokApiKey = legacyKey;
					}
					result.legacyByokToMigrate = legacyKey;
				}
				if (typeof copilotSettings.byokModel === "string" && copilotSettings.byokModel.trim()) {
					result.defaultByokModel = copilotSettings.byokModel.trim();
				}
				if (typeof copilotSettings.byokBaseUrl === "string" && copilotSettings.byokBaseUrl.trim()) {
					result.defaultByokBaseUrl = copilotSettings.byokBaseUrl.trim();
				}
				if (
					typeof copilotSettings.temperature === "number" &&
					Number.isFinite(copilotSettings.temperature) &&
					copilotSettings.temperature >= 0 &&
					copilotSettings.temperature <= 2
				) {
					result.defaultTemperature = copilotSettings.temperature;
				}
				if (
					typeof copilotSettings.contextLimitTokens === "number" &&
					Number.isInteger(copilotSettings.contextLimitTokens) &&
					copilotSettings.contextLimitTokens > 0
				) {
					result.defaultContextLimitTokens = copilotSettings.contextLimitTokens;
				}
				if (typeof copilotSettings.showTypingAnimation === "boolean") {
					result.defaultShowTypingAnimation = copilotSettings.showTypingAnimation;
				}
				if (
					copilotSettings.runtimeMode === "web_browser" ||
					copilotSettings.runtimeMode === "desktop_native" ||
					copilotSettings.runtimeMode === "android_capacitor"
				) {
					result.defaultRuntimeMode = copilotSettings.runtimeMode;
				}
				if (
					typeof copilotSettings.localDropzonePath === "string" &&
					copilotSettings.localDropzonePath.trim().length > 0
				) {
					result.defaultLocalDropzonePath = copilotSettings.localDropzonePath.trim();
				}
			}

			result.defaultMemoryFacts = extractMemoryFactStrings(prefs.copilotMemoryFacts);
			const doctorHint = params.doctorId
				? await getDoctorStylePromptHintForHarness(
						tx,
						params.organizationId,
						params.doctorId,
					)
				: undefined;
			const doctorStyleProfile = params.doctorId
				? await getDoctorClinicalStyleProfile(
						tx,
						params.organizationId,
						params.doctorId,
					)
				: null;
			const materialStackLayers = await readClinicMaterialStackLayers(
				tx,
				params.organizationId,
				params.clinicId ?? undefined,
			);
			const materialStackHint = formatEffectiveMaterialStackHint(
				resolveEffectiveMaterialStack({
					doctorStyle: doctorStyleProfile,
					branchStack: materialStackLayers.branchStack,
					orgStack: materialStackLayers.orgStack,
				}),
			);
			const combinedStyleParts = [doctorHint?.trim() ?? "", materialStackHint.trim()].filter(
				(part) => part.length > 0,
			);
			if (combinedStyleParts.length > 0) {
				result.doctorStylePrompt = combinedStyleParts.join(" ");
			}

			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, params.organizationId))
				.limit(1);
			if (orgRow?.clinicMode) {
				result.clinicMode = orgRow.clinicMode;
			}

			const [clinicRow] = await tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, params.organizationId))
				.limit(1);
			if (clinicRow?.timezone && isValidIanaTimeZone(clinicRow.timezone)) {
				result.clinicTimezone = clinicRow.timezone.trim();
			}

			if (params.patientId && UUID_REGEX.test(params.patientId)) {
				const [patientRow] = await tx
					.select({
						fullName: patients.fullName,
						birthDate: patients.birthDate,
					})
					.from(patients)
					.where(
						and(
							eq(patients.id, params.patientId),
							eq(patients.organizationId, params.organizationId),
						),
					)
					.limit(1);
				if (patientRow?.fullName && patientRow.fullName.trim().length > 0) {
					result.patientFullName = patientRow.fullName.trim();
				}
				if (patientRow?.birthDate) {
					result.patientBirthDate = String(patientRow.birthDate).slice(0, 10);
				}

				const allergyRows = await tx
					.select({
						allergenGroup: patientDrugAllergies.allergenGroup,
						drugInnLatin: patientDrugAllergies.drugInnLatin,
						reactionSeverity: patientDrugAllergies.reactionSeverity,
					})
					.from(patientDrugAllergies)
					.where(
						and(
							eq(patientDrugAllergies.organizationId, params.organizationId),
							eq(patientDrugAllergies.patientId, params.patientId),
						),
					)
					.limit(20);
				if (allergyRows.length > 0) {
					result.patientDbAllergies = allergyRows.map((a) => {
						const label = a.drugInnLatin ? `${a.allergenGroup} (${a.drugInnLatin})` : a.allergenGroup;
						return a.reactionSeverity ? `${label} [${a.reactionSeverity}]` : label;
					});
				}
			}

			if (params.sessionId && UUID_REGEX.test(params.sessionId)) {
				const [existingSession] = await tx
					.select({
						id: copilotSessions.id,
						userId: copilotSessions.userId,
						deletedAt: copilotSessions.deletedAt,
						summary: copilotSessions.summary,
						lastRuntimeMode: copilotSessions.lastRuntimeMode,
						taintedLabels: copilotSessions.taintedLabels,
					})
					.from(copilotSessions)
					.where(
						and(
							eq(copilotSessions.id, params.sessionId),
							eq(copilotSessions.organizationId, params.organizationId),
						),
					)
					.limit(1);

				if (existingSession) {
					if (isForeignUserSession(existingSession.userId, params.doctorId)) {
						result.sessionAccessDenied = true;
						return;
					}
					if (existingSession.deletedAt !== null) {
						result.sessionDeleted = true;
						return;
					}
					if (existingSession.summary) {
						result.initialSummary = existingSession.summary;
					}
					const sessionLastMode = normalizeOptionalRuntimeMode(existingSession.lastRuntimeMode);
					if (sessionLastMode) {
						result.previousRuntimeMode = sessionLastMode;
					}
					if (Array.isArray(existingSession.taintedLabels)) {
						result.taintedLabels = existingSession.taintedLabels
							.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
							.map((item) => item.trim());
					}
					if (params.incomingMessages.length <= 1) {
						const dbRows = await tx
							.select({
								role: copilotMessages.role,
								content: copilotMessages.content,
								toolCalls: copilotMessages.toolCalls,
								runtimeMode: copilotMessages.runtimeMode,
							})
							.from(copilotMessages)
							.where(
								and(
									eq(copilotMessages.sessionId, params.sessionId),
									eq(copilotMessages.organizationId, params.organizationId),
								),
							)
							.orderBy(desc(copilotMessages.createdAt))
							.limit(60);

						if (dbRows.length > 0) {
							if (!result.previousRuntimeMode) {
								for (const row of dbRows) {
									const rowMode = normalizeOptionalRuntimeMode(row.runtimeMode);
									if (rowMode) {
										result.previousRuntimeMode = rowMode;
										break;
									}
								}
							}
							const orderedHistory: AgentRouterChatMessage[] = [];
							const filteredRows = dbRows
								.reverse()
								.filter(
									(r): r is { role: "system" | "user" | "assistant" | "tool"; content: string; toolCalls: unknown; runtimeMode: string | null } =>
										(r.role === "system" || r.role === "user" || r.role === "assistant" || r.role === "tool") &&
										typeof r.content === "string",
								);
							for (let rowIdx = 0; rowIdx < filteredRows.length; rowIdx += 1) {
								const r = filteredRows[rowIdx];
								if (!r) continue;
								if (r.role === "assistant" && Array.isArray(r.toolCalls) && r.toolCalls.length > 0) {
									const validCalls = r.toolCalls.filter(isPlainRecord);
									const synthesizedToolCalls: NonNullable<AgentRouterChatMessage["tool_calls"]> = [];
									const synthesizedToolResults: AgentRouterChatMessage[] = [];
									for (let tcIdx = 0; tcIdx < validCalls.length; tcIdx += 1) {
										const tc = validCalls[tcIdx];
										if (!tc) continue;
										const toolName =
											typeof tc.tool === "string" && tc.tool.trim()
												? tc.tool.trim()
												: typeof tc.toolName === "string" && tc.toolName.trim()
													? tc.toolName.trim()
													: "";
										if (!toolName) continue;
										const callId =
											typeof tc.callId === "string" && tc.callId.trim()
												? tc.callId.trim()
												: typeof tc.id === "string" && tc.id.trim()
													? tc.id.trim()
													: `hist_${rowIdx}_${tcIdx}`;
										const argsRaw = isPlainRecord(tc.args)
											? JSON.stringify(tc.args)
											: typeof tc.arguments === "string"
												? tc.arguments
												: "{}";
										synthesizedToolCalls.push({
											id: callId,
											type: "function",
											function: {
												name: toolName,
												arguments: argsRaw,
											},
										});
										const rawRes =
											typeof tc.result === "string"
												? tc.result
												: tc.result !== undefined
													? JSON.stringify(tc.result)
													: '{"ok":true}';
										synthesizedToolResults.push({
											role: "tool",
											tool_call_id: callId,
											name: toolName,
											content: rawRes.length > 1200 ? `${rawRes.slice(0, 1200)}…` : rawRes,
										});
									}
									if (synthesizedToolCalls.length > 0) {
										orderedHistory.push({
											role: "assistant",
											content: r.content.trim() ? "" : "",
											tool_calls: synthesizedToolCalls,
										});
										orderedHistory.push(...synthesizedToolResults);
										if (r.content.trim()) {
											orderedHistory.push({ role: "assistant", content: r.content });
										}
										continue;
									}
								}
								orderedHistory.push({ role: r.role, content: r.content });
							}

							const firstIncoming = params.incomingMessages[0];
							const lastStored = orderedHistory[orderedHistory.length - 1];
							const isDuplicateLast =
								Boolean(firstIncoming) &&
								Boolean(lastStored) &&
								lastStored?.role === firstIncoming?.role &&
								(lastStored?.content ?? "") === (firstIncoming?.content ?? "");

							result.mergedMessages = isDuplicateLast
								? orderedHistory
								: [...orderedHistory, ...params.incomingMessages];
						}
					} else if (!result.previousRuntimeMode) {
						const recentModeRows = await tx
							.select({ runtimeMode: copilotMessages.runtimeMode })
							.from(copilotMessages)
							.where(
								and(
									eq(copilotMessages.sessionId, params.sessionId),
									eq(copilotMessages.organizationId, params.organizationId),
								),
							)
							.orderBy(desc(copilotMessages.createdAt))
							.limit(8);
						for (const row of recentModeRows) {
							const rowMode = normalizeOptionalRuntimeMode(row.runtimeMode);
							if (rowMode) {
								result.previousRuntimeMode = rowMode;
								break;
							}
						}
					}
				}
			}
		});
	} catch (err) {
		params.logger.warn(
			{ err, organizationId: params.organizationId, sessionId: params.sessionId },
			"[agentChatRoutes] Failed to hydrate copilot context from PostgreSQL, continuing with opt-in privacy defaults",
		);
	}

	return result;
}

export async function registerAgentChatRoutes(
	server: FastifyInstance,
): Promise<void> {
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/agent/chat",
		permission: "agent.write",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "Unauthorized",
					message: "Требуется авторизация клиники",
				});
			}

			const parsedParams = chatRouteParamsSchema.safeParse(request.params ?? {});
			const normalizedBody = normalizeIncomingBody(
				request.body,
				parsedParams.success ? parsedParams.data : undefined,
				request.headers,
			);

			const parseResult = agentChatBodySchema.safeParse(normalizedBody);
			if (!parseResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректное тело запроса для агента",
					details: parseResult.error.format(),
				});
			}

			const body = parseResult.data;
			const doctorId = principal?.userId || undefined;
			const rawSessionId = body.sessionId || body.conversationId;
			const effectiveSessionId = ensureValidUuid(rawSessionId);

			const hydratedContext = await loadAgentChatContextFromDb({
				organizationId,
				doctorId,
				sessionId: effectiveSessionId,
				patientId: body.patientId,
				incomingMessages: toAgentRouterMessages(body.messages),
				logger: request.log,
				runReadTx,
			});
			if (hydratedContext.sessionAccessDenied) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Нет доступа к диалогу другого сотрудника",
				});
			}
			if (hydratedContext.sessionDeleted) {
				return reply.code(404).send({
					error: "NotFound",
					message: "Диалог был удалён",
				});
			}
			if (hydratedContext.legacyByokToMigrate) {
				await migrateLegacyCopilotByokToVault({
					organizationId,
					userId: doctorId ?? null,
					legacyApiKey: hydratedContext.legacyByokToMigrate,
				}).catch((err: unknown) => {
					request.log.warn(
						{ err, organizationId },
						"[agentChatRoutes] Legacy BYOK auto-migration to Vault failed",
					);
				});
			}
			const knownPiiNames = hydratedContext.patientFullName
				? [hydratedContext.patientFullName]
				: undefined;
			const mergedAllergiesSet = new Set<string>();
			for (const item of body.patientAllergies ?? body.allergies ?? []) {
				const trimmed = item.trim();
				if (trimmed) mergedAllergiesSet.add(trimmed);
			}
			for (const item of hydratedContext.patientDbAllergies ?? []) {
				const trimmed = item.trim();
				if (trimmed) mergedAllergiesSet.add(trimmed);
			}
			const mergedPatientAllergies = mergedAllergiesSet.size > 0 ? Array.from(mergedAllergiesSet) : undefined;
			const effectiveClinicMode = hydratedContext.clinicMode ?? "clinic_standard";
			const effectiveClinicTimezone =
				hydratedContext.clinicTimezone ??
				(body.uiContext?.clinicTimezone && isValidIanaTimeZone(body.uiContext.clinicTimezone)
					? body.uiContext.clinicTimezone.trim()
					: DEFAULT_CLINIC_TIMEZONE);
			const effectiveTodayDateKey =
				body.uiContext?.todayDateKey ?? getClinicTodayYmd(effectiveClinicTimezone);
			const {
				clinicMode: _clientClinicMode,
				isSoloDoctor: _clientIsSolo,
				userRole: _clientUserRole,
				...safeClientUiContext
			} = body.uiContext ?? {};
			const mergedUiContext =
				body.uiContext || hydratedContext.patientBirthDate || effectiveClinicMode
					? {
							...safeClientUiContext,
							clinicTimezone: effectiveClinicTimezone,
							todayDateKey: effectiveTodayDateKey,
							clinicMode: effectiveClinicMode,
							isSoloDoctor: effectiveClinicMode === "solo_doctor",
							...(principal.role ? { userRole: principal.role } : {}),
							...(hydratedContext.patientBirthDate ? { patientBirthDate: hydratedContext.patientBirthDate } : {}),
					  }
					: undefined;
			const runtimeMode = resolveRuntimeMode(request, body.runtimeMode);
			const effectiveLocalDropzonePath = body.localDropzonePath ?? hydratedContext.defaultLocalDropzonePath;

			const firstUserContent = body.messages.find((m) => m.role === "user")?.content;
			const initialSessionSummary =
				typeof firstUserContent === "string" && firstUserContent.trim().length > 0
					? firstUserContent.trim().slice(0, 140)
					: null;

			try {
				await getOrCreateSessionInDb(effectiveSessionId, organizationId, {
					userId: doctorId ?? null,
					patientId: body.patientId ?? null,
					summary: initialSessionSummary,
					runtimeMode,
				});
			} catch (persistErr: unknown) {
				request.log.warn(
					{ err: persistErr, sessionId: effectiveSessionId },
					"[agentChatRoutes] Failed to ensure copilot session in PostgreSQL",
				);
			}

			const normalizedTrust = body.trustLevel ?? hydratedContext.defaultTrustLevel;
			const effectiveGranularPermissions = body.granularPermissions ?? hydratedContext.defaultGranularPermissions;
			const effectiveCustomInstructions = body.customInstructions ?? hydratedContext.defaultCustomInstructions;
			const effectiveMemoryFacts = body.memoryFacts ?? hydratedContext.defaultMemoryFacts;
			const effectiveDoctorSpecialization = body.doctorSpecialization ?? hydratedContext.defaultDoctorSpecialization;
			const effectiveSpeedMode = body.speedMode ?? hydratedContext.defaultSpeedMode;
			const effectiveMaskPhiData = body.maskPhiData ?? hydratedContext.defaultMaskPhiData;
			const effectiveInitialSummary = body.initialSummary ?? hydratedContext.initialSummary;
			const effectiveModelRoutingMode = body.modelRoutingMode ?? hydratedContext.defaultModelRoutingMode;
			const effectiveByokProvider = body.byokProvider ?? hydratedContext.defaultByokProvider;
			const effectiveByokApiKey =
				(body.byokApiKey && body.byokApiKey.trim().length > 0 ? body.byokApiKey.trim() : undefined) ??
				hydratedContext.defaultByokApiKey;
			const effectiveByokModel = body.byokModel ?? hydratedContext.defaultByokModel;
			const effectiveByokBaseUrl = body.byokBaseUrl ?? hydratedContext.defaultByokBaseUrl;
			const effectiveTemperature = body.temperature ?? hydratedContext.defaultTemperature;
			const effectiveContextLimitTokens = body.contextLimitTokens ?? hydratedContext.defaultContextLimitTokens;
			const effectiveShowTypingAnimation = body.showTypingAnimation ?? hydratedContext.defaultShowTypingAnimation;

			const isSseRequested =
				body.stream === true ||
				(request.headers.accept?.includes("text/event-stream") ?? false);

			const abortController = new AbortController();
			const runId = generateUuidV7();
			const requestDeviceIdRaw = request.headers["x-device-id"];
			const requestDeviceId =
				typeof requestDeviceIdRaw === "string" && requestDeviceIdRaw.trim().length > 0
					? requestDeviceIdRaw.trim().slice(0, 128)
					: undefined;

			// Hydrate persistent session taint from PostgreSQL 18 into RAM guard (RT-AG-04)
			for (const label of hydratedContext.taintedLabels) {
				markSessionUntrustedTainted(effectiveSessionId, label);
			}
			const sessionHasPersistedTaint = hydratedContext.taintedLabels.length > 0;

			const responseAbortScope = createResponseCloseAbortScope(reply.raw);
			const onResponseAbort = (): void => {
				abortController.abort();
			};
			if (responseAbortScope.signal.aborted) {
				abortController.abort();
			} else {
				responseAbortScope.signal.addEventListener("abort", onResponseAbort, {
					once: true,
				});
			}
			const cleanupResponseAbortScope = (): void => {
				responseAbortScope.signal.removeEventListener("abort", onResponseAbort);
				responseAbortScope.cleanup();
			};

			// Cross-device run lifecycle & event log helpers (RT-AG-03 / RT-AG-04)
			// Strictly short PG18 transactions outside any LLM fetch (pg.Pool max:10 safe).
			let eventLogChain: Promise<void> = Promise.resolve();
			const enqueueEventLogWrite = (task: () => Promise<void>): void => {
				eventLogChain = eventLogChain
					.then(task)
					.catch((logErr: unknown) => {
						request.log.warn(
							{ err: logErr, organizationId, sessionId: effectiveSessionId, runId },
							"[agentChatRoutes] Failed writing copilot_event_log entry",
						);
					});
			};

			const startTrackedRun = async (): Promise<void> => {
				if (!effectiveSessionId) return;
				registerActiveCopilotRun(organizationId, effectiveSessionId, runId, abortController);
				try {
					await runWriteTx(async (tx) => {
						await tx
							.update(copilotSessions)
							.set({
								runStatus: "running",
								activeRunId: runId,
								lastRuntimeMode: runtimeMode,
								...(requestDeviceId ? { lastDeviceId: requestDeviceId } : {}),
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(copilotSessions.id, effectiveSessionId),
									eq(copilotSessions.organizationId, organizationId),
									isNull(copilotSessions.deletedAt),
								),
							);
						await appendCopilotEventInTx(tx, {
							organizationId,
							sessionId: effectiveSessionId,
							userId: doctorId ?? null,
							eventType: "run_started",
							runId,
							deviceId: requestDeviceId,
							runtimeMode,
							payload: {
								runId,
								...(effectiveByokModel ? { modelId: effectiveByokModel } : {}),
								interactionMode: body.interactionMode ?? "agent",
							},
							sessionWideWs: true,
						});
					});
				} catch (runStartErr: unknown) {
					request.log.warn(
						{ err: runStartErr, organizationId, sessionId: effectiveSessionId, runId },
						"[agentChatRoutes] Failed to record run_started in copilot_event_log",
					);
				}
			};

			const finishTrackedRun = async (params: {
				status: "completed" | "failed" | "cancelled";
				toolCallsCount: number;
				iterations: number;
				errorMessage?: string | undefined;
			}): Promise<void> => {
				if (!effectiveSessionId) return;
				await eventLogChain;
				unregisterActiveCopilotRun(effectiveSessionId, runId);
				const currentTaintLabels = getSessionTaintLabels(effectiveSessionId);
				try {
					await runWriteTx(async (tx) => {
						if (currentTaintLabels.length > 0) {
							await persistSessionTaintedLabels(
								tx,
								organizationId,
								effectiveSessionId,
								currentTaintLabels,
								{
									userId: doctorId ?? null,
									deviceId: requestDeviceId,
									runtimeMode,
								},
							);
						}
						const [lockedSession] = await tx
							.select({
								runStatus: copilotSessions.runStatus,
								activeRunId: copilotSessions.activeRunId,
							})
							.from(copilotSessions)
							.where(
								and(
									eq(copilotSessions.id, effectiveSessionId),
									eq(copilotSessions.organizationId, organizationId),
									isNull(copilotSessions.deletedAt),
								),
							)
							.orderBy(asc(copilotSessions.id))
							.for("update");
						const alreadyStoppedExternally =
							lockedSession?.runStatus === "stopped" &&
							lockedSession.activeRunId === null;
						if (alreadyStoppedExternally) {
							return;
						}
						const nextDbStatus =
							params.status === "cancelled"
								? "stopped"
								: params.status === "failed"
									? "error"
									: "idle";
						await tx
							.update(copilotSessions)
							.set({
								runStatus: nextDbStatus,
								activeRunId: null,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(copilotSessions.id, effectiveSessionId),
									eq(copilotSessions.organizationId, organizationId),
									isNull(copilotSessions.deletedAt),
								),
							);
						if (params.status === "cancelled") {
							await appendCopilotEventInTx(tx, {
								organizationId,
								sessionId: effectiveSessionId,
								userId: doctorId ?? null,
								eventType: "run_stopped",
								runId,
								deviceId: requestDeviceId,
								runtimeMode,
								taintedLabels: currentTaintLabels,
								payload: {
									runId,
									requestedByDeviceId: requestDeviceId ?? "server-api",
									reason: "client_disconnected_or_aborted",
								},
								sessionWideWs: true,
							});
						} else {
							await appendCopilotEventInTx(tx, {
								organizationId,
								sessionId: effectiveSessionId,
								userId: doctorId ?? null,
								eventType: "run_finished",
								runId,
								deviceId: requestDeviceId,
								runtimeMode,
								taintedLabels: currentTaintLabels,
								payload: {
									runId,
									status: params.status,
									...(params.errorMessage ? { errorMessage: params.errorMessage.slice(0, 1000) } : {}),
									toolCallsCount: Math.max(0, Math.trunc(params.toolCallsCount)),
									iterations: Math.max(0, Math.trunc(params.iterations)),
								},
								sessionWideWs: true,
							});
						}
					});
				} catch (runFinishErr: unknown) {
					request.log.warn(
						{ err: runFinishErr, organizationId, sessionId: effectiveSessionId, runId },
						"[agentChatRoutes] Failed to finalize copilot_event_log run",
					);
				}
			};

			const privacyContext = {
				organizationId,
				userId: doctorId,
				...(effectiveMaskPhiData === true ? { privacyMode: "anonymized_cloud" as const } : {}),
				feature: "agent_copilot",
				knownPiiNames,
			};

			const lastUserPromptRaw = [...body.messages].reverse().find((m) => m.role === "user")?.content;
			const lastUserPrompt =
				typeof lastUserPromptRaw === "string" && lastUserPromptRaw.trim().length > 0
					? lastUserPromptRaw.trim()
					: null;

			// Persist user prompt BEFORE invoking runAgentHarness so history survives abort/crash
			if (effectiveSessionId && lastUserPrompt) {
				try {
					await addMessageToDb({
						sessionId: effectiveSessionId,
						organizationId,
						userId: doctorId ?? null,
						role: "user",
						content: lastUserPrompt,
						runtimeMode,
						autoCompact: false,
					});
				} catch (persistUserErr) {
					request.log.warn(
						{ err: persistUserErr, sessionId: effectiveSessionId },
						"[agentChatRoutes] Failed to persist user prompt before harness execution",
					);
				}
			}

			const persistAssistantOutcome = async (
				outcome:
					| {
							text?: string | undefined;
							toolCalls?:
								| ReadonlyArray<{
										tool: string;
										args: Record<string, unknown>;
										result: unknown;
										narrationRu?: string | undefined;
										stepOutcome?: AgentStepOutcome | undefined;
								  }>
								| undefined;
							iterations?: number | undefined;
							compacted?: boolean | undefined;
							summary?: string | undefined;
							turnSummary?: AgentTurnSummary | undefined;
					  }
					| undefined,
				modeLabel: "SSE" | "JSON",
			): Promise<void> => {
				if (!effectiveSessionId || !outcome) return;
				if (outcome.compacted && typeof outcome.summary === "string" && outcome.summary.trim().length > 0) {
					try {
						await runWriteTx(async (tx) => {
							await tx
								.update(copilotSessions)
								.set({
									summary: outcome.summary?.trim() ?? null,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(copilotSessions.id, effectiveSessionId),
										eq(copilotSessions.organizationId, organizationId),
									),
								);
						});
					} catch (summaryErr: unknown) {
						request.log.warn(
							{ err: summaryErr, targetSessionId: effectiveSessionId },
							`[agentChatRoutes] Failed to persist compacted session summary (${modeLabel})`,
						);
					}
				}
				const toolCalls = outcome.toolCalls ?? [];
				const trimmedText = typeof outcome.text === "string" ? outcome.text.trim() : "";
				if (!trimmedText && toolCalls.length === 0) return;
				const contentToPersist =
					trimmedText ||
					buildDeterministicActionReport(toolCalls, {
						reason: "empty_text",
						iterations: outcome.iterations,
						clinicTimezone: effectiveClinicTimezone,
					});
				try {
					await addMessageToDb({
						sessionId: effectiveSessionId,
						organizationId,
						userId: doctorId ?? null,
						role: "assistant",
						content: contentToPersist,
						runtimeMode,
						toolCalls: toolCalls.length > 0
							? toolCalls.map((tc): Record<string, unknown> => ({
									tool: tc.tool,
									args: tc.args,
									result: tc.result,
									...(tc.narrationRu ? { narrationRu: tc.narrationRu } : {}),
									...(tc.stepOutcome ? { stepOutcome: tc.stepOutcome } : {}),
							  }))
							: null,
						...(outcome.turnSummary ? { turnSummary: outcome.turnSummary } : {}),
						runId,
						deviceId: requestDeviceId ?? null,
						autoCompact: body.enableAutoCompaction ?? true,
					});
				} catch (persistErr) {
					request.log.warn(
						{ err: persistErr, targetSessionId: effectiveSessionId },
						`[agentChatRoutes] Failed to persist ${modeLabel} assistant message to PostgreSQL`,
					);
				}
			};

			const ensureSessionPersistedForConfirmation = (): string => effectiveSessionId;

			// STREAMING SSE MODE
			if (isSseRequested) {
				try {
					reply.raw.setHeader("Content-Type", "text/event-stream; charset=utf-8");
					reply.raw.setHeader("Cache-Control", "no-cache, no-transform");
					reply.raw.setHeader("Connection", "keep-alive");
					reply.raw.setHeader("X-Accel-Buffering", "no");
					reply.raw.flushHeaders?.();

					await startTrackedRun();
					if (!reply.raw.writableEnded) {
						reply.raw.write(
							formatSseMessage("run_started", {
								runId,
								sessionId: effectiveSessionId,
								runtimeMode,
							}),
						);
					}
				} catch (sseSetupErr: unknown) {
					cleanupResponseAbortScope();
					throw sseSetupErr;
				}

				let sseRunStatus: "completed" | "failed" | "cancelled" = "completed";
				let sseToolCallsCount = 0;
				let sseIterations = 0;
				let sseErrorMessage: string | undefined;

				try {
					const harnessResult = await runWithAiPrivacyContext(privacyContext, () =>
						runAgentHarness({
						messages: hydratedContext.mergedMessages,
						context: {
							organizationId,
							userId: doctorId,
							doctorId,
							userRole: principal.role,
							clinicMode: effectiveClinicMode,
							clinicTimezone: effectiveClinicTimezone,
							uiContext: mergedUiContext,
							patientId: body.patientId,
							activeVisitId: body.activeVisitId,
							patientAllergies: mergedPatientAllergies,
							somaticHistory: body.somaticHistory,
							runtimeMode,
							localDropzonePath: effectiveLocalDropzonePath,
							...(sessionHasPersistedTaint ? { untrustedDataTainted: true } : {}),
						},
						runtimeMode,
						previousRuntimeMode: hydratedContext.previousRuntimeMode,
						interactionMode: body.interactionMode ?? "agent",
						maskPhiData: effectiveMaskPhiData,
						enableAutoCompaction: body.enableAutoCompaction,
						forceCompact: body.forceCompact,
						compactThresholdTokens: body.compactThresholdTokens,
						slidingWindowRetainedTurns: body.slidingWindowRetainedTurns,
						initialSummary: effectiveInitialSummary,
						trustLevel: normalizedTrust,
						granularPermissions: effectiveGranularPermissions,
						customInstructions: effectiveCustomInstructions,
						memoryFacts: effectiveMemoryFacts,
						doctorSpecialization: effectiveDoctorSpecialization,
						doctorStylePrompt: hydratedContext.doctorStylePrompt,
						autoApplyDraftClinicalSteps: (body.interactionMode ?? "agent") === "agent",
						speedMode: effectiveSpeedMode,
						activeTooth: body.activeTooth,
						knownPiiNames,
						fallbackToDeterministicAgent: body.fallbackToDeterministicAgent,
						modelRoutingMode: effectiveModelRoutingMode,
						byokProvider: effectiveByokProvider,
						byokApiKey: effectiveByokApiKey,
						byokModel: effectiveByokModel,
						byokBaseUrl: effectiveByokBaseUrl,
						sessionId: effectiveSessionId,
						temperature: effectiveTemperature,
						contextLimitTokens: effectiveContextLimitTokens,
						showTypingAnimation: effectiveShowTypingAnimation,
						signal: abortController.signal,
						onEvent: (event: AgentHarnessEvent) => {
							if (event.type === "tool_start" && effectiveSessionId) {
								enqueueEventLogWrite(() =>
									runWriteTx(async (tx) => {
										await appendCopilotEventInTx(tx, {
											organizationId,
											sessionId: effectiveSessionId,
											userId: doctorId ?? null,
											eventType: "tool_call",
											runId,
											deviceId: requestDeviceId,
											runtimeMode,
											payload: {
												callId: event.callId,
												toolName: event.toolName ?? event.tool,
												...(event.domain ? { domain: event.domain } : {}),
												...(event.action ? { action: event.action } : {}),
												...(event.narrationRu ? { narrationRu: event.narrationRu } : {}),
												args: event.args,
											},
											sessionWideWs: true,
										});
									}),
								);
							} else if (event.type === "tool_end" && effectiveSessionId) {
								const curTaint = getSessionTaintLabels(effectiveSessionId);
								enqueueEventLogWrite(() =>
									runWriteTx(async (tx) => {
										await appendCopilotEventInTx(tx, {
											organizationId,
											sessionId: effectiveSessionId,
											userId: doctorId ?? null,
											eventType: "tool_result",
											runId,
											deviceId: requestDeviceId,
											runtimeMode,
											taintedLabels: curTaint,
											payload: {
												callId: event.callId,
												toolName: event.toolName ?? event.tool,
												ok: event.ok !== false,
												...(event.summaryRu ? { summary: event.summaryRu } : {}),
												...(event.stepOutcome ? { stepOutcome: event.stepOutcome } : {}),
												untrusted: curTaint.length > 0,
												taintedLabels: curTaint,
											},
											sessionWideWs: true,
										});
									}),
								);
							} else if (event.type === "step_note" && effectiveSessionId) {
								enqueueEventLogWrite(() =>
									runWriteTx(async (tx) => {
										await appendCopilotEventInTx(tx, {
											organizationId,
											sessionId: effectiveSessionId,
											userId: doctorId ?? null,
											eventType: "step_note",
											runId,
											deviceId: requestDeviceId,
											runtimeMode,
											payload: {
												text: event.text,
												iteration: event.iteration,
											},
											sessionWideWs: true,
										});
									}),
								);
							} else if (event.type === "turn_summary" && effectiveSessionId) {
								enqueueEventLogWrite(() =>
									runWriteTx(async (tx) => {
										await appendCopilotEventInTx(tx, {
											organizationId,
											sessionId: effectiveSessionId,
											userId: doctorId ?? null,
											eventType: "turn_summary",
											runId,
											deviceId: requestDeviceId,
											runtimeMode,
											payload: { ...event.summary },
											sessionWideWs: true,
										});
									}),
								);
							}
							if (!reply.raw.writableEnded) {
								if (event.type === "tool_start") {
									reply.raw.write(
										formatSseMessage("tool_call_started", {
											name: event.tool,
											tool: event.tool,
											toolName: event.toolName ?? event.tool,
											callId: event.callId,
											args: event.args,
											arguments: event.args,
											...(event.narrationRu ? { narrationRu: event.narrationRu } : {}),
											...(event.domain ? { domain: event.domain } : {}),
											...(event.action ? { action: event.action } : {}),
										}),
									);
									reply.raw.write(formatSseMessage("tool_start", event));
								} else if (event.type === "tool_end") {
									const curTaint = effectiveSessionId
										? getSessionTaintLabels(effectiveSessionId)
										: [];
									const taintMeta =
										curTaint.length > 0
											? { untrusted: true, taintedLabels: curTaint }
											: {};
									reply.raw.write(
										formatSseMessage("tool_call_finished", {
											name: event.tool,
											tool: event.tool,
											toolName: event.toolName ?? event.tool,
											callId: event.callId,
											args: event.args ?? {},
											arguments: event.args ?? {},
											result: event.result,
											...(event.domain ? { domain: event.domain } : {}),
											...(event.action ? { action: event.action } : {}),
											...(event.ok !== undefined ? { ok: event.ok } : {}),
											...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
											...(event.summaryRu ? { summaryRu: event.summaryRu } : {}),
											...(event.stepOutcome ? { stepOutcome: event.stepOutcome } : {}),
											...(event.uiSyncHint ? { uiSyncHint: event.uiSyncHint } : {}),
											...taintMeta,
										}),
									);
									reply.raw.write(
										formatSseMessage("tool_end", {
											...event,
											...taintMeta,
										}),
									);
								} else if (event.type === "confirmation_required") {
									const sessId = ensureSessionPersistedForConfirmation();
									defaultCopilotActionManager.registerPending(
										sessId,
										event.callId,
										event.tool,
										event.args,
										{ organizationId, userId: doctorId },
									);
									reply.raw.write(formatSseMessage("confirmation_required", { ...event, sessionId: sessId }));
								} else if (event.type === "done") {
									const donePayload = {
										...event,
										runId,
										...(effectiveSessionId ? { sessionId: effectiveSessionId } : {}),
										...(event.undoBatchId ? { undoBatchId: event.undoBatchId } : {}),
										...(event.turnSummary ? { turnSummary: event.turnSummary } : {}),
									};
									reply.raw.write(formatSseMessage("final", donePayload));
									reply.raw.write(formatSseMessage("done", donePayload));
								} else {
									reply.raw.write(formatSseMessage(event.type, event));
								}
							}
						},
					}),
					);

					sseToolCallsCount = harnessResult.toolCalls.length;
					sseIterations = harnessResult.iterations;
					if (harnessResult.aborted || abortController.signal.aborted) {
						sseRunStatus = "cancelled";
					}
					await persistAssistantOutcome(harnessResult, "SSE");
					if (doctorId && lastUserPrompt && sseRunStatus === "completed") {
						schedulePostTurnMemoryEvaluation({
							organizationId,
							userId: doctorId,
							userUtterance: lastUserPrompt,
							knownPiiNames,
							maskPhiData: effectiveMaskPhiData,
						});
					}
				} catch (err: unknown) {
					const isPublicAiError =
						err instanceof AiByokKeyRequiredError ||
						err instanceof AiQuotaExceededError ||
						err instanceof AiQuotaOrganizationRequiredError ||
						err instanceof AiPrivacyBlockedError;
					if (!isPublicAiError) {
						request.log.error({ err, organizationId, sessionId: effectiveSessionId }, "[agentChatRoutes] SSE agent execution failed");
					}
					const msg = isPublicAiError
						? err.message
						: "Не удалось выполнить запрос к ИИ-ассистенту. Повторите попытку.";
					sseRunStatus = abortController.signal.aborted ? "cancelled" : "failed";
					sseErrorMessage = msg;
					if (!reply.raw.writableEnded) {
						reply.raw.write(formatSseMessage("error", { error: msg }));
					}
				} finally {
					try {
						await finishTrackedRun({
							status: sseRunStatus,
							toolCallsCount: sseToolCallsCount,
							iterations: sseIterations,
							errorMessage: sseErrorMessage,
						});
					} finally {
						cleanupResponseAbortScope();
						if (!reply.raw.writableEnded) {
							reply.raw.end();
						}
					}
				}
				return reply;
			}

			// STANDARD JSON MODE
			try {
				await startTrackedRun();
			} catch (jsonSetupErr: unknown) {
				cleanupResponseAbortScope();
				throw jsonSetupErr;
			}
			let jsonRunStatus: "completed" | "failed" | "cancelled" = "completed";
			let jsonToolCallsCount = 0;
			let jsonIterations = 0;
			let jsonErrorMessage: string | undefined;
			try {
				const result = await runWithAiPrivacyContext(privacyContext, () =>
					runAgentHarness({
					messages: hydratedContext.mergedMessages,
					context: {
						organizationId,
						userId: doctorId,
						doctorId,
						userRole: principal.role,
						clinicMode: effectiveClinicMode,
						clinicTimezone: effectiveClinicTimezone,
						uiContext: mergedUiContext,
						patientId: body.patientId,
						activeVisitId: body.activeVisitId,
						patientAllergies: mergedPatientAllergies,
						somaticHistory: body.somaticHistory,
						runtimeMode,
						localDropzonePath: effectiveLocalDropzonePath,
						...(sessionHasPersistedTaint ? { untrustedDataTainted: true } : {}),
					},
					runtimeMode,
					previousRuntimeMode: hydratedContext.previousRuntimeMode,
					interactionMode: body.interactionMode ?? "agent",
					maskPhiData: effectiveMaskPhiData,
					enableAutoCompaction: body.enableAutoCompaction,
					forceCompact: body.forceCompact,
					compactThresholdTokens: body.compactThresholdTokens,
					slidingWindowRetainedTurns: body.slidingWindowRetainedTurns,
					initialSummary: effectiveInitialSummary,
					trustLevel: normalizedTrust,
					granularPermissions: effectiveGranularPermissions,
					customInstructions: effectiveCustomInstructions,
					memoryFacts: effectiveMemoryFacts,
					doctorSpecialization: effectiveDoctorSpecialization,
					doctorStylePrompt: hydratedContext.doctorStylePrompt,
					autoApplyDraftClinicalSteps: (body.interactionMode ?? "agent") === "agent",
					speedMode: effectiveSpeedMode,
					activeTooth: body.activeTooth,
					knownPiiNames,
					fallbackToDeterministicAgent: body.fallbackToDeterministicAgent,
					modelRoutingMode: effectiveModelRoutingMode,
					byokProvider: effectiveByokProvider,
					byokApiKey: effectiveByokApiKey,
					byokModel: effectiveByokModel,
					byokBaseUrl: effectiveByokBaseUrl,
					sessionId: effectiveSessionId,
					temperature: effectiveTemperature,
					contextLimitTokens: effectiveContextLimitTokens,
					showTypingAnimation: effectiveShowTypingAnimation,
					signal: abortController.signal,
					onEvent: (event: AgentHarnessEvent) => {
						if (event.type === "tool_start" && effectiveSessionId) {
							enqueueEventLogWrite(() =>
								runWriteTx(async (tx) => {
									await appendCopilotEventInTx(tx, {
										organizationId,
										sessionId: effectiveSessionId,
										userId: doctorId ?? null,
										eventType: "tool_call",
										runId,
										deviceId: requestDeviceId,
										runtimeMode,
										payload: {
											callId: event.callId,
											toolName: event.toolName ?? event.tool,
											...(event.domain ? { domain: event.domain } : {}),
											...(event.action ? { action: event.action } : {}),
											...(event.narrationRu ? { narrationRu: event.narrationRu } : {}),
											args: event.args,
										},
										sessionWideWs: true,
									});
								}),
							);
						} else if (event.type === "tool_end" && effectiveSessionId) {
							const curTaint = getSessionTaintLabels(effectiveSessionId);
							enqueueEventLogWrite(() =>
								runWriteTx(async (tx) => {
									await appendCopilotEventInTx(tx, {
										organizationId,
										sessionId: effectiveSessionId,
										userId: doctorId ?? null,
										eventType: "tool_result",
										runId,
										deviceId: requestDeviceId,
										runtimeMode,
										taintedLabels: curTaint,
										payload: {
											callId: event.callId,
											toolName: event.toolName ?? event.tool,
											ok: event.ok !== false,
											...(event.summaryRu ? { summary: event.summaryRu } : {}),
											...(event.stepOutcome ? { stepOutcome: event.stepOutcome } : {}),
											untrusted: curTaint.length > 0,
											taintedLabels: curTaint,
										},
										sessionWideWs: true,
									});
								}),
							);
						} else if (event.type === "step_note" && effectiveSessionId) {
							enqueueEventLogWrite(() =>
								runWriteTx(async (tx) => {
									await appendCopilotEventInTx(tx, {
										organizationId,
										sessionId: effectiveSessionId,
										userId: doctorId ?? null,
										eventType: "step_note",
										runId,
										deviceId: requestDeviceId,
										runtimeMode,
										payload: {
											text: event.text,
											iteration: event.iteration,
										},
										sessionWideWs: true,
									});
								}),
							);
						} else if (event.type === "turn_summary" && effectiveSessionId) {
							enqueueEventLogWrite(() =>
								runWriteTx(async (tx) => {
									await appendCopilotEventInTx(tx, {
										organizationId,
										sessionId: effectiveSessionId,
										userId: doctorId ?? null,
										eventType: "turn_summary",
										runId,
										deviceId: requestDeviceId,
										runtimeMode,
										payload: { ...event.summary },
										sessionWideWs: true,
									});
								}),
							);
						} else if (event.type === "confirmation_required") {
							const sessId = ensureSessionPersistedForConfirmation();
							defaultCopilotActionManager.registerPending(
								sessId,
								event.callId,
								event.tool,
								event.args,
								{ organizationId, userId: doctorId },
							);
						}
					},
				}),
				);

				jsonToolCallsCount = result.toolCalls.length;
				jsonIterations = result.iterations;
				if (result.aborted || abortController.signal.aborted) {
					jsonRunStatus = "cancelled";
				}
				const targetSessionId = effectiveSessionId;
				await persistAssistantOutcome(result, "JSON");
				if (doctorId && lastUserPrompt && jsonRunStatus === "completed") {
					schedulePostTurnMemoryEvaluation({
						organizationId,
						userId: doctorId,
						userUtterance: lastUserPrompt,
						knownPiiNames,
						maskPhiData: effectiveMaskPhiData,
					});
				}

				cleanupResponseAbortScope();
				return reply.code(200).send({
					runId,
					...(targetSessionId ? { sessionId: targetSessionId } : {}),
					...(result.undoBatchId ? { undoBatchId: result.undoBatchId } : {}),
					text: result.text,
					toolCalls: result.toolCalls,
					iterations: result.iterations,
					runtimeMode,
					compacted: result.compacted,
					...(result.compactionTier ? { compactionTier: result.compactionTier } : {}),
					summary: result.summary,
					...(result.turnSummary ? { turnSummary: result.turnSummary } : {}),
					tokenUsage: result.tokenUsage,
				});
			} catch (err: unknown) {
				jsonRunStatus = abortController.signal.aborted ? "cancelled" : "failed";
				jsonErrorMessage = err instanceof Error ? err.message : String(err);
				if (
					err instanceof AiByokKeyRequiredError ||
					err instanceof AiQuotaExceededError ||
					err instanceof AiQuotaOrganizationRequiredError ||
					err instanceof AiPrivacyBlockedError
				) {
					cleanupResponseAbortScope();
					return reply.code(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.error({ err, organizationId, sessionId: effectiveSessionId }, "[agentChatRoutes] JSON agent execution failed");
				cleanupResponseAbortScope();
				return reply.code(500).send({
					error: "AgentExecutionError",
					message: "Не удалось выполнить запрос к ИИ-ассистенту. Повторите попытку.",
				});
			} finally {
				try {
					await finishTrackedRun({
						status: jsonRunStatus,
						toolCallsCount: jsonToolCallsCount,
						iterations: jsonIterations,
						errorMessage: jsonErrorMessage,
					});
				} finally {
					cleanupResponseAbortScope();
				}
			}
		},
	});
}
