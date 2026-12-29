import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { describe, it } from "node:test";
import pino from "pino";
import { bindServerLogger } from "../../../observability/logger.js";
import {
	containsForbiddenCommercialBrand,
	containsForbiddenPriceLiteral,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalFrameV1,
} from "@dental/shared";
import {
	computeStreamDiscrepancies,
	normalizeDetectedFovScope,
	parseDualStreamPassOutput,
	runDualStreamCbctConsensus,
	splitFramesByPassRole,
	type DualStreamWarningEvent,
} from "../cbctDualStreamOrchestrator.js";
import { buildPassCsPrompt, sanitizePassCsResult } from "../opgPassCsPrompt.js";

const TINY_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makeFrame(
	viewId: OpgMultimodalFrameV1["viewId"],
	jawFocus: OpgMultimodalFrameV1["jawFocus"] = "both",
): OpgMultimodalFrameV1 {
	return {
		viewId,
		labelRu: viewId,
		jawFocus,
		troughThicknessMm: viewId === "V3_CROSS_SECTIONS" ? 2 : 10,
		centerZMm: jawFocus === "maxilla" ? 8 : jawFocus === "mandible" ? -8 : 0,
		offsetMm: 0,
		widthPx: 768,
		heightPx: 768,
		mmPerPx: 0.2,
		gridSpec: { xMin: 0, xMax: 1000, yMin: 0, yMax: 1000, cols: 10, rows: 10 },
		imageBase64: TINY_PNG_BASE64,
	};
}

function makeMixedRequest(overrides?: Partial<OpgMultimodalBatchRequestV1>): OpgMultimodalBatchRequestV1 {
	return {
		frames: [
			makeFrame("V1_CORE", "both"),
			makeFrame("V4_MAXILLA_OPT", "maxilla"),
			makeFrame("V3_AXIAL_ZSTACK", "maxilla"),
			makeFrame("V3_CROSS_SECTIONS", "both"),
		],
		jawTopologyHint: "full_both_jaws",
		isEdentulousHint: false,
		pixelSpacingMm: 0.2,
		crossSectionStations: [
			{ idx: 1, sMm: 12.5, toothFdiHint: "26", xMm: 22, yMm: 14, buccalX: 1, buccalY: 0 },
			{ idx: 2, sMm: 24.0, toothFdiHint: "16", xMm: -22, yMm: 14, buccalX: -1, buccalY: 0 },
		],
		...overrides,
	};
}

function makeValidPassAPayload(overrides?: Record<string, unknown>): Record<string, unknown> {
	return {
		echoBanners: { leftBanner: "PATIENT RIGHT", rightBanner: "PATIENT LEFT" },
		selfCheckNoContradictions: true,
		detectedFovScope: "full_both_jaws",
		toothCountByHalf: { q1: 7, q2: 5, q3: 7, q4: 7 },
		quadrants: {
			Q1: { declaredCount: 1, teeth: [16] },
			Q2: { declaredCount: 0, teeth: [] },
			Q3: { declaredCount: 1, teeth: [36] },
			Q4: { declaredCount: 1, teeth: [46] },
		},
		edentulousGaps: [],
		edentulousZones: [],
		p1Findings: [],
		detectedTeeth: [
			{
				fdiCode: 16,
				jaw: "maxilla",
				presenceStatus: "present",
				confidence: 0.92,
				xNorm: 240,
				yNorm: 390,
				viewId: "V1_CORE",
				panelId: "V1_CORE",
			},
			{
				fdiCode: 36,
				jaw: "mandible",
				presenceStatus: "present",
				confidence: 0.9,
				xNorm: 740,
				yNorm: 640,
				viewId: "V1_CORE",
				panelId: "V1_CORE",
			},
			{
				fdiCode: 46,
				jaw: "mandible",
				presenceStatus: "present",
				confidence: 0.91,
				xNorm: 250,
				yNorm: 640,
				viewId: "V1_CORE",
				panelId: "V1_CORE",
			},
		],
		edentulousZonesRu: [],
		clinicalSummaryRu: "Предварительная оценка зубного ряда выполнена без числовых замеров.",
		requiresDoctor3dMeasurement: true,
		...overrides,
	};
}

function makeCallResult(payload: Record<string, unknown>, model = "slot-alpha") {
	return {
		rawJsonText: JSON.stringify(payload),
		provider: "custom_cloud",
		model,
		promptTokens: 200,
		completionTokens: 80,
		isLocal: false,
	};
}

