import {
	isExecutableSkillFilePath,
	type AgentSkillActivationMode,
	type AutoWiringRule,
	type PatchAgentSkillInput,
	type SkillBundleFileEntry,
	type UpsertAgentSkillInput,
} from "@dental/shared";
import { and, eq, isNull, or } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { agentSkills } from "../../db/schema.js";
import {
	BUILTIN_SKILL_BUNDLES,
	type BuiltinSkillBundle,
} from "../builtinSkills/builtinSkillBundles.js";
import {
	doesAutoWiringRuleMatch,
	resolveActiveCapabilitiesForTenant,
} from "./autoWiringService.js";
import { markSessionUntrustedTainted, wrapUntrustedData } from "./untrustedDataGuard.js";

export class SkillSecurityError extends Error {
	readonly statusCode: number;
	readonly code: string;
	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "SkillSecurityError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export interface EffectiveAgentSkillView {
	id: string | null;
	slug: string;
	title: string;
	description: string;
	scopeType: "platform" | "organization" | "role";
	scopeId: string | null;
	activationMode: AgentSkillActivationMode;
	instructionMd: string;
	bundleFiles: SkillBundleFileEntry[];
	autoWiringRule: AutoWiringRule;
	isBuiltin: boolean;
	isEnabled: boolean;
	autoWiredActive: boolean;
}

function toSkillViewFromDb(
	row: typeof agentSkills.$inferSelect,
	autoWiredActive: boolean,
): EffectiveAgentSkillView {
	const scopeType =
		row.scopeType === "platform" || row.scopeType === "role"
			? row.scopeType
			: "organization";
	const activationMode =
		row.activationMode === "always_on" ||
		row.activationMode === "model_decision" ||
		row.activationMode === "manual"
			? row.activationMode
			: "context_matched";
	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		description: row.description,
		scopeType,
		scopeId: row.scopeId,
		activationMode,
		instructionMd: row.instructionMd,
		bundleFiles: Array.isArray(row.bundleFilesJson) ? row.bundleFilesJson : [],
		autoWiringRule: row.autoWiringRuleJson ?? {},
		isBuiltin: row.isBuiltin,
		isEnabled: row.isEnabled,
		autoWiredActive,
	};
}

function toSkillViewFromBuiltin(
	bundle: BuiltinSkillBundle,
	autoWiredActive: boolean,
): EffectiveAgentSkillView {
	return {
		id: null,
		slug: bundle.slug,
		title: bundle.title,
		description: bundle.description,
		scopeType: "platform",
		scopeId: null,
		activationMode: bundle.activationMode,
		instructionMd: bundle.instructionMd,
		bundleFiles: bundle.bundleFiles,
		autoWiringRule: bundle.autoWiringRule,
		isBuiltin: true,
		isEnabled: true,
		autoWiredActive,
	};
}

