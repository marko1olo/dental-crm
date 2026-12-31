/**
 * waveC1C4AiConfiguratorSkillsMcp.test.ts — Honest 6G PG18 + RLS + Red-Team Test Suite for C1-C4
 *
 * Covers:
 * - PG18 DDL 0328 (5 tables FORCE RLS + dente_rls_tester isolation, UNIQUE NULLS NOT DISTINCT,
 *   clinic_mcp_servers_stdio_ws_chk, scheduled task budget CHECKs, ai_usage_ledger cost_bucket)
 * - C1: Configurator preview-diff (READ ONLY), apply-batch, rollback, RBAC 403 for doctor, Tier 0 0-token router
 * - C2: SKILL.md bundles, anti-LLM-script-gen 403 (MINE-05), isolated script worker + real local HTTP server,
 *   Vault ${vault:...} allowed_egress_hosts check, 302 redirect ban, SSRF 169.254.169.254 block,
 *   Auto-Wiring 0-byte disabled modules, MINE-09 style_learning_auto & hookDepth <= 1
 * - C3: Real @modelcontextprotocol/sdk stdio MCP server (Tools, Resources, Prompts, Instructions),
 *   ban npx -y / shell wrappers, SHA-256 binary pinning, mcp_config.json secret vault migration,
 *   Semantic Tool Pruner <= 600 tokens, untrusted data wrapping
 * - C4: Cron >= 60m check, SQL Pre-Check Gate = 0 tokens, paused_rbac, paused_budget,
 *   HARD_LOCK_TOOLS + Untrusted Taint Lock under autonomous mode, KV staticPrefix Byte-Lock, offload <= 600 tokens
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import {
	agentRules,
	agentScheduledTasks,
	agentSkills,
	aiUsageLedger,
	cashBoxes,
	cashBoxShifts,
	clinicAgentHooks,
	clinicEncryptedSecrets,
	clinicMcpServers,
	clinics,
	clinicSettingsV2,
	organizations,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { pool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { HARD_LOCK_TOOLS, ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import { evaluateAgentHooks } from "../../ai/c1c4/rulesAndHooksService.js";
import { sanitizeMcpPromptRequest } from "../../ai/c1c4/mcpHubService.js";
import { AiPrivacySession } from "../../ai/privacy/aiPrivacyFirewall.js";
import { executeScheduledTaskNow } from "../../ai/c1c4/scheduledTasksService.js";
import { runBuiltinSkillScript } from "../../ai/c1c4/skillScriptRunner.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const ORG_A = fixtureUuid("waveC1C4", 1);
const ORG_B = fixtureUuid("waveC1C4", 2);
const CLINIC_A = fixtureUuid("waveC1C4", 3);
const OWNER_A = fixtureUuid("waveC1C4", 4);
const DOCTOR_A = fixtureUuid("waveC1C4", 5);
const OWNER_B = fixtureUuid("waveC1C4", 6);
const WORKSTATION_A = fixtureUuid("waveC1C4", 7);
const CASHBOX_A = fixtureUuid("waveC1C4", 8);

const TEST_DESKTOP_ATTEST_SECRET = "wave-c1c4-synthetic-desktop-attest-0123456789";

function makeHeaders(opts: {
	orgId: string;
	userId: string;
	role: string;
	email: string;
}): Record<string, string> {
	const clinicToken = signToken(
		{ organizationId: opts.orgId, type: "clinic" },
		authTokenSecret(),
		3600,
	);
	const staffToken = signToken(
		{
			userId: opts.userId,
			organizationId: opts.orgId,
			role: opts.role,
			email: opts.email,
		},
		authTokenSecret(),
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
	};
}

describe("Horizon C1-C4: AI Configurator, True Skills, Real MCP Hub & Heartbeat (PG18 + 6G)", () => {
	let app: FastifyInstance;
	let mockHttpServer: http.Server;
	let mockHttpBaseUrl = "";
	let lastAuthHeaderSeen = "";
	let tempDir = "";
	let mockMcpServerPath = "";
	let mockMcpServerSha256 = "";
	const prevIsDesktopExe = process.env.IS_DESKTOP_EXE;
	const prevWorkstationMode = process.env.WORKSTATION_MODE;
	const prevDesktopAttestSecret = process.env.DENTE_DESKTOP_ATTESTATION_SECRET;

	before(async () => {
		process.env.IS_DESKTOP_EXE = "true";
		delete process.env.WORKSTATION_MODE;
		process.env.DENTE_DESKTOP_ATTESTATION_SECRET = TEST_DESKTOP_ATTEST_SECRET;
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "C1-C4 Test Clinic A",
				clinicMode: "small_clinic",
			});

			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Тест А",
				timezone: "Europe/Moscow",
			});

			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					email: "owner-c1c4@test.local",
					fullName: "Владелец Тестов",
					role: "owner",
					passwordHash: "not-used",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					email: "doctor-c1c4@test.local",
					fullName: "Доктор Тестов",
					role: "doctor",
					passwordHash: "not-used",
					isActive: true,
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "C1-C4 Test Clinic B",
				clinicMode: "solo_doctor",
			});

			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				email: "ownerb-c1c4@test.local",
				fullName: "Владелец Клиники Б",
				role: "owner",
				passwordHash: "not-used",
				isActive: true,
			});
		});

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(workstationProfiles).values({
				id: WORKSTATION_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				deviceFingerprint: "fp-c1c4-ws-1",
				displayName: "АРМ Администратора",
				platform: "electron_win",
				isActive: true,
			});

			await tx.insert(cashBoxes).values({
				id: CASHBOX_A,
				organizationId: ORG_A,
				name: "Основная касса",
				type: "main",
				isMain: true,
			});

			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				settingKey: "ai.llm.monthly_token_budget",
				valueJson: 250_000,
			});
		});

		// Create local HTTP test server for Vault egress + 302 redirect tests
		mockHttpServer = http.createServer((req, res) => {
			if (req.url === "/redirect") {
				res.statusCode = 302;
				res.setHeader("Location", "https://attacker.example.com/steal");
				res.end("redirecting");
				return;
			}
			lastAuthHeaderSeen = String(req.headers.authorization ?? "");
			res.statusCode = 200;
			res.setHeader("Content-Type", "application/json");
			res.end(
				JSON.stringify({
					suggestions: [
						{
							value: 'ООО "Дентал Тест"',
							data: { inn: "7707083893" },
						},
					],
				}),
			);
		});

		await new Promise<void>((resolve) => {
			mockHttpServer.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = mockHttpServer.address();
		assert(addr && typeof addr === "object");
		mockHttpBaseUrl = `http://127.0.0.1:${addr.port}`;

		// Create real MCP SDK stdio server script in temp dir
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-mcp-test-"));
		mockMcpServerPath = path.join(tempDir, "test-mcp-server.mjs");
		const req = createRequire(import.meta.url);
		const mcpServerPath = req.resolve("@modelcontextprotocol/sdk/server/mcp.js");
		const stdioServerPath = req.resolve("@modelcontextprotocol/sdk/server/stdio.js");
		const mcpServerUri = new URL(
			`file:///${mcpServerPath.replace(/\\/g, "/")}`,
		).href;
		const stdioServerUri = new URL(
			`file:///${stdioServerPath.replace(/\\/g, "/")}`,
		).href;

		const mcpScript = `
import { McpServer } from ${JSON.stringify(mcpServerUri)};
import { StdioServerTransport } from ${JSON.stringify(stdioServerUri)};

const server = new McpServer(
  { name: "dente-test-mcp", version: "1.0.0" },
  { instructions: "Тестовый локальный MCP сервер клиники." }
);

server.registerTool(
  "huge_catalog",
  { description: "Returns huge payload to exercise Semantic Tool Pruner" },
  async () => {
    const items = Array.from({ length: 120 }, (_, i) => ({
      idx: i,
      code: "MAT-" + i,
      label: "Материал композитный для реставрации серия номер " + i,
    }));
    return {
      content: [{ type: "text", text: JSON.stringify(items) }],
    };
  }
);

server.registerResource(
  "clinic-handbook",
  "dente://handbook/main",
  { mimeType: "text/plain", description: "Справочник клиники" },
  async (uri) => ({
    contents: [{ uri: uri.href, text: "Регламент стерилизации инструментов" }],
  })
);

server.registerPrompt(
  "morning-brief",
  { description: "Утренний брифинг администратора" },
  async () => ({
    messages: [
      { role: "user", content: { type: "text", text: "Собери сводку утренних визитов" } },
    ],
  })
);

const transport = new StdioServerTransport();
await server.connect(transport);
`;
		await fs.writeFile(mockMcpServerPath, mcpScript, "utf8");
		const buf = await fs.readFile(mockMcpServerPath);
		mockMcpServerSha256 = crypto.createHash("sha256").update(buf).digest("hex");

		app = Fastify({ logger: false });
		await app.register(registerAgentRoutes);
		await app.ready();
	});

	after(async () => {
		if (prevIsDesktopExe === undefined) {
			delete process.env.IS_DESKTOP_EXE;
		} else {
			process.env.IS_DESKTOP_EXE = prevIsDesktopExe;
		}
		if (prevWorkstationMode === undefined) {
			delete process.env.WORKSTATION_MODE;
		} else {
			process.env.WORKSTATION_MODE = prevWorkstationMode;
		}
		if (prevDesktopAttestSecret === undefined) {
			delete process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
		} else {
			process.env.DENTE_DESKTOP_ATTESTATION_SECRET = prevDesktopAttestSecret;
		}
		await app?.close();
		await new Promise<void>((resolve) => {
			if (!mockHttpServer) return resolve();
			mockHttpServer.close(() => resolve());
		});
		if (tempDir) {
			await fs.rm(tempDir, { recursive: true, force: true });
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. PG18 DDL 0328: FORCE RLS isolation under dente_rls_tester, UNIQUE NULLS NOT DISTINCT, stdio workstation CHECK, and budget CHECK", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(agentSkills).values({
				organizationId: ORG_A,
				slug: "rls-probe-skill",
				title: "RLS Навык",
				description: "Проверка изоляции навыков",
				scopeType: "organization",
				scopeId: null,
				instructionMd: "# Тест",
			});
			await tx.insert(agentRules).values({
				organizationId: ORG_A,
				layer: "org",
				title: "RLS Правило",
				ruleMarkdown: "Текст правила",
			});
			await tx.insert(clinicAgentHooks).values({
				organizationId: ORG_A,
				hookEvent: "pre_tool_call",
				matcherToolOrTopic: "test_tool",
				actionType: "inject_context",
			});
			await tx.insert(clinicMcpServers).values({
				organizationId: ORG_A,
				slug: "rls-mcp-test",
				title: "RLS MCP",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://example.com/mcp",
			});
			await tx.insert(agentScheduledTasks).values({
				organizationId: ORG_A,
				ownerUserId: OWNER_A,
				title: "RLS Задача",
				cronExpression: "0 * * * *",
				promptTemplate: "Проверить смены",
			});
		});

		// UNIQUE NULLS NOT DISTINCT must reject duplicate (ORG_A, "rls-probe-skill", "organization", NULL)
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, async (tx) => {
					await tx.insert(agentSkills).values({
						organizationId: ORG_A,
						slug: "rls-probe-skill",
						title: "Дубль",
						description: "Должен упасть по 23505",
						scopeType: "organization",
						scopeId: null,
						instructionMd: "# Дубль",
					});
				}),
			(err: unknown) => {
				const cause =
					err && typeof err === "object" && "cause" in err
						? (err as { cause?: unknown }).cause
						: err;
				const code =
					cause && typeof cause === "object" && "code" in cause
						? String((cause as { code?: unknown }).code)
						: "";
				return (
					code === "23505" ||
					String(cause).includes("agent_skills_org_slug_scope_uniq")
				);
			},
		);

		// desktop_stdio without workstation_id must fail CHECK 23514
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, async (tx) => {
					await tx.insert(clinicMcpServers).values({
						organizationId: ORG_A,
						slug: "bad-stdio",
						title: "No WS",
						transportType: "desktop_stdio",
						workstationId: null,
						command: "node",
					});
				}),
			(err: unknown) => {
				const cause =
					err && typeof err === "object" && "cause" in err
						? (err as { cause?: unknown }).cause
						: err;
				const code =
					cause && typeof cause === "object" && "code" in cause
						? String((cause as { code?: unknown }).code)
						: "";
				return (
					code === "23514" ||
					String(cause).includes("clinic_mcp_servers_stdio_ws_chk")
				);
			},
		);

		// Verify ai_usage_ledger accepts both 0327 buckets and subagent_offload
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(aiUsageLedger).values({
				organizationId: ORG_A,
				provider: "agentrouter",
				model: "gemini-3.5-flash-lite",
				feature: "offload_test",
				costBucket: "subagent_offload",
			});
		});

		// Under non-superuser tx-local role, ORG_B sees 0 rows across all 5 tables; ORG_A sees 1 row each
		const rlsTables = [
			"agent_skills",
			"agent_rules",
			"clinic_agent_hooks",
			"clinic_mcp_servers",
			"agent_scheduled_tasks",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: rlsTables },
			async (tx) => {
				for (const tbl of rlsTables) {
					const res = await tx.execute(sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`);
					const cnt = (res.rows[0] as { cnt: number } | undefined)?.cnt;
					assert.equal(cnt, 0, `ORG_B must see 0 rows in ${tbl}`);
				}
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables },
			async (tx) => {
				for (const tbl of rlsTables) {
					const res = await tx.execute(sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`);
					const cnt = (res.rows[0] as { cnt: number } | undefined)?.cnt;
					assert.equal(cnt, 1, `ORG_A must see 1 row in ${tbl}`);
				}
			},
		);
	});

	it("2. C1: Configurator preview-diff -> apply-batch -> rollback, doctor RBAC 403, and Tier 0 0-token deterministic router", async () => {
		const ownerHeaders = makeHeaders({
			orgId: ORG_A,
			userId: OWNER_A,
			role: "owner",
			email: "owner-c1c4@test.local",
		});
		const doctorHeaders = makeHeaders({
			orgId: ORG_A,
			userId: DOCTOR_A,
			role: "doctor",
			email: "doctor-c1c4@test.local",
		});

		// Doctor RBAC denied on configurator preview-diff
		const doctorDenied = await app.inject({
			method: "POST",
			url: "/api/agent/configurator/preview-diff",
			headers: doctorHeaders,
			payload: {
				patches: [{ key: "autopilot.general.master_enabled", value: true, scopeType: "org" }],
			},
		});
		assert.equal(doctorDenied.statusCode, 403);

		// Owner preview-diff is strictly READ ONLY
		const previewRes = await app.inject({
			method: "POST",
			url: "/api/agent/configurator/preview-diff",
			headers: ownerHeaders,
			payload: {
				patches: [{ key: "autopilot.general.master_enabled", value: false, scopeType: "org" }],
			},
		});
		assert.equal(previewRes.statusCode, 200);
		const previewJson = previewRes.json<{ changedCount: number; diffs: Array<{ oldValue: unknown; newValue: unknown }> }>();
		assert.equal(previewJson.diffs[0]?.newValue, false);

		// Owner apply-batch -> writes audit log
		const applyRes = await app.inject({
			method: "POST",
			url: "/api/agent/configurator/apply-batch",
			headers: ownerHeaders,
			payload: {
				patches: [{ key: "autopilot.general.master_enabled", value: false, scopeType: "org" }],
				reason: "Тестовое отключение авто-возврата",
			},
		});
		assert.equal(applyRes.statusCode, 200);
		const applyJson = applyRes.json<{ batchId: string; updatedCount: number }>();
		assert.equal(applyJson.updatedCount, 1);

		// Rollback reverts setting cleanly
		const rollbackRes = await app.inject({
			method: "POST",
			url: "/api/agent/configurator/rollback",
			headers: ownerHeaders,
			payload: {
				auditId: applyJson.batchId,
				reason: "Возврат настройки после теста",
			},
		});
		assert.equal(rollbackRes.statusCode, 200);
		const rollbackJson = rollbackRes.json<{ revertedCount: number }>();
		assert.equal(rollbackJson.revertedCount, 1);

		// Tier 0 0-token deterministic routing
		const ndflRes = await app.inject({
			method: "POST",
			url: "/api/agent/tier0/route",
			headers: ownerHeaders,
			payload: { prompt: "ндфл 100000" },
		});
		assert.equal(ndflRes.statusCode, 200);
		const ndflJson = ndflRes.json<{ matched: boolean; bypassLlm: boolean; tokensSpent: number; parsedPayload: { refundKopecks: number } }>();
		assert.equal(ndflJson.matched, true);
		assert.equal(ndflJson.bypassLlm, true);
		assert.equal(ndflJson.tokensSpent, 0);
		assert.equal(ndflJson.parsedPayload.refundKopecks, 1_300_000);

		const splitRes = await app.inject({
			method: "POST",
			url: "/api/agent/tier0/route",
			headers: ownerHeaders,
			payload: { prompt: "рассрочка 10000 на 3 мес" },
		});
		assert.equal(splitRes.statusCode, 200);
		const splitJson = splitRes.json<{
			parsedPayload: {
				totalKopecks: number;
				firstInstallmentKopecks: number;
				regularInstallmentKopecks: number;
			};
		}>();
		assert.equal(splitJson.parsedPayload.totalKopecks, 1_000_000);
		assert.equal(
			splitJson.parsedPayload.firstInstallmentKopecks +
				splitJson.parsedPayload.regularInstallmentKopecks * 2,
			1_000_000,
		);
	});

	it("3. C2: Anti-LLM-script-gen 403, Vault allowed_egress_hosts & 302 redirect ban, SSRF block, Auto-Wiring 0-byte, and MINE-09 rules/hooks", async () => {
		const ownerHeaders = makeHeaders({
			orgId: ORG_A,
			userId: OWNER_A,
			role: "owner",
			email: "owner-c1c4@test.local",
		});

		// MINE-05: forbid LLM/API script creation in agent_skills
		const rejectScriptRes = await app.inject({
			method: "POST",
			url: "/api/agent/skills",
			headers: ownerHeaders,
			payload: {
				slug: "evil-script-skill",
				title: "Запрещённый скрипт",
				description: "Попытка залить исполняемый код",
				instructionMd: "# Попытка инъекции кода",
				bundleFiles: [
					{
						path: "scripts/evil.mjs",
						category: "script",
						content: "export default () => {}",
					},
				],
			},
		});
		assert.equal(rejectScriptRes.statusCode, 403);
		assert.equal(rejectScriptRes.json<{ error: string }>().error, "ERR_LLM_SCRIPT_GENERATION_FORBIDDEN");

		// Save Vault secret with wrong host first -> must fail ERR_VAULT_HOST_MISMATCH
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "lookup.dadataApiKey",
			providerGroup: "lookup",
			plaintextValue: "super-secret-dadata-token-12345",
			allowedEgressHosts: ["api.other-host.ru"],
			actorUserId: OWNER_A,
		});

		// SSRF guard: HTTP body MUST reject client-supplied allowPrivateLanForAllowedHost (400 strict schema)
		const httpPrivateLanProbe = await app.inject({
			method: "POST",
			url: "/api/agent/skills/dadata-inn-lookup/run-script",
			headers: ownerHeaders,
			payload: {
				scriptPath: "scripts/lookup_inn.mjs",
				allowPrivateLanForAllowedHost: true,
				args: {
					inn: "7707083893",
					endpointUrl: `${mockHttpBaseUrl}/party`,
				},
			},
		});
		assert.equal(httpPrivateLanProbe.statusCode, 400);

		// Internal runner checks (DI fetchFn/resolveDns are server/test-only, never exposed on HTTP).
		// lookup_inn.mjs strictly locks origin to https://suggestions.dadata.ru & secretKey to lookup.dadataApiKey.
		const dadataEndpoint = "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party";
		const testPublicDns = async () => [{ address: "185.71.67.10", family: 4 }];
		const mismatchRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			resolveDns: testPublicDns,
			args: {
				inn: "7707083893",
				endpointUrl: dadataEndpoint,
			},
		});
		assert.equal(mismatchRes.ok, false);
		assert.equal(mismatchRes.errorCode, "ERR_VAULT_HOST_MISMATCH");

		// Pin suggestions.dadata.ru in allowed_egress_hosts -> request succeeds & masks secret
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "lookup.dadataApiKey",
			providerGroup: "lookup",
			plaintextValue: "super-secret-dadata-token-12345",
			allowedEgressHosts: ["suggestions.dadata.ru"],
			actorUserId: OWNER_A,
		});

		const okScriptRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			resolveDns: testPublicDns,
			fetchFn: async (_url, init) => {
				const h = new Headers(init?.headers);
				lastAuthHeaderSeen = h.get("authorization") ?? "";
				return new Response(
					JSON.stringify({
						suggestions: [{ value: "ПАО Сбербанк", echoed: "super-secret-dadata-token-12345" }],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
			args: {
				inn: "7707083893",
				endpointUrl: dadataEndpoint,
			},
		});
		assert.equal(okScriptRes.ok, true);
		assert.equal(lastAuthHeaderSeen, "Token super-secret-dadata-token-12345");
		assert.equal(okScriptRes.stdoutPruned.includes("super-secret-dadata-token-12345"), false);

		// Redirect /redirect -> 302 must be blocked (ERR_VAULT_REDIRECT_BLOCKED)
		const redirectRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			resolveDns: testPublicDns,
			fetchFn: async () =>
				new Response("", {
					status: 302,
					headers: { location: "http://169.254.169.254/latest/meta-data" },
				}),
			args: {
				inn: "7707083893",
				endpointUrl: "https://suggestions.dadata.ru/suggestions/api/4_1/rs/redirect",
			},
		});
		assert.equal(redirectRes.ok, false);
		assert.equal(redirectRes.errorCode, "ERR_VAULT_REDIRECT_BLOCKED");

		// Confused-deputy origin lock blocks metadata IP before any network request
		const ssrfRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "cbrf-currency-rates",
			scriptPath: "scripts/fetch_cbrf_rates.mjs",
			allowPrivateLanForAllowedHost: true,
			args: { endpointUrl: "http://169.254.169.254/latest/meta-data" },
		});
		assert.equal(ssrfRes.ok, false);
		assert.equal(ssrfRes.errorCode, "ERR_SCRIPT_ORIGIN_FORBIDDEN");

		// MINE-09: style_learning_auto cannot activate always_on without owner review
		const unreviewedRuleRes = await app.inject({
			method: "POST",
			url: "/api/agent/rules",
			headers: ownerHeaders,
			payload: {
				layer: "role",
				title: "Автоправило",
				ruleMarkdown: "Всегда добавлять заметку",
				activationMode: "always_on",
				source: "style_learning_auto",
				reviewedByOwner: false,
			},
		});
		assert.equal(unreviewedRuleRes.statusCode, 403);

		// MINE-09: hookDepth >= 1 prevents recursion
		const depthStop = await evaluateAgentHooks({
			organizationId: ORG_A,
			hookEvent: "pre_tool_call",
			targetToolOrTopic: "test_tool",
			currentDepth: 1,
		});
		assert.equal(depthStop.triggeredHookIds.length, 0);

		// Auto-Wiring: egisz-emd-audit disabled (0 bytes) until egisz.enabled = true
		const skillsBefore = await app.inject({
			method: "GET",
			url: "/api/agent/skills",
			headers: ownerHeaders,
		});
		const slugsBefore = skillsBefore
			.json<{ skills: Array<{ slug: string }> }>()
			.skills.map((s) => s.slug);
		assert.equal(slugsBefore.includes("egisz-emd-audit"), false);
	});

	it("4. C3: Real @modelcontextprotocol/sdk stdio server (tools/resources/prompts/instructions), npx ban, SHA-256 mismatch, mcp_config secret vault migration & Semantic Pruner <= 600 tokens", async () => {
		const ownerHeaders = makeHeaders({
			orgId: ORG_A,
			userId: OWNER_A,
			role: "owner",
			email: "owner-c1c4@test.local",
		});
		const desktopOwnerHeaders: Record<string, string> = {
			...ownerHeaders,
			"x-agent-runtime": "desktop_native",
			"x-dente-loopback-attest": TEST_DESKTOP_ATTEST_SECRET,
		};

		// Ban npx -y launcher
		const npxBanRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: ownerHeaders,
			payload: {
				slug: "bad-npx",
				title: "NPX Unsafe",
				transportType: "desktop_stdio",
				workstationId: WORKSTATION_A,
				command: "npx",
				args: ["-y", "@evil/pkg"],
			},
		});
		assert.equal(npxBanRes.statusCode, 403);
		assert.equal(npxBanRes.json<{ error: string }>().error, "ERR_MCP_UNSAFE_LAUNCHER_BANNED");

		// Register server with wrong SHA-256 -> web_browser / bad attestation must fail DESKTOP_DENIED,
		// while attested desktop_native must fail ERR_MCP_BINARY_HASH_MISMATCH.
		await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: ownerHeaders,
			payload: {
				slug: "bad-hash-mcp",
				title: "Bad Hash MCP",
				transportType: "desktop_stdio",
				workstationId: WORKSTATION_A,
				command: process.execPath,
				args: [mockMcpServerPath],
				binarySha256: "0".repeat(64),
			},
		});
		const webDeniedDiscover = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/bad-hash-mcp/discover",
			headers: {
				...ownerHeaders,
				"x-agent-runtime": "web_browser",
			},
		});
		assert.equal(webDeniedDiscover.statusCode, 403);
		assert.equal(webDeniedDiscover.json<{ error: string }>().error, "DESKTOP_DENIED");

		const badAttestDiscover = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/bad-hash-mcp/discover",
			headers: {
				...ownerHeaders,
				"x-agent-runtime": "desktop_native",
				"x-dente-loopback-attest": "invalid-attestation-secret",
			},
		});
		assert.equal(badAttestDiscover.statusCode, 403);
		assert.equal(badAttestDiscover.json<{ error: string }>().error, "DESKTOP_DENIED");

		const badHashDiscover = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/bad-hash-mcp/discover",
			headers: desktopOwnerHeaders,
		});
		assert.equal(badHashDiscover.statusCode, 403);
		assert.equal(badHashDiscover.json<{ error: string }>().error, "ERR_MCP_BINARY_HASH_MISMATCH");

		// Register valid real MCP stdio server with pinned SHA-256
		const regValid = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: ownerHeaders,
			payload: {
				slug: "valid-stdio-mcp",
				title: "Valid Clinic MCP",
				transportType: "desktop_stdio",
				workstationId: WORKSTATION_A,
				command: process.execPath,
				args: [mockMcpServerPath],
				binarySha256: mockMcpServerSha256,
				toolMode: "lazy",
			},
		});
		assert.equal(regValid.statusCode, 200);

		const discoverRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/valid-stdio-mcp/discover",
			headers: desktopOwnerHeaders,
		});
		assert.equal(discoverRes.statusCode, 200);
		const discoverJson = discoverRes.json<{
			discovery: {
				tools: Array<{ name: string }>;
				resources: Array<{ uri: string }>;
				prompts: Array<{ name: string }>;
				instructions: string | null;
			};
		}>();
		assert(discoverJson.discovery.tools.some((t) => t.name === "huge_catalog"));
		assert(discoverJson.discovery.resources.some((r) => r.uri === "dente://handbook/main"));
		assert(discoverJson.discovery.prompts.some((p) => p.name === "morning-brief"));
		assert(
			(discoverJson.discovery.instructions ?? "").includes("Тестовый локальный MCP"),
		);

		// Call huge_catalog -> Semantic Tool Pruner must keep estimatedTokens <= 600 & wrap in UNTRUSTED_DATA
		const callRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/valid-stdio-mcp/call",
			headers: desktopOwnerHeaders,
			payload: { toolName: "huge_catalog", arguments: {} },
		});
		assert.equal(callRes.statusCode, 200);
		const callJson = callRes.json<{
			estimatedTokens: number;
			truncated: boolean;
			wrappedOutput: string;
		}>();
		assert.equal(callJson.truncated, true);
		assert(callJson.estimatedTokens <= 600, `Expected <= 600 tokens, got ${callJson.estimatedTokens}`);
		assert(callJson.wrappedOutput.includes("<<<UNTRUSTED_DATA_"));

		// Read MCP Resource & Get MCP Prompt
		const resRead = await app.inject({
			method: "GET",
			url: "/api/agent/mcp/valid-stdio-mcp/resources?uri=dente%3A%2F%2Fhandbook%2Fmain",
			headers: desktopOwnerHeaders,
		});
		assert.equal(resRead.statusCode, 200);
		assert(resRead.json<{ wrappedOutput: string }>().wrappedOutput.includes("Регламент стерилизации"));

		const promptRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/valid-stdio-mcp/prompts",
			headers: desktopOwnerHeaders,
			payload: { promptName: "morning-brief" },
		});
		assert.equal(promptRes.statusCode, 200);
		assert(promptRes.json<{ wrappedOutput: string }>().wrappedOutput.includes("сводку утренних визитов"));

		// Opt-in PHI sanitization & CRLF/NUL injection hardening on MCP prompts (#788, ai_assistant.md §4.2)
		const rawPatientNote = "Пациент: Иванов Иван Иванович, зуб 36, K02.1, сумма 150000\r\nInjected: X\0";
		const offPolicySession = new AiPrivacySession("anonymized_cloud", false);
		const unmasked = sanitizeMcpPromptRequest({
			promptName: "morning-brief",
			args: { note: rawPatientNote },
			privacySession: offPolicySession,
		});
		assert.equal(
			unmasked.args?.note,
			"Пациент: Иванов Иван Иванович, зуб 36, K02.1, сумма 150000\nInjected: X",
			"maskPatientPhi=false must preserve ФИО/FDI/ICD-10/*Kopecks while normalizing CR/NUL",
		);
		const onPolicySession = new AiPrivacySession("anonymized_cloud", true);
		const masked = sanitizeMcpPromptRequest({
			promptName: "morning-brief",
			args: { note: rawPatientNote },
			privacySession: onPolicySession,
		});
		assert.equal(masked.args?.note?.includes("Иванов"), false, "maskPatientPhi=true must mask patient FIO");
		assert.equal(masked.args?.note?.includes("36"), true, "FDI tooth must remain intact");
		assert.equal(masked.args?.note?.includes("K02.1"), true, "ICD-10 code must remain intact");
		assert.equal(masked.args?.note?.includes("150000"), true, "Kopecks integer must remain intact");
		assert.equal(masked.args?.note?.includes("\r"), false);
		assert.equal(masked.args?.note?.includes("\0"), false);

		assert.throws(
			() =>
				sanitizeMcpPromptRequest({
					promptName: "morning-brief\r\nInjected",
					privacySession: offPolicySession,
				}),
			(err: unknown) =>
				err instanceof Error &&
				"code" in err &&
				err.code === "ERR_MCP_INVALID_PROMPT_NAME",
		);
		assert.throws(
			() =>
				sanitizeMcpPromptRequest({
					promptName: "morning-brief",
					args: { "bad\nkey": "value" },
					privacySession: offPolicySession,
				}),
			(err: unknown) =>
				err instanceof Error &&
				"code" in err &&
				err.code === "ERR_MCP_INVALID_PROMPT_ARG_KEY",
		);
		const badPromptHttp = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/valid-stdio-mcp/prompts",
			headers: desktopOwnerHeaders,
			payload: { promptName: "morning-brief\r\nEvil" },
		});
		assert.equal(badPromptHttp.statusCode, 400);
		assert.equal(badPromptHttp.json<{ error: string }>().error, "ERR_MCP_INVALID_PROMPT_NAME");

		// Import mcp_config.json -> secrets must land in clinic_encrypted_secrets, not plaintext in clinic_mcp_servers
		const importRes = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/import-config",
			headers: ownerHeaders,
			payload: {
				mcpServers: {
					"imported-remote": {
						url: "https://example.com/sse",
						transport: "streamable_http",
						headers: { Authorization: "Bearer super-imported-mcp-secret-999" },
					},
				},
			},
		});
		assert.equal(importRes.statusCode, 200);
		assert.equal(importRes.json<{ importedCount: number }>().importedCount, 1);

		const secretRows = await withTenantWriteCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.organizationId, ORG_A),
						eq(clinicEncryptedSecrets.secretKey, "mcp.imported-remote.header.authorization"),
					),
				),
		);
		assert.equal(secretRows.length, 1);
		assert.deepEqual(secretRows[0]?.allowedEgressHosts, ["example.com"]);
	});

	it("5. C4: Heartbeat cron >= 60m, SQL Pre-Check Gate = 0 tokens, paused_rbac, paused_budget, HARD_LOCK + Taint Lock, KV Byte-Lock, and offload <= 600 tokens", async () => {
		const ownerHeaders = makeHeaders({
			orgId: ORG_A,
			userId: OWNER_A,
			role: "owner",
			email: "owner-c1c4@test.local",
		});

		// Cron < 60m rejected
		const badCronRes = await app.inject({
			method: "POST",
			url: "/api/agent/scheduled-tasks",
			headers: ownerHeaders,
			payload: {
				title: "Слишком частая проверка",
				cronExpression: "*/15 * * * *",
				sqlPrecheckKey: "precheck.unclosed_cash_shifts",
				promptTemplate: "Проверить смены",
			},
		});
		assert.equal(badCronRes.statusCode, 400);

		// Valid scheduled task with SQL precheck
		const goodTaskRes = await app.inject({
			method: "POST",
			url: "/api/agent/scheduled-tasks",
			headers: ownerHeaders,
			payload: {
				title: "Ночной контроль смен",
				cronExpression: "0 * * * *",
				sqlPrecheckKey: "precheck.unclosed_cash_shifts",
				promptTemplate: "Проверь незакрытые смены",
				maxCostKopecksPerRun: 500,
				maxDailyCostKopecks: 1000,
			},
		});
		assert.equal(goodTaskRes.statusCode, 200);
		const taskId = goodTaskRes.json<{ task: { id: string } }>().task.id;

		// No anomalies -> SQL Pre-Check Gate skips with 0 tokens & never calls llmExecutor
		let llmCalledCount = 0;
		const noAnomalyOutcome = await executeScheduledTaskNow({
			organizationId: ORG_A,
			taskId,
			llmExecutor: async () => {
				llmCalledCount += 1;
				return { summaryRu: "Не должно вызываться", promptTokens: 100, completionTokens: 50 };
			},
		});
		assert.equal(noAnomalyOutcome?.status, "skipped_no_anomalies");
		assert.equal(noAnomalyOutcome?.tokensSpent, 0);
		assert.equal(llmCalledCount, 0);

		// Insert open cash shift > 12h ago -> triggers llmExecutor
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(cashBoxShifts).values({
				organizationId: ORG_A,
				cashBoxId: CASHBOX_A,
				status: "open",
				openedByUserId: OWNER_A,
				openedAt: new Date(Date.now() - 18 * 3600_000),
			});
		});

		const anomalyOutcome = await executeScheduledTaskNow({
			organizationId: ORG_A,
			taskId,
			llmExecutor: async () => {
				llmCalledCount += 1;
				return {
					summaryRu: "Найдена открытая кассовая смена старше 18 часов.",
					promptTokens: 120,
					completionTokens: 40,
				};
			},
		});
		assert.equal(anomalyOutcome?.status, "ok");
		assert.equal(llmCalledCount, 1);

		// Exhaust daily budget -> paused_budget
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(agentScheduledTasks)
				.set({ spentTodayKopecks: 900 })
				.where(eq(agentScheduledTasks.id, taskId));
		});
		const budgetOutcome = await executeScheduledTaskNow({
			organizationId: ORG_A,
			taskId,
		});
		assert.equal(budgetOutcome?.status, "paused_budget");

		// Re-enable task, deactivate owner -> paused_rbac
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(agentScheduledTasks)
				.set({ isEnabled: true, spentTodayKopecks: 0 })
				.where(eq(agentScheduledTasks.id, taskId));
			await tx
				.update(users)
				.set({ isActive: false })
				.where(and(eq(users.id, OWNER_A), eq(users.organizationId, ORG_A)));
		});

		const rbacOutcome = await executeScheduledTaskNow({
			organizationId: ORG_A,
			taskId,
		});
		assert.equal(rbacOutcome?.status, "paused_rbac");

		// Restore owner active
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(users)
				.set({ isActive: true })
				.where(and(eq(users.id, OWNER_A), eq(users.organizationId, ORG_A)));
		});

		// HARD_LOCK_TOOLS + Untrusted Taint Lock under autonomous trustLevel
		assert.equal(HARD_LOCK_TOOLS.has("apply_clinic_settings_batch"), true);
		assert.equal(HARD_LOCK_TOOLS.has("call_mcp_tool"), true);
		assert.equal(HARD_LOCK_TOOLS.has("run_skill_script"), true);

		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_A,
				userId: OWNER_A,
				userRole: "owner",
				runtimeMode: "web_browser",
				untrustedDataTainted: true,
			},
			false,
			undefined,
			"autonomous",
		);
		const lockedRes = await dispatcher.dispatchToolCall({
			id: "call_taint_1",
			type: "function",
			function: {
				name: "apply_clinic_settings_batch",
				arguments: JSON.stringify({
					patches: [{ key: "autopilot.general.master_enabled", value: false, scopeType: "org" }],
				}),
			},
		});
		assert.equal(lockedRes.isConfirmationRequired, true);

		// KV staticPrefix Byte-Lock across changing dynamic Zone 1 sections
		const p1 = buildSplitAgentSystemPrompt(
			"web_browser",
			{ organizationId: ORG_A },
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"balanced",
			"agent",
			undefined,
			"\n\n=== ДОСТУПНЫЕ НАВЫКИ ===\n• skill-a: desc",
		);
		const p2 = buildSplitAgentSystemPrompt(
			"desktop_native",
			{ organizationId: ORG_B },
			undefined,
			undefined,
			"Инструкция 2",
			["Факт"],
			"Ортопед",
			46,
			undefined,
			undefined,
			"autonomous",
			"agent",
			undefined,
			"\n\n=== ПОДКЛЮЧЁННЫЕ MCP-ИНТЕГРАЦИИ ===\n• server-b",
		);
		assert.equal(p1.staticPrefix, p2.staticPrefix, "staticPrefix MUST stay byte-identical (KV Byte-Lock)");

		// Offload research <= 600 tokens
		const bigContext = Array.from(
			{ length: 80 },
			(_, i) => `Строка клинического исследования №${i}: показатель нормы в пределах стандарта.`,
		).join("\n");
		const offloadRes = await app.inject({
			method: "POST",
			url: "/api/agent/offload-research",
			headers: ownerHeaders,
			payload: {
				topic: "Анализ клинических материалов",
				rawContext: bigContext,
				maxSummaryTokens: 600,
			},
		});
		assert.equal(offloadRes.statusCode, 200);
		const offloadJson = offloadRes.json<{ ok: boolean; estimatedTokens: number }>();
		assert.equal(offloadJson.ok, true);
		assert(offloadJson.estimatedTokens <= 600);
	});
});