describe("cbctDualStreamOrchestrator — role-separated Dual-Stream + Judge", () => {
	it("1. splitFramesByPassRole isolates CS sheets from Pass A and prevents cross-contamination of prompts", async () => {
		const req = makeMixedRequest();
		const split = splitFramesByPassRole(req.frames);
		assert.equal(split.passAFrames.length, 3);
		assert.equal(split.crossSectionFrames.length, 1);
		assert.equal(split.crossSectionFrames[0]?.viewId, "V3_CROSS_SECTIONS");
		assert.ok(split.passAFrames.every((f) => f.viewId !== "V3_CROSS_SECTIONS"));

		let passAFramesSeen: readonly OpgMultimodalFrameV1[] = [];
		let passAPromptSeen = "";
		let passCsFramesSeen: readonly OpgMultimodalFrameV1[] = [];
		let passCsPromptSeen = "";

		const res = await runDualStreamCbctConsensus(
			{ request: req },
			{
				invokePassFn: async (input) => {
					if (input.streamRole === "primary") {
						passAFramesSeen = input.frames;
						passAPromptSeen = input.prompt;
					}
					return makeCallResult(makeValidPassAPayload(), `stream-${input.streamRole}`);
				},
				invokePassCsFn: async (input) => {
					passCsFramesSeen = input.frames;
					passCsPromptSeen = input.prompt;
					return makeCallResult(
						{
							echoCsHeaders: ["CS1", "CS2", "CS3", "CS4"],
							sites: [
								{
									csLabel: "CS1",
									ridgeContour: "adequate_visual",
									sinusFloorProximity: "close",
									mandibularCanalProximity: "clear",
									residualRootPresent: false,
									artifactRisk: "low",
									notesRu: "Умеренное приближение дна пазухи без числовых оценок.",
								},
							],
							summaryRu: "Поперечные срезы просмотрены.",
							requiresDoctor3dMeasurement: true,
						},
						"slot-cs",
					);
				},
			},
		);

		assert.equal(passAFramesSeen.length, 3);
		assert.ok(passAFramesSeen.every((f) => f.viewId !== "V3_CROSS_SECTIONS"));
		assert.equal(passAPromptSeen.includes("V3_CROSS_SECTIONS"), false);
		assert.equal(passAPromptSeen.includes("Cross-section stations:"), false);
		assert.equal(passCsFramesSeen.length, 1);
		assert.equal(passCsFramesSeen[0]?.viewId, "V3_CROSS_SECTIONS");
		assert.ok(passCsPromptSeen.includes("CS#01"));
		assert.ok(res.passCsResult);
		assert.equal(res.passCsResult.csHeaderMismatchDetected, false);
		assert.equal(res.passCsResult.requiresDoctor3dMeasurement, true);

		for (const p of [passAPromptSeen, passCsPromptSeen, buildPassCsPrompt({ frames: split.crossSectionFrames })]) {
			assert.equal(/\b(?:gemini|deepseek|gpt|claude|qwen|llama|whisper)\b/i.test(p), false);
			assert.equal(containsForbiddenCommercialBrand(p), false);
			assert.equal(containsForbiddenPriceLiteral(p), false);
		}
	});

	it("2. Unanimous dual streams produce judgeCalls === 0; +-1 count delta sets consensus_with_review without Judge; >=2 calls Judge", async () => {
		let judgeCalls = 0;
		const req = makeMixedRequest({
			frames: [
				makeFrame("V1_CORE", "both"),
				makeFrame("V4_MAXILLA_OPT", "maxilla"),
				makeFrame("V5_MANDIBLE_OPT", "mandible"),
				makeFrame("V3_AXIAL_ZSTACK", "maxilla"),
			],
		});

		const unanimous = await runDualStreamCbctConsensus(
			{ request: req },
			{
				invokePassFn: async () =>
					makeCallResult(
						makeValidPassAPayload({
							edentulousGaps: [{ zoneFdiRange: "26-27", jaw: "maxilla", xSide: "left", xStartNorm: 680, xEndNorm: 820 }],
							p1Findings: [{ kind: "caries", fdiCode: 16, jaw: "maxilla", xSide: "right", xNorm: 240 }],
						}),
					),
				invokeJudgeFn: async () => {
					judgeCalls += 1;
					throw new Error("JUDGE_MUST_NOT_RUN");
				},
			},
		);

		assert.equal(unanimous.agreementLevel, "unanimous");
		assert.equal(unanimous.judgeInvoked, false);
		assert.equal(unanimous.judgeCalls, 0);
		assert.equal(judgeCalls, 0);
		assert.equal(unanimous.needsDoctorReview, false);
		assert.equal(unanimous.requiresDoctor3dMeasurement, true);

		// +-1 difference in toothCountByHalf admits review flag without invoking Judge
		const deltaOne = await runDualStreamCbctConsensus(
			{ request: req },
			{
				invokePassFn: async (input) =>
					makeCallResult(
						makeValidPassAPayload({
							toothCountByHalf:
								input.streamRole === "primary"
									? { q1: 7, q2: 5, q3: 7, q4: 7 }
									: { q1: 8, q2: 5, q3: 7, q4: 7 },
						}),
					),
				invokeJudgeFn: async () => {
					judgeCalls += 1;
					throw new Error("JUDGE_MUST_NOT_RUN_ON_DELTA_1");
				},
			},
		);

		assert.equal(deltaOne.agreementLevel, "consensus_with_review");
		assert.equal(deltaOne.judgeCalls, 0);
		assert.equal(deltaOne.needsDoctorReview, true);
		assert.ok(deltaOne.discrepancies.some((d) => d.kind === "tooth_count_delta_1" && d.zoneKey === "Q1"));

		// >=2 difference escalates to Judge
		const deltaTwo = await runDualStreamCbctConsensus(
			{ request: req },
			{
				invokePassFn: async (input) =>
					makeCallResult(
						makeValidPassAPayload({
							toothCountByHalf:
								input.streamRole === "primary"
									? { q1: 8, q2: 5, q3: 7, q4: 7 }
									: { q1: 6, q2: 5, q3: 7, q4: 7 },
						}),
					),
				invokeJudgeFn: async (jInput) => {
					judgeCalls += 1;
					assert.ok(jInput.disputedZones.includes("Q1"));
					return makeCallResult({
						resolvedFovScope: "full_both_jaws",
						resolutionSummaryRu: "Уточнён счёт зубов в первом квадранте.",
						needsDoctorReview: true,
						requiresDoctor3dMeasurement: true,
					});
				},
			},
		);

		assert.equal(judgeCalls, 1);
		assert.equal(deltaTwo.agreementLevel, "judge_resolved");
		assert.equal(deltaTwo.judgeCalls, 1);
	});

	it("3. Edentulous gap discrepancy (Q2 in primary vs [] in cross_check) invokes Judge exactly once strictly for disputed zone", async () => {
		const req = makeMixedRequest();
		let judgeCalls = 0;
		let judgePromptSeen = "";
		let disputedZonesSeen: readonly string[] = [];

		const res = await runDualStreamCbctConsensus(
			{ request: req },
			{
				invokePassFn: async (input) => {
					if (input.streamRole === "primary") {
						return makeCallResult(
							makeValidPassAPayload({
								edentulousGaps: [
									{
										zoneFdiRange: "26-27",
										jaw: "maxilla",
										xSide: "left",
										xStartNorm: 680,
										xEndNorm: 830,
									},
								],
							}),
						);
					}
					return makeCallResult(makeValidPassAPayload({ edentulousGaps: [] }));
				},
				invokeJudgeFn: async (jInput) => {
					judgeCalls += 1;
					judgePromptSeen = jInput.prompt;
					disputedZonesSeen = jInput.disputedZones;
					return makeCallResult({
						resolvedFovScope: "full_both_jaws",
						resolvedEdentulousGaps: [
							{ zoneFdiRange: "26-27", jaw: "maxilla", xSide: "left", xStartNorm: 0.69, xEndNorm: 0.82 },
						],
						resolutionSummaryRu: "Подтверждено наличие дефекта в области 26–27 для ручной 3D-проверки.",
						needsDoctorReview: true,
						requiresDoctor3dMeasurement: true,
					});
				},
			},
		);

		assert.equal(judgeCalls, 1);
		assert.equal(res.judgeInvoked, true);
		assert.equal(res.judgeCalls, 1);
		assert.equal(res.agreementLevel, "judge_resolved");
		assert.equal(res.needsDoctorReview, true);
		assert.deepEqual(disputedZonesSeen, ["26-27:maxilla:left"]);
		assert.ok(judgePromptSeen.includes("26-27:maxilla:left"));
		assert.equal(judgePromptSeen.includes("tooth_count"), false);
		assert.equal(res.edentulousGaps[0]?.xStartNorm, 690);
		assert.equal(res.edentulousGaps[0]?.xEndNorm, 820);

		// Different jaw for same X coordinate must NOT silently match
		const parsedMax = parseDualStreamPassOutput(
			makeValidPassAPayload({ edentulousGaps: [{ zoneFdiRange: "26", jaw: "maxilla", xSide: "left", xStartNorm: 700, xEndNorm: 800 }] }),
			req,
		);
		const parsedMand = parseDualStreamPassOutput(
			makeValidPassAPayload({ edentulousGaps: [{ zoneFdiRange: "36", jaw: "mandible", xSide: "left", xStartNorm: 700, xEndNorm: 800 }] }),
			req,
		);
		assert.ok(parsedMax && parsedMand);
		const diffJawReport = computeStreamDiscrepancies(parsedMax, parsedMand);
		assert.equal(diffJawReport.hasMajorConflict, true);
		assert.equal(diffJawReport.majorConflicts.length, 2);

		// Judge failure logs warning and returns unresolved_conflict (never fake resolved)
		const judgeWarnings: DualStreamWarningEvent[] = [];
		const unresolved = await runDualStreamCbctConsensus(
			{ request: req },
			{
				onLogWarning: (e) => judgeWarnings.push(e),
				invokePassFn: async (input) =>
					makeCallResult(
						makeValidPassAPayload({
							detectedFovScope: input.streamRole === "primary" ? "full_both_jaws" : "hemi_jaw_right",
						}),
					),
				invokeJudgeFn: async () => {
					throw new Error("JUDGE_UPSTREAM_503");
				},
			},
		);
		assert.equal(unresolved.agreementLevel, "unresolved_conflict");
		assert.equal(unresolved.needsDoctorReview, true);
		assert.ok(judgeWarnings.some((w) => w.event === "judge_failed" && w.streamRole === "judge"));
	});

	it("4. Single-stream failure (HTTP 500 / AbortError) degrades honestly to single_stream_degraded and logs error", async () => {
		const req = makeMixedRequest();
		const logged: DualStreamWarningEvent[] = [];
		let judgeCalls = 0;

		const res500 = await runDualStreamCbctConsensus(
			{ request: req },
			{
				onLogWarning: (entry) => logged.push(entry),
				invokePassFn: async (input) => {
					if (input.streamRole === "cross_check") {
						throw new Error("UPSTREAM_HTTP_500");
					}
					return makeCallResult(makeValidPassAPayload());
				},
				invokeJudgeFn: async () => {
					judgeCalls += 1;
					throw new Error("NO_SECOND_STREAM_TO_JUDGE");
				},
			},
		);

		assert.equal(res500.agreementLevel, "single_stream_degraded");
		assert.equal(res500.needsDoctorReview, true);
		assert.equal(judgeCalls, 0);
		assert.ok(res500.degradedStreams.includes("cross_check"));
		assert.ok(res500.degradedReasonRu && res500.degradedReasonRu.length > 10);
		assert.ok(logged.some((w) => w.event === "stream_failed" && w.streamRole === "cross_check"));

		const loggedAbort: DualStreamWarningEvent[] = [];
		const resAbort = await runDualStreamCbctConsensus(
			{ request: req },
			{
				onLogWarning: (entry) => loggedAbort.push(entry),
				invokePassFn: async (input) => {
					if (input.streamRole === "primary") {
						const err = new Error("Request aborted");
						err.name = "AbortError";
						throw err;
					}
					return makeCallResult(makeValidPassAPayload());
				},
			},
		);
		assert.equal(resAbort.agreementLevel, "single_stream_degraded");
		assert.equal(resAbort.needsDoctorReview, true);
		assert.ok(loggedAbort.some((w) => w.streamRole === "primary" && w.errorName === "AbortError"));

		// CS-only request never calls invokePassFn with empty frames
		let passACalls = 0;
		const csOnlyRes = await runDualStreamCbctConsensus(
			{ request: makeMixedRequest({ frames: [makeFrame("V3_CROSS_SECTIONS", "both")] }) },
			{
				invokePassFn: async () => {
					passACalls += 1;
					throw new Error("MUST_NOT_CALL_PASS_A_WITH_ZERO_FRAMES");
				},
				invokePassCsFn: async () =>
					makeCallResult({ echoCsHeaders: ["CS1", "CS2"], sites: [], summaryRu: "Только срезы." }),
			},
		);
		assert.equal(passACalls, 0);
		assert.equal(csOnlyRes.agreementLevel, "single_stream_degraded");
		assert.equal(csOnlyRes.needsDoctorReview, true);
		assert.ok(csOnlyRes.passCsResult);
	});

	it("5. Normalizes 0..1 float coordinates & free-form detectedFovScope safely without crash and bridges real SanityGuard", async () => {
		const req = makeMixedRequest();
		const warnings: DualStreamWarningEvent[] = [];

		const normalizedAlias = normalizeDetectedFovScope("hemi_right");
		assert.equal(normalizedAlias.value, "hemi_jaw_right");
		assert.equal(normalizedAlias.wasNormalized, true);

		const normalizedFree = normalizeDetectedFovScope("full dual-arch view both jaws visible");
		assert.equal(normalizedFree.value, "uncertain");
		assert.equal(normalizedFree.wasNormalized, true);

		const res = await runDualStreamCbctConsensus(
			{ request: req },
			{
				onLogWarning: (e) => warnings.push(e),
				invokePassFn: async () =>
					makeCallResult(
						makeValidPassAPayload({
							detectedFovScope: "wide bilateral full jaws with sinuses",
							edentulousGaps: [
								{
									zoneFdiRange: "16",
									jaw: "maxilla",
									xSide: "right",
									xStartNorm: 0.2,
									xEndNorm: 0.3,
								},
							],
							detectedTeeth: [
								{
									fdiCode: 16,
									jaw: "maxilla",
									presenceStatus: "present",
									confidence: 0.88,
									xNorm: 0.24,
									yNorm: 0.39,
									bboxNorm: [0.2, 0.31, 0.28, 0.45],
									viewId: "V1_CORE",
									panelId: "V1_CORE",
								},
							],
							selfCheckNoContradictions: true,
							quadrants: { Q1: { declaredCount: 1, teeth: [16] }, Q2: { declaredCount: 0, teeth: [] }, Q3: { declaredCount: 0, teeth: [] }, Q4: { declaredCount: 0, teeth: [] } },
						}),
					),
				invokeJudgeFn: async () =>
					makeCallResult({
						resolvedFovScope: "full_both_jaws",
						resolutionSummaryRu: "Выявлено противоречие по зубу 16 — требуется очная проверка.",
						needsDoctorReview: true,
						requiresDoctor3dMeasurement: true,
					}),
			},
		);

		assert.equal(res.detectedTeeth[0]?.xNorm, 240);
		assert.equal(res.detectedTeeth[0]?.yNorm, 390);
		assert.deepEqual(res.detectedTeeth[0]?.bboxNorm, [200, 310, 280, 450]);
		assert.equal(res.edentulousGaps[0]?.xStartNorm, 200);
		assert.equal(res.edentulousGaps[0]?.xEndNorm, 300);
		assert.ok(res.sanityFlags.includes("COORD_SCALE_UNIT_FLOAT"));
		assert.ok(res.sanityFlags.includes("CONTRADICTION_NEEDS_REVIEW"));
		assert.ok(warnings.some((w) => w.event === "fov_scope_normalized"));
		assert.equal(res.needsDoctorReview, true);

		// Mixed 0..1 and 0..1000 coordinates must flag invalidCoordScale safely without crash
		const mixedParsed = parseDualStreamPassOutput(
			makeValidPassAPayload({
				detectedTeeth: [
					{ fdiCode: 16, jaw: "maxilla", presenceStatus: "present", confidence: 0.9, xNorm: 0.24, yNorm: 390, viewId: "V1_CORE", panelId: "V1_CORE" },
				],
			}),
			req,
		);
		assert.ok(mixedParsed);
		assert.equal(mixedParsed.invalidCoordScale, true);
		assert.ok(mixedParsed.sanityFlags.includes("COORD_SCALE_MIXED_INVALID"));
	});

	it("6. Pass CS strips VLM mm/degree measurements, normalizes 0..1 coords, catches non-CS header echo, and forces requiresDoctor3dMeasurement", () => {
		const sanitized = sanitizePassCsResult({
			echoCsHeaders: ["TILE RIGHT POSTERIOR (18..14)", "FULL OPG 10MM CLAHE"],
			requiresDoctor3dMeasurement: false,
			sites: [
				{
					csLabel: "CS1",
					ridgeContour: "narrow_visual",
					sinusFloorProximity: "close",
					mandibularCanalProximity: "clear",
					residualRootPresent: false,
					artifactRisk: "medium",
					estimatedBoneHeightMm: 11.4,
					estimatedBoneWidthMm: 5.8,
					proposedTiltDeg: 14,
					xNorm: 0.42,
					yNorm: 0.55,
					notesRu: "Доступная высота 11.4 мм, ширина гребня 5.8mm, наклон 14°.",
				},
			],
			summaryRu: "Ориентировочно запас кости 2.5 мм до канала. Имплантат Straumann за 45 000 ₽.",
		});

		assert.equal(sanitized.requiresDoctor3dMeasurement, true);
		assert.equal(sanitized.advisoryOnly, true);
		assert.equal(sanitized.csHeaderMismatchDetected, true);
		assert.equal(sanitized.needsDoctorReview, true);
		assert.equal(sanitized.coordScaleNormalized, true);
		assert.equal(sanitized.sites[0]?.xNorm, 420);
		assert.equal(sanitized.sites[0]?.yNorm, 550);
		assert.ok(sanitized.rejectedMeasurementKeys.includes("estimatedBoneHeightMm"));
		assert.ok(sanitized.rejectedMeasurementKeys.includes("estimatedBoneWidthMm"));
		assert.ok(sanitized.rejectedMeasurementKeys.includes("proposedTiltDeg"));
		assert.ok(sanitized.rejectedMeasurementCount >= 7);

		const serialized = JSON.stringify(sanitized);
		assert.equal(/11\.4\s*мм|5\.8\s*mm|14°|2\.5\s*мм/i.test(serialized), false);
		assert.equal(containsForbiddenCommercialBrand(serialized), false);
		assert.equal(containsForbiddenPriceLiteral(serialized), false);

		const clean = sanitizePassCsResult({
			echoCsHeaders: ["CS1", "CS2", "CS3", "CS4"],
			sites: [
				{
					csLabel: "CS1",
					ridgeContour: "adequate_visual",
					sinusFloorProximity: "clear",
					mandibularCanalProximity: "clear",
					residualRootPresent: false,
					artifactRisk: "low",
					xNorm: 420,
					yNorm: 550,
					notesRu: "Кортикальные пластинки прослеживаются ровно.",
				},
			],
			summaryRu: "Поперечные срезы без выраженных артефактов; замеры выполняет врач на 3D-объёме.",
			requiresDoctor3dMeasurement: true,
		});
		assert.equal(clean.csHeaderMismatchDetected, false);
		assert.equal(clean.rejectedMeasurementCount, 0);
		assert.equal(clean.needsDoctorReview, false);
		assert.equal(clean.requiresDoctor3dMeasurement, true);
	});

	it("7. Malformed non-JSON model output logs structured json_parse_failed warning without leaking raw text", async () => {
		const logLines: string[] = [];
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
				callback();
			},
		});
		const warnings: DualStreamWarningEvent[] = [];
		const syntheticMarker = "SECRET_RAW_PATIENT_SENTINEL_9182";
		bindServerLogger(pino({ level: "debug" }, sink));
		try {
			const res = await runDualStreamCbctConsensus(
				{ request: makeMixedRequest() },
				{
					onLogWarning: (entry) => warnings.push(entry),
					invokePassFn: async (input) => {
						if (input.streamRole === "cross_check") {
							return {
								rawJsonText: `not-json-${syntheticMarker}`,
								provider: "custom_cloud",
								model: "slot-beta",
								promptTokens: 100,
								completionTokens: 20,
								isLocal: false,
							};
						}
						return makeCallResult(makeValidPassAPayload());
					},
				},
			);
			assert.equal(res.agreementLevel, "single_stream_degraded");
			assert.ok(res.degradedStreams.includes("cross_check"));
			assert.ok(warnings.some((w) => w.event === "stream_parse_failed" && w.streamRole === "cross_check"));
			assert.ok(
				logLines.some((line) => line.includes("json_parse_failed") && line.includes(`"rawLength":${`not-json-${syntheticMarker}`.length}`)),
				`Expected structured json_parse_failed warn log with rawLength, got: ${logLines.join("\n")}`,
			);
			assert.equal(
				logLines.some((line) => line.includes(syntheticMarker)),
				false,
				"Raw VLM response text must never be leaked into json_parse_failed log",
			);
		} finally {
			bindServerLogger(null);
		}
	});
});
