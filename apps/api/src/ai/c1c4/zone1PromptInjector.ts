import { listAutoWiredMcpServers } from "./mcpHubService.js";
import { listEffectiveRulesForContext } from "./rulesAndHooksService.js";
import { listEffectiveSkillsForTenant } from "./skillService.js";

/**
 * Собирает компактный индекс Zone 1 (Auto-Wired Skills + Rules + MCP Catalog)
 * строго для dynamicContext (не затрагивая staticPrefix KV Byte-Lock).
 * Выключенные по Auto-Wiring модули и MCP дают 0 символов / 0 токенов.
 */
export async function buildC1C4Zone1IndexSection(input: {
	organizationId: string;
	userRole?: string | undefined;
	userId?: string | undefined;
	branchId?: string | null | undefined;
}): Promise<string> {
	const [skills, rules, mcpServers] = await Promise.all([
		listEffectiveSkillsForTenant({
			organizationId: input.organizationId,
			userRole: input.userRole,
			branchId: input.branchId,
			includeInactive: false,
		}),
		listEffectiveRulesForContext({
			organizationId: input.organizationId,
			userRole: input.userRole,
			userId: input.userId,
			branchId: input.branchId,
			includeDisabled: false,
		}),
		listAutoWiredMcpServers({
			organizationId: input.organizationId,
			userRole: input.userRole,
			branchId: input.branchId,
			includeDisabled: false,
		}),
	]);

	const parts: string[] = [];

	const alwaysOnRules = rules.filter(
		(r) => r.layer !== "platform_immutable" && r.activationMode === "always_on",
	);
	if (alwaysOnRules.length > 0) {
		parts.push(
			`=== ПРАВИЛА КЛИНИКИ ===\n${alwaysOnRules
				.map((r) => `• [${r.layer}] ${r.title}: ${r.ruleMarkdown}`)
				.join("\n")}`,
		);
	}

	if (skills.length > 0) {
		const alwaysOnSkills = skills.filter((s) => s.activationMode === "always_on");
		const catalogSkills = skills.filter((s) => s.activationMode !== "always_on");
		const skillLines: string[] = [];
		for (const s of alwaysOnSkills) {
			skillLines.push(`• [active] ${s.slug}: ${s.instructionMd.slice(0, 400)}`);
		}
		for (const s of catalogSkills) {
			skillLines.push(`• ${s.slug} (${s.activationMode}): ${s.description}`);
		}
		parts.push(
			`=== ДОСТУПНЫЕ НАВЫКИ (вызов через read_skill) ===\n${skillLines.join("\n")}`,
		);
	}

	if (mcpServers.length > 0) {
		const mcpLines = mcpServers.map((s) => {
			const toolsCount = Array.isArray(s.cachedToolsJson)
				? s.cachedToolsJson.length
				: 0;
			const eagerNames =
				s.toolMode === "eager" && Array.isArray(s.cachedToolsJson)
					? ` [${s.cachedToolsJson
							.slice(0, 8)
							.map((t) => t.name)
							.join(", ")}]`
					: "";
			return `• ${s.slug} (${s.transportType}, ${s.toolMode}, tools=${toolsCount})${eagerNames}`;
		});
		parts.push(
			`=== ПОДКЛЮЧЁННЫЕ MCP-ИНТЕГРАЦИИ ===\n${mcpLines.join("\n")}`,
		);
	}

	return parts.length > 0 ? `\n\n${parts.join("\n\n")}` : "";
}
