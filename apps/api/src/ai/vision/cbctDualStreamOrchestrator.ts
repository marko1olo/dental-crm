/**
 * cbctDualStreamOrchestrator.ts — Role-separated Dual-Stream + Narrow Judge
 * runner for CBCT VLM analysis (Verbatim 8, timeless & model-neutral).
 *
 * Strictly advisory (MINE-10), zero silent catches, zero hardcoded models/brands/prices.
 */

import type { OpgMultimodalBatchRequestV1, OpgMultimodalFrameV1 } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { buildDeidentifiedOpgPrompt } from "./opgPassAPromptAndSanity.js";
import {
	buildPassCsPrompt,
	passCsResultSchema,
	sanitizePassCsResult,
	scrubForbiddenMeasurementsFromText,
	type PassCsResult,
} from "./opgPassCsPrompt.js";
import { extractJson } from "./visionCascadeClient.js";
import { sanitizeVisionClinicalText } from "./visionTypes.js";
import {
	buildDiscrepancyJudgePrompt,
	computeStreamDiscrepancies,
	detectedFovScopeSchema,
	dualStreamAgreementLevelSchema,
	dualStreamConsensusSummarySchema,
	dualStreamRoleSchema,
	dualStreamWarningEventSchema,
	isPlainRecord,
	normalizeDetectedFovScope,
	normalizeGapEntries,
	normalizeP1Findings,
	parseDualStreamPassOutput,
	splitFramesByPassRole,
	type DetectedFovScope,
	type DualStreamAgreementLevel,
	type DualStreamCallResult,
	type DualStreamCallTelemetry,
	type DualStreamConsensusDeps,
	type DualStreamConsensusInput,
	type DualStreamConsensusResult,
	type DualStreamConsensusSummary,
	type DualStreamJudgeCallInput,
	type DualStreamPassCallInput,
	type DualStreamPassCsCallInput,
	type DualStreamRole,
	type DualStreamWarningEvent,
	type NormalizedEdentulousGap,
	type NormalizedP1Finding,
	type ParsedDualStreamOutput,
	type StreamDiscrepancy,
	type StreamDiscrepancyKind,
	type StreamDiscrepancyReport,
	type StreamJaw,
	type StreamXSide,
	type ToothCountByHalf,
} from "./cbctDualStreamContracts.js";

export {
	buildDiscrepancyJudgePrompt,
	computeStreamDiscrepancies,
	detectedFovScopeSchema,
	dualStreamAgreementLevelSchema,
	dualStreamConsensusSummarySchema,
	dualStreamRoleSchema,
	dualStreamWarningEventSchema,
	normalizeDetectedFovScope,
	parseDualStreamPassOutput,
	splitFramesByPassRole,
	type DetectedFovScope,
	type DualStreamAgreementLevel,
	type DualStreamCallResult,
	type DualStreamCallTelemetry,
	type DualStreamConsensusDeps,
	type DualStreamConsensusInput,
	type DualStreamConsensusResult,
	type DualStreamConsensusSummary,
	type DualStreamJudgeCallInput,
	type DualStreamPassCallInput,
	type DualStreamPassCsCallInput,
	type DualStreamRole,
	type DualStreamWarningEvent,
	type NormalizedEdentulousGap,
	type NormalizedP1Finding,
	type ParsedDualStreamOutput,
	type StreamDiscrepancy,
	type StreamDiscrepancyKind,
	type StreamDiscrepancyReport,
	type StreamJaw,
	type StreamXSide,
	type ToothCountByHalf,
};

const logger = createApiLogger("cbctDualStreamOrchestrator");
const MAX_JUDGE_ZONES = 12;

function createScopedAbort(parentSignal: AbortSignal | undefined, timeoutMs: number | undefined): { signal: AbortSignal; cleanup: () => void } {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const onParentAbort = () => controller.abort(parentSignal?.reason ?? new Error("ABORTED_BY_CALLER"));
	if (parentSignal) {
		if (parentSignal.aborted) controller.abort(parentSignal.reason ?? new Error("ABORTED_BY_CALLER"));
		else parentSignal.addEventListener("abort", onParentAbort, { once: true });
	}
	if (timeoutMs !== undefined && timeoutMs > 0) {
		timer = setTimeout(() => controller.abort(new Error(`STREAM_TIMEOUT_${timeoutMs}MS`)), timeoutMs);
		timer.unref?.();
	}
	return {
		signal: controller.signal,
		cleanup: () => {
			if (timer !== undefined) clearTimeout(timer);
			if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
		},
	};
}

