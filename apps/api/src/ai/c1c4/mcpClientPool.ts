import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
	C1C4_MCP_CALL_TIMEOUT_MS,
	validateMcpStdioCommandSafety,
	type McpTransportType,
} from "@dental/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
	McpCachedPromptSummary,
	McpCachedResourceSummary,
	McpCachedToolSummary,
} from "../../db/schema.js";
import type { AgentRuntimeMode } from "../dentalTools/types.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";
import { killChildProcessTree } from "./skillScriptRunner.js";
import { validateExternalHttpUrl } from "./ssrfEgressGuard.js";

const logger = createApiLogger("c1c4.mcpClientPool");

export class McpSecurityError extends Error {
	readonly statusCode: number;
	readonly code: string;
	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "McpSecurityError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export interface McpServerConnectionSpec {
	organizationId: string;
	slug: string;
	transportType: McpTransportType;
	workstationId: string | null;
	endpointUrl: string | null;
	command: string | null;
	args: string[];
	envSecretKeys: string[];
	allowedEgressHosts: string[];
	binarySha256: string | null;
	isPrivateLanAllowed: boolean;
	runtimeMode?: AgentRuntimeMode | undefined;
}

const RUNTIME_HOST_BASENAMES = new Set([
	"node",
	"node.exe",
	"python",
	"python.exe",
	"python3",
	"python3.exe",
]);

async function computeFileSha256(filePath: string): Promise<string | null> {
	try {
		const stat = await fs.lstat(filePath);
		if (stat.isSymbolicLink() || !stat.isFile()) return null;
		return await new Promise<string>((resolve, reject) => {
			const hash = crypto.createHash("sha256");
			const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
			stream.on("data", (chunk) => hash.update(chunk));
			stream.on("error", reject);
			stream.on("end", () => resolve(hash.digest("hex")));
		});
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), filePath }, "Failed to compute SHA-256 of MCP binary");
		return null;
	}
}

async function verifyPinnedBinaryHash(
	command: string,
	args: readonly string[],
	expectedSha256: string,
): Promise<void> {
	const expected = expectedSha256.trim().toLowerCase();
	const cmdBase = path.basename(command).toLowerCase();
	const candidatePaths: string[] = [];
	if (!RUNTIME_HOST_BASENAMES.has(cmdBase)) {
		candidatePaths.push(command);
	}
	for (const arg of args) {
		if (!arg.startsWith("-") && (arg.includes("/") || arg.includes("\\") || arg.endsWith(".mjs") || arg.endsWith(".js") || arg.endsWith(".exe"))) {
			candidatePaths.push(arg);
			break;
		}
	}
	if (candidatePaths.length === 0) {
		candidatePaths.push(command);
	}

	for (const candidate of candidatePaths) {
		const actual = await computeFileSha256(candidate);
		if (actual && actual === expected) {
			return;
		}
	}
	throw new McpSecurityError(
		403,
		"ERR_MCP_BINARY_HASH_MISMATCH",
		`SHA-256 контрольная сумма локального MCP-бинарника не совпадает с закреплённой (${expected.slice(0, 12)}...)`,
	);
}

