import {
	generateUuidV7,
	synthesize3TierPlanResponseSchema,
	threeTierSynthesizeRequestSchema,
	type Synthesize3TierPlanResponse,
	type ThreeTierSynthesizeRequest,
} from "@dental/shared";
import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";

export async function synthesizeThreeTierPlanApi(
	input: ThreeTierSynthesizeRequest,
	signal?: AbortSignal,
): Promise<Synthesize3TierPlanResponse> {
	const reqParsed = threeTierSynthesizeRequestSchema.safeParse(input);
	if (!reqParsed.success) {
		throw new HttpResponseError(
			"Проверьте текст описания и параметры пациента перед расчётом.",
			400,
		);
	}

	const url = resolveApiUrl("/api/ai/treatment-plan/synthesize-3tier");
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify(reqParsed.data),
		...(signal !== undefined ? { signal } : {}),
	});

	let rawPayload: unknown = null;
	try {
		const rawText = await response.text();
		rawPayload = rawText.trim() ? JSON.parse(rawText) : null;
	} catch {
		if (!response.ok) {
			throw new HttpResponseError(
				"Сервер вернул некорректный ответ при формировании вариантов плана.",
				response.status,
			);
		}
		throw new HttpResponseError(
			"Не удалось прочитать сформированный план лечения.",
			502,
		);
	}

	if (!response.ok) {
		const msg =
			isPlainRecord(rawPayload) && typeof rawPayload.message === "string"
				? rawPayload.message
				: "Не удалось сформировать три варианта плана лечения.";
		throw new HttpResponseError(msg, response.status);
	}

	const unwrapped = unwrapApiEnvelope(rawPayload);
	const parsed = synthesize3TierPlanResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError(
			"Полученные данные вариантов плана не прошли проверку структуры.",
			502,
		);
	}

	return parsed.data;
}
