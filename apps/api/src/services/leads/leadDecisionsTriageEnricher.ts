/**
 * @file apps/api/src/services/leads/leadDecisionsTriageEnricher.ts
 * @description Non-blocking, PG18-safe post-commit lead triage enricher powered by
 * `triageIncomingLeadWithDecisions` (`08S §6.1` slot #4, ROT-071).
 *
 * Architectural invariants:
 * - ZERO external HTTP I/O inside any open PostgreSQL transaction (`pg.Pool max:10` safe):
 *   1. Short env / flag / empty-text check (0 I/O when disabled or `rf_only`).
 *   2. If `privacyMode` not supplied, reads clinic policy in a short READ ONLY TX (closed immediately).
 *   3. Runs `triageIncomingLeadWithDecisions` strictly OUTSIDE any PG transaction (`timeoutMs <= 2500ms`).
 *   4. On valid non-fallback result, opens a short detached `runDetachedInTenantCtx` write TX to
 *      merge `metadata.decisionsTriage`, add clean Russian operational tags (NO medical diagnoses,
 *      MINE-10), and upgrade priority for `acute_pain`/`complaint_risk` without ever downgrading.
 * - NEVER deletes, hides, or blocks saving a real patient lead on API failure, `rf_only`, or
 *   suspected prompt injection (flags `untrusted: true` + `"Подозрительный текст"` instead).
 */

import { and, asc, eq } from "drizzle-orm";
import {
	isDecisionsPreGateEnabled,
	triageIncomingLeadWithDecisions,
	type GoogleDecisionsClient,
	type IncomingLeadTriageResult,
	type LeadTriageCategory,
} from "../../ai/router/decisionsWorkflows.js";
import {
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	resolveClinicAiPrivacyPolicy,
	type AiPrivacyMode,
} from "../../ai/privacy/aiPrivacyFirewall.js";
import {
	onTenantTxCommit,
	runDetachedInTenantCtx,
	type TenantDb,
} from "../../db/rls.js";
import { crmLeads } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { serializeLeadRow } from "../../routes/leadsModules/types.js";
import { wsBroker } from "../websocketBroker.js";

const logger = createApiLogger("leadDecisionsTriageEnricher");

export const LEAD_TRIAGE_MIN_TEXT_LENGTH = 6;
export const LEAD_TRIAGE_MAX_INPUT_CHARS = 2_000;
export const LEAD_TRIAGE_PRIORITY_CONFIDENCE_MIN = 0.6;

/**
 * Operational UI tags in clean Russian (rendered directly in LeadsKanbanView —
 * zero snake_case, zero dev jargon, zero clinical diagnoses per MINE-10).
 */
const CATEGORY_OPERATIONAL_TAG_RU: Readonly<Partial<Record<LeadTriageCategory, string>>> = Object.freeze({
	acute_pain: "Срочное обращение",
	complaint_risk: "Риск жалобы",
	spam: "Возможный спам",
});

const UNTRUSTED_REVIEW_TAG_RU = "Подозрительный текст";

export interface LeadTriageLogger {
	readonly warn?: (obj: unknown, msg?: string) => void;
	readonly debug?: (obj: unknown, msg?: string) => void;
}

export interface LeadTriageRowSnapshot {
	readonly id: string;
	readonly priority: string | null;
	readonly clinicalTags: string[] | null;
	readonly metadata: Record<string, unknown> | null;
}

export interface LeadTriageTxAdapter {
	lockLeadForUpdate(
		organizationId: string,
		leadId: string,
	): Promise<LeadTriageRowSnapshot | null>;
	updateLeadAndScheduleBroadcast(
		organizationId: string,
		leadId: string,
		patch: Partial<typeof crmLeads.$inferInsert>,
		broadcastUpdated: (organizationId: string, lead: unknown) => void,
	): Promise<boolean>;
}

export interface LeadDecisionsTriageDbOps {
	readonly resolvePrivacyMode?: (organizationId: string) => Promise<AiPrivacyMode>;
	readonly runWriteTx?: <T>(
		organizationId: string,
		callback: (adapter: LeadTriageTxAdapter) => Promise<T>,
	) => Promise<T>;
	readonly broadcastUpdated?: (organizationId: string, lead: unknown) => void;
}

export interface EnrichLeadDecisionsTriageParams {
	readonly organizationId: string;
	readonly leadId: string;
	readonly messageText: string;
	readonly source?: string | undefined;
	readonly logger?: LeadTriageLogger | undefined;
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly timeoutMs?: number | undefined;
	readonly dbOps?: LeadDecisionsTriageDbOps | undefined;
}

export interface EnrichLeadDecisionsTriageOutcome {
	readonly updated: boolean;
	readonly skippedReason?:
		| "disabled_flag"
		| "invalid_input"
		| "rf_only"
		| "disabled_policy"
		| "triage_fallback"
		| "lead_not_found"
		| undefined;
	readonly triage?: IncomingLeadTriageResult | undefined;
}

function isPoolClosedError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /pool after calling end|cannot use a pool|connection terminated/i.test(msg);
}

