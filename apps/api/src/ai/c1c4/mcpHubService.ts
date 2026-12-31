import {
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	pruneToolResultToBudget,
	validateMcpStdioCommandSafety,
	type CreateMcpServerInput,
	type ImportMcpConfigJsonInput,
	type McpTransportType,
	type PatchMcpServerInput,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinicMcpServers } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { AiPrivacySession, resolveClinicAiPrivacyPolicy } from "../privacy/aiPrivacyFirewall.js";
import type { AgentRuntimeMode } from "../dentalTools/types.js";
import {
	doesAutoWiringRuleMatch,
	resolveActiveCapabilitiesForTenant,
} from "./autoWiringService.js";
import {
	callMcpServerTool,
	discoverMcpServerCapabilities,
	getMcpServerPrompt,
	McpSecurityError,
	readMcpServerResource,
	type McpServerConnectionSpec,
} from "./mcpClientPool.js";
import { validateExternalHttpUrl } from "./ssrfEgressGuard.js";
import { markSessionUntrustedTainted, wrapUntrustedData } from "./untrustedDataGuard.js";

const logger = createApiLogger("c1c4.mcpHubService");

function toPlainRecordOrEmpty(val: unknown): Record<string, unknown> {
	if (val !== null && typeof val === "object" && !Array.isArray(val)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(val)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

function toConnectionSpec(
	row: typeof clinicMcpServers.$inferSelect,
	runtimeMode?: AgentRuntimeMode | undefined,
): McpServerConnectionSpec {
	if (
		row.transportType !== "desktop_stdio" &&
		row.transportType !== "cloud_sse" &&
		row.transportType !== "cloud_streamable_http"
	) {
		throw new McpSecurityError(
			400,
			"ERR_MCP_INVALID_TRANSPORT",
			`Неподдерживаемый тип транспорта MCP: '${row.transportType}'.`,
		);
	}
	const transportType: McpTransportType = row.transportType;
	return {
		organizationId: row.organizationId,
		slug: row.slug,
		transportType,
		workstationId: row.workstationId,
		endpointUrl: row.endpointUrl,
		command: row.command,
		args: Array.isArray(row.argsJson) ? row.argsJson : [],
		envSecretKeys: Array.isArray(row.envSecretKeysJson)
			? row.envSecretKeysJson
			: [],
		allowedEgressHosts: Array.isArray(row.allowedEgressHosts)
			? row.allowedEgressHosts
			: [],
		binarySha256: row.binarySha256,
		isPrivateLanAllowed: row.isPrivateLanAllowed,
		...(runtimeMode ? { runtimeMode } : {}),
	};
}

function sanitizeJsonStringsWithPrivacySession(
	value: unknown,
	session: AiPrivacySession,
): unknown {
	if (typeof value === "string") {
		return session.sanitizeText(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => sanitizeJsonStringsWithPrivacySession(item, session));
	}
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = sanitizeJsonStringsWithPrivacySession(v, session);
		}
		return out;
	}
	return value;
}

