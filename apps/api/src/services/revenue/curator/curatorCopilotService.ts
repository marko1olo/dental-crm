import {
	basisPointsFromPercent,
	formatKopecksToRub,
	percentageOfKopecks,
} from "@dental/shared";
import { getClinicDayBoundsUtc, getClinicYear, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { createChatCompletion } from "../../../ai/agentRouterClient.js";
import { routeClinicalTask } from "../../../ai/clinicalModelRouter.js";
import {
	AiPrivacySession,
	resolveClinicAiPrivacyPolicy,
	runWithAiPrivacyContext,
} from "../../../ai/privacy/aiPrivacyFirewall.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	aiUsageLedger,
	callAiAnalyses,
	patientInvoices,
	patients,
	payments,
	portalBudgetTokens,
	treatmentItems,
	treatmentPlans,
} from "../../../db/schema.js";
import { combineAbortSignals } from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";

const curatorLogger = createApiLogger("curatorCopilotService");

export interface CuratorBriefInput {
	readonly organizationId: string;
	readonly planId: string;
	readonly focusQuestion?: string | undefined;
}

export interface CuratorBriefDeps {
	readonly llmComplete?: ((input: {
		systemPrompt: string;
		maskedContext: string;
	}) => Promise<string>) | undefined;
}

export interface CuratorBriefResult {
	readonly planId: string;
	readonly patientId: string;
	readonly planTotalKopecks: number;
	readonly ndfl13DeductionEstimateKopecks: number;
	readonly portalStatus: string | null;
	readonly aiPrivacyMaskedUsed: boolean;
	readonly talkingPoints: readonly string[];
	readonly summary: string;
}

/**
 * Generates a Pre-Call Brief for treatment plan coordinator using strict TX-Split:
 * 1. `runReadTx` reads plan, 3-Tier portal views, calls, and tax deduction eligibility
 * 2. `AiPrivacySession` masks PHI before calling LLM OUTSIDE any DB transaction
 * 3. `runWriteTx` records usage ledger
 */