function computeNextPriority(
	currentPriority: string | null | undefined,
	triage: IncomingLeadTriageResult,
): string | undefined {
	const norm = (currentPriority ?? "normal").trim().toLowerCase();
	if (
		triage.category === "acute_pain" &&
		(triage.categoryConfidence >= LEAD_TRIAGE_PRIORITY_CONFIDENCE_MIN ||
			triage.urgencyScore >= 0.7)
	) {
		return norm === "urgent" ? undefined : "urgent";
	}
	if (
		triage.category === "complaint_risk" &&
		(triage.categoryConfidence >= LEAD_TRIAGE_PRIORITY_CONFIDENCE_MIN ||
			triage.urgencyScore >= 0.55)
	) {
		return norm === "urgent" || norm === "high" ? undefined : "high";
	}
	return undefined;
}

function mergeOperationalTags(
	existingTags: unknown,
	triage: IncomingLeadTriageResult,
): string[] | undefined {
	const base = Array.isArray(existingTags)
		? existingTags.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
		: [];
	const next = [...base];
	const additions: string[] = [];

	const categoryTag = CATEGORY_OPERATIONAL_TAG_RU[triage.category];
	if (
		categoryTag &&
		(triage.categoryConfidence >= 0.55 || triage.category === "acute_pain" || triage.category === "complaint_risk")
	) {
		additions.push(categoryTag);
	}
	if (triage.promptInjectionSuspected) {
		additions.push(UNTRUSTED_REVIEW_TAG_RU);
	}

	let changed = false;
	for (const tag of additions) {
		if (!next.includes(tag)) {
			next.push(tag);
			changed = true;
		}
	}
	return changed ? next : undefined;
}

/**
 * Enriches an already-committed `crm_leads` row with Decisions API triage metadata.
 * Guaranteed zero external HTTP inside any PG18 transaction.
 */