export async function listAutoWiredMcpServers(input: {
	organizationId: string;
	userRole?: string | undefined;
	branchId?: string | null | undefined;
	includeDisabled?: boolean | undefined;
	tx?: TenantDb | undefined;
}) {
	const run = async (tx: TenantDb) => {
		const caps = await resolveActiveCapabilitiesForTenant({
			organizationId: input.organizationId,
			userRole: input.userRole,
			branchId: input.branchId,
			tx,
		});
		const rows = await tx
			.select()
			.from(clinicMcpServers)
			.where(eq(clinicMcpServers.organizationId, input.organizationId))
			.orderBy(asc(clinicMcpServers.slug));

		return rows.filter((row) => {
			if (input.includeDisabled) return true;
			return row.isEnabled && doesAutoWiringRuleMatch(row.autoWiringRuleJson, caps);
		});
	};
	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

async function validateMcpServerSpecInput(input: {
	transportType: McpTransportType;
	workstationId: string | null;
	endpointUrl: string | null;
	command: string | null;
	args: readonly string[];
	allowedEgressHosts: readonly string[];
	isPrivateLanAllowed: boolean;
}): Promise<void> {
	if (input.transportType === "desktop_stdio") {
		if (!input.workstationId) {
			throw new McpSecurityError(
				400,
				"ERR_MCP_WORKSTATION_REQUIRED",
				"Локальный MCP сервер (desktop_stdio) требует обязательного workstationId.",
			);
		}
		const safety = validateMcpStdioCommandSafety(input.command, input.args);
		if (!safety.ok) {
			throw new McpSecurityError(403, safety.code, safety.reason);
		}
		return;
	}

	if (!input.endpointUrl) {
		throw new McpSecurityError(
			400,
			"ERR_MCP_ENDPOINT_REQUIRED",
			"Для облачного MCP сервера требуется endpointUrl.",
		);
	}
	const urlCheck = await validateExternalHttpUrl(input.endpointUrl, {
		allowPrivateLan: input.isPrivateLanAllowed,
		explicitAllowedHosts: input.allowedEgressHosts,
	});
	if (!urlCheck.valid) {
		throw new McpSecurityError(
			403,
			"ERR_MCP_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес MCP сервера заблокирован политикой SSRF.",
		);
	}
}

export async function createOrUpsertMcpServer(input: {
	organizationId: string;
	actorUserId?: string | null | undefined;
	payload: CreateMcpServerInput;
	tx?: TenantDb | undefined;
}) {
	await validateMcpServerSpecInput({
		transportType: input.payload.transportType,
		workstationId: input.payload.workstationId,
		endpointUrl: input.payload.endpointUrl,
		command: input.payload.command,
		args: input.payload.args,
		allowedEgressHosts: input.payload.allowedEgressHosts,
		isPrivateLanAllowed: input.payload.isPrivateLanAllowed,
	});

	const run = async (tx: TenantDb) => {
		const now = new Date();
		const [saved] = await tx
			.insert(clinicMcpServers)
			.values({
				organizationId: input.organizationId,
				slug: input.payload.slug,
				title: input.payload.title,
				transportType: input.payload.transportType,
				workstationId: input.payload.workstationId,
				endpointUrl: input.payload.endpointUrl,
				command: input.payload.command,
				argsJson: input.payload.args,
				envSecretKeysJson: input.payload.envSecretKeys,
				allowedEgressHosts: input.payload.allowedEgressHosts,
				binarySha256: input.payload.binarySha256,
				toolMode: input.payload.toolMode,
				isPrivateLanAllowed: input.payload.isPrivateLanAllowed,
				instructionsMd: input.payload.instructionsMd,
				autoWiringRuleJson: input.payload.autoWiringRule,
				isEnabled: input.payload.isEnabled,
				createdByUserId: input.actorUserId ?? null,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [clinicMcpServers.organizationId, clinicMcpServers.slug],
				set: {
					title: input.payload.title,
					transportType: input.payload.transportType,
					workstationId: input.payload.workstationId,
					endpointUrl: input.payload.endpointUrl,
					command: input.payload.command,
					argsJson: input.payload.args,
					envSecretKeysJson: input.payload.envSecretKeys,
					allowedEgressHosts: input.payload.allowedEgressHosts,
					binarySha256: input.payload.binarySha256,
					toolMode: input.payload.toolMode,
					isPrivateLanAllowed: input.payload.isPrivateLanAllowed,
					instructionsMd: input.payload.instructionsMd,
					autoWiringRuleJson: input.payload.autoWiringRule,
					isEnabled: input.payload.isEnabled,
					updatedAt: now,
				},
			})
			.returning();
		return saved;
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function patchMcpServer(input: {
	organizationId: string;
	slug: string;
	payload: PatchMcpServerInput;
	tx?: TenantDb | undefined;
}) {
	const loadExisting = (tx: TenantDb) =>
		tx
			.select()
			.from(clinicMcpServers)
			.where(
				and(
					eq(clinicMcpServers.organizationId, input.organizationId),
					eq(clinicMcpServers.slug, input.slug),
				),
			)
			.limit(1);

	const applyUpdate = async (
		tx: TenantDb,
		existingId: string,
	) => {
		const [updated] = await tx
			.update(clinicMcpServers)
			.set({
				...(input.payload.title !== undefined
					? { title: input.payload.title }
					: {}),
				...(input.payload.endpointUrl !== undefined
					? { endpointUrl: input.payload.endpointUrl }
					: {}),
				...(input.payload.command !== undefined
					? { command: input.payload.command }
					: {}),
				...(input.payload.args !== undefined
					? { argsJson: input.payload.args }
					: {}),
				...(input.payload.envSecretKeys !== undefined
					? { envSecretKeysJson: input.payload.envSecretKeys }
					: {}),
				...(input.payload.allowedEgressHosts !== undefined
					? { allowedEgressHosts: input.payload.allowedEgressHosts }
					: {}),
				...(input.payload.binarySha256 !== undefined
					? { binarySha256: input.payload.binarySha256 }
					: {}),
				...(input.payload.toolMode !== undefined
					? { toolMode: input.payload.toolMode }
					: {}),
				...(input.payload.isPrivateLanAllowed !== undefined
					? { isPrivateLanAllowed: input.payload.isPrivateLanAllowed }
					: {}),
				...(input.payload.instructionsMd !== undefined
					? { instructionsMd: input.payload.instructionsMd }
					: {}),
				...(input.payload.autoWiringRule !== undefined
					? { autoWiringRuleJson: input.payload.autoWiringRule }
					: {}),
				...(input.payload.isEnabled !== undefined
					? { isEnabled: input.payload.isEnabled }
					: {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(clinicMcpServers.id, existingId),
					eq(clinicMcpServers.organizationId, input.organizationId),
				),
			)
			.returning();
		return updated ?? null;
	};

	const existing = input.tx
		? (await loadExisting(input.tx))[0]
		: (await withTenantReadCtx(input.organizationId, loadExisting))[0];
	if (!existing) {
		return null;
	}

	const spec = toConnectionSpec(existing);
	// DNS/SSRF validation runs strictly OUTSIDE any write transaction.
	await validateMcpServerSpecInput({
		transportType: spec.transportType,
		workstationId: spec.workstationId,
		endpointUrl:
			input.payload.endpointUrl !== undefined
				? input.payload.endpointUrl
				: spec.endpointUrl,
		command:
			input.payload.command !== undefined
				? input.payload.command
				: spec.command,
		args: input.payload.args ?? spec.args,
		allowedEgressHosts:
			input.payload.allowedEgressHosts ?? spec.allowedEgressHosts,
		isPrivateLanAllowed:
			input.payload.isPrivateLanAllowed ?? spec.isPrivateLanAllowed,
	});

	return input.tx
		? applyUpdate(input.tx, existing.id)
		: withTenantWriteCtx(input.organizationId, (tx) =>
				applyUpdate(tx, existing.id),
			);
}

/**
 * Импорт стандартного mcp_config.json с автоматическим переносом токенов в ClinicSecretVaultService
 * (исключая сохранение открытых секретов в clinic_mcp_servers).
 */
export async function importMcpConfigJson(input: {
	organizationId: string;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	payload: ImportMcpConfigJsonInput;
}) {
	const importedServers: Array<{
		slug: string;
		transportType: McpTransportType;
		migratedSecretKeys: string[];
	}> = [];

	for (const [rawSlug, entry] of Object.entries(input.payload.mcpServers)) {
		const slug = rawSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
		const isStdio = entry.transport === "stdio" || Boolean(entry.command);
		const transportType: McpTransportType = isStdio
			? "desktop_stdio"
			: entry.transport === "sse"
				? "cloud_sse"
				: "cloud_streamable_http";

		const workstationId = isStdio
			? (entry.workstationId ?? input.payload.defaultWorkstationId ?? null)
			: null;

		const allowedEgressHosts: string[] = [];
		if (entry.url) {
			try {
				const u = new URL(entry.url);
				allowedEgressHosts.push(u.hostname.trim().toLowerCase());
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), slug },
					"Skipping eager MCP host extraction for unparseable URL; validated downstream",
				);
			}
		}

		// Extract all secrets into encrypted ClinicSecretVaultService before DB row creation
		const envSecretKeys: string[] = [];
		const secretPairs: Array<[string, string]> = [];
		if (entry.env) {
			for (const [k, v] of Object.entries(entry.env)) {
				// Preserve exact env variable name casing (e.g. MY_API_KEY)
				secretPairs.push([`mcp.${slug}.env.${k.trim()}`, v]);
			}
		}
		if (entry.headers) {
			for (const [k, v] of Object.entries(entry.headers)) {
				const trimmedHeader = k.trim();
				// Preserve exact HTTP header name for custom headers (e.g. X-Api-Key),
				// keeping `authorization` lowercased for RFC 9110 / existing vault key compatibility.
				const storedHeaderKey =
					trimmedHeader.toLowerCase() === "authorization"
						? "authorization"
						: trimmedHeader;
				secretPairs.push([`mcp.${slug}.header.${storedHeaderKey}`, v]);
			}
		}

		// Validate transport/DNS strictly before opening the write transaction.
		await validateMcpServerSpecInput({
			transportType,
			workstationId,
			endpointUrl: entry.url ?? null,
			command: entry.command ?? null,
			args: entry.args ?? [],
			allowedEgressHosts,
			isPrivateLanAllowed: entry.isPrivateLanAllowed ?? false,
		});

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			for (const [secretKey, secretVal] of secretPairs) {
				await upsertClinicSecret({
					organizationId: input.organizationId,
					scopeType: workstationId ? "workstation" : "org",
					scopeId: workstationId ?? input.organizationId,
					secretKey,
					providerGroup: "mcp",
					plaintextValue: secretVal,
					allowedEgressHosts,
					actorUserId: input.actorUserId ?? null,
					actorDisplayName: input.actorDisplayName ?? null,
					changeSource: "json_import",
					reason: `Импорт секрета MCP сервера ${slug}`,
					tx,
				});
				envSecretKeys.push(secretKey);
			}

			await createOrUpsertMcpServer({
				organizationId: input.organizationId,
				actorUserId: input.actorUserId ?? null,
				payload: {
					slug,
					title: slug,
					transportType,
					workstationId,
					endpointUrl: entry.url ?? null,
					command: entry.command ?? null,
					args: entry.args ?? [],
					envSecretKeys,
					allowedEgressHosts,
					binarySha256: entry.binarySha256 ?? null,
					toolMode: entry.toolMode ?? "lazy",
					isPrivateLanAllowed: entry.isPrivateLanAllowed ?? false,
					instructionsMd: null,
					autoWiringRule: {},
					isEnabled: true,
				},
				tx,
			});
		});

		importedServers.push({
			slug,
			transportType,
			migratedSecretKeys: envSecretKeys,
		});
	}

	return {
		importedCount: importedServers.length,
		servers: importedServers,
	};
}