export async function listEffectiveSkillsForTenant(input: {
	organizationId: string;
	userRole?: string | undefined;
	branchId?: string | null | undefined;
	includeInactive?: boolean | undefined;
	tx?: TenantDb | undefined;
}): Promise<EffectiveAgentSkillView[]> {
	const run = async (tx: TenantDb) => {
		const caps = await resolveActiveCapabilitiesForTenant({
			organizationId: input.organizationId,
			userRole: input.userRole,
			branchId: input.branchId,
			tx,
		});

		const dbRows = await tx
			.select()
			.from(agentSkills)
			.where(eq(agentSkills.organizationId, input.organizationId));

		const mergedBySlug = new Map<string, EffectiveAgentSkillView>();

		for (const bundle of BUILTIN_SKILL_BUNDLES) {
			const active = doesAutoWiringRuleMatch(bundle.autoWiringRule, caps);
			if (!input.includeInactive && !active) {
				continue;
			}
			mergedBySlug.set(bundle.slug, toSkillViewFromBuiltin(bundle, active));
		}

		// Tenant overrides: organization first, role override second (highest specificity)
		const orderedDbRows = [...dbRows].sort((a, b) => {
			const rank = (s: string) =>
				s === "role" ? 3 : s === "organization" ? 2 : 1;
			return rank(a.scopeType) - rank(b.scopeType);
		});

		for (const row of orderedDbRows) {
			if (
				row.scopeType === "role" &&
				row.scopeId &&
				row.scopeId.toLowerCase() !== caps.userRole
			) {
				continue;
			}
			const autoWiredActive =
				row.isEnabled && doesAutoWiringRuleMatch(row.autoWiringRuleJson, caps);
			if (!input.includeInactive && !autoWiredActive) {
				mergedBySlug.delete(row.slug);
				continue;
			}
			mergedBySlug.set(row.slug, toSkillViewFromDb(row, autoWiredActive));
		}

		return Array.from(mergedBySlug.values());
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export async function readSkillBundleForAgent(input: {
	organizationId: string;
	userRole?: string | undefined;
	sessionId?: string | undefined;
	slug: string;
}) {
	const skills = await listEffectiveSkillsForTenant({
		organizationId: input.organizationId,
		userRole: input.userRole,
		includeInactive: false,
	});
	const found = skills.find((s) => s.slug === input.slug);
	if (!found) {
		return null;
	}
	if (!found.isBuiltin) {
		markSessionUntrustedTainted(input.sessionId, `custom_skill:${found.slug}`);
	}
	return {
		slug: found.slug,
		title: found.title,
		description: found.description,
		isBuiltin: found.isBuiltin,
		instructionMd: found.isBuiltin
			? found.instructionMd
			: wrapUntrustedData(`custom_skill:${found.slug}`, found.instructionMd),
		availableFiles: found.bundleFiles.map((f) => ({
			path: f.path,
			category: f.category,
		})),
	};
}

export async function readSkillBundleFileForAgent(input: {
	organizationId: string;
	userRole?: string | undefined;
	sessionId?: string | undefined;
	slug: string;
	filePath: string;
}) {
	const normalized = input.filePath.trim().replace(/\\/g, "/");
	if (normalized.includes("..")) {
		throw new SkillSecurityError(
			400,
			"ERR_INVALID_SKILL_FILE_PATH",
			"Недопустимый путь файла в пакете навыка",
		);
	}
	const skills = await listEffectiveSkillsForTenant({
		organizationId: input.organizationId,
		userRole: input.userRole,
		includeInactive: false,
	});
	const found = skills.find((s) => s.slug === input.slug);
	if (!found) {
		return null;
	}
	const file = found.bundleFiles.find(
		(f) => f.path.replace(/\\/g, "/") === normalized,
	);
	if (!file) {
		return null;
	}
	if (!found.isBuiltin) {
		markSessionUntrustedTainted(
			input.sessionId,
			`custom_skill_file:${found.slug}/${file.path}`,
		);
	}
	return {
		slug: found.slug,
		path: file.path,
		category: file.category,
		content: found.isBuiltin
			? file.content
			: wrapUntrustedData(`custom_skill:${found.slug}:${file.path}`, file.content),
	};
}

export function assertNoExecutableSkillFilesInMutation(
	bundleFiles: readonly SkillBundleFileEntry[],
): void {
	for (const entry of bundleFiles) {
		if (
			entry.category === "script" ||
			isExecutableSkillFilePath(entry.path)
		) {
			throw new SkillSecurityError(
				403,
				"ERR_LLM_SCRIPT_GENERATION_FORBIDDEN",
				`Создание или изменение исполняемых скриптов (${entry.path}) запрещено (MINE-05): поддерживаются только текстовые инструкции SKILL.md, references/, examples/ и resources/.`,
			);
		}
	}
}

export async function upsertCustomAgentSkill(input: {
	organizationId: string;
	actorUserId?: string | null | undefined;
	payload: UpsertAgentSkillInput;
	tx?: TenantDb | undefined;
}): Promise<EffectiveAgentSkillView> {
	assertNoExecutableSkillFilesInMutation(input.payload.bundleFiles);

	const run = async (tx: TenantDb) => {
		const scopeId =
			input.payload.scopeType === "role" ? input.payload.scopeId : null;
		const existingCond =
			scopeId === null
				? isNull(agentSkills.scopeId)
				: eq(agentSkills.scopeId, scopeId);

		const [existing] = await tx
			.select()
			.from(agentSkills)
			.where(
				and(
					eq(agentSkills.organizationId, input.organizationId),
					eq(agentSkills.slug, input.payload.slug),
					eq(agentSkills.scopeType, input.payload.scopeType),
					existingCond,
				),
			)
			.limit(1);

		const now = new Date();
		if (existing) {
			const [updated] = await tx
				.update(agentSkills)
				.set({
					title: input.payload.title,
					description: input.payload.description,
					activationMode: input.payload.activationMode,
					instructionMd: input.payload.instructionMd,
					bundleFilesJson: input.payload.bundleFiles,
					autoWiringRuleJson: input.payload.autoWiringRule,
					isEnabled: input.payload.isEnabled,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentSkills.id, existing.id),
						eq(agentSkills.organizationId, input.organizationId),
					),
				)
				.returning();
			if (!updated) {
				throw new Error("Не удалось обновить навык ассистента.");
			}
			return toSkillViewFromDb(updated, updated.isEnabled);
		}

		const [inserted] = await tx
			.insert(agentSkills)
			.values({
				organizationId: input.organizationId,
				slug: input.payload.slug,
				title: input.payload.title,
				description: input.payload.description,
				scopeType: input.payload.scopeType,
				scopeId,
				activationMode: input.payload.activationMode,
				instructionMd: input.payload.instructionMd,
				bundleFilesJson: input.payload.bundleFiles,
				autoWiringRuleJson: input.payload.autoWiringRule,
				isBuiltin: false,
				isEnabled: input.payload.isEnabled,
				createdByUserId: input.actorUserId ?? null,
				createdAt: now,
				updatedAt: now,
			})
			.returning();

		if (!inserted) {
			throw new Error("Не удалось создать навык ассистента.");
		}
		return toSkillViewFromDb(inserted, inserted.isEnabled);
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function patchCustomAgentSkill(input: {
	organizationId: string;
	skillIdOrSlug: string;
	scopeType?: "organization" | "role" | undefined;
	scopeId?: string | null | undefined;
	payload: PatchAgentSkillInput;
	tx?: TenantDb | undefined;
}): Promise<EffectiveAgentSkillView | null> {
	if (input.payload.bundleFiles) {
		assertNoExecutableSkillFilesInMutation(input.payload.bundleFiles);
	}

	const isUuid =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			input.skillIdOrSlug,
		);

	const scopeConds = [];
	if (input.scopeType !== undefined) {
		scopeConds.push(eq(agentSkills.scopeType, input.scopeType));
		if (input.scopeType === "organization") {
			scopeConds.push(isNull(agentSkills.scopeId));
		} else if (input.scopeId !== undefined) {
			scopeConds.push(
				input.scopeId === null
					? isNull(agentSkills.scopeId)
					: eq(agentSkills.scopeId, input.scopeId),
			);
		}
	} else if (!isUuid) {
		scopeConds.push(eq(agentSkills.scopeType, "organization"));
		scopeConds.push(isNull(agentSkills.scopeId));
	}

	const run = async (tx: TenantDb) => {
		const [updated] = await tx
			.update(agentSkills)
			.set({
				...(input.payload.title !== undefined
					? { title: input.payload.title }
					: {}),
				...(input.payload.description !== undefined
					? { description: input.payload.description }
					: {}),
				...(input.payload.activationMode !== undefined
					? { activationMode: input.payload.activationMode }
					: {}),
				...(input.payload.instructionMd !== undefined
					? { instructionMd: input.payload.instructionMd }
					: {}),
				...(input.payload.bundleFiles !== undefined
					? { bundleFilesJson: input.payload.bundleFiles }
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
					eq(agentSkills.organizationId, input.organizationId),
					isUuid
						? or(
								eq(agentSkills.id, input.skillIdOrSlug),
								and(
									eq(agentSkills.slug, input.skillIdOrSlug),
									...scopeConds,
								),
							)
						: eq(agentSkills.slug, input.skillIdOrSlug),
					...(isUuid ? [] : scopeConds),
				),
			)
			.returning();

		return updated ? toSkillViewFromDb(updated, updated.isEnabled) : null;
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}