function emitWarning(
	warnings: DualStreamWarningEvent[],
	onLogWarning: ((entry: DualStreamWarningEvent) => void) | undefined,
	entry: DualStreamWarningEvent,
	err?: unknown,
): void {
	warnings.push(entry);
	logger.warn({ event: entry.event, streamRole: entry.streamRole, errorName: entry.errorName, err }, entry.message);
	onLogWarning?.(entry);
}

function tryParseJsonObject(rawText: string): { ok: true; obj: Record<string, unknown> } | { ok: false; err: unknown } {
	try {
		const extracted = extractJson(rawText);
		return isPlainRecord(extracted) ? { ok: true, obj: extracted } : { ok: false, err: new Error("JSON_NOT_OBJECT") };
	} catch (err: unknown) {
		logger.warn(
			{
				event: "json_parse_failed",
				errorName: err instanceof Error ? err.name : "ParseError",
				rawLength: rawText.length,
				err: safeLogError(err),
			},
			"Не удалось разобрать JSON из ответа модели анализа снимков.",
		);
		return { ok: false, err };
	}
}

function recordTelemetry(list: DualStreamCallTelemetry[], role: DualStreamCallTelemetry["role"], res: DualStreamCallResult): void {
	list.push({ role, provider: res.provider, model: res.model, promptTokens: res.promptTokens, completionTokens: res.completionTokens, isLocal: res.isLocal });
}

function emptyFallbackResult(params: {
	readonly passAFrames: readonly OpgMultimodalFrameV1[];
	readonly crossSectionFrames: readonly OpgMultimodalFrameV1[];
	readonly passCsResult: PassCsResult | null;
	readonly agreementLevel: DualStreamAgreementLevel;
	readonly degradedReasonRu: string;
	readonly degradedStreams: readonly string[];
	readonly warnings: readonly DualStreamWarningEvent[];
	readonly callTelemetry: readonly DualStreamCallTelemetry[];
}): DualStreamConsensusResult {
	const summary = dualStreamConsensusSummarySchema.parse({
		agreementLevel: params.agreementLevel,
		judgeInvoked: false,
		judgeCalls: 0,
		passAFrameCount: params.passAFrames.length,
		crossSectionFrameCount: params.crossSectionFrames.length,
		detectedFovScope: "uncertain",
		discrepancyCount: 0,
		majorConflictCount: 0,
		minorReviewCount: 0,
		degradedStreams: [...params.degradedStreams],
		passCsExecuted: params.passCsResult !== null,
		passCsNeedsReview: Boolean(params.passCsResult?.needsDoctorReview),
		requiresDoctor3dMeasurement: true,
	});
	return {
		agreementLevel: params.agreementLevel,
		judgeInvoked: false,
		judgeCalls: 0,
		passAFrames: params.passAFrames,
		crossSectionFrames: params.crossSectionFrames,
		detectedFovScope: "uncertain",
		toothCountByHalf: null,
		edentulousGaps: [],
		p1Findings: [],
		detectedTeeth: [],
		edentulousZonesRu: [],
		edentulousZonesStructured: [],
		clinicalSummaryRu: params.passCsResult?.summaryRu ?? params.degradedReasonRu,
		sanityFlags: [],
		sanityNotesRu: params.passCsResult ? [...params.passCsResult.warningsRu] : [],
		needsDoctorReview: true,
		hasSevereSanityFlag: false,
		invalidCoordScale: false,
		coordRefFrameByViewId: {},
		coordRefFramesByTooth: [],
		coordRefFrameWarningsRu: [],
		hasCoordRefFrameMismatch: false,
		rawPass2Modules: undefined,
		discrepancies: [],
		passCsResult: params.passCsResult,
		degradedReasonRu: params.degradedReasonRu,
		degradedStreams: params.degradedStreams,
		warnings: params.warnings,
		callTelemetry: params.callTelemetry,
		summary,
		requiresDoctor3dMeasurement: true,
		isAdvisoryOnly: true,
	};
}