/**
 * Обновление кэша инструментов, ресурсов, промптов и instructions (СТРОГО вне PG транзакции!).
 */
export async function syncAndDiscoverMcpServer(input: {
	organizationId: string;
	slug: string;
	runtimeMode?: AgentRuntimeMode | undefined;
}) {
	const row = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(clinicMcpServers)
			.where(
				and(
					eq(clinicMcpServers.organizationId, input.organizationId),
					eq(clinicMcpServers.slug, input.slug),
				),
			)
			.limit(1);
		return found ?? null;
	});
	if (!row) {
		return null;
	}

	const spec = toConnectionSpec(row, input.runtimeMode);
	try {
		const discovery = await discoverMcpServerCapabilities(spec);
		const now = new Date();
		const [updated] = await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(clinicMcpServers)
				.set({
					cachedToolsJson: discovery.tools,
					cachedResourcesJson: discovery.resources,
					cachedPromptsJson: discovery.prompts,
					instructionsMd: discovery.instructions ?? row.instructionsMd,
					lastHealthOk: true,
					lastHealthCheckedAt: now,
					lastHealthError: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(clinicMcpServers.id, row.id),
						eq(clinicMcpServers.organizationId, input.organizationId),
					),
				)
				.returning(),
		);
		return {
			server: updated ?? row,
			discovery,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(clinicMcpServers)
				.set({
					lastHealthOk: false,
					lastHealthCheckedAt: new Date(),
					lastHealthError: msg.slice(0, 500),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(clinicMcpServers.id, row.id),
						eq(clinicMcpServers.organizationId, input.organizationId),
					),
				),
		);
		throw err;
	}
}

