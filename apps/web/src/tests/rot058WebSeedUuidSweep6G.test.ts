import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toCleanUuid } from "../components/copilot/client/copilotStreamClient";
import { processCopilotSseEvent, type SseProcessState } from "../components/copilot/studio/copilotStudioStreamHelpers";
import { isUuid } from "../components/surgery/resolveSurgeryPatient";
import { serializeAuditEventForServer } from "../services/logging/telemetry/batchTransport";
import { normalizeTelegramPublicHttpsUrlDraft } from "../utils/commonHelpers/telegramPublicUrlDraft";

const SEED_UUID = "01a00000-0000-0000-0000-000000000000";
const GARBAGE_UUID = "not-a-uuid";
const PADDED_SEED_UUID = ` ${SEED_UUID} `;

describe("ROT-058 Web Seed-UUID Sweep 6G", () => {
	it("toCleanUuid accepts v0 seed-UUID (trimmed/lowercased) and rejects garbage", () => {
		assert.equal(toCleanUuid(SEED_UUID), SEED_UUID);
		assert.equal(toCleanUuid(`  ${SEED_UUID.toUpperCase()}  `), SEED_UUID);
		assert.equal(toCleanUuid(GARBAGE_UUID), undefined);
		assert.equal(toCleanUuid("01a00000-0000-0000-0000-00000000000g"), undefined);
	});

	it("resolveSurgeryPatient.isUuid accepts v0 seed-UUID and rejects garbage/whitespace-padded strings", () => {
		assert.equal(isUuid(SEED_UUID), true);
		assert.equal(isUuid(PADDED_SEED_UUID), false);
		assert.equal(isUuid(GARBAGE_UUID), false);
		assert.equal(isUuid(null), false);
	});

	it("processCopilotSseEvent accepts v0 seed-UUID sessionId/runId/undoBatchId and rejects padded/garbage", () => {
		const seenSessions: string[] = [];
		const seenRuns: string[] = [];
		const seenUndo: string[] = [];
		const state: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		const baseParams = {
			assistantMsgId: "msg-1",
			state,
			setActiveToolName: () => {},
			setCurrentThought: () => {},
			setActiveDiff: () => {},
			addToolLog: () => {},
			onSessionResolved: (id: string) => seenSessions.push(id),
			onRunStarted: (id: string) => seenRuns.push(id),
			onUndoBatchDetected: (b: { undoBatchId: string }) => seenUndo.push(b.undoBatchId),
			setAndTrackMessages: () => {},
			defaultToolName: "tool",
		};

		processCopilotSseEvent({
			...baseParams,
			event: "status",
			data: {
				sessionId: PADDED_SEED_UUID,
				runId: GARBAGE_UUID,
				undoBatchId: PADDED_SEED_UUID,
			},
		});
		assert.deepEqual(seenSessions, []);
		assert.deepEqual(seenRuns, []);
		assert.deepEqual(seenUndo, []);

		processCopilotSseEvent({
			...baseParams,
			event: "status",
			data: {
				sessionId: SEED_UUID,
				runId: SEED_UUID,
				undoBatchId: SEED_UUID,
			},
		});
		assert.deepEqual(seenSessions, [SEED_UUID]);
		assert.deepEqual(seenRuns, [SEED_UUID]);
		assert.deepEqual(seenUndo, [SEED_UUID]);
	});

	it("normalizeTelegramPublicHttpsUrlDraft blocks v0 seed-UUID leaks in public URL paths", () => {
		assert.throws(
			() =>
				normalizeTelegramPublicHttpsUrlDraft(
					"Портал",
					`https://clinic.example/portal/${SEED_UUID}`,
				),
			/уберите идентификатор пациента/i,
		);
		assert.equal(
			normalizeTelegramPublicHttpsUrlDraft(
				"Портал",
				"https://clinic.example/portal/booking",
			),
			"https://clinic.example/portal/booking",
		);
	});

	it("serializeAuditEventForServer preserves v0 seed-UUIDs and drops garbage IDs", () => {
		const validPayload = serializeAuditEventForServer({
			id: SEED_UUID,
			organizationId: SEED_UUID,
			actorUserId: SEED_UUID,
			patientId: SEED_UUID,
			actionType: "custom_action",
			entityType: "patient",
			entityId: SEED_UUID,
			details: {},
			clientTimestamp: "2026-12-28T10:00:00.000Z",
		});
		assert.equal(validPayload.id, SEED_UUID);
		assert.equal(validPayload.organizationId, SEED_UUID);
		assert.equal(validPayload.actorUserId, SEED_UUID);
		assert.equal(validPayload.patientId, SEED_UUID);

		const badPayload = serializeAuditEventForServer({
			id: GARBAGE_UUID,
			organizationId: GARBAGE_UUID,
			actorUserId: GARBAGE_UUID,
			patientId: GARBAGE_UUID,
			actionType: "custom_action",
			entityType: "patient",
			entityId: "pat-1",
			details: {},
			clientTimestamp: "2026-12-28T10:00:00.000Z",
		});
		assert.equal("id" in badPayload, false);
		assert.equal("organizationId" in badPayload, false);
		assert.equal(badPayload.actorUserId, null);
		assert.equal(badPayload.patientId, null);
	});
});
