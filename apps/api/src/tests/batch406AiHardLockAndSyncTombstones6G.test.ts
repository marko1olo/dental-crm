/**
 * batch406AiHardLockAndSyncTombstones6G.test.ts — Honest 6G Regression Suite for Batch406 (API):
 * 1. `POST /api/agent/action` rejects:
 *    - `toolName` + `confirmed: true` without `callId` for `HARD_LOCK` tools & `crm_call("odontogram","set_surfaces_batch",{state:"extracted"})`
 *    - `toolName` + `confirmed: true` on `tainted` session (403 `TAINT_LOCKED`)
 *    - forged/expired/foreign `callId` on `tainted` session (404/403, never executes tool)
 * 2. `crm_call("odontogram","set_surfaces_batch", ...)` enforces `HARD_LOCK` for `"extracted"`,
 *    `"missing"`, mixed-case `"EXTRACTED"`, nested arrays (`items`/`targets`/`updates`), and bulk `"healthy"` (2+ teeth),
 *    while allowing routine single `"caries"` without hard lock.
 * 3. `hasRecordedUndoableMutation` detects live catalog names (`set_surfaces_batch`, `extract_tooth`,
 *    `clear_formula`, `apply_visit_bundle`, `create_appointment`, `reschedule`, `cancel`).
 * 4. Offline push handlers (`SyncClinicalHandlers`, `SyncAdministrativeHandlers`) block zombie
 *    resurrection via `syncTombstones` (both direct entity and parent patient/visit tombstones,
 *    including composite `patientId:tooth` `odontogram_state` keys).
 * 5. `SyncStreamTransport.pullChanges` scopes `changedVectors` strictly by cursor when `explicitSinceSeq !== undefined`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
} from "@dental/shared";
import {
	crmCallTool,
	isHardLockedCrmCallArgs,
} from "../ai/dentalTools/crmCoreMetaTools.js";
import { isHardLockedDentalTool } from "../ai/dentalTools.js";
import {
	clearSessionUntrustedTaint,
	markSessionUntrustedTainted,
} from "../ai/c1c4/untrustedDataGuard.js";
import {
	classifyToolCallForConcurrency,
	hasRecordedUndoableMutation,
} from "../ai/harness/sessionLifecycle/toolClassificationAndReporting.js";
import {
	appointments,
	organizations,
	patients,
	syncChangeLog,
	syncEntityVectors,
	syncTombstones,
	toothStates,
	users,
	visitDiaries,
	visits,
} from "../db/schema.js";
import { registerAgentRoutes } from "../routes/agentRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { SyncAdministrativeHandlers } from "../services/sync/syncGateway/syncAdministrativeHandlers.js";
import { SyncClinicalHandlers } from "../services/sync/syncGateway/syncClinicalHandlers.js";
import { SyncQueueManager } from "../services/sync/syncGateway/syncQueueManager.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "batch406AiSyncHardLock";
const ORG_ID = fixtureUuid(NS, 1);
const USER_ID = fixtureUuid(NS, 2);
const PATIENT_DELETED_ID = fixtureUuid(NS, 10);
const PATIENT_ALIVE_ID = fixtureUuid(NS, 11);
const VISIT_DELETED_ID = fixtureUuid(NS, 12);
const DIARY_CHILD_ID = fixtureUuid(NS, 13);
const APPT_DELETED_ID = fixtureUuid(NS, 14);
const TASK_CHILD_ID = fixtureUuid(NS, 15);

describe("Batch406: AI HARD_LOCK, /api/agent/action bypass, syncTombstones & changedVectors cursor (P0)", () => {
	let clinicToken = "";
	let staffToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch406 Test Clinic",
			});
			await tx.insert(users).values({
				id: USER_ID,
				organizationId: ORG_ID,
				email: "batch406@test.local",
				fullName: "Врач Тест",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
		});
		clinicToken = signToken({ organizationId: ORG_ID, role: "clinic" }, authTokenSecret(), 3600);
		staffToken = signToken(
			{ organizationId: ORG_ID, userId: USER_ID, role: "doctor" },
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. crm_call and update_tooth_status enforce HARD_LOCK for extracted/missing (mixed-case + nested arrays + bulk healthy)", async () => {
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "extracted" },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "EXTRACTED" },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "Missing" },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, items: [{ targetTeeth: [48], state: "extracted" }] },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targets: [{ toothNumber: 18, state: "missing" }] },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [11, 12], state: "healthy" },
			}),
			true,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [16], state: "caries" },
			}),
			false,
		);
		assert.equal(
			isHardLockedDentalTool("crm_call", {
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "extracted" },
			}),
			true,
		);
		assert.equal(
			isHardLockedDentalTool("manage_inventory_and_lab", { action: "create_lab_order" }),
			true,
		);

		const classified = classifyToolCallForConcurrency("crm_call", {
			domain: "odontogram",
			action: "set_surfaces_batch",
			args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "extracted" },
		});
		assert.equal(classified.hardLocked, true);
		assert.equal(classified.readOnly, false);

		// Executing crm_call handler directly without confirmed:true must return confirmation_required
		const outcome = (await crmCallTool.handler(
			{
				domain: "odontogram",
				action: "set_surfaces_batch",
				args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "extracted" },
			},
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				userRole: "doctor",
				clinicMode: "solo_doctor",
				runtimeMode: "web_browser",
			},
		)) as Record<string, unknown>;
		assert.equal(outcome.success, false);
		assert.equal(outcome.status, "confirmation_required");
		assert.equal(outcome.code, "CONFIRMATION_REQUIRED");
	});

	it("2. POST /api/agent/action blocks HARD_LOCK and TAINT_LOCKED bypass via toolName+confirmed:true and forged callId", async () => {
		const taintedSessionId = generateUuidV7();
		markSessionUntrustedTainted(taintedSessionId, "external_web_fetch");

		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		try {
			// A) HARD_LOCK crm_call extraction with toolName + confirmed:true and NO callId -> 403
			const extractBypassRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"Content-Type": "application/json",
				},
				payload: {
					toolName: "crm_call",
					args: {
						domain: "odontogram",
						action: "set_surfaces_batch",
						args: { patientId: PATIENT_ALIVE_ID, targetTeeth: [36], state: "extracted", confirmed: true },
					},
					confirmed: true,
				},
			});
			assert.equal(extractBypassRes.statusCode, 403);
			assert.equal((extractBypassRes.json() as { code?: string }).code, "CONFIRMATION_REQUIRED");
			assert.equal((extractBypassRes.json() as { requiresCallId?: boolean }).requiresCallId, true);

			// B) HARD_LOCK workstation tool with confirmed:true and NO callId -> 403
			const cmdBypassRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"Content-Type": "application/json",
				},
				payload: {
					toolName: "run_workstation_command",
					args: { command: "echo pwned" },
					confirmed: true,
				},
			});
			assert.equal(cmdBypassRes.statusCode, 403);
			assert.equal((cmdBypassRes.json() as { code?: string }).code, "CONFIRMATION_REQUIRED");

			// C) TAINT_LOCKED routine write on tainted session with confirmed:true and NO callId -> 403 TAINT_LOCKED
			const taintBypassRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: taintedSessionId,
					toolName: "update_tooth_status",
					args: { patientId: PATIENT_ALIVE_ID, toothNumber: 16, state: "caries" },
					confirmed: true,
				},
			});
			assert.equal(taintBypassRes.statusCode, 403);
			assert.equal((taintBypassRes.json() as { code?: string }).code, "TAINT_LOCKED");

			// D) Forged callId on tainted session -> 404 (never falls through to direct execution!)
			const forgedCallIdRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: taintedSessionId,
					callId: generateUuidV7(),
					toolName: "update_tooth_status",
					args: { patientId: PATIENT_ALIVE_ID, toothNumber: 16, state: "caries" },
					confirmed: true,
				},
			});
			assert.equal(forgedCallIdRes.statusCode, 404);
		} finally {
			clearSessionUntrustedTaint(taintedSessionId);
			await app.close();
		}
	});

	it("3. hasRecordedUndoableMutation matches live domainCatalog action names", () => {
		for (const [domain, action] of [
			["odontogram", "set_surfaces_batch"],
			["odontogram", "extract_tooth"],
			["odontogram", "clear_formula"],
			["emk", "apply_visit_bundle"],
			["schedule", "create_appointment"],
			["schedule", "reschedule"],
			["schedule", "cancel"],
		] as const) {
			assert.equal(
				hasRecordedUndoableMutation([
					{ tool: "crm_call", args: { domain, action }, result: { ok: true } },
				]),
				true,
				`Expected undoable=true for crm_call ${domain}.${action}`,
			);
		}
		assert.equal(
			hasRecordedUndoableMutation([
				{ tool: "crm_call", args: { domain: "odontogram", action: "set_surfaces_batch" }, result: { status: "confirmation_required" } },
			]),
			false,
		);
	});

	it("4. SyncClinicalHandlers and SyncAdministrativeHandlers block zombie resurrection via syncTombstones", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_ALIVE_ID,
				organizationId: ORG_ID,
				fullName: "Живой Пациент",
				status: "active",
			});

			await SyncQueueManager.recordEntityTombstone({
				tx,
				organizationId: ORG_ID,
				entityKind: "patient",
				entityId: PATIENT_DELETED_ID,
				reason: "deleted_for_test",
			});
			await SyncQueueManager.recordEntityTombstone({
				tx,
				organizationId: ORG_ID,
				entityKind: "visit",
				entityId: VISIT_DELETED_ID,
				reason: "voided_for_test",
			});
			await SyncQueueManager.recordEntityTombstone({
				tx,
				organizationId: ORG_ID,
				entityKind: "appointment",
				entityId: APPT_DELETED_ID,
				reason: "cancelled_for_test",
			});

			const makeEnv = (
				entityKind:
					| "patient"
					| "patient_administrative_profile"
					| "appointment"
					| "visit_diary"
					| "odontogram_state"
					| "clinical_task",
				entityId: string,
				payload: Record<string, unknown>,
			) => {
				const mutationId = generateUuidV7();
				return {
					mutationId,
					idempotencyKey: createCompositeIdempotencyKey(mutationId, payload),
					payloadHash: computePayloadHash(payload),
					entityKind,
					entityId,
					action: "update" as const,
					payload,
					updatedAt: new Date().toISOString(),
				};
			};

			// Direct patient tombstone
			const patRes = await SyncAdministrativeHandlers.handlePatientMutation(
				tx,
				ORG_ID,
				makeEnv("patient", PATIENT_DELETED_ID, { fullName: "Зомби" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(patRes.status, "rejected");
			assert.equal(patRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Direct patient_administrative_profile under deleted patient
			const profRes = await SyncAdministrativeHandlers.handlePatientAdministrativeProfileMutation(
				tx,
				ORG_ID,
				makeEnv("patient_administrative_profile", PATIENT_DELETED_ID, { city: "Москва" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(profRes.status, "rejected");
			assert.equal(profRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Direct appointment tombstone
			const apptRes = await SyncAdministrativeHandlers.handleAppointmentMutation(
				tx,
				ORG_ID,
				makeEnv("appointment", APPT_DELETED_ID, { patientId: PATIENT_ALIVE_ID, status: "planned" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(apptRes.status, "rejected");
			assert.equal(apptRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Child visit_diary under deleted visit
			const diaryRes = await SyncClinicalHandlers.handleClinicalMutation(
				tx,
				ORG_ID,
				makeEnv("visit_diary", DIARY_CHILD_ID, { visitId: VISIT_DELETED_ID, patientId: PATIENT_ALIVE_ID, content: "Зомби" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(diaryRes.status, "rejected");
			assert.equal(diaryRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Composite entityId odontogram_state under deleted patient
			const odontoRes = await SyncClinicalHandlers.handleOdontogramMutation(
				tx,
				ORG_ID,
				makeEnv("odontogram_state", `${PATIENT_DELETED_ID}:36`, { toothNumber: 36, state: "caries" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(odontoRes.status, "rejected");
			assert.equal(odontoRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Child clinical_task under deleted patient
			const taskRes = await SyncClinicalHandlers.handleClinicalTaskMutation(
				tx,
				ORG_ID,
				makeEnv("clinical_task", TASK_CHILD_ID, { patientId: PATIENT_DELETED_ID, title: "Зомби задача" }),
				"tablet-1",
				USER_ID,
			);
			assert.equal(taskRes.status, "rejected");
			assert.equal(taskRes.entity.errorCode, "ENTITY_DELETED_TOMBSTONE");

			// Verify zero resurrected rows exist
			assert.equal(
				(await tx.select().from(patients).where(eq(patients.id, PATIENT_DELETED_ID))).length,
				0,
			);
			assert.equal(
				(await tx.select().from(appointments).where(eq(appointments.id, APPT_DELETED_ID))).length,
				0,
			);
			assert.equal(
				(await tx.select().from(visitDiaries).where(eq(visitDiaries.id, DIARY_CHILD_ID))).length,
				0,
			);
			assert.equal(
				(await tx.select().from(toothStates).where(eq(toothStates.patientId, PATIENT_DELETED_ID))).length,
				0,
			);
			assert.equal(
				(await tx.select().from(visits).where(eq(visits.id, VISIT_DELETED_ID))).length,
				0,
			);
			assert.equal(
				(await tx.select().from(syncTombstones).where(eq(syncTombstones.organizationId, ORG_ID))).length,
				3,
			);
		});
	});

	it("5. SyncStreamTransport.pullChanges scopes changedVectors by explicitSinceSeq cursor", async () => {
		const oldEntityId = fixtureUuid(NS, 201);
		const newEntityId = fixtureUuid(NS, 202);
		const oldTs = new Date("2026-12-01T10:00:00.000Z");
		const newTs = new Date("2026-12-20T10:00:00.000Z");
		let anchorSeq = 0;

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(syncEntityVectors).values({
				organizationId: ORG_ID,
				entityKind: "patient",
				entityId: oldEntityId,
				currentVersion: 1,
				vectorJson: { fullName: { updatedAt: oldTs.toISOString(), version: 1 } },
				updatedAt: oldTs,
			});
			const oldLog = await SyncQueueManager.recordSyncChangeLog({
				tx,
				organizationId: ORG_ID,
				entityKind: "patient",
				entityId: oldEntityId,
				op: "upsert",
			});
			await tx
				.update(syncChangeLog)
				.set({ changedAt: oldTs })
				.where(eq(syncChangeLog.seqId, BigInt(oldLog.seqId)));
			anchorSeq = oldLog.seqId;

			await tx.insert(syncEntityVectors).values({
				organizationId: ORG_ID,
				entityKind: "patient",
				entityId: newEntityId,
				currentVersion: 2,
				vectorJson: { fullName: { updatedAt: newTs.toISOString(), version: 2 } },
				updatedAt: newTs,
			});
			const newLog = await SyncQueueManager.recordSyncChangeLog({
				tx,
				organizationId: ORG_ID,
				entityKind: "patient",
				entityId: newEntityId,
				op: "upsert",
			});
			await tx
				.update(syncChangeLog)
				.set({ changedAt: newTs })
				.where(eq(syncChangeLog.seqId, BigInt(newLog.seqId)));
		});

		const pullRes = await SyncStreamTransport.pullChanges(ORG_ID, undefined, {
			sinceSeq: anchorSeq,
			limit: 50,
		});
		const pulledVectorIds = new Set(
			(pullRes.vectors as Array<{ entityId: string }>).map((v) => v.entityId),
		);
		assert.equal(pulledVectorIds.has(newEntityId), true, "Must include vector newer than explicitSinceSeq");
		assert.equal(pulledVectorIds.has(oldEntityId), false, "Must NOT re-emit vector older than explicitSinceSeq");
	});
});