function handlePassCsSettled(
	settled: PromiseSettledResult<DualStreamCallResult | null>,
	callTelemetry: DualStreamCallTelemetry[],
	degradedStreams: string[],
	warnings: DualStreamWarningEvent[],
	onLogWarning: ((entry: DualStreamWarningEvent) => void) | undefined,
): PassCsResult | null {
	if (settled.status === "rejected") {
		degradedStreams.push("pass_cs");
		emitWarning(warnings, onLogWarning, {
			event: "pass_cs_failed",
			streamRole: "pass_cs",
			message: "Сбой параллельного разбора поперечных срезов.",
			errorName: settled.reason instanceof Error ? settled.reason.name : "StreamError",
		}, settled.reason);
		return null;
	}
	if (settled.value === null) return null;
	recordTelemetry(callTelemetry, "pass_cs", settled.value);
	const parsedCsJson = tryParseJsonObject(settled.value.rawJsonText);
	if (!parsedCsJson.ok) {
		degradedStreams.push("pass_cs");
		emitWarning(warnings, onLogWarning, {
			event: "pass_cs_parse_failed",
			streamRole: "pass_cs",
			message: "Ответ разбора поперечных срезов не распознан.",
			errorName: parsedCsJson.err instanceof Error ? parsedCsJson.err.name : "ParseError",
		}, parsedCsJson.err);
		return null;
	}
	return passCsResultSchema.parse(sanitizePassCsResult(parsedCsJson.obj));
}

function handlePassAStreamSettled(
	role: DualStreamRole,
	settled: PromiseSettledResult<DualStreamCallResult>,
	passARequest: OpgMultimodalBatchRequestV1,
	callTelemetry: DualStreamCallTelemetry[],
	degradedStreams: string[],
	warnings: DualStreamWarningEvent[],
	onLogWarning: ((entry: DualStreamWarningEvent) => void) | undefined,
): ParsedDualStreamOutput | null {
	if (settled.status === "rejected") {
		degradedStreams.push(role);
		emitWarning(warnings, onLogWarning, {
			event: "stream_failed",
			streamRole: role,
			message: role === "primary" ? "Первый поток разбора панорамной серии завершился с ошибкой." : "Второй проверочный поток завершился с ошибкой.",
			errorName: settled.reason instanceof Error ? settled.reason.name : "StreamError",
		}, settled.reason);
		return null;
	}
	recordTelemetry(callTelemetry, role, settled.value);
	const jsonRes = tryParseJsonObject(settled.value.rawJsonText);
	if (!jsonRes.ok) {
		degradedStreams.push(role);
		emitWarning(warnings, onLogWarning, {
			event: "stream_parse_failed",
			streamRole: role,
			message: `Ответ потока ${role} не удалось разобрать как JSON.`,
			errorName: jsonRes.err instanceof Error ? jsonRes.err.name : "ParseError",
		}, jsonRes.err);
		return null;
	}
	const parsed = parseDualStreamPassOutput(jsonRes.obj, passARequest);
	if (!parsed) {
		degradedStreams.push(role);
		emitWarning(warnings, onLogWarning, {
			event: "stream_parse_failed",
			streamRole: role,
			message: `Ответ потока ${role} не прошёл проверку структуры.`,
			errorName: "EnvelopeValidationError",
		});
		return null;
	}
	if (parsed.fovScopeWasNormalized) {
		emitWarning(warnings, onLogWarning, {
			event: "fov_scope_normalized",
			streamRole: role,
			message: `Поле области охвата в потоке ${role} приведено к безопасному enum.`,
		});
	}
	return parsed;
}

/**
 * Executes role-separated Pass A Dual-Stream (`primary` + `cross_check`) and
 * optional dedicated `Pass CS` in parallel via `Promise.allSettled`, invoking
 * a narrow `Judge` at most once strictly when streams disagree.
 */
