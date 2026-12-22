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
import { ROLE_PERMISSIONS } from "../../../../security/permissions.js";
import { TAINT_LOCKED_MULTIPLEXER_ACTIONS } from "../../../c1c4/untrustedDataGuard.js";
import { dentalToolsRegistry, getDentalTools } from "../../../dentalTools/index.js";
import type { AgentRuntimeMode, OpenAIToolDefinition } from "../../../dentalTools/types.js";
import { buildSplitAgentSystemPrompt } from "../../systemPromptBuilder.js";
import { HARD_LOCK_MULTIPLEXER_ACTIONS } from "../../toolDispatcher.js";
import {
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_IDS,
	CRM_DOMAINS,
	GEMINI4_IMPLICIT_CACHE_FLOOR_TOKENS,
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
	findForbiddenStrictSchemaKeywords,
	formatDiscoveryResultForToolMessage,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, "../../../../..");
const ROUTE_REGISTRAR_PATH = path.join(API_ROOT, "src/serverModules/routeRegistrar.ts");
const OPENAPI_PATH = path.join(API_ROOT, "openapi.generated.json");
const DB_MODULES_DIR = path.join(API_ROOT, "src/ai/dentalTools/databaseModules");

const DESTRUCTIVE_ACTION_PATTERN =
	/(?:refund|delete|void|cancel|payout|merge|archive|sign|backup_restore|secret_input)/i;

function extractRealToolActionSets(): Map<string, Set<string>> {
	const map = new Map<string, Set<string>>();
	const files = fs.readdirSync(DB_MODULES_DIR).filter((f) => f.startsWith("manage") && f.endsWith(".ts"));
	for (const file of files) {
		const src = fs.readFileSync(path.join(DB_MODULES_DIR, file), "utf8");
		const nameMatch = /name:\s*"(manage_[a-z_]+)"/.exec(src);
		if (!nameMatch || !nameMatch[1]) continue;
		const actions = new Set<string>();
		for (const m of src.matchAll(/action:\s*z\.literal\("([^"]+)"\)/g)) {
			if (m[1]) actions.add(m[1]);
		}
		map.set(nameMatch[1], actions);
	}
	return map;
}

function loadOpenApiRoutePaths(): string[] {
	const raw = fs.readFileSync(OPENAPI_PATH, "utf8");
	const parsed = JSON.parse(raw) as { paths?: Record<string, unknown> };
	return Object.keys(parsed.paths ?? {});
}

test("token budget: all 3 profiles satisfy Gemini 4 floor (>=4096) and budget ceilings with honest before->after table", () => {
	const modes: readonly AgentRuntimeMode[] = ["web_browser", "android_capacitor", "desktop_native"];
	const expectedCounts: Record<AgentRuntimeMode, number> = {
		web_browser: 24,
		android_capacitor: 25,
		desktop_native: 38,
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
			report.totalPrefixTokens >= GEMINI4_IMPLICIT_CACHE_FLOOR_TOKENS,
			`${mode} totalPrefixTokens=${report.totalPrefixTokens} below Gemini 4 implicit cache floor ${GEMINI4_IMPLICIT_CACHE_FLOOR_TOKENS}`,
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

test("DeepSeek strict schema compliance: zero forbidden keywords across all 39 unique Frozen Core schemas", () => {
	const unionTools = new Map<string, OpenAIToolDefinition>();
	for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
		for (const tool of getFrozenCoreTools(mode)) {
			unionTools.set(tool.function.name, tool);
		}
	}
	assert.equal(unionTools.size, 39, "Expected exactly 39 unique Frozen Core tools");

	for (const [name, def] of unionTools.entries()) {
		const violations = findForbiddenStrictSchemaKeywords(def);
		assert.deepEqual(violations, [], `Tool ${name} contains forbidden keywords: ${violations.join(", ")}`);
		const fnDesc = def.function.description;
		for (const marker of ["Что:", "Когда:", "Не когда:", "Пример:"]) {
			assert.equal(fnDesc.includes(marker), true, `Tool ${name} description missing '${marker}' guidance`);
		}
	}
	assert.equal(SKILL_REGISTRY.length, 10, "Expected 10 lazy skills in SKILL_REGISTRY");

	// Static prefix must stay strictly provider-independent (zero vendor lock-in inside prompt)
	for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
		const prefixLower = buildCompactStaticPrefix(mode).toLowerCase();
		for (const vendor of ["deepseek", "gemini", "openai", "anthropic", "qwen", "yandexgpt"]) {
			assert.equal(prefixLower.includes(vendor), false, `${mode} staticPrefix leaked vendor name '${vendor}'`);
		}
	}
});

test("catalog integrity: 18 domains, 100% real OpenAPI routePrefixes, 100% real existingToolRef, and HARD_LOCK/TAINT parity with Neon-12", () => {
	assert.equal(CRM_DOMAINS.length, 18);
	const domainSet = new Set(CRM_DOMAINS.map((d) => d.id));
	for (const id of CRM_DOMAIN_IDS) {
		assert.equal(domainSet.has(id), true, `Missing domain meta for ${id}`);
		assert.ok(
			CRM_DOMAIN_ACTIONS.some((a) => a.domain === id),
			`Domain ${id} has zero actions`,
		);
	}

	const openApiPaths = loadOpenApiRoutePaths();
	const registeredToolNames = new Set(dentalToolsRegistry.map((t) => t.name));
	const manageActionSets = extractRealToolActionSets();

	for (const spec of CRM_DOMAIN_ACTIONS) {
		// 1. Every routePrefix must match at least one real path in openapi.generated.json
		assert.ok(spec.routePrefixes.length > 0, `${spec.domain}.${spec.action} missing routePrefixes`);
		for (const prefix of spec.routePrefixes) {
			const matched = openApiPaths.some((p) => p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(prefix));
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
