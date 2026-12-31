import type { SpeechTranscriptUtterance } from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { communicationEvents, patients, uisCallSpeechTranscripts } from "../../db/schema.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";

function normalizeTranscriptSentiment(raw: string | null | undefined): "neutral" | "positive" | "negative" {
	const v = (raw ?? "").trim().toLowerCase();
	if (v === "positive" || v === "negative") return v;
	return "neutral";
}

function buildTranscriptUtterances(
	rawText: string | null | undefined,
	durationSeconds: number | null | undefined,
	sentimentRaw: string | null | undefined,
): SpeechTranscriptUtterance[] | undefined {
	const cleaned = (rawText ?? "").trim();
	if (!cleaned) return undefined;
	const lines = cleaned
		.split(/\r?\n+/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (lines.length === 0) return undefined;
	const totalDur = Math.max(durationSeconds ?? 0, lines.length * 4);
	const slice = Math.max(1, Math.floor(totalDur / lines.length));
	const sentiment = normalizeTranscriptSentiment(sentimentRaw);
	return lines.map((line, idx) => {
		const operatorMatch = line.match(/^(?:оператор|администратор|клиника|operator)\s*:\s*(.+)$/i);
		const patientMatch = line.match(/^(?:пациент|клиент|абонент|patient)\s*:\s*(.+)$/i);
		const speaker: "operator" | "patient" = operatorMatch ? "operator" : "patient";
		const text = (operatorMatch?.[1] || patientMatch?.[1] || line).trim();
		const startTimeSeconds = idx * slice;
		const endTimeSeconds = idx === lines.length - 1 ? totalDur : (idx + 1) * slice;
		return {
			speaker,
			startTimeSeconds,
			endTimeSeconds,
			text,
			confidence: 1,
			sentiment,
		};
	});
}

export async function telephonyCallsListHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId: string; tx?: TenantDb },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const verified = await requireVerifiedPrincipal(
			request,
			reply,
			{ anyOf: ["communications.read", "clinical.read"] },
			{ requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		);
		if (!verified) return;
		orgId = verified.organizationId;
	}

	const paramsObj = request.params && typeof request.params === "object" ? request.params : null;
	const rawOrgId = paramsObj && "organizationId" in paramsObj && typeof paramsObj.organizationId === "string"
		? paramsObj.organizationId
		: undefined;
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Несовпадение идентификатора организации",
		});
	}

	const queryObj = request.query && typeof request.query === "object" ? request.query : null;
	const rawLimit = Number(queryObj && "limit" in queryObj ? queryObj.limit : undefined);
	const limit =
		Number.isFinite(rawLimit) && rawLimit > 0
			? Math.min(Math.max(1, Math.floor(rawLimit)), 100)
			: 50;

	const rawCursor = queryObj && "cursor" in queryObj && typeof queryObj.cursor === "string" ? queryObj.cursor : undefined;
	const cursor = decodeTimestampIdCursor(rawCursor);
	const cursorCond = buildDescTimestampIdKeysetCondition(
		communicationEvents.createdAt,
		communicationEvents.id,
		cursor,
	);

	const runInReadTx = <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> =>
		ctx?.tx ? fn(ctx.tx) : withTenantReadCtx(orgId, fn);
	const calls = await runInReadTx(async (tx) => {
		const conditions = [
			eq(communicationEvents.organizationId, orgId),
			eq(communicationEvents.channel, "phone"),
		];
		if (cursorCond) conditions.push(cursorCond);
		const rows = await tx
			.select({
				id: communicationEvents.id,
				providerCallId: communicationEvents.providerCallId,
				patientId: communicationEvents.patientId,
				channel: communicationEvents.channel,
				direction: communicationEvents.direction,
				status: communicationEvents.status,
				message: communicationEvents.message,
				recordingUrl: communicationEvents.recordingUrl,
				durationSeconds: communicationEvents.durationSeconds,
				callerPhone: communicationEvents.callerPhone,
				createdAt: communicationEvents.createdAt,
				patientName: patients.fullName,
				patientPhone: patients.phone,
			})
			.from(communicationEvents)
			.leftJoin(patients, eq(patients.id, communicationEvents.patientId))
			.where(and(...conditions))
			.orderBy(desc(communicationEvents.createdAt), desc(communicationEvents.id))
			.limit(limit);

		const callKeys = Array.from(
			new Set(
				rows.flatMap((r) => [r.id, r.providerCallId].filter((v): v is string => Boolean(v && v.trim()))),
			),
		);

		const transcriptMap = new Map<string, typeof uisCallSpeechTranscripts.$inferSelect>();
		if (callKeys.length > 0) {
			const transcriptRows = await tx
				.select()
				.from(uisCallSpeechTranscripts)
				.where(
					and(
						eq(uisCallSpeechTranscripts.organizationId, orgId),
						inArray(uisCallSpeechTranscripts.callId, callKeys),
					),
				)
				.orderBy(desc(uisCallSpeechTranscripts.createdAt));

			for (const tr of transcriptRows) {
				if (!transcriptMap.has(tr.callId)) {
					transcriptMap.set(tr.callId, tr);
				}
			}
		}

		return rows.map((row) => {
			const tr =
				(row.providerCallId ? transcriptMap.get(row.providerCallId) : undefined) ??
				transcriptMap.get(row.id);
			const utterances = buildTranscriptUtterances(
				tr?.transcript,
				row.durationSeconds ?? tr?.durationSeconds,
				tr?.sentiment,
			);
			return {
				...row,
				transcriptText: tr?.transcript ?? null,
				aiSummary: tr?.aiSummary ?? null,
				sentiment: tr?.sentiment ?? null,
				...(utterances ? { transcript: utterances } : {}),
			};
		});
	});

	return reply.send({
		success: true,
		data: {
			calls,
		},
		calls,
	});
}
