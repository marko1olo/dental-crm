/**
 * discoveryCatalogAndBudget.test.ts — Реальный бенчмарк, контрактные проверки безопасности,
 * паритета `Neon-12`, BM25-точности и покрытия `routeRegistrar.ts` для Harness v2 Discovery.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { z } from "zod";
import { registerAgentC1C4Routes } from "../../../../routes/agent/agentC1C4Routes.js";
import { registerAgentSettingsAndMemoryRoutes } from "../../../../routes/agent/agentSettingsAndMemoryRoutes.js";
import { registerShiftLifecycleRoutes } from "../../../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerHardwareRoutes } from "../../../../routes/hardware.js";
import { stornoRoutes } from "../../../../routes/inventory/stornoRoutes.js";
import { registerInvoiceRoutes } from "../../../../routes/invoiceRoutes/index.js";
import { registerOrdersCrudRoutes } from "../../../../routes/lab/ordersCrudRoutes.js";
import { registerLabExchangeClinicRoutes } from "../../../../routes/labExchange/labExchangeClinicRoutes.js";
import { registerLeadBatchOperationsRoutes } from "../../../../routes/leadsModules/leadBatchOperationsRoutes.js";
import { registerCandidateRoutes } from "../../../../routes/patientRecall/candidateRoutes.js";
import { registerPayrollRoutes } from "../../../../routes/payroll.js";
import { registerPricelistRoutes } from "../../../../routes/pricelist/routeHandlers.js";
import { registerClinicProfileRoutes } from "../../../../routes/settings/clinicProfileRoutes.js";
import { treatmentPlanRoutes } from "../../../../routes/treatmentPlanRoutes.js";
import { ROLE_PERMISSIONS } from "../../../../security/permissions.js";
import { TAINT_LOCKED_MULTIPLEXER_ACTIONS } from "../../../c1c4/untrustedDataGuard.js";
import {
	CopilotActionManager,
	type ActionTxHelpers,
} from "../../../copilotActionManager.js";
import {
	handleCrmCall,
	mcpGatewayTool,
	schemaAcceptsKey,
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
} from "../../../dentalTools/crmCoreMetaTools.js";
import {
	dentalToolsRegistry,
	executeDentalTool,
	getDentalToolEntry,
	getDentalTools,
} from "../../../dentalTools/index.js";
import type { AgentRuntimeMode, DentalToolContext, OpenAIToolDefinition } from "../../../dentalTools/types.js";
import { buildSplitAgentSystemPrompt } from "../../systemPromptBuilder.js";
import { HARD_LOCK_MULTIPLEXER_ACTIONS } from "../../toolDispatcher.js";
import {
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_IDS,
	CRM_DOMAINS,
	IMPLICIT_CACHE_FLOOR_TOKENS,
	SKILL_REGISTRY,
	STATIC_PREFIX_MAX_TOKENS,
	TARGET_DESKTOP_PREFIX_MAX_TOKENS,
	TARGET_TOTAL_PREFIX_MIN_TOKENS,
	TARGET_TOTAL_PREFIX_MAX_TOKENS,
	auditRouteRegistrarCoverage,
	buildCompactStaticPrefix,
	didYouMeanToolNames,
	discoverCrmActions,
	estimateTokensBpe,
	findCrmActionSpec,
	findForbiddenStrictSchemaKeywords,
	formatDiscoveryResultForToolMessage,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, "../../../../..");
const ROUTE_REGISTRAR_PATH = path.join(API_ROOT, "src/serverModules/routeRegistrar.ts");
const OPENAPI_PATH = path.join(API_ROOT, "openapi.generated.json");

const DESTRUCTIVE_ACTION_PATTERN =
	/(?:refund|delete|void|cancel|payout|merge|archive|sign|backup_restore|secret_input)/i;

function extractRealToolActionSets(): Map<string, Set<string>> {
	const map = new Map<string, Set<string>>();
	for (const entry of dentalToolsRegistry) {
		const actions = new Set<string>();
		let schema: z.ZodTypeAny = entry.schema;
		while (schema instanceof z.ZodEffects) {
			schema = schema._def.schema;
		}
		if (schema instanceof z.ZodDiscriminatedUnion && schema.discriminator === "action") {
			for (const key of schema.optionsMap.keys()) {
				if (typeof key === "string") actions.add(key);
			}
		} else if (schema instanceof z.ZodObject) {
			const actionField: unknown = Reflect.get(schema.shape, "action");
			if (actionField instanceof z.ZodEnum) {
				for (const val of actionField.options) {
					if (typeof val === "string") actions.add(val);
				}
			} else if (actionField instanceof z.ZodLiteral && typeof actionField.value === "string") {
				actions.add(actionField.value);
			}
		}
		if (actions.size > 0) {
			map.set(entry.name, actions);
		}
	}
	return map;
}

function loadOpenApiRoutePaths(): string[] {
	const raw = fs.readFileSync(OPENAPI_PATH, "utf8");
	const parsed = JSON.parse(raw) as { paths?: Record<string, unknown> };
	return Object.keys(parsed.paths ?? {});
}

function normalizeFastifyRoutePath(url: string): string {
	return url.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

async function collectLiveFastifyRoutes(): Promise<Set<string>> {
	const app = Fastify({ logger: false });
	const routes = new Set<string>();
	app.addHook("onRoute", (routeOptions) => {
		const methods = Array.isArray(routeOptions.method)
			? routeOptions.method
			: [routeOptions.method];
		const normalizedPath = normalizeFastifyRoutePath(routeOptions.url);
		for (const method of methods) {
			if (method !== "HEAD") {
				routes.add(`${method.toUpperCase()} ${normalizedPath}`);
			}
		}
	});
	try {
		await registerInvoiceRoutes(app);
		await app.register(stornoRoutes, { prefix: "/api/inventory" });
		await app.register(treatmentPlanRoutes);
		registerShiftLifecycleRoutes(app);
		await registerHardwareRoutes(app);
		await registerOrdersCrudRoutes(app);
		await registerLabExchangeClinicRoutes(app);
		await registerLeadBatchOperationsRoutes(app);
		registerCandidateRoutes(app);
		await registerPayrollRoutes(app);
		await registerPricelistRoutes(app);
		await registerAgentC1C4Routes(app);
		await registerAgentSettingsAndMemoryRoutes(app);
		registerClinicProfileRoutes(app);
		await app.ready();
		return routes;
	} finally {
		await app.close();
	}
}

test("token budget: all 3 profiles satisfy implicit cache floor and budget ceilings with honest before->after table", () => {
	const modes: readonly AgentRuntimeMode[] = ["web_browser", "android_capacitor", "desktop_native"];
	const expectedCounts: Record<AgentRuntimeMode, number> = {
		web_browser: getFrozenCoreTools("web_browser").length,
		android_capacitor: getFrozenCoreTools("android_capacitor").length,
		desktop_native: getFrozenCoreTools("desktop_native").length,
	};

	const rows: string[] = [];
	for (const mode of modes) {
		const oldTools = getDentalTools(mode);
		const oldPrompt = buildSplitAgentSystemPrompt(mode);
		const oldToolsTok = estimateTokensBpe(JSON.stringify(oldTools));
		const oldStaticTok = estimateTokensBpe(oldPrompt.staticPrefix);
		const oldDynEmptyTok = estimateTokensBpe(oldPrompt.dynamicContext);
		const oldTotal = oldToolsTok + oldStaticTok + oldDynEmptyTok;

		const report = measurePrefixBudget(mode);
		rows.push(
			`  ${mode}: tools ${oldTools.length}->${report.toolCount} (${oldToolsTok}->${report.frozenToolsTokens} tok) | static ${oldStaticTok}->${report.staticPrefixTokens} tok | cold ${oldTotal}->${report.totalPrefixTokens} tok (${Math.round(((oldTotal - report.totalPrefixTokens) / oldTotal) * 1000) / 10}% saved)`,
		);

		assert.equal(report.toolCount, expectedCounts[mode], `${mode} tool count mismatch`);
		assert.ok(
			report.staticPrefixTokens <= STATIC_PREFIX_MAX_TOKENS,
			`${mode} staticPrefixTokens=${report.staticPrefixTokens} exceeds ${STATIC_PREFIX_MAX_TOKENS}`,
		);
		assert.ok(
			report.totalPrefixTokens >= IMPLICIT_CACHE_FLOOR_TOKENS,
			`${mode} totalPrefixTokens=${report.totalPrefixTokens} below implicit cache floor ${IMPLICIT_CACHE_FLOOR_TOKENS}`,
		);
		assert.ok(
			report.totalPrefixTokens >= TARGET_TOTAL_PREFIX_MIN_TOKENS,
			`${mode} totalPrefixTokens=${report.totalPrefixTokens} below target min ${TARGET_TOTAL_PREFIX_MIN_TOKENS}`,
		);
		const modeCeiling =
			mode === "desktop_native"
				? TARGET_DESKTOP_PREFIX_MAX_TOKENS
				: TARGET_TOTAL_PREFIX_MAX_TOKENS;
		assert.ok(
			report.totalPrefixTokens <= modeCeiling,
			`${mode} totalPrefixTokens=${report.totalPrefixTokens} exceeds target max ${modeCeiling}`,
		);
	}

	console.log("=== TOKEN BUDGET BENCHMARK (BEFORE -> AFTER) ===");
	for (const row of rows) console.log(row);
});

test("byte-level KV cache stability: frozen tools and static prefix are byte-identical across calls", () => {
	const modes: readonly AgentRuntimeMode[] = ["web_browser", "android_capacitor", "desktop_native"];
	const realNow = Date.now;
	try {
		for (const mode of modes) {
			Date.now = () => 1_700_000_000_000;
			const toolsA = JSON.stringify(getFrozenCoreTools(mode));
			const prefixA = buildCompactStaticPrefix(mode);

			Date.now = () => 1_799_999_999_000;
			const toolsB = JSON.stringify(getFrozenCoreTools(mode));
			const prefixB = buildCompactStaticPrefix(mode);

			assert.equal(toolsA, toolsB, `${mode} frozen tools drifted across time`);
			assert.equal(prefixA, prefixB, `${mode} static prefix drifted across time`);
		}
	} finally {
		Date.now = realNow;
	}

	// Verify 3 distinct cache lines (web excludes desktop tools and mobile_ops)
	const webNames = new Set(getFrozenCoreTools("web_browser").map((t) => t.function.name));
	const desktopNames = new Set(getFrozenCoreTools("desktop_native").map((t) => t.function.name));
	const androidNames = new Set(getFrozenCoreTools("android_capacitor").map((t) => t.function.name));
	assert.equal(webNames.has("run_workstation_command"), false);
	assert.equal(webNames.has("mobile_ops"), false);
	assert.equal(desktopNames.has("run_workstation_command"), true);
	assert.equal(desktopNames.has("mobile_ops"), false);
	assert.equal(androidNames.has("mobile_ops"), true);
	assert.equal(androidNames.has("run_workstation_command"), false);
});

test("Strict schema compliance: zero forbidden keywords across all unique Frozen Core schemas", () => {
	const unionTools = new Map<string, OpenAIToolDefinition>();
	for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
		for (const tool of getFrozenCoreTools(mode)) {
			unionTools.set(tool.function.name, tool);
		}
	}
	assert.ok(unionTools.size >= 25, `Expected at least 25 unique Frozen Core tools, got ${unionTools.size}`);

	for (const [name, def] of unionTools.entries()) {
		const violations = findForbiddenStrictSchemaKeywords(def);
		assert.deepEqual(violations, [], `Tool ${name} contains forbidden keywords: ${violations.join(", ")}`);
		const fnDesc = def.function.description;
		for (const marker of ["Что:", "Когда:", "Не когда:", "Пример:"]) {
			assert.equal(fnDesc.includes(marker), true, `Tool ${name} description missing '${marker}' guidance`);
		}
	}
	assert.ok(SKILL_REGISTRY.length >= 1, "Expected non-empty SKILL_REGISTRY");

	// Static prefix must stay strictly provider-independent (zero vendor lock-in inside prompt)
	for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
		const prefixLower = buildCompactStaticPrefix(mode).toLowerCase();
		for (const vendor of ["deepseek", "gemini", "openai", "anthropic", "qwen", "yandexgpt"]) {
			assert.equal(prefixLower.includes(vendor), false, `${mode} staticPrefix leaked vendor name '${vendor}'`);
		}
	}
});

test("catalog integrity: dynamic CRM domains, 100% real OpenAPI/live routePrefixes, 100% real existingToolRef, and HARD_LOCK/TAINT parity with Neon-12", async () => {
	assert.equal(CRM_DOMAINS.length, CRM_DOMAIN_IDS.length);
	const domainSet = new Set(CRM_DOMAINS.map((d) => d.id));
	for (const id of CRM_DOMAIN_IDS) {
		assert.equal(domainSet.has(id), true, `Missing domain meta for ${id}`);
		assert.ok(
			CRM_DOMAIN_ACTIONS.some((a) => a.domain === id),
			`Domain ${id} has zero actions`,
		);
	}

	const openApiPaths = loadOpenApiRoutePaths();
	const liveRoutes = await collectLiveFastifyRoutes();
	const livePaths = Array.from(liveRoutes, (entry) => entry.slice(entry.indexOf(" ") + 1));
	const knownPaths = Array.from(new Set([...openApiPaths, ...livePaths]));
	const registeredToolNames = new Set(dentalToolsRegistry.map((t) => t.name));
	const manageActionSets = extractRealToolActionSets();

	for (const spec of CRM_DOMAIN_ACTIONS) {
		// 1. Every routePrefix must match at least one real path in openapi.generated.json or live Fastify routes
		assert.ok(spec.routePrefixes.length > 0, `${spec.domain}.${spec.action} missing routePrefixes`);
		for (const prefix of spec.routePrefixes) {
			const matched = knownPaths.some((p) => p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(prefix));
			assert.equal(
				matched,
				true,
				`${spec.domain}.${spec.action} has non-existent routePrefix '${prefix}'`,
			);
		}

		// 2. Destructive action name guard
		if (DESTRUCTIVE_ACTION_PATTERN.test(spec.action)) {
			assert.equal(
				spec.riskLevel,
				"hard_lock",
				`Destructive action ${spec.domain}.${spec.action} must have riskLevel='hard_lock'`,
			);
			assert.equal(
				spec.taintLocked,
				true,
				`Destructive action ${spec.domain}.${spec.action} must have taintLocked=true`,
			);
		}

		// 3. existingToolRef must match a live registered tool and (if dotted) a live manage_* action literal
		if (spec.existingToolRef) {
			const parts = spec.existingToolRef.split(".");
			const toolName = parts[0] ?? "";
			const actionName = parts[1];
			assert.equal(
				registeredToolNames.has(toolName),
				true,
				`${spec.domain}.${spec.action} references unknown tool '${toolName}'`,
			);
			if (actionName) {
				const allowedActions = manageActionSets.get(toolName);
				assert.ok(allowedActions, `Tool '${toolName}' has no extracted z.literal action set`);
				assert.equal(
					allowedActions.has(actionName),
					true,
					`${spec.domain}.${spec.action} references unknown action '${toolName}.${actionName}'`,
				);

				// 4. HARD_LOCK & TAINT_LOCK parity with Neon-12 toolDispatcher & untrustedDataGuard
				const hardLocked = HARD_LOCK_MULTIPLEXER_ACTIONS[toolName];
				if (hardLocked?.has(actionName)) {
					assert.equal(
						spec.riskLevel,
						"hard_lock",
						`${spec.domain}.${spec.action} (${toolName}.${actionName}) must be hard_lock`,
					);
				}
				const taintLocked = TAINT_LOCKED_MULTIPLEXER_ACTIONS[toolName];
				if (taintLocked?.has(actionName)) {
					assert.equal(
						spec.taintLocked,
						true,
						`${spec.domain}.${spec.action} (${toolName}.${actionName}) must be taintLocked=true`,
					);
				}
			}
		}
	}

	// 5. Reverse parity: EVERY Neon-12 HARD_LOCK and TAINT_LOCK pair must be represented in domainCatalog
	const catalogRefs = new Set(
		CRM_DOMAIN_ACTIONS.map((a) => a.existingToolRef).filter((r): r is string => Boolean(r)),
	);
	for (const [toolName, actionSet] of Object.entries(HARD_LOCK_MULTIPLEXER_ACTIONS)) {
		for (const actionName of actionSet) {
			const ref = `${toolName}.${actionName}`;
			assert.equal(catalogRefs.has(ref), true, `HARD_LOCK pair '${ref}' missing in domainCatalog`);
		}
	}
	for (const [toolName, actionSet] of Object.entries(TAINT_LOCKED_MULTIPLEXER_ACTIONS)) {
		for (const actionName of actionSet) {
			const ref = `${toolName}.${actionName}`;
			assert.equal(catalogRefs.has(ref), true, `TAINT_LOCK pair '${ref}' missing in domainCatalog`);
		}
	}
});

test("security isolation: solo_doctor hides leads/staff_payroll and RBAC hides analytics.pnl", () => {
	const soloPayroll = discoverCrmActions({
		query: "зарплата врачу",
		soloDoctor: true,
	});
	const soloLeads = discoverCrmActions({
		query: "воронка лидов",
		soloDoctor: true,
	});
	const soloLeadsDomain = discoverCrmActions({
		query: "",
		domain: "leads",
		soloDoctor: true,
	});
	const soloPayrollDomain = discoverCrmActions({
		query: "",
		domain: "staff_payroll",
		soloDoctor: true,
	});

	assert.equal(soloPayroll.length, 0, `solo_doctor leaked payroll: ${soloPayroll.map((h) => `${h.spec.domain}.${h.spec.action}`).join(",")}`);
	assert.equal(soloLeads.length, 0, `solo_doctor leaked leads: ${soloLeads.map((h) => `${h.spec.domain}.${h.spec.action}`).join(",")}`);
	assert.equal(soloLeadsDomain.length, 0);
	assert.equal(soloPayrollDomain.length, 0);

	for (const role of ["administrator", "registrar", "curator"] as const) {
		const perms = ROLE_PERMISSIONS[role];
		assert.ok(perms, `Missing role ${role}`);
		const pnlOnly = discoverCrmActions({
			query: "P&L",
			grantedPermissions: perms,
		});
		assert.equal(pnlOnly.length, 0, `Role ${role} must get 0 hits for 'P&L', got ${pnlOnly.map((h) => `${h.spec.domain}.${h.spec.action}`).join(",")}`);
		const pnlHits = discoverCrmActions({
			query: "P&L чистая прибыль выручка",
			grantedPermissions: perms,
		});
		assert.equal(
			pnlHits.some((h) => h.spec.permission === "analytics.pnl"),
			false,
			`Role ${role} must not discover analytics.pnl actions`,
		);
	}

	const ownerPnlHits = discoverCrmActions({
		query: "P&L чистая прибыль выручка",
		grantedPermissions: ROLE_PERMISSIONS.owner ?? [],
	});
	assert.equal(ownerPnlHits[0]?.spec.action, "get_executive_kpi_pnl");
});

test("live Fastify route & RBAC parity: aligned domainCatalog actions match real HTTP routes and deny unauthorized roles", async () => {
	const liveRoutes = await collectLiveFastifyRoutes();

	// Removed duplicate pricelist aliases must stay absent from live Fastify routing
	assert.equal(liveRoutes.has("POST /api/pricelist/batch-reprice"), false);
	assert.equal(liveRoutes.has("POST /api/pricelist/seed-baseline"), false);
	assert.equal(liveRoutes.has("POST /api/pricelist/bulk-adjust"), true);
	assert.equal(liveRoutes.has("POST /api/pricelist/seed-baseline-804n"), true);

	const expectedBindings: ReadonlyArray<{
		domain: string;
		action: string;
		method: string;
		permission: string;
		requiredLiveRoutes: readonly string[];
	}> = [
		{
			domain: "plans",
			action: "delete_item",
			method: "POST",
			permission: "clinical.write",
			requiredLiveRoutes: ["POST /api/patients/{patientId}/treatment-plans"],
		},
		{
			domain: "billing",
			action: "apply_discount",
			method: "POST",
			permission: "finance.write",
			requiredLiveRoutes: ["POST /api/invoices/generate-from-plan"],
		},
		{
			domain: "billing",
			action: "void_invoice",
			method: "PATCH",
			permission: "finance.write",
			requiredLiveRoutes: ["PATCH /api/invoices/{id}"],
		},
		{
			domain: "cashbox",
			action: "close_shift",
			method: "POST",
			permission: "finance.write",
			requiredLiveRoutes: ["POST /api/cashbox/shift/close"],
		},
		{
			domain: "documents",
			action: "print",
			method: "POST",
			permission: "clinical.write",
			requiredLiveRoutes: ["POST /api/hardware/test-print"],
		},
		{
			domain: "lab",
			action: "list_lab_orders",
			method: "GET",
			permission: "clinical.read",
			requiredLiveRoutes: ["GET /api/lab/orders", "GET /api/lab-exchange/sla-alerts"],
		},
		{
			domain: "leads",
			action: "bulk_assign",
			method: "POST",
			permission: "patients.write",
			requiredLiveRoutes: ["POST /api/leads/batch-stage"],
		},
		{
			domain: "leads",
			action: "list_recalls",
			method: "GET",
			permission: "patients.read",
			requiredLiveRoutes: ["GET /api/recalls/candidates"],
		},
		{
			domain: "staff_payroll",
			action: "payout",
			method: "POST",
			permission: "payroll.read",
			requiredLiveRoutes: ["POST /api/doctor/close-settlement-period"],
		},
		{
			domain: "settings_ops",
			action: "update_service_price",
			method: "PATCH",
			permission: "settings.write",
			requiredLiveRoutes: ["PATCH /api/pricelist/{serviceId}", "POST /api/pricelist/bulk-adjust"],
		},
		{
			domain: "settings_ops",
			action: "rollback",
			method: "POST",
			permission: "settings.write",
			requiredLiveRoutes: ["POST /api/agent/configurator/rollback"],
		},
		{
			domain: "inventory",
			action: "storno",
			method: "POST",
			permission: "inventory.write",
			requiredLiveRoutes: ["POST /api/inventory/storno"],
		},
		{
			domain: "settings_ops",
			action: "update_clinic_capabilities",
			method: "PUT",
			permission: "settings.write",
			requiredLiveRoutes: ["PUT /api/settings/clinic/profile", "POST /api/settings/clinic/mode"],
		},
		{
			domain: "settings_ops",
			action: "update_discount_rules",
			method: "PUT",
			permission: "settings.write",
			requiredLiveRoutes: ["PUT /api/settings/clinic/profile"],
		},
		{
			domain: "settings_ops",
			action: "test_connection",
			method: "POST",
			permission: "settings.write",
			requiredLiveRoutes: ["POST /api/agent/validate-key"],
		},
		{
			domain: "settings_ops",
			action: "register_mcp",
			method: "POST",
			permission: "settings.write",
			requiredLiveRoutes: ["POST /api/agent/mcp/servers"],
		},
	];

	for (const binding of expectedBindings) {
		const spec = findCrmActionSpec(binding.domain, binding.action);
		assert.ok(spec, `Missing domainCatalog entry ${binding.domain}.${binding.action}`);
		assert.equal(spec.method, binding.method, `${binding.domain}.${binding.action} method mismatch`);
		assert.equal(spec.permission, binding.permission, `${binding.domain}.${binding.action} permission mismatch`);
		for (const liveRoute of binding.requiredLiveRoutes) {
			assert.equal(
				liveRoutes.has(liveRoute),
				true,
				`${binding.domain}.${binding.action} expects live Fastify route '${liveRoute}'`,
			);
		}
	}

	const stornoSpec = findCrmActionSpec("inventory", "storno");
	assert.ok(stornoSpec, "Missing domainCatalog entry inventory.storno");
	assert.notEqual(stornoSpec.method, "DELETE", "inventory.storno must never map to DELETE");
	assert.equal(stornoSpec.routePrefixes.includes("/api/inventory/{itemId}"), false);
	assert.equal(stornoSpec.routePrefixes.includes("/api/treatment-consumables/{id}"), false);
	for (const expectedArg of ["visitId", "items", "services", "transactionId", "reason"]) {
		assert.equal(
			stornoSpec.argsHint.includes(expectedArg),
			true,
			`inventory.storno argsHint must document '${expectedArg}' for POST /api/inventory/storno parity`,
		);
	}
	const inventoryToolEntry = getDentalToolEntry("manage_inventory_and_lab");
	assert.ok(inventoryToolEntry, "Missing manage_inventory_and_lab tool entry");
	assert.equal(
		inventoryToolEntry.schema.safeParse({
			action: "storno",
			visitId: "01945000-0000-7000-8000-000000000111",
			reason: "Отмена услуги",
			confirmed: true,
		}).success,
		true,
	);
	assert.equal(
		inventoryToolEntry.schema.safeParse({
			action: "storno",
			items: [{ inventoryItemId: "01945000-0000-7000-8000-000000000222", quantity: 2 }],
			reason: "Возврат на склад",
			confirmed: true,
		}).success,
		true,
	);
	assert.equal(
		inventoryToolEntry.schema.safeParse({
			action: "storno",
			services: [{ serviceCode: "A16.07.002", quantity: 1 }],
			reason: "Отмена лечения кариеса",
			confirmed: true,
		}).success,
		true,
	);
	assert.equal(
		inventoryToolEntry.schema.safeParse({
			action: "storno",
			transactionId: "01945000-0000-7000-8000-000000000333",
			reason: "Ошибочная проводка",
			confirmed: true,
		}).success,
		true,
	);

	// PUT and GET /api/settings/clinic do not exist in clinicProfileRoutes (2FP-pruned; use /api/settings/clinic/profile & /api/auth/staff-directory)
	assert.equal(liveRoutes.has("PUT /api/settings/clinic"), false);
	assert.equal(liveRoutes.has("PUT /api/settings/clinic/profile"), true);
	assert.equal(liveRoutes.has("GET /api/settings/clinic"), false);
	assert.equal(liveRoutes.has("GET /api/settings/clinic/profile"), true);

	const capabilitiesSpec = findCrmActionSpec("settings_ops", "update_clinic_capabilities");
	assert.ok(capabilitiesSpec, "Missing domainCatalog entry settings_ops.update_clinic_capabilities");
	assert.equal(capabilitiesSpec.routePrefixes.includes("/api/settings/clinic"), false);
	assert.equal(capabilitiesSpec.routePrefixes.includes("/api/settings/clinic/profile"), true);
	assert.equal(capabilitiesSpec.argsHint.includes("featureFlags"), true);
	assert.equal(capabilitiesSpec.argsHint.includes("modules"), false);

	const discountRulesSpec = findCrmActionSpec("settings_ops", "update_discount_rules");
	assert.ok(discountRulesSpec, "Missing domainCatalog entry settings_ops.update_discount_rules");
	assert.equal(discountRulesSpec.routePrefixes.includes("/api/settings/clinic"), false);
	assert.equal(discountRulesSpec.routePrefixes.includes("/api/settings/clinic/profile"), true);

	const testConnSpec = findCrmActionSpec("settings_ops", "test_connection");
	assert.ok(testConnSpec, "Missing domainCatalog entry settings_ops.test_connection");
	assert.equal(
		testConnSpec.routePrefixes.includes("/api/settings/clinic"),
		false,
		"settings_ops.test_connection must not bind to POST /api/settings/clinic (clinic profile update)",
	);

	const onboardingSpec = findCrmActionSpec("settings_ops", "configure_clinic_setup");
	assert.ok(onboardingSpec, "Missing domainCatalog entry settings_ops.configure_clinic_setup");
	assert.equal(
		onboardingSpec.routePrefixes.includes("/api/settings/clinic"),
		false,
		"settings_ops.configure_clinic_setup must not bind to POST /api/settings/clinic",
	);

	// Ensure runtime discovery RBAC gating hides restricted actions from unauthorized roles
	const canDiscover = (role: string, domain: string, action: string): boolean => {
		const perms = ROLE_PERMISSIONS[role];
		assert.ok(perms, `Missing ROLE_PERMISSIONS for '${role}'`);
		const spec = findCrmActionSpec(domain, action);
		assert.ok(spec, `Missing domainCatalog entry ${domain}.${action}`);
		return discoverCrmActions({
			query: spec.keywords[0] ?? spec.action,
			domain: domain as Parameters<typeof discoverCrmActions>[0]["domain"],
			grantedPermissions: perms,
			limit: 12,
		}).some((hit) => hit.spec.action === action);
	};

	const roleChecks: ReadonlyArray<[string, string, string, boolean]> = [
		["owner", "documents", "print", true],
		["registrar", "documents", "print", false],
		["owner", "lab", "list_lab_orders", true],
		["accountant", "lab", "list_lab_orders", false],
		["owner", "leads", "bulk_assign", true],
		["marketer", "leads", "bulk_assign", false],
		["marketer", "leads", "list_recalls", true],
		["system_admin", "leads", "list_recalls", false],
		["owner", "staff_payroll", "payout", true],
		["administrator", "staff_payroll", "payout", false],
		["registrar", "staff_payroll", "payout", false],
		["doctor", "staff_payroll", "payout", false],
		["owner", "settings_ops", "test_connection", true],
		["manager", "settings_ops", "test_connection", false],
		["doctor", "settings_ops", "test_connection", false],
		["owner", "settings_ops", "plan_integration_setup", true],
		["registrar", "settings_ops", "plan_integration_setup", false],
		["administrator", "settings_ops", "plan_integration_setup", false],
		["doctor", "settings_ops", "plan_integration_setup", false],
		["owner", "settings_ops", "register_mcp", true],
		["doctor", "settings_ops", "register_mcp", false],
		["administrator", "settings_ops", "register_mcp", false],
		["owner", "settings_ops", "backup_restore", true],
		["admin", "settings_ops", "backup_restore", false],
	];

	for (const [role, domain, action, expected] of roleChecks) {
		assert.equal(
			canDiscover(role, domain, action),
			expected,
			`Role '${role}' discovery of ${domain}.${action} expected ${expected}`,
		);
	}
});

test("BM25 eval: 25 realistic Russian doctor/admin queries achieve top-3 >= 92% and avg latency < 2 ms", () => {
	const evalCases: readonly { query: string; expected: string }[] = [
		{ query: "найди должника", expected: "billing.get_patient_billing" },
		{ query: "оформи возврат на карту", expected: "cashbox.refund_payment" },
		{ query: "перенеси пациента на пятницу", expected: "schedule.reschedule" },
		{ query: "выпиши налоговый вычет", expected: "documents.create_document" },
		{ query: "привяжи ничейный КТ", expected: "imaging.bind_unmatched_imaging" },
		{ query: "списать расходники по техкарте", expected: "inventory.writeoff_bom_batch" },
		{ query: "покажи чистую прибыль P&L", expected: "analytics.get_executive_kpi_pnl" },
		{ query: "наряд в зуботехнику", expected: "lab.create_order" },
		{ query: "закрыть цикл автоклава", expected: "sanpin.close_batch_cycle" },
		{ query: "добавить услугу в прайс", expected: "settings_ops.upsert_service" },
		{ query: "посчитай зарплату врачу", expected: "staff_payroll.get_doctor_payroll" },
		{ query: "создай рассылку в телеграм", expected: "comms.launch_campaign" },
		{ query: "удалить восьмёрку 48", expected: "odontogram.extract_tooth" },
		{ query: "возврат налом", expected: "cashbox.refund_payment" },
		{ query: "открыть КЛКТ", expected: "imaging.list_patient_imaging" },
		{ query: "закрыть смену кассы", expected: "cashbox.close_shift" },
		{ query: "семейный депозит пациента", expected: "cashbox.get_family_wallet" },
		{ query: "свободное окошко завтра", expected: "schedule.get_available_slots" },
		{ query: "слить дубли пациентов", expected: "patients.merge_duplicates" },
		{ query: "справка НДФЛ для налоговой", expected: "documents.create_document" },
		{ query: "паспорт имплантата", expected: "specialties.create_implant_passport" },
		{ query: "оплатить счёт сплитом по QR", expected: "cashbox.record_payment" },
		{ query: "журнал ЦСО и стерилизации", expected: "sanpin.list_sterilization_logs" },
		{ query: "пародонтограмма карманы", expected: "specialties.get_periodontogram" },
		{ query: "резервная копия базы", expected: "settings_ops.backup_restore" },
	];

	let top3Hits = 0;
	const misses: string[] = [];
	const start = performance.now();
	for (const tc of evalCases) {
		const hits = discoverCrmActions({ query: tc.query, limit: 6 });
		const top3 = hits.slice(0, 3).map((h) => `${h.spec.domain}.${h.spec.action}`);
		if (top3.includes(tc.expected)) {
			top3Hits += 1;
		} else {
			misses.push(`"${tc.query}" expected=${tc.expected} got=[${top3.join(", ")}]`);
		}
	}
	const elapsedMs = performance.now() - start;
	const avgMs = elapsedMs / evalCases.length;
	const hitRate = (top3Hits / evalCases.length) * 100;

	console.log(`=== BM25 EVAL === top3=${top3Hits}/${evalCases.length} (${hitRate.toFixed(1)}%), avgLatency=${avgMs.toFixed(3)} ms`);
	for (const miss of misses) console.log(`  MISS: ${miss}`);

	assert.ok(top3Hits >= 23, `BM25 top-3 hit rate too low: ${top3Hits}/25 (${misses.join("; ")})`);
	assert.ok(avgMs < 2, `BM25 avg latency too high: ${avgMs.toFixed(3)} ms`);

	// Verify formatted tool message stays compact (<= 600 tokens for 6 hits) and includes guidance
	const sampleHits = discoverCrmActions({ query: "касса возврат оплата", limit: 6 });
	const formatted = formatDiscoveryResultForToolMessage(sampleHits);
	const formattedTok = estimateTokensBpe(formatted);
	console.log(`=== FORMATTER === hits=${sampleHits.length}, tokens=${formattedTok}`);
	assert.ok(formattedTok <= 600, `Formatted discovery output too big: ${formattedTok} tok`);
	assert.equal(formatted.includes("когда:"), true);
	assert.equal(formatted.includes("args:"), true);
	assert.equal(formatted.includes("пример:"), true);

	// Verify didYouMean helper
	const suggestions = didYouMeanToolNames(
		"get_patient",
		getFrozenCoreTools("web_browser").map((t) => t.function.name),
	);
	assert.ok(
		suggestions.includes("get_patient_emr_and_odontogram") || suggestions.includes("patient_search"),
		`Unexpected didYouMean suggestions: ${suggestions.join(", ")}`,
	);
});

test("routeRegistrar.ts coverage audit prints exact truth honestly", () => {
	const src = fs.readFileSync(ROUTE_REGISTRAR_PATH, "utf8");
	const report = auditRouteRegistrarCoverage(src);
	console.log(
		`=== ROUTE REGISTRAR COVERAGE === calls=${report.totalRegisterCalls}, unique=${report.uniqueModules.length}, covered=${report.coveredModules.length}, uncovered=${report.uncoveredModules.length}, coverage=${report.coveragePercent}%`,
	);
	console.log(`  UNCOVERED: ${report.uncoveredModules.join(", ")}`);

	assert.ok(report.uniqueModules.length >= 100, "Parser failed to capture routeRegistrar modules");
	assert.ok(report.coveredModules.length >= 100, `Low module coverage: ${report.coveredModules.length}`);
	assert.ok(report.coveragePercent >= 80, `Coverage percent dropped unexpectedly: ${report.coveragePercent}%`);
});

test("crm_call schema stripping: ZERO mapped CRM_DOMAIN_ACTIONS fail with Unrecognized key confirmed/idempotencyKey", async () => {
	const mappedSpecs = CRM_DOMAIN_ACTIONS.filter((s) => Boolean(s.existingToolRef));
	assert.ok(mappedSpecs.length >= 90, `Expected >= 90 mapped actions, got ${mappedSpecs.length}`);

	const ownerCtx: DentalToolContext = {
		organizationId: "01945000-0000-7000-8000-000000000111",
		userId: "01945000-0000-7000-8000-000000000112",
		userRole: "owner",
		clinicMode: "team_clinic",
		runtimeMode: "web_browser",
	};

	const captured: Array<{ specKey: string; targetTool: string; forwardedArgs: Record<string, unknown> }> = [];
	setCrmMetaToolEntryResolver(getDentalToolEntry);
	setCrmMetaToolExecutor(async (toolName, rawArgs) => {
		const rec =
			rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
				? Object.fromEntries(Object.entries(rawArgs))
				: {};
		captured.push({ specKey: "", targetTool: toolName, forwardedArgs: rec });
		return { success: true, ok: true, message: "ok" };
	});

	try {
		const unrecognizedKeyFailures: string[] = [];
		for (const spec of mappedSpecs) {
			captured.length = 0;
			const outcome = await handleCrmCall(
				{
					domain: spec.domain,
					action: spec.action,
					args: { confirmed: true, idempotencyKey: "01945000-0000-7000-8000-000000000999" },
					confirmed: true,
					idempotencyKey: "01945000-0000-7000-8000-000000000999",
				},
				ownerCtx,
			);
			const call = captured[0];
			assert.ok(call, `Expected handleCrmCall to delegate ${spec.domain}.${spec.action}, got ${JSON.stringify(outcome)}`);

			const entry = getDentalToolEntry(call.targetTool);
			assert.ok(entry, `Missing registry entry for ${call.targetTool}`);

			// Validate forwardedArgs against the live .strict() Zod schema:
			// missing required domain fields are fine in this generic probe,
			// but unrecognized_keys for `confirmed` or `idempotencyKey` MUST BE ZERO!
			const parsed = entry.schema.safeParse(call.forwardedArgs);
			if (!parsed.success) {
				for (const issue of parsed.error.issues) {
					if (issue.code === "unrecognized_keys") {
						const badKeys = issue.keys.filter((k) => k === "confirmed" || k === "idempotencyKey");
						if (badKeys.length > 0) {
							unrecognizedKeyFailures.push(
								`${spec.domain}.${spec.action} -> ${call.targetTool}: rejected ${badKeys.join(",")}`,
							);
						}
					}
				}
			}

			// Verify schemaAcceptsKey directly for all 8 hard_lock configurator tools
			const dotIdx = (spec.existingToolRef ?? "").indexOf(".");
			const targetAction = dotIdx > 0 ? spec.existingToolRef?.slice(dotIdx + 1) : undefined;
			if (!schemaAcceptsKey(entry.schema, "confirmed", targetAction)) {
				assert.equal(
					"confirmed" in call.forwardedArgs,
					false,
					`${spec.domain}.${spec.action} leaked confirmed into ${call.targetTool}`,
				);
			}
			if (!schemaAcceptsKey(entry.schema, "idempotencyKey", targetAction)) {
				assert.equal(
					"idempotencyKey" in call.forwardedArgs,
					false,
					`${spec.domain}.${spec.action} leaked idempotencyKey into ${call.targetTool}`,
				);
			}
		}

		assert.deepEqual(
			unrecognizedKeyFailures,
			[],
			`Strict schema stripping failures:\n${unrecognizedKeyFailures.join("\n")}`,
		);
	} finally {
		setCrmMetaToolExecutor(executeDentalTool);
		setCrmMetaToolEntryResolver(getDentalToolEntry);
	}
});

test("restored configuratorTools + c1c4 discovery, fixed argsHint, mcp_gateway expansion, and invalid action feedback", async () => {
	// 1. Verify all 10 restored tools exist in CRM_DOMAIN_ACTIONS
	const requiredRefs = [
		"search_and_read_clinic_settings",
		"inspect_integration_setup_readiness",
		"manage_pricelist_ui_and_templates_tool",
		"manage_loyalty_abonements_tool",
		"manage_autopilot_sequences_tool",
		"test_clinic_connection_tool",
		"read_skill_file",
		"run_skill_script",
		"manage_agent_hooks",
		"register_or_test_mcp_server",
		"offload_research_task",
	];
	const allRefs = new Set(CRM_DOMAIN_ACTIONS.map((a) => a.existingToolRef));
	for (const ref of requiredRefs) {
		assert.equal(allRefs.has(ref), true, `Restored tool ${ref} missing from domainCatalog`);
	}

	// 2. Verify Russian doctor/admin discovery queries hit restored tools
	const queryExpectations: Array<{ query: string; expectedAction: string }> = [
		{ query: "настроить прайс", expectedAction: "manage_pricelist_templates" },
		{ query: "проверить настройки клиники", expectedAction: "search_settings" },
		{ query: "готовность интеграции оранж дата", expectedAction: "plan_integration_setup" },
		{ query: "онлайн-запись антиспам за сколько часов", expectedAction: "plan_integration_setup" },
		{ query: "тихие часы напоминания", expectedAction: "search_settings" },
		{ query: "телефония ватс ростелеком билайн мегафон эксолв сипуни", expectedAction: "plan_integration_setup" },
		{ query: "напоправку продокторов эвотор офд", expectedAction: "plan_integration_setup" },
		{ query: "подключить MCP сервер", expectedAction: "register_mcp" },
		{ query: "создать навык", expectedAction: "upsert_skill" },
		{ query: "настроить абонементы", expectedAction: "manage_loyalty_abonements" },
		{ query: "проверить подключение Telegram", expectedAction: "test_connection" },
	];
	for (const tc of queryExpectations) {
		const hits = discoverCrmActions({ query: tc.query, limit: 6 });
		const found = hits.some((h) => h.spec.action === tc.expectedAction);
		assert.equal(
			found,
			true,
			`Query "${tc.query}" did not surface ${tc.expectedAction}; got [${hits.map((h) => `${h.spec.domain}.${h.spec.action}`).join(", ")}]`,
		);
	}

	// 3. Verify all 5 fixed argsHints match real Zod schema fields
	const byAction = new Map(CRM_DOMAIN_ACTIONS.map((a) => [`${a.domain}.${a.action}`, a]));
	assert.ok(byAction.get("settings_ops.apply_batch")?.argsHint.includes("patches"));
	assert.ok(byAction.get("settings_ops.rollback")?.argsHint.includes("auditId"));
	assert.ok(byAction.get("settings_ops.upsert_skill")?.argsHint.includes("description"));
	assert.ok(byAction.get("settings_ops.upsert_skill")?.argsHint.includes("instructionMd"));
	assert.ok(byAction.get("settings_ops.propose_rule")?.argsHint.includes("layer"));
	assert.ok(byAction.get("settings_ops.propose_rule")?.argsHint.includes("ruleMarkdown"));
	assert.ok(byAction.get("settings_ops.secret_input")?.argsHint.includes("secretKey"));
	assert.ok(byAction.get("settings_ops.secret_input")?.argsHint.includes("providerGroup"));

	// 4. Verify mcp_gateway supports list_resources / register / discover_and_test with HARD_LOCK
	assert.equal(mcpGatewayTool.schema.safeParse({ action: "list_resources", serverSlug: "srv" }).success, true);
	assert.equal(mcpGatewayTool.schema.safeParse({ action: "register", serverSlug: "srv", serverConfig: {} }).success, true);
	assert.equal(mcpGatewayTool.schema.safeParse({ action: "discover_and_test", serverSlug: "srv" }).success, true);
	assert.equal(mcpGatewayTool.isHardLockedForArgs?.({ action: "list_resources" }), false);
	assert.equal(mcpGatewayTool.isHardLockedForArgs?.({ action: "register" }), true);
	assert.equal(mcpGatewayTool.isHardLockedForArgs?.({ action: "discover_and_test" }), true);

	// 5. Verify actionable feedback on invalid domain.action
	const badActionRes = await handleCrmCall(
		{ domain: "billing", action: "nonexistent_action", args: {} },
		{ organizationId: "01945000-0000-7000-8000-000000000111", userRole: "owner" },
	);
	assert.equal(Reflect.get(badActionRes as object, "ok"), false);
	assert.equal(Reflect.get(badActionRes as object, "errorCode"), "INVALID_DOMAIN_ACTION");
	assert.ok(Array.isArray(Reflect.get(badActionRes as object, "validActionsSample")));

	// 6. Verify .strict() unknown model field returns actionable repair_hint + allowedKeys + invalidFields (no 500, no silent drop)
	setCrmMetaToolEntryResolver(getDentalToolEntry);
	setCrmMetaToolExecutor(executeDentalTool);
	const strictExtraFieldRes = await handleCrmCall(
		{
			domain: "settings_ops",
			action: "apply_batch",
			confirmed: true,
			args: {
				patches: [],
				inventedModelField: "should_be_rejected",
			},
		},
		{ organizationId: "01945000-0000-7000-8000-000000000111", userRole: "owner" },
	);
	assert.equal(Reflect.get(strictExtraFieldRes as object, "ok"), false);
	assert.equal(Reflect.get(strictExtraFieldRes as object, "errorCode"), "VALIDATION_FAILED");
	const invalidFields = Reflect.get(strictExtraFieldRes as object, "invalidFields");
	assert.ok(Array.isArray(invalidFields) && invalidFields.includes("inventedModelField"));
	const allowedKeys = Reflect.get(strictExtraFieldRes as object, "allowedKeys");
	assert.ok(Array.isArray(allowedKeys) && allowedKeys.includes("patches") && allowedKeys.includes("reason"));
	const repairHint = Reflect.get(strictExtraFieldRes as object, "repair_hint");
	assert.ok(typeof repairHint === "string" && repairHint.includes("Допустимые ключи:") && repairHint.includes("patches"));
});

test("CopilotActionManager.confirmAction injects confirmed:true for crm_call and preserves android_capacitor + clinicTimezone", async () => {
	const manager = new CopilotActionManager();
	const capturedCalls: Array<{ toolName: string; args: unknown; ctx: DentalToolContext }> = [];
	setCrmMetaToolEntryResolver(getDentalToolEntry);
	setCrmMetaToolExecutor(async (toolName, rawArgs, ctx) => {
		capturedCalls.push({ toolName, args: rawArgs, ctx });
		return { success: true, message: "Выполнено" };
	});

	try {
		const orgId = "01945000-0000-7000-8000-000000000111";
		const userId = "01945000-0000-7000-8000-000000000112";
		const undoBatchId = "01945000-0000-7000-8000-000000000555";
		manager.registerPending(
			"sess-android-1",
			"call-crm-1",
			"crm_call",
			{ domain: "settings_ops", action: "apply_batch", args: { patches: [] } },
			{ organizationId: orgId, userId, skipPersist: true },
		);
		const makeWriteTxHelpers = (): ActionTxHelpers => {
			const txStub = {
				update: () => ({
					set: () => ({
						where: () => ({
							returning: async () => [{ id: "call-crm-1" }],
						}),
					}),
				}),
			};
			const proxyTx = new Proxy(txStub, {
				get(target, prop, receiver) {
					if (prop in target) return Reflect.get(target, prop, receiver);
					throw new Error(`Unexpected TenantDb property access in test stub: ${String(prop)}`);
				},
			});
			return {
				runWriteTx: async <T>(fn: (tx: Parameters<NonNullable<ActionTxHelpers["runWriteTx"]>>[0] extends (tx: infer TTx) => unknown ? TTx : never) => Promise<T>): Promise<T> =>
					Reflect.apply(fn, undefined, [proxyTx]),
			};
		};
		const confirmRes = await manager.confirmAction(
			{
				organizationId: orgId,
				userId,
				role: "owner",
				sessionId: "sess-android-1",
				mode: "supervised",
				metadata: {
					runtimeMode: "android_capacitor",
					clinicTimezone: "Asia/Yekaterinburg",
					undoBatchId,
				},
			},
			"call-crm-1",
			undefined,
			makeWriteTxHelpers(),
		);
		assert.equal(confirmRes.ok, true, `confirmAction failed: ${JSON.stringify(confirmRes)}`);
		assert.equal(capturedCalls.length, 1);
		assert.equal(capturedCalls[0]?.toolName, "apply_clinic_settings_batch");
		assert.equal(capturedCalls[0]?.ctx.runtimeMode, "android_capacitor");
		assert.equal(capturedCalls[0]?.ctx.clinicTimezone, "Asia/Yekaterinburg");
		assert.equal(capturedCalls[0]?.ctx.copilotSessionId, "sess-android-1");
		assert.equal(capturedCalls[0]?.ctx.undoBatchId, undoBatchId);

		// Second confirmAction with the same callId MUST fail (idempotent / no duplicate execution)
		const emptyTxStub = {
			select: () => ({
				from: () => ({
					where: () => ({
						limit: async () => [],
					}),
				}),
			}),
			update: () => ({
				set: () => ({
					where: () => ({
						returning: async () => [],
					}),
				}),
			}),
		};
		const duplicateRes = await manager.confirmAction(
			{
				organizationId: orgId,
				userId,
				role: "owner",
				sessionId: "sess-android-1",
				mode: "supervised",
				metadata: { runtimeMode: "android_capacitor" },
			},
			"call-crm-1",
			undefined,
			{
				runReadTx: async <T>(fn: (tx: Parameters<NonNullable<ActionTxHelpers["runReadTx"]>>[0] extends (tx: infer TTx) => unknown ? TTx : never) => Promise<T>): Promise<T> =>
					Reflect.apply(fn, undefined, [emptyTxStub]),
				runWriteTx: async <T>(fn: (tx: Parameters<NonNullable<ActionTxHelpers["runWriteTx"]>>[0] extends (tx: infer TTx) => unknown ? TTx : never) => Promise<T>): Promise<T> =>
					Reflect.apply(fn, undefined, [emptyTxStub]),
			},
		);
		assert.equal(duplicateRes.ok, false);
		assert.equal(capturedCalls.length, 1);
	} finally {
		setCrmMetaToolExecutor(executeDentalTool);
		setCrmMetaToolEntryResolver(getDentalToolEntry);
	}
});