export async function callMcpToolOnHub(input: {
	organizationId: string;
	slug: string;
	toolName: string;
	args: Record<string, unknown>;
	sessionId?: string | undefined;
	runtimeMode?: AgentRuntimeMode | undefined;
}) {
	const row = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(clinicMcpServers)
			.where(
				and(
					eq(clinicMcpServers.organizationId, input.organizationId),
					eq(clinicMcpServers.slug, input.slug),
					eq(clinicMcpServers.isEnabled, true),
				),
			)
			.limit(1);
		return found ?? null;
	});
	if (!row) {
		throw new McpSecurityError(
			404,
			"ERR_MCP_SERVER_NOT_FOUND",
			`Активный MCP сервер '${input.slug}' не найден.`,
		);
	}

	const privacyPolicy = await resolveClinicAiPrivacyPolicy(input.organizationId);
	const privacySession = new AiPrivacySession(
		privacyPolicy.privacyMode,
		privacyPolicy.maskPatientPhi,
	);
	const sanitizedArgs = sanitizeJsonStringsWithPrivacySession(
		input.args,
		privacySession,
	);
	const safeArgs = toPlainRecordOrEmpty(sanitizedArgs);

	// Network / Stdio MCP call runs strictly OUTSIDE any PG transaction!
	const rawResult = await callMcpServerTool(
		toConnectionSpec(row, input.runtimeMode),
		input.toolName,
		safeArgs,
	);

	markSessionUntrustedTainted(input.sessionId, `mcp:${row.slug}:${input.toolName}`);

	const pruned = pruneToolResultToBudget(
		rawResult,
		C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	);

	return {
		serverSlug: row.slug,
		toolName: input.toolName,
		isError: Boolean(toPlainRecordOrEmpty(rawResult)["isError"]),
		estimatedTokens: pruned.estimatedTokens,
		truncated: pruned.truncated,
		wrappedOutput: wrapUntrustedData(
			`mcp:${row.slug}:${input.toolName}`,
			pruned.prunedText,
		),
		rawPrunedText: pruned.prunedText,
	};
}