export async function enrichLeadWithDecisionsTriage(
	params: EnrichLeadDecisionsTriageParams,
): Promise<EnrichLeadDecisionsTriageOutcome> {
	const log = params.logger ?? logger;

	if (!isDecisionsPreGateEnabled(params.enableDecisionsPreGate)) {
		return { updated: false, skippedReason: "disabled_flag" };
	}

	const trimmedText =
		typeof params.messageText === "string"
			? params.messageText.trim().slice(0, LEAD_TRIAGE_MAX_INPUT_CHARS)
			: "";
	if (
		!params.organizationId ||
		!params.leadId ||
		!isValidPrivacyOrgUuid(params.organizationId) ||
		!isValidPrivacyOrgUuid(params.leadId) ||
		trimmedText.length < LEAD_TRIAGE_MIN_TEXT_LENGTH
	) {
		return { updated: false, skippedReason: "invalid_input" };
	}

	// Short-circuit explicit or env-level 152-FZ rf_only/disabled before touching PostgreSQL
	const explicitOrEnvMode =
		params.privacyMode ?? normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
	if (explicitOrEnvMode === "rf_only") {
		return { updated: false, skippedReason: "rf_only" };
	}
	if (explicitOrEnvMode === "disabled") {
		return { updated: false, skippedReason: "disabled_policy" };
	}

	let effectivePrivacyMode: AiPrivacyMode = explicitOrEnvMode ?? "anonymized_cloud";
	if (!params.privacyMode && !normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE)) {
		try {
			effectivePrivacyMode = params.dbOps?.resolvePrivacyMode
				? await params.dbOps.resolvePrivacyMode(params.organizationId)
				: (await resolveClinicAiPrivacyPolicy(params.organizationId)).privacyMode;
		} catch (policyErr: unknown) {
			if (isPoolClosedError(policyErr)) {
				log.debug?.(
					{ err: safeLogError(policyErr), organizationId: params.organizationId },
					"[leadDecisionsTriageEnricher] Skipped triage while PG pool is closing",
				);
			} else {
				log.warn?.(
					{ err: safeLogError(policyErr), organizationId: params.organizationId, leadId: params.leadId },
					"[leadDecisionsTriageEnricher] Failed to resolve clinic AI privacy policy; skipping triage fail-open",
				);
			}
			return { updated: false, skippedReason: "triage_fallback" };
		}
	}

	if (effectivePrivacyMode === "rf_only") {
		return { updated: false, skippedReason: "rf_only" };
	}
	if (effectivePrivacyMode === "disabled") {
		return { updated: false, skippedReason: "disabled_policy" };
	}

	// STRICT PG18 INVARIANT: Decisions HTTP call runs completely outside any open DB transaction
	const triage = await triageIncomingLeadWithDecisions(trimmedText, {
		...(params.decisionsClient ? { client: params.decisionsClient } : {}),
		privacyMode: effectivePrivacyMode,
		enableDecisionsPreGate: params.enableDecisionsPreGate,
		timeoutMs: params.timeoutMs ?? 2_500,
	});

	if (!triage.ok || triage.fallbackToDeterministic) {
		return {
			updated: false,
			skippedReason: "triage_fallback",
			triage,
		};
	}

	if (triage.promptInjectionSuspected) {
		log.warn?.(
			{
				organizationId: params.organizationId,
				leadId: params.leadId,
				source: params.source ?? "unknown",
				promptInjectionScore: triage.promptInjectionScore,
			},
			"[leadDecisionsTriageEnricher] Untrusted prompt-injection pattern flagged on incoming lead (lead preserved)",
		);
	}

	const defaultRunWrite = <T>(
		orgId: string,
		callback: (adapter: LeadTriageTxAdapter) => Promise<T>,
	): Promise<T> =>
		runDetachedInTenantCtx(orgId, async (tx: TenantDb) => {
			const adapter: LeadTriageTxAdapter = {
				async lockLeadForUpdate(targetOrgId, targetLeadId) {
					const [row] = await tx
						.select({
							id: crmLeads.id,
							priority: crmLeads.priority,
							clinicalTags: crmLeads.clinicalTags,
							metadata: crmLeads.metadata,
						})
						.from(crmLeads)
						.where(
							and(
								eq(crmLeads.id, targetLeadId),
								eq(crmLeads.organizationId, targetOrgId),
							),
						)
						.orderBy(asc(crmLeads.id))
						.for("update")
						.limit(1);
					return row ?? null;
				},
				async updateLeadAndScheduleBroadcast(
					targetOrgId,
					targetLeadId,
					patch,
					onBroadcast,
				) {
					const [saved] = await tx
						.update(crmLeads)
						.set(patch)
						.where(
							and(
								eq(crmLeads.id, targetLeadId),
								eq(crmLeads.organizationId, targetOrgId),
							),
						)
						.returning();
					if (!saved) return false;
					const serialized = serializeLeadRow(saved);
					onTenantTxCommit(() => {
						onBroadcast(targetOrgId, serialized);
					});
					return true;
				},
			};
			return callback(adapter);
		});

	const runWrite = params.dbOps?.runWriteTx ?? defaultRunWrite;
	const broadcastUpdated =
		params.dbOps?.broadcastUpdated ??
		((orgId: string, payload: unknown) => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "LEAD_UPDATED",
				payload,
			});
		});

	const updated = await runWrite(params.organizationId, async (adapter) => {
		const current = await adapter.lockLeadForUpdate(
			params.organizationId,
			params.leadId,
		);
		if (!current) {
			return false;
		}

		const prevMeta = isPlainRecord(current.metadata) ? current.metadata : {};
		const triagePayload = {
			category: triage.category,
			categoryConfidence: triage.categoryConfidence,
			urgencyScore: triage.urgencyScore,
			urgencyConfidence: triage.urgencyConfidence,
			promptInjectionScore: triage.promptInjectionScore,
			promptInjectionSuspected: triage.promptInjectionSuspected,
			untrusted: triage.promptInjectionSuspected,
			...(triage.modelUsed ? { modelUsed: triage.modelUsed } : {}),
			...(params.source ? { source: params.source } : {}),
			triagedAt: new Date().toISOString(),
		};
		const nextMetadata: Record<string, unknown> = {
			...prevMeta,
			decisionsTriage: triagePayload,
			...(triage.promptInjectionSuspected ? { untrusted: true } : {}),
		};

		const nextPriority = computeNextPriority(current.priority, triage);
		const nextTags = mergeOperationalTags(current.clinicalTags, triage);

		const updateSet: Partial<typeof crmLeads.$inferInsert> = {
			metadata: nextMetadata,
		};
		if (nextPriority) {
			updateSet.priority = nextPriority;
		}
		if (nextTags) {
			updateSet.clinicalTags = nextTags;
		}

		return adapter.updateLeadAndScheduleBroadcast(
			params.organizationId,
			params.leadId,
			updateSet,
			broadcastUpdated,
		);
	});

	return updated
		? { updated: true, triage }
		: { updated: false, skippedReason: "lead_not_found", triage };
}

/**
 * Fire-and-forget post-commit scheduler for incoming lead triage.
 * MUST be invoked strictly from `onTenantTxCommit` or outside any open PG transaction.
 */
export function scheduleLeadDecisionsTriageEnrichment(
	params: EnrichLeadDecisionsTriageParams,
): void {
	if (!isDecisionsPreGateEnabled(params.enableDecisionsPreGate)) {
		return;
	}
	const trimmed = typeof params.messageText === "string" ? params.messageText.trim() : "";
	if (
		!params.leadId ||
		!params.organizationId ||
		trimmed.length < LEAD_TRIAGE_MIN_TEXT_LENGTH
	) {
		return;
	}
	const log = params.logger ?? logger;
	void enrichLeadWithDecisionsTriage(params).catch((err: unknown) => {
		if (isPoolClosedError(err)) {
			log.debug?.(
				{ err: safeLogError(err), organizationId: params.organizationId },
				"[leadDecisionsTriageEnricher] Post-commit enrichment skipped on closed pool",
			);
			return;
		}
		log.warn?.(
			{ err: safeLogError(err), organizationId: params.organizationId, leadId: params.leadId },
			"[leadDecisionsTriageEnricher] Post-commit lead triage enrichment failed (lead remains saved)",
		);
	});
}
