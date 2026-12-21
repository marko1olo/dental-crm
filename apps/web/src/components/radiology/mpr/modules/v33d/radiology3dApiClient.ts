import {
	generateUuidV7,
	type CbctEndoCriticRequestInput,
	type CbctImplantCriticRequest,
	type CbctMultiImplantCriticRequestInput,
	type CbctMultiImplantPlanUpsertInput,
	type CbctSinusGbrAssessRequestInput,
	type CbctSinusGbrCriticRequestInput,
	type CbctStlRegistrationUpsertInput,
	type SurgicalGuideSendToLabInput,
} from "@dental/shared";
import { getDenteAuthHeaders } from "../../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../../services/logging/clientLogger";

const REQUEST_TIMEOUT_MS = 25_000;

function isJsonRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function unwrapEnvelope(raw: unknown): unknown {
	if (isJsonRecord(raw) && "data" in raw) {
		return raw["data"];
	}
	return raw;
}

function extractServerErrorMessage(raw: unknown, fallback: string): string {
	if (isJsonRecord(raw)) {
		const msg = raw["message"];
		if (typeof msg === "string" && msg.trim().length > 0) {
			return msg;
		}
		const err = raw["error"];
		if (typeof err === "string" && err.trim().length > 0) {
			return err;
		}
	}
	return fallback;
}

async function requestJson<T>(
	url: string,
	init: {
		readonly method: "GET" | "POST" | "PUT";
		readonly body?: unknown;
		readonly withIdempotency?: boolean | undefined;
	},
	parsePayload: (raw: unknown) => T,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	try {
		const headers = getDenteAuthHeaders({
			...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
			...(init.withIdempotency ? { "Idempotency-Key": generateUuidV7() } : {}),
		});
		const response = await fetch(url, {
			method: init.method,
			headers,
			signal: controller.signal,
			...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
		});
		const rawText = await response.text();
		let parsedBody: unknown = null;
		if (rawText.trim().length > 0) {
			try {
				parsedBody = JSON.parse(rawText);
			} catch (parseErr: unknown) {
				clientLogger.warn(
					"[radiology3dApiClient] Non-JSON server response",
					parseErr,
					{ status: response.status, url },
				);
			}
		}
		if (!response.ok) {
			throw new Error(
				extractServerErrorMessage(
					parsedBody,
					`Ошибка обмена с сервером (код ${response.status}).`,
				),
			);
		}
		return parsePayload(unwrapEnvelope(parsedBody));
	} finally {
		clearTimeout(timer);
	}
}

export interface V33dCriticVerdictResponse {
	readonly findingId: string | null;
	readonly studyId: string;
	readonly privacyMode: string;
	readonly degradedFallback: boolean;
	readonly degradedReasonRu: string | null;
	readonly isAdvisoryOnly: true;
	readonly advisoryDisclaimer: string;
	readonly verdict: {
		readonly overallStatus: "clear" | "attention" | "caution";
		readonly summaryRu: string;
		readonly observations: readonly {
			readonly regionLabel: string;
			readonly severity: "info" | "attention" | "caution";
			readonly findingRu: string;
			readonly confidencePct: number;
		}[];
		readonly nextChecksRu: readonly string[];
	};
}

export interface DigitalPlanSummaryResponse {
	readonly studyId: string;
	readonly stlRegistrations: readonly {
		readonly id: string;
		readonly jaw: "maxilla" | "mandible";
		readonly rmsErrorMm: string;
		readonly rigidMatrix4x4: readonly number[];
	}[];
	readonly multiImplantPlan: {
		readonly id: string;
		readonly protocolType: string;
		readonly apSpreadMm: string;
		readonly passiveFitStatus: string;
	} | null;
	readonly sinusGbrAssessments: readonly {
		readonly id: string;
		readonly side: string;
		readonly estimatedGraftVolumeCm3: string;
	}[];
	readonly surgicalGuideExports: readonly {
		readonly id: string;
		readonly labOrderId: string | null;
		readonly bundleSha256: string;
		readonly minSleeveClearanceMm: string;
	}[];
}

export interface SurgicalGuideSendToLabResponse {
	readonly idempotentReplay: boolean;
	readonly labOrderId: string;
	readonly labOrderNumber?: string | undefined;
	readonly cadSha256?: string | undefined;
	readonly exportRecord: {
		readonly id: string;
		readonly minSleeveClearanceMm: string;
		readonly scrubbedPiiVerified: boolean;
	};
}

function readString(rec: Record<string, unknown>, key: string, fallback = ""): string {
	const v = rec[key];
	return typeof v === "string" ? v : fallback;
}

function readNumArray(rec: Record<string, unknown>, key: string): number[] {
	const v = rec[key];
	return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : [];
}