export async function runDualStreamCbctConsensus(
	input: DualStreamConsensusInput,
	deps: DualStreamConsensusDeps,
): Promise<DualStreamConsensusResult> {
	const { passAFrames, crossSectionFrames } = splitFramesByPassRole(input.request.frames);
	const warnings: DualStreamWarningEvent[] = [];
	const callTelemetry: DualStreamCallTelemetry[] = [];
	const degradedStreams: string[] = [];
	const scoped = createScopedAbort(deps.signal, deps.streamTimeoutMs);

	try {
		const passCsPrompt =
			crossSectionFrames.length > 0 && deps.invokePassCsFn
				? buildPassCsPrompt({ frames: crossSectionFrames, crossSectionStations: input.request.crossSectionStations, jawTopologyHint: input.request.jawTopologyHint })
				: null;
		const passCsPromise: Promise<DualStreamCallResult | null> =
			passCsPrompt !== null && deps.invokePassCsFn
				? deps.invokePassCsFn({ prompt: passCsPrompt, frames: crossSectionFrames, signal: scoped.signal })
				: Promise.resolve(null);

		if (passAFrames.length === 0) {
			const [csOnlySettled] = await Promise.allSettled([passCsPromise]);
			const passCsResult = csOnlySettled ? handlePassCsSettled(csOnlySettled, callTelemetry, degradedStreams, warnings, deps.onLogWarning) : null;
			return emptyFallbackResult({
				passAFrames,
				crossSectionFrames,
				passCsResult,
				agreementLevel: passCsResult ? "single_stream_degraded" : "both_streams_failed",
				degradedReasonRu: "Переданы только поперечные срезы без обзорных кадров — выполнен только разбор поперечных срезов с обязательной проверкой врачом.",
				degradedStreams: ["pass_a_missing", ...degradedStreams],
				warnings,
				callTelemetry,
			});
		}

		// Strip crossSectionStations so CS metadata never leaks into Pass A prompt.
		const passARequest: OpgMultimodalBatchRequestV1 = { ...input.request, frames: passAFrames, crossSectionStations: undefined };
		const passAPrompt = buildDeidentifiedOpgPrompt(passARequest);
		const [primarySettled, crossSettled, passCsSettled] = await Promise.allSettled([
			deps.invokePassFn({ streamRole: "primary", prompt: passAPrompt, frames: passAFrames, signal: scoped.signal }),
			deps.invokePassFn({ streamRole: "cross_check", prompt: passAPrompt, frames: passAFrames, signal: scoped.signal }),
			passCsPromise,
		]);

		const passCsResult = handlePassCsSettled(passCsSettled, callTelemetry, degradedStreams, warnings, deps.onLogWarning);
		const primary = handlePassAStreamSettled("primary", primarySettled, passARequest, callTelemetry, degradedStreams, warnings, deps.onLogWarning);
		const crossCheck = handlePassAStreamSettled("cross_check", crossSettled, passARequest, callTelemetry, degradedStreams, warnings, deps.onLogWarning);

		if (!primary && !crossCheck) {
			return emptyFallbackResult({
				passAFrames, crossSectionFrames, passCsResult, agreementLevel: "both_streams_failed",
				degradedReasonRu: "Оба параллельных потока разбора завершились с ошибкой — показан безопасный режим ручной оценки.",
				degradedStreams, warnings, callTelemetry,
			});
		}

		if (!primary || !crossCheck) {
			const survivor = primary ?? crossCheck;
			if (!survivor) {
				return emptyFallbackResult({ passAFrames, crossSectionFrames, passCsResult, agreementLevel: "both_streams_failed", degradedReasonRu: "Не удалось получить результат ни от одного потока разбора.", degradedStreams, warnings, callTelemetry });
			}
			const summary = dualStreamConsensusSummarySchema.parse({
				agreementLevel: "single_stream_degraded", judgeInvoked: false, judgeCalls: 0,
				passAFrameCount: passAFrames.length, crossSectionFrameCount: crossSectionFrames.length,
				detectedFovScope: survivor.detectedFovScope, discrepancyCount: 0, majorConflictCount: 0, minorReviewCount: 0,
				degradedStreams, passCsExecuted: passCsResult !== null, passCsNeedsReview: Boolean(passCsResult?.needsDoctorReview),
				requiresDoctor3dMeasurement: true,
			});
			return {
				agreementLevel: "single_stream_degraded", judgeInvoked: false, judgeCalls: 0, passAFrames, crossSectionFrames,
				detectedFovScope: survivor.detectedFovScope, toothCountByHalf: survivor.toothCountByHalf,
				edentulousGaps: survivor.edentulousGaps, p1Findings: survivor.p1Findings, detectedTeeth: survivor.teeth,
				edentulousZonesRu: survivor.edentulousZonesRu, edentulousZonesStructured: survivor.edentulousZonesStructured,
				clinicalSummaryRu: survivor.clinicalSummaryRu, sanityFlags: survivor.sanityFlags,
				sanityNotesRu: [...survivor.sanityNotesRu, ...(passCsResult ? passCsResult.warningsRu : [])],
				needsDoctorReview: true, hasSevereSanityFlag: survivor.hasSevereSanityFlag, invalidCoordScale: survivor.invalidCoordScale,
				coordRefFrameByViewId: survivor.coordRefFrameByViewId, coordRefFramesByTooth: survivor.coordRefFramesByTooth,
				coordRefFrameWarningsRu: survivor.coordRefFrameWarningsRu, hasCoordRefFrameMismatch: survivor.hasCoordRefFrameMismatch,
				rawPass2Modules: survivor.rawPass2Modules, discrepancies: [], passCsResult,
				degradedReasonRu: "Один из параллельных потоков не ответил — результат основан на одном потоке и требует проверки врачом.",
				degradedStreams, warnings, callTelemetry, summary, requiresDoctor3dMeasurement: true, isAdvisoryOnly: true,
			};
		}

		const report = computeStreamDiscrepancies(primary, crossCheck);
		const combinedFlags = Array.from(new Set([...primary.sanityFlags, ...crossCheck.sanityFlags]));
		const combinedNotes = [
			...primary.sanityNotesRu,
			...crossCheck.sanityNotesRu.filter((n) => !primary.sanityNotesRu.includes(n)),
			...(passCsResult ? passCsResult.warningsRu : []),
			...report.discrepancies.map((d) => d.descriptionRu),
		];
		const needsJudge = report.hasMajorConflict || primary.hasSevereSanityFlag || crossCheck.hasSevereSanityFlag;

		let agreementLevel: DualStreamAgreementLevel;
		let judgeInvoked = false;
		let judgeCalls = 0;
		let finalFovScope: DetectedFovScope = primary.detectedFovScope;
		let finalGaps: readonly NormalizedEdentulousGap[] = primary.edentulousGaps;
		let finalP1Findings: readonly NormalizedP1Finding[] = primary.p1Findings;
		let finalSummaryRu = primary.clinicalSummaryRu;
		let finalNeedsReview = primary.needsDoctorReview || crossCheck.needsDoctorReview || Boolean(passCsResult?.needsDoctorReview) || report.hasAnyDiscrepancy || degradedStreams.length > 0;
		let degradedReasonRu: string | null = null;

		if (!needsJudge) {
			agreementLevel = report.minorReviews.length > 0 || finalNeedsReview ? "consensus_with_review" : "unanimous";
		} else if (!deps.invokeJudgeFn) {
			agreementLevel = "unresolved_conflict";
			finalNeedsReview = true;
			degradedReasonRu = "Обнаружены расхождения между потоками, но арбитраж не настроен — требуется проверка врачом.";
		} else {
			judgeInvoked = true;
			judgeCalls = 1;
			const judgeDiscrepancies: readonly StreamDiscrepancy[] =
				report.majorConflicts.length > 0
					? report.majorConflicts
					: report.discrepancies.length > 0
						? report.discrepancies
						: [{ kind: "fov_scope_mismatch", severity: "major_conflict", zoneKey: "sanity_guard_conflict", requiresJudge: true, primaryValue: primary.sanityFlags.join(",") || "clean", crossCheckValue: crossCheck.sanityFlags.join(",") || "clean", descriptionRu: "Сработали проверки согласованности координат или сторон." }];
			const disputedZones = Array.from(new Set(judgeDiscrepancies.map((d) => d.zoneKey))).slice(0, MAX_JUDGE_ZONES);
			try {
				const judgeRes = await deps.invokeJudgeFn({ prompt: buildDiscrepancyJudgePrompt({ discrepancies: judgeDiscrepancies, primary, crossCheck, passAFrames }), discrepancies: judgeDiscrepancies, disputedZones, signal: scoped.signal });
				recordTelemetry(callTelemetry, "judge", judgeRes);
				const judgeJson = tryParseJsonObject(judgeRes.rawJsonText);
				if (!judgeJson.ok) {
					emitWarning(warnings, deps.onLogWarning, { event: "judge_parse_failed", streamRole: "judge", message: "Ответ арбитра расхождений не удалось разобрать как JSON.", errorName: judgeJson.err instanceof Error ? judgeJson.err.name : "ParseError" }, judgeJson.err);
					agreementLevel = "unresolved_conflict";
					finalNeedsReview = true;
					degradedReasonRu = "Не удалось разобрать ответ арбитра расхождений — требуется проверка врачом.";
				} else {
					if (judgeJson.obj.resolvedFovScope !== undefined) {
						const normResolved = normalizeDetectedFovScope(judgeJson.obj.resolvedFovScope);
						finalFovScope = normResolved.value;
						if (normResolved.warningRu) combinedNotes.push(normResolved.warningRu);
					}
					if (Array.isArray(judgeJson.obj.resolvedEdentulousGaps)) finalGaps = normalizeGapEntries({ edentulousGaps: judgeJson.obj.resolvedEdentulousGaps }, combinedNotes, "none").gaps;
					if (Array.isArray(judgeJson.obj.resolvedP1Findings)) finalP1Findings = normalizeP1Findings({ p1Findings: judgeJson.obj.resolvedP1Findings }, combinedNotes, "none");
					if (typeof judgeJson.obj.resolutionSummaryRu === "string" && judgeJson.obj.resolutionSummaryRu.trim()) {
						const scrubbed = scrubForbiddenMeasurementsFromText(judgeJson.obj.resolutionSummaryRu);
						finalSummaryRu = sanitizeVisionClinicalText(scrubbed.text) || finalSummaryRu;
						if (scrubbed.strippedCount > 0) combinedNotes.push(`Из заключения арбитра удалены числовые замеры (${scrubbed.strippedCount}).`);
					}
					finalNeedsReview = judgeJson.obj.needsDoctorReview === undefined ? true : Boolean(judgeJson.obj.needsDoctorReview) || finalNeedsReview;
					agreementLevel = "judge_resolved";
				}
			} catch (err: unknown) {
				emitWarning(warnings, deps.onLogWarning, { event: "judge_failed", streamRole: "judge", message: "Сбой вызова арбитра расхождений.", errorName: err instanceof Error ? err.name : "JudgeError" }, err);
				agreementLevel = "unresolved_conflict";
				finalNeedsReview = true;
				degradedReasonRu = "Сбой арбитра расхождений — оставлены оба варианта для проверки врачом.";
			}
		}

		const summary = dualStreamConsensusSummarySchema.parse({
			agreementLevel, judgeInvoked, judgeCalls, passAFrameCount: passAFrames.length, crossSectionFrameCount: crossSectionFrames.length,
			detectedFovScope: finalFovScope, discrepancyCount: report.discrepancies.length, majorConflictCount: report.majorConflicts.length,
			minorReviewCount: report.minorReviews.length, degradedStreams, passCsExecuted: passCsResult !== null,
			passCsNeedsReview: Boolean(passCsResult?.needsDoctorReview), requiresDoctor3dMeasurement: true,
		});
		return {
			agreementLevel, judgeInvoked, judgeCalls, passAFrames, crossSectionFrames, detectedFovScope: finalFovScope,
			toothCountByHalf: primary.toothCountByHalf ?? crossCheck.toothCountByHalf, edentulousGaps: finalGaps, p1Findings: finalP1Findings,
			detectedTeeth: primary.teeth, edentulousZonesRu: primary.edentulousZonesRu, edentulousZonesStructured: primary.edentulousZonesStructured,
			clinicalSummaryRu: finalSummaryRu, sanityFlags: combinedFlags, sanityNotesRu: combinedNotes, needsDoctorReview: finalNeedsReview,
			hasSevereSanityFlag: primary.hasSevereSanityFlag || crossCheck.hasSevereSanityFlag,
			invalidCoordScale: primary.invalidCoordScale || crossCheck.invalidCoordScale,
			coordRefFrameByViewId: { ...crossCheck.coordRefFrameByViewId, ...primary.coordRefFrameByViewId },
			coordRefFramesByTooth: primary.coordRefFramesByTooth,
			coordRefFrameWarningsRu: [...primary.coordRefFrameWarningsRu, ...crossCheck.coordRefFrameWarningsRu.filter((w) => !primary.coordRefFrameWarningsRu.includes(w))],
			hasCoordRefFrameMismatch: primary.hasCoordRefFrameMismatch || crossCheck.hasCoordRefFrameMismatch,
			rawPass2Modules: primary.rawPass2Modules ?? crossCheck.rawPass2Modules,
			discrepancies: report.discrepancies, passCsResult, degradedReasonRu, degradedStreams, warnings, callTelemetry, summary,
			requiresDoctor3dMeasurement: true, isAdvisoryOnly: true,
		};
	} finally {
		scoped.cleanup();
	}
}