export async function readMcpResourceOnHub(input: {
	organizationId: string;
	slug: string;
	uri: string;
	sessionId?: string | undefined;
	runtimeMode?: AgentRuntimeMode | undefined;
}) {
	const row = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(clinicMcpServers)
			.where(
				and(
					eq(clinicMcpServers.organizationId, input.organizationId),
					eq(clinicMcpServers.slug, input.slug),
					eq(clinicMcpServers.isEnabled, true),
				),
			)
			.limit(1);
		return found ?? null;
	});
	if (!row) {
		throw new McpSecurityError(
			404,
			"ERR_MCP_SERVER_NOT_FOUND",
			`Активный MCP сервер '${input.slug}' не найден.`,
		);
	}
	const rawRes = await readMcpServerResource(toConnectionSpec(row, input.runtimeMode), input.uri);
	markSessionUntrustedTainted(input.sessionId, `mcp_resource:${row.slug}`);
	const pruned = pruneToolResultToBudget(rawRes, C1C4_SEMANTIC_PRUNER_MAX_TOKENS);
	return {
		serverSlug: row.slug,
		uri: input.uri,
		estimatedTokens: pruned.estimatedTokens,
		truncated: pruned.truncated,
		wrappedOutput: wrapUntrustedData(`mcp_resource:${row.slug}`, pruned.prunedText),
	};
}

function hasControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) {
			return true;
		}
	}
	return false;
}

/**
 * Validates MCP prompt identifiers/keys against control-character (incl. CRLF/NUL) injection,
 * normalizes bare CR/NUL inside values, and applies opt-in AiPrivacySession masking
 * (no-op when `maskPatientPhi` is false; leaves FDI/ICD-10/*Kopecks untouched).
 */
export function sanitizeMcpPromptRequest(input: {
	promptName: string;
	args?: Record<string, string> | undefined;
	privacySession: AiPrivacySession;
}): {
	promptName: string;
	args?: Record<string, string> | undefined;
} {
	if (!input.promptName || hasControlChar(input.promptName)) {
		throw new McpSecurityError(
			400,
			"ERR_MCP_INVALID_PROMPT_NAME",
			"Недопустимое имя шаблона MCP: запрещены управляющие символы.",
		);
	}
	if (!input.args) {
		return { promptName: input.promptName };
	}
	const sanitizedArgs: Record<string, string> = {};
	for (const [rawKey, rawVal] of Object.entries(input.args)) {
		if (!rawKey || hasControlChar(rawKey)) {
			throw new McpSecurityError(
				400,
				"ERR_MCP_INVALID_PROMPT_ARG_KEY",
				"Недопустимый ключ параметра шаблона MCP: запрещены управляющие символы.",
			);
		}
		const normalizedVal = rawVal.replace(/\0/g, "").replace(/\r\n?/g, "\n");
		sanitizedArgs[rawKey] = input.privacySession.sanitizeText(normalizedVal);
	}
	return { promptName: input.promptName, args: sanitizedArgs };
}

export async function getMcpPromptOnHub(input: {
	organizationId: string;
	slug: string;
	promptName: string;
	args?: Record<string, string> | undefined;
	sessionId?: string | undefined;
	runtimeMode?: AgentRuntimeMode | undefined;
}) {
	const row = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(clinicMcpServers)
			.where(
				and(
					eq(clinicMcpServers.organizationId, input.organizationId),
					eq(clinicMcpServers.slug, input.slug),
					eq(clinicMcpServers.isEnabled, true),
				),
			)
			.limit(1);
		return found ?? null;
	});
	if (!row) {
		throw new McpSecurityError(
			404,
			"ERR_MCP_SERVER_NOT_FOUND",
			`Активный MCP сервер '${input.slug}' не найден.`,
		);
	}
	const privacyPolicy = await resolveClinicAiPrivacyPolicy(input.organizationId);
	const privacySession = new AiPrivacySession(
		privacyPolicy.privacyMode,
		privacyPolicy.maskPatientPhi,
	);
	const sanitized = sanitizeMcpPromptRequest({
		promptName: input.promptName,
		args: input.args,
		privacySession,
	});
	const rawPrompt = await getMcpServerPrompt(
		toConnectionSpec(row, input.runtimeMode),
		sanitized.promptName,
		sanitized.args,
	);
	markSessionUntrustedTainted(input.sessionId, `mcp_prompt:${row.slug}`);
	const pruned = pruneToolResultToBudget(
		rawPrompt,
		C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	);
	return {
		serverSlug: row.slug,
		promptName: sanitized.promptName,
		estimatedTokens: pruned.estimatedTokens,
		truncated: pruned.truncated,
		wrappedOutput: wrapUntrustedData(`mcp_prompt:${row.slug}`, pruned.prunedText),
	};
}