async function withConnectedMcpClient<T>(
	spec: McpServerConnectionSpec,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const client = new Client(
		{
			name: "dente-crm-mcp-hub",
			version: "1.0.0",
		},
		{
			capabilities: {},
		},
	);

	let stdioTransport: StdioClientTransport | null = null;
	let remoteTransport:
		| StreamableHTTPClientTransport
		| SSEClientTransport
		| null = null;

	try {
		if (spec.transportType === "desktop_stdio") {
			if (spec.runtimeMode !== "desktop_native") {
				throw new McpSecurityError(
					403,
					"DESKTOP_DENIED",
					"Локальный MCP сервер (desktop_stdio) доступен только в настольном приложении DENTE Desktop на Windows.",
				);
			}
			if (!spec.workstationId) {
				throw new McpSecurityError(
					400,
					"ERR_MCP_WORKSTATION_REQUIRED",
					"Локальный MCP сервер требует привязки к рабочей станции (workstationId).",
				);
			}
			const safety = validateMcpStdioCommandSafety(spec.command, spec.args);
			if (!safety.ok) {
				throw new McpSecurityError(403, safety.code, safety.reason);
			}
			const command = spec.command ?? "";
			if (spec.binarySha256) {
				await verifyPinnedBinaryHash(command, spec.args, spec.binarySha256);
			}

			const childEnv: Record<string, string> = {};
			const forwardedEnvKeys = [
				"PATH",
				"SystemRoot",
				"USERPROFILE",
				"APPDATA",
				"LOCALAPPDATA",
				"TEMP",
				"TMP",
				"PATHEXT",
				"PROGRAMFILES",
				"ComSpec",
			] as const;
			for (const envKey of forwardedEnvKeys) {
				const envVal = process.env[envKey];
				if (envVal) childEnv[envKey] = envVal;
			}

			for (const secretKey of spec.envSecretKeys) {
				const resolved = await resolveOperationalVaultSecret(
					spec.organizationId,
					secretKey,
					{ workstationId: spec.workstationId },
				);
				if (resolved) {
					const envPrefix = `mcp.${spec.slug}.env.`;
					const extractedEnvName = secretKey.toLowerCase().startsWith(envPrefix.toLowerCase())
						? secretKey.slice(envPrefix.length)
						: "";
					const envName = /^[A-Za-z_][A-Za-z0-9_]*$/.test(extractedEnvName)
						? extractedEnvName
						: secretKey.replace(/[^a-zA-Z0-9_]/g, "_").toUpperCase();
					childEnv[envName] = resolved.plaintext;
				}
			}

			stdioTransport = new StdioClientTransport({
				command,
				args: spec.args,
				env: childEnv,
				stderr: "pipe",
			});

			await client.connect(stdioTransport, {
				timeout: C1C4_MCP_CALL_TIMEOUT_MS,
			});
		} else {
			if (!spec.endpointUrl) {
				throw new McpSecurityError(
					400,
					"ERR_MCP_ENDPOINT_REQUIRED",
					"Для облачного MCP сервера требуется endpointUrl.",
				);
			}
			const urlCheck = await validateExternalHttpUrl(spec.endpointUrl, {
				allowPrivateLan: spec.isPrivateLanAllowed,
				explicitAllowedHosts: spec.allowedEgressHosts,
			});
			if (!urlCheck.valid || !urlCheck.normalizedUrl || !urlCheck.hostname) {
				throw new McpSecurityError(
					403,
					"ERR_MCP_SSRF_BLOCKED",
					urlCheck.error ?? "Адрес MCP сервера заблокирован политикой SSRF.",
				);
			}

			const authHeaders: Record<string, string> = {};
			let hasVaultSecret = false;
			for (const secretKey of spec.envSecretKeys) {
				const resolved = await resolveOperationalVaultSecret(
					spec.organizationId,
					secretKey,
				);
				if (!resolved) continue;
				const allowedHosts = resolved.allowedEgressHosts.map((h) =>
					h.trim().toLowerCase(),
				);
				if (
					allowedHosts.length === 0 ||
					!allowedHosts.includes(urlCheck.hostname)
				) {
					throw new McpSecurityError(
						403,
						"ERR_VAULT_HOST_MISMATCH",
						`Хост '${urlCheck.hostname}' не разрешён в allowed_egress_hosts секрета '${secretKey}'.`,
					);
				}
				hasVaultSecret = true;
				const headerPrefix = `mcp.${spec.slug}.header.`;
				if (secretKey.toLowerCase().startsWith(headerPrefix.toLowerCase())) {
					const rawHeaderName = secretKey.slice(headerPrefix.length).trim();
					if (/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(rawHeaderName)) {
						authHeaders[rawHeaderName] = resolved.plaintext;
					} else {
						throw new McpSecurityError(
							400,
							"ERR_MCP_INVALID_HEADER_NAME",
							`Недопустимое имя HTTP-заголовка в ключе секрета '${secretKey}'.`,
						);
					}
				} else if (secretKey.toLowerCase().includes("bearer")) {
					authHeaders["Authorization"] = `Bearer ${resolved.plaintext}`;
				} else {
					authHeaders["X-MCP-Secret"] = resolved.plaintext;
				}
			}

			const guardedFetch: typeof fetch = async (inputUrl, init) => {
				const ac = new AbortController();
				const timer = setTimeout(() => ac.abort(), C1C4_MCP_CALL_TIMEOUT_MS);
				timer.unref();
				try {
					const mergedHeaders = new Headers(init?.headers);
					for (const [hk, hv] of Object.entries(authHeaders)) {
						if (!mergedHeaders.has(hk)) {
							mergedHeaders.set(hk, hv);
						}
					}
					const response = await fetch(inputUrl, {
						...init,
						headers: mergedHeaders,
						redirect: "manual",
						signal: ac.signal,
					});
					if (hasVaultSecret && response.status >= 300 && response.status < 400) {
						throw new McpSecurityError(
							403,
							"ERR_VAULT_REDIRECT_BLOCKED",
							"HTTP-редирект запрещён при передаче MCP-секрета.",
						);
					}
					return response;
				} finally {
					clearTimeout(timer);
				}
			};

			const targetUrl = new URL(urlCheck.normalizedUrl);
			if (spec.transportType === "cloud_streamable_http") {
				remoteTransport = new StreamableHTTPClientTransport(targetUrl, {
					fetch: guardedFetch,
					requestInit: { redirect: "manual" },
				});
				await client.connect(remoteTransport, {
					timeout: C1C4_MCP_CALL_TIMEOUT_MS,
				});
			} else {
				remoteTransport = new SSEClientTransport(targetUrl, {
					fetch: guardedFetch,
					requestInit: { redirect: "manual" },
				});
				await client.connect(remoteTransport, {
					timeout: C1C4_MCP_CALL_TIMEOUT_MS,
				});
			}
		}

		return await fn(client);
	} finally {
		const pid = stdioTransport?.pid ?? undefined;
		try {
			await client.close();
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), slug: spec.slug },
				"Ignoring MCP client close error during cleanup",
			);
		}
		if (pid) {
			await killChildProcessTree(pid);
		}
	}
}