function parseCriticVerdict(raw: unknown): V33dCriticVerdictResponse {
	const rec = isJsonRecord(raw) ? raw : {};
	const verdictRec = isJsonRecord(rec["verdict"]) ? rec["verdict"] : {};
	const rawObs = Array.isArray(verdictRec["observations"]) ? verdictRec["observations"] : [];
	const overallRaw = verdictRec["overallStatus"];
	const overallStatus: "clear" | "attention" | "caution" =
		overallRaw === "attention" || overallRaw === "caution" ? overallRaw : "clear";
	const rawNextChecks = Array.isArray(verdictRec["nextChecksRu"]) ? verdictRec["nextChecksRu"] : [];
	return {
		findingId: typeof rec["findingId"] === "string" ? rec["findingId"] : null,
		studyId: readString(rec, "studyId"),
		privacyMode: readString(rec, "privacyMode"),
		degradedFallback: Boolean(rec["degradedFallback"]),
		degradedReasonRu: typeof rec["degradedReasonRu"] === "string" ? rec["degradedReasonRu"] : null,
		isAdvisoryOnly: true,
		advisoryDisclaimer: readString(rec, "advisoryDisclaimer"),
		verdict: {
			overallStatus,
			summaryRu: readString(verdictRec, "summaryRu"),
			observations: rawObs.filter(isJsonRecord).map((obs) => {
				const sev = obs["severity"];
				const severity: "info" | "attention" | "caution" =
					sev === "attention" || sev === "caution" ? sev : "info";
				return {
					regionLabel: readString(obs, "regionLabel"),
					severity,
					findingRu: readString(obs, "findingRu"),
					confidencePct: typeof obs["confidencePct"] === "number" ? obs["confidencePct"] : 0,
				};
			}),
			nextChecksRu: rawNextChecks.filter((x): x is string => typeof x === "string"),
		},
	};
}

function parseDigitalPlanSummary(raw: unknown): DigitalPlanSummaryResponse {
	const rec = isJsonRecord(raw) ? raw : {};
	const stls = Array.isArray(rec["stlRegistrations"]) ? rec["stlRegistrations"] : [];
	const planRaw = isJsonRecord(rec["multiImplantPlan"]) ? rec["multiImplantPlan"] : null;
	const sinuses = Array.isArray(rec["sinusGbrAssessments"]) ? rec["sinusGbrAssessments"] : [];
	const guides = Array.isArray(rec["surgicalGuideExports"]) ? rec["surgicalGuideExports"] : [];
	return {
		studyId: readString(rec, "studyId"),
		stlRegistrations: stls.filter(isJsonRecord).map((s) => ({
			id: readString(s, "id"),
			jaw: s["jaw"] === "maxilla" ? "maxilla" : "mandible",
			rmsErrorMm: readString(s, "rmsErrorMm", "0"),
			rigidMatrix4x4: readNumArray(s, "rigidMatrix4x4"),
		})),
		multiImplantPlan: planRaw
			? {
					id: readString(planRaw, "id"),
					protocolType: readString(planRaw, "protocolType"),
					apSpreadMm: readString(planRaw, "apSpreadMm", "0"),
					passiveFitStatus: readString(planRaw, "passiveFitStatus"),
			  }
			: null,
		sinusGbrAssessments: sinuses.filter(isJsonRecord).map((s) => ({
			id: readString(s, "id"),
			side: readString(s, "side"),
			estimatedGraftVolumeCm3: readString(s, "estimatedGraftVolumeCm3", "0"),
		})),
		surgicalGuideExports: guides.filter(isJsonRecord).map((g) => ({
			id: readString(g, "id"),
			labOrderId: typeof g["labOrderId"] === "string" ? g["labOrderId"] : null,
			bundleSha256: readString(g, "bundleSha256"),
			minSleeveClearanceMm: readString(g, "minSleeveClearanceMm", "0"),
		})),
	};
}

function parseSingleImplantCriticVerdict(raw: unknown): V33dCriticVerdictResponse {
	const rec = isJsonRecord(raw) ? raw : {};
	const verdictRec = isJsonRecord(rec["verdict"]) ? rec["verdict"] : {};
	const levelRaw = verdictRec["verdict"];
	const overallStatus: "clear" | "attention" | "caution" =
		levelRaw === "critical_proximity"
			? "caution"
			: levelRaw === "caution"
				? "attention"
				: "clear";
	const rawCaution = Array.isArray(verdictRec["cautionPointsRu"])
		? verdictRec["cautionPointsRu"]
		: [];
	const toothFdi = readString(verdictRec, "toothFdi");
	const confidence =
		typeof verdictRec["confidenceScore"] === "number"
			? Math.round(verdictRec["confidenceScore"] * 100)
			: 0;
	const observations = rawCaution
		.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
		.map((findingRu) => ({
			regionLabel: toothFdi ? `Зуб ${toothFdi}` : "Зона имплантации",
			severity: overallStatus === "clear" ? ("info" as const) : overallStatus,
			findingRu,
			confidencePct: confidence,
		}));
	return {
		findingId: typeof rec["findingId"] === "string" ? rec["findingId"] : null,
		studyId: readString(rec, "studyId"),
		privacyMode: readString(rec, "privacyMode"),
		degradedFallback: Boolean(rec["degradedFallback"]),
		degradedReasonRu: typeof rec["degradedReasonRu"] === "string" ? rec["degradedReasonRu"] : null,
		isAdvisoryOnly: true,
		advisoryDisclaimer: readString(verdictRec, "clinicalDisclaimerRu"),
		verdict: {
			overallStatus,
			summaryRu: readString(verdictRec, "summaryRu"),
			observations,
			nextChecksRu: rawCaution.filter((x): x is string => typeof x === "string"),
		},
	};
}