export async function generateCuratorPreCallBrief(
	input: CuratorBriefInput,
	txHelpers: {
		runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
		runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	},
	deps?: CuratorBriefDeps,
): Promise<CuratorBriefResult | null> {
	// Phase 1: Short READ ONLY transaction
	const snapshot = await txHelpers.runReadTx(async (tx) => {
		const [plan] = await tx
			.select({
				id: treatmentPlans.id,
				patientId: treatmentPlans.patientId,
				name: treatmentPlans.name,
				status: treatmentPlans.status,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				declinedReason: treatmentPlans.declinedReason,
				alternativeTier: treatmentPlans.alternativeTier,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, input.planId),
					eq(treatmentPlans.organizationId, input.organizationId),
				),
			)
			.limit(1);

		if (!plan) return null;

		const [patient] = await tx
			.select({
				fullName: patients.fullName,
				phone: patients.phone,
			})
			.from(patients)
			.where(
				and(
					eq(patients.id, plan.patientId),
					eq(patients.organizationId, input.organizationId),
				),
			)
			.limit(1);

		const planItems = await tx
			.select({
				title: treatmentItems.title,
				status: treatmentItems.status,
				priceKopecks: treatmentItems.priceKopecks,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, input.organizationId),
					eq(treatmentItems.treatmentPlanId, plan.id),
				),
			)
			.limit(30);

		const [portalToken] = await tx
			.select({
				status: portalBudgetTokens.status,
				viewedAt: portalBudgetTokens.viewedAt,
				netTotalKopecks: portalBudgetTokens.netTotalKopecks,
			})
			.from(portalBudgetTokens)
			.where(
				and(
					eq(portalBudgetTokens.organizationId, input.organizationId),
					eq(portalBudgetTokens.planId, plan.id),
				),
			)
			.orderBy(desc(portalBudgetTokens.createdAt))
			.limit(1);

		const recentCalls = await tx
			.select({
				outcome: callAiAnalyses.outcome,
				lossReasonSummary: callAiAnalyses.lossReasonSummary,
			})
			.from(callAiAnalyses)
			.where(
				and(
					eq(callAiAnalyses.organizationId, input.organizationId),
					eq(callAiAnalyses.patientId, plan.patientId),
				),
			)
			.orderBy(desc(callAiAnalyses.createdAt))
			.limit(5);

		const tz = resolveClinicTimeZone(
			(await clinicTimeZone(input.organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE,
		);
		const currentYearStart = getClinicDayBoundsUtc(
			`${getClinicYear(tz)}-01-01`,
			tz,
		).startUtc;
		const [paidSumRow] = await tx
			.select({
				paidKop: sql<number>`coalesce(sum(${payments.amountKopecks}), 0)::bigint`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, input.organizationId),
					eq(payments.patientId, plan.patientId),
					eq(payments.status, "paid"),
					gte(payments.paidAt, currentYearStart),
				),
			);

		const [invoiceSumRow] = await tx
			.select({
				invTotal: sql<number>`coalesce(sum(${patientInvoices.totalPriceKopecks}), 0)::bigint`,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, input.organizationId),
					eq(patientInvoices.treatmentPlanId, plan.id),
				),
			);

		return {
			plan,
			patientFullName: patient?.fullName ?? null,
			patientPhone: patient?.phone ?? null,
			planItems,
			portalToken: portalToken ?? null,
			recentCalls,
			paidCurrentYearKop: Math.max(0, Number(paidSumRow?.paidKop ?? 0)),
			invoicedKop: Math.max(0, Number(invoiceSumRow?.invTotal ?? 0)),
		};
	});

	if (!snapshot) return null;

	const planTotalKop = Math.max(0, Number(snapshot.plan.totalPriceKopecks ?? 0));
	// 13% tax deduction under NK RF st. 219 up to 150 000 RUB base (or expensive treatment unlimited)
	const taxBaseKop = Math.max(planTotalKop, snapshot.paidCurrentYearKop);
	const ndfl13DeductionEstimateKopecks = percentageOfKopecks(
		taxBaseKop,
		basisPointsFromPercent(13),
	);

	// Phase 2: AiPrivacySession masks PHI strictly BEFORE LLM invocation OUTSIDE PG TX
	const privacyPolicy = await resolveClinicAiPrivacyPolicy(input.organizationId);
	const privacySession = new AiPrivacySession(privacyPolicy.privacyMode, true);
	privacySession.registerKnownNames([snapshot.patientFullName]);

	const rawContext = [
		snapshot.patientFullName?.trim() ? `Пациент: ${snapshot.patientFullName.trim()}` : "",
		snapshot.patientPhone ? `Телефон: ${snapshot.patientPhone}` : "",
		`План: ${snapshot.plan.name} (статус: ${snapshot.plan.status}, сумма: ${formatKopecksToRub(planTotalKop)})`,
		snapshot.plan.declinedReason ? `Причина паузы: ${snapshot.plan.declinedReason}` : "",
		snapshot.portalToken
			? `Смета в портале: ${snapshot.portalToken.status}${snapshot.portalToken.viewedAt ? ", просмотрена" : ", не открывалась"}`
			: "Смета в портал ещё не отправлялась",
		`Ориентировочный налоговый вычет 13%: ${formatKopecksToRub(ndfl13DeductionEstimateKopecks)}`,
		snapshot.recentCalls.length > 0
			? `Последние звонки: ${snapshot.recentCalls.map((c) => c.lossReasonSummary || c.outcome || "звонок").join("; ")}`
			: "",
		input.focusQuestion ? `Вопрос координатора: ${input.focusQuestion}` : "",
	]
		.filter(Boolean)
		.join("\n");

	const maskedContext = privacySession.sanitizeText(rawContext);
	const systemPrompt =
		"Ты помощник координатора лечения в стоматологии. Сформируй короткий бриф перед звонком (3-4 тезиса без выдуманных сумм). Входные персональные данные уже обезличены.";

	let summaryText = "";
	let modelUsed = "local-deterministic";

	if (deps?.llmComplete) {
		summaryText = await deps.llmComplete({ systemPrompt, maskedContext });
		modelUsed = "injected-llm";
	} else if (privacyPolicy.privacyMode !== "disabled") {
		try {
			const routed = routeClinicalTask({
				messages: [
					{ role: "system", content: systemPrompt },
					{ role: "user", content: maskedContext },
				],
				speedMode: "turbo",
				organizationId: input.organizationId,
				privacyMode: privacyPolicy.privacyMode,
			});
			const { signal, cleanup } = combineAbortSignals(8_000);
			try {
				const resp = await runWithAiPrivacyContext(
					{
						organizationId: input.organizationId,
						privacyMode: privacyPolicy.privacyMode,
						feature: "curator_pre_call_brief",
						knownPiiNames: [snapshot.patientFullName],
					},
					() =>
						createChatCompletion({
							messages: [
								{ role: "system", content: systemPrompt },
								{ role: "user", content: maskedContext },
							],
							model: routed.model,
							baseUrl: routed.baseUrl,
							temperature: 0.2,
							max_tokens: 450,
							timeoutMs: 5_000,
							signal,
						}),
				);
				modelUsed = routed.model;
				summaryText = resp.choices?.[0]?.message?.content?.trim() || "";
			} finally {
				cleanup();
			}
		} catch (err) {
			curatorLogger.warn(
				{ err: safeLogError(err), organizationId: input.organizationId, planId: input.planId },
				"[generateCuratorPreCallBrief] External LLM failed; building local deterministic brief",
			);
		}
	}

	const talkingPoints: string[] = [
		`Сумма плана: ${formatKopecksToRub(planTotalKop)} — можно оформить социальный вычет 13% (${formatKopecksToRub(ndfl13DeductionEstimateKopecks)}).`,
		snapshot.portalToken?.viewedAt
			? "Пациент уже открывал смету на портале — уточните, какой вариант комфортнее по этапам."
			: "Смета ещё не открыта на портале — предложите удобный разбор по этапам и рассрочку без переплат.",
		snapshot.plan.declinedReason
			? `Ключевое возражение по плану: ${snapshot.plan.declinedReason}`
			: "Уточните комфортный старт первого визита и закрепите окно у врача.",
	];

	if (!summaryText) {
		summaryText = talkingPoints.join(" ");
	} else {
		summaryText = privacySession.restoreText(summaryText);
	}

	// Phase 3: Short WRITE transaction logs AI usage ledger
	if (deps?.llmComplete || modelUsed !== "local-deterministic") {
		await txHelpers.runWriteTx(async (tx) => {
			await tx.insert(aiUsageLedger).values({
				organizationId: input.organizationId,
				provider: deps?.llmComplete ? "custom" : "google",
				model: modelUsed,
				feature: "curator_pre_call_brief",
				privacyMode: privacyPolicy.privacyMode,
			});
		});
	}

	return {
		planId: snapshot.plan.id,
		patientId: snapshot.plan.patientId,
		planTotalKopecks: planTotalKop,
		ndfl13DeductionEstimateKopecks,
		portalStatus: snapshot.portalToken?.status ?? null,
		aiPrivacyMaskedUsed: true,
		talkingPoints,
		summary: summaryText,
	};
}