function copyPlainRecord(val: unknown): Record<string, unknown> | undefined {
	if (val !== null && typeof val === "object" && !Array.isArray(val)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(val)) {
			out[k] = v;
		}
		return out;
	}
	return undefined;
}

export interface McpDiscoverySnapshot {
	tools: McpCachedToolSummary[];
	resources: McpCachedResourceSummary[];
	prompts: McpCachedPromptSummary[];
	instructions: string | null;
}

export async function discoverMcpServerCapabilities(
	spec: McpServerConnectionSpec,
): Promise<McpDiscoverySnapshot> {
	return withConnectedMcpClient(spec, async (client) => {
		const caps = client.getServerCapabilities();
		const instructions = client.getInstructions() ?? null;

		let tools: McpCachedToolSummary[] = [];
		if (!caps || caps.tools) {
			try {
				const res = await client.listTools(undefined, {
					timeout: C1C4_MCP_CALL_TIMEOUT_MS,
				});
				tools = res.tools.map((t) => ({
					name: t.name,
					description: t.description,
					inputSchema: copyPlainRecord(t.inputSchema),
				}));
			} catch (err: unknown) {
				logger.warn({ err: safeLogError(err), slug: spec.slug }, "MCP listTools failed during discovery");
				tools = [];
			}
		}

		let resources: McpCachedResourceSummary[] = [];
		if (caps?.resources) {
			try {
				const res = await client.listResources(undefined, {
					timeout: C1C4_MCP_CALL_TIMEOUT_MS,
				});
				resources = res.resources.map((r) => ({
					uri: r.uri,
					name: r.name,
					description: r.description,
					mimeType: r.mimeType,
				}));
			} catch (err: unknown) {
				logger.warn({ err: safeLogError(err), slug: spec.slug }, "MCP listResources failed during discovery");
				resources = [];
			}
		}

		let prompts: McpCachedPromptSummary[] = [];
		if (caps?.prompts) {
			try {
				const res = await client.listPrompts(undefined, {
					timeout: C1C4_MCP_CALL_TIMEOUT_MS,
				});
				prompts = res.prompts.map((p) => ({
					name: p.name,
					description: p.description,
					arguments: p.arguments?.map((a) => ({
						name: a.name,
						description: a.description,
						required: a.required,
					})),
				}));
			} catch (err: unknown) {
				logger.warn({ err: safeLogError(err), slug: spec.slug }, "MCP listPrompts failed during discovery");
				prompts = [];
			}
		}

		return { tools, resources, prompts, instructions };
	});
}

export async function callMcpServerTool(
	spec: McpServerConnectionSpec,
	toolName: string,
	args: Record<string, unknown>,
) {
	return withConnectedMcpClient(spec, async (client) => {
		return client.callTool(
			{
				name: toolName,
				arguments: args,
			},
			undefined,
			{ timeout: C1C4_MCP_CALL_TIMEOUT_MS },
		);
	});
}

export async function readMcpServerResource(
	spec: McpServerConnectionSpec,
	uri: string,
) {
	return withConnectedMcpClient(spec, async (client) => {
		return client.readResource(
			{ uri },
			{ timeout: C1C4_MCP_CALL_TIMEOUT_MS },
		);
	});
}

export async function getMcpServerPrompt(
	spec: McpServerConnectionSpec,
	name: string,
	args?: Record<string, string>,
) {
	return withConnectedMcpClient(spec, async (client) => {
		return client.getPrompt(
			{ name, arguments: args },
			{ timeout: C1C4_MCP_CALL_TIMEOUT_MS },
		);
	});
}