export const radiology3dApiClient = {
	getDigitalPlan(studyId: string) {
		return requestJson<DigitalPlanSummaryResponse>(
			`/api/imaging/cbct/${encodeURIComponent(studyId)}/digital-plan`,
			{ method: "GET" },
			parseDigitalPlanSummary,
		);
	},
	saveStlRegistration(payload: CbctStlRegistrationUpsertInput) {
		return requestJson<{ id: string; jaw: string; rmsErrorMm: string }>(
			"/api/imaging/cbct/stl-registration",
			{ method: "PUT", body: payload, withIdempotency: true },
			(raw) => {
				const r = isJsonRecord(raw) ? raw : {};
				return {
					id: readString(r, "id"),
					jaw: readString(r, "jaw"),
					rmsErrorMm: readString(r, "rmsErrorMm", "0"),
				};
			},
		);
	},
	saveMultiImplantPlan(studyId: string, payload: CbctMultiImplantPlanUpsertInput) {
		return requestJson<{ plan: { id: string }; biomechanics: unknown }>(
			`/api/imaging/cbct/${encodeURIComponent(studyId)}/multi-implant-plan`,
			{ method: "PUT", body: payload, withIdempotency: true },
			(raw) => {
				const r = isJsonRecord(raw) ? raw : {};
				const p = isJsonRecord(r["plan"]) ? r["plan"] : {};
				return {
					plan: { id: readString(p, "id") },
					biomechanics: r["biomechanics"],
				};
			},
		);
	},
	saveSinusGbrAssessment(payload: CbctSinusGbrAssessRequestInput) {
		return requestJson<{ id: string; estimatedGraftVolumeCm3: string }>(
			"/api/imaging/cbct/sinus-gbr-assess",
			{ method: "POST", body: payload, withIdempotency: true },
			(raw) => {
				const r = isJsonRecord(raw) ? raw : {};
				return {
					id: readString(r, "id"),
					estimatedGraftVolumeCm3: readString(r, "estimatedGraftVolumeCm3", "0"),
				};
			},
		);
	},
	runEndoCritic(payload: CbctEndoCriticRequestInput) {
		return requestJson<V33dCriticVerdictResponse>(
			"/api/imaging/cbct/endo-critic",
			{ method: "POST", body: payload, withIdempotency: true },
			parseCriticVerdict,
		);
	},
	runSinusGbrCritic(payload: CbctSinusGbrCriticRequestInput) {
		return requestJson<V33dCriticVerdictResponse>(
			"/api/imaging/cbct/sinus-gbr-critic",
			{ method: "POST", body: payload, withIdempotency: true },
			parseCriticVerdict,
		);
	},
	runSingleImplantCritic(payload: CbctImplantCriticRequest) {
		return requestJson<V33dCriticVerdictResponse>(
			"/api/imaging/cbct/implant-critic",
			{ method: "POST", body: payload, withIdempotency: true },
			parseSingleImplantCriticVerdict,
		);
	},
	runMultiImplantCritic(payload: CbctMultiImplantCriticRequestInput) {
		return requestJson<V33dCriticVerdictResponse>(
			"/api/imaging/cbct/multi-implant-critic",
			{ method: "POST", body: payload, withIdempotency: true },
			parseCriticVerdict,
		);
	},
	sendSurgicalGuideToLab(studyId: string, payload: SurgicalGuideSendToLabInput) {
		return requestJson<SurgicalGuideSendToLabResponse>(
			`/api/imaging/cbct/${encodeURIComponent(studyId)}/surgical-guide/send-to-lab`,
			{ method: "POST", body: payload, withIdempotency: true },
			(raw) => {
				const r = isJsonRecord(raw) ? raw : {};
				const exp = isJsonRecord(r["exportRecord"]) ? r["exportRecord"] : {};
				return {
					idempotentReplay: Boolean(r["idempotentReplay"]),
					labOrderId: readString(r, "labOrderId"),
					labOrderNumber: typeof r["labOrderNumber"] === "string" ? r["labOrderNumber"] : undefined,
					cadSha256: typeof r["cadSha256"] === "string" ? r["cadSha256"] : undefined,
					exportRecord: {
						id: readString(exp, "id"),
						minSleeveClearanceMm: readString(exp, "minSleeveClearanceMm", "0"),
						scrubbedPiiVerified: Boolean(exp["scrubbedPiiVerified"]),
					},
				};
			},
		);
	},
};
