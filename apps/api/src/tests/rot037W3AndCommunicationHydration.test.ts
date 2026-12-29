import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatShortEntityCode, generateUuidV7 } from "@dental/shared";
import { extractAppointments } from "../db/domainHydration/sliceModules/clinicalSliceExtractors.js";
import { extractCommunicationEvents } from "../db/domainHydration/sliceModules/financeSliceExtractors.js";
import type { DomainStateHydrationReport } from "../db/domainHydration/types.js";
import type * as schema from "../db/schema.js";

function makeReport(organizationId: string): DomainStateHydrationReport {
	return {
		organizationId,
		mode: "database",
		organizationFound: true,
		counts: {},
		skipped: {},
		warnings: [],
		unavailable: [],
	};
}

describe("ROT-036 communicationEvents hydration & ROT-037 W3 UUIDv7 collision guards", () => {
	const orgId = "01a2b3c4-d5e6-7000-8000-000000000000";
	const patientId = "01a2b3c4-d5e6-7000-8000-000000000010";
	const now = new Date("2026-12-26T10:00:00.000Z");

	test("separates valid unlinked calls (patient_id=null) without false contract warning while still rejecting corrupt rows and bad timestamps", () => {
		const report = makeReport(orgId);
		const validLinkedId = "01a2b3c4-d5e6-7000-8000-000000000101";
		const validUnlinkedId = "01a2b3c4-d5e6-7000-8000-000000000102";
		const badChannelId = "01a2b3c4-d5e6-7000-8000-000000000103";
		const badStatusId = "01a2b3c4-d5e6-7000-8000-000000000104";
		const badUnlinkedTimeId = "01a2b3c4-d5e6-7000-8000-000000000105";
		const badLinkedTimeId = "01a2b3c4-d5e6-7000-8000-000000000106";

		const baseRow: typeof schema.communicationEvents.$inferSelect = {
			id: validLinkedId,
			organizationId: orgId,
			clinicId: null,
			botConfigId: "default",
			taskId: null,
			patientId,
			callerPhone: "+79990001122",
			actorUserId: null,
			channel: "phone",
			direction: "inbound",
			status: "completed",
			message: "Обычный звонок пациента",
			recordingUrl: null,
			durationSeconds: 30,
			audioFormat: "audio/mpeg",
			providerCallId: null,
			providerName: null,
			idempotencyKey: null,
			createdAt: now,
		};

		const corruptChannelRow: typeof schema.communicationEvents.$inferSelect = {
			...baseRow,
			id: badChannelId,
			// Intentionally invalid enum value from legacy/corrupt DB dump
			channel: "unknown_channel" as typeof baseRow.channel,
		};
		const corruptStatusRow: typeof schema.communicationEvents.$inferSelect = {
			...baseRow,
			id: badStatusId,
			status: "mystery_status" as typeof baseRow.status,
		};

		const result = extractCommunicationEvents(
			[
				baseRow,
				{
					...baseRow,
					id: validUnlinkedId,
					patientId: null,
					status: "needs_call",
					message: "Пропущенный звонок до привязки к карте",
				},
				corruptChannelRow,
				corruptStatusRow,
				{
					...baseRow,
					id: badUnlinkedTimeId,
					patientId: null,
					createdAt: new Date(Number.NaN),
				},
				{
					...baseRow,
					id: badLinkedTimeId,
					createdAt: new Date(Number.NaN),
				},
			],
			report,
		);

		assert.equal(result.length, 1);
		assert.equal(result[0]?.id, validLinkedId);
		assert.equal(report.counts.communicationEvents, 1);
		assert.equal(report.counts.communicationEventsUnlinked, 1);
		// 2 corrupt linked rows + 2 unreadable timestamps = 4 skipped
		assert.equal(report.skipped.communicationEvents, 4);
		assert.ok(report.warnings.some((w) => w.includes(badUnlinkedTimeId)));
		assert.ok(report.warnings.some((w) => w.includes(badLinkedTimeId)));
		assert.ok(report.warnings.some((w) => w.includes("communicationEvents: 2 строк(и)")));
	});

	test("same-millisecond UUIDv7 rows produce zero warnings for clean linked/unlinked calls", () => {
		const report = makeReport(orgId);
		const linkedId = generateUuidV7();
		const unlinkedId = generateUuidV7();
		const baseRow: typeof schema.communicationEvents.$inferSelect = {
			id: linkedId,
			organizationId: orgId,
			clinicId: null,
			botConfigId: "default",
			taskId: null,
			patientId,
			callerPhone: null,
			actorUserId: null,
			channel: "telegram",
			direction: "outbound",
			status: "delivered",
			message: "Напоминание о приёме",
			recordingUrl: null,
			durationSeconds: null,
			audioFormat: null,
			providerCallId: null,
			providerName: null,
			idempotencyKey: null,
			createdAt: now,
		};

		const result = extractCommunicationEvents(
			[baseRow, { ...baseRow, id: unlinkedId, patientId: null, channel: "phone" }],
			report,
		);
		assert.equal(result.length, 1);
		assert.equal(report.counts.communicationEventsUnlinked, 1);
		assert.equal(report.skipped.communicationEvents ?? 0, 0);
		assert.equal(report.warnings.length, 0);
	});

	test("extractAppointments produces distinct ЗТЛ codes for two UUIDv7 lab orders created in the exact same millisecond", () => {
		const orderId1 = "01a2b3c4-d5e6-7000-8000-0000000000a1";
		const orderId2 = "01a2b3c4-d5e6-7000-8000-0000000000b2";
		assert.equal(orderId1.slice(0, 12), orderId2.slice(0, 12));

		assert.notEqual(formatShortEntityCode(orderId1, 4), formatShortEntityCode(orderId2, 4));
		assert.notEqual(formatShortEntityCode(orderId1, 6), formatShortEntityCode(orderId2, 6));
		assert.notEqual(formatShortEntityCode(orderId1, 8), formatShortEntityCode(orderId2, 8));
		assert.notEqual(formatShortEntityCode(orderId1, 12), formatShortEntityCode(orderId2, 12));

		const report = makeReport(orgId);
		const apptBase: typeof schema.appointments.$inferSelect = {
			id: "01a2b3c4-d5e6-7000-8000-000000000201",
			organizationId: orgId,
			patientId,
			doctorUserId: null,
			assistantUserId: null,
			chairId: null,
			status: "planned",
			startsAt: now,
			endsAt: new Date(now.getTime() + 3600_000),
			reason: "Примерка коронки",
			comment: null,
			parentAppointmentId: null,
			stageIndex: null,
			clinicalStage: null,
			toothNumber: 16,
			diagnosisMkb10: null,
			isOverbooking: false,
			hasScheduleConflict: false,
			conflictGroupId: null,
			treatmentPlanId: null,
			stageId: null,
			rebookingSourceVisitId: null,
			rebookingDeltaMinutes: null,
			attributedRole: null,
			attributedUserId: null,
			attributionReason: null,
			isTrainingSandbox: false,
			createdAt: now,
			updatedAt: now,
		};
		const labBase: typeof schema.labOrders.$inferSelect = {
			id: orderId1,
			organizationId: orgId,
			patientId,
			treatmentPlanId: null,
			appointmentId: null,
			fittingAppointmentId: null,
			parentLabOrderId: null,
			doctorId: null,
			doctorName: "Врач",
			laboratoryId: null,
			labPartnerId: null,
			laboratoryName: "Лаборатория",
			orderNumber: null,
			secureToken: "tok-rot037-1",
			toothFdi: "16",
			material: "ZrO2",
			colorVita: "A2",
			status: "in_progress",
			stage: null,
			dueDate: now,
			priceKopecks: 1500000n,
			labCostKopecks: 0n,
			clinicalNotes: null,
			labComments: null,
			attachedImageUrl: null,
			isWarranty: false,
			warrantyLiabilityType: null,
			remakeReason: null,
			paidFromCashOperationId: null,
			linkedAppointmentId: null,
			settledActId: null,
			sentAt: now,
			completedAt: null,
			cancelledAt: null,
			installedAt: null,
			isLockedInstalled: false,
			createdAt: now,
			updatedAt: now,
		};

		const extracted = extractAppointments(
			[
				apptBase,
				{
					...apptBase,
					id: "01a2b3c4-d5e6-7000-8000-000000000202",
					toothNumber: 26,
				},
			],
			report,
			[
				labBase,
				{
					...labBase,
					id: orderId2,
					toothFdi: "26",
				},
			],
		);

		assert.equal(extracted.length, 2);
		const num1 = extracted[0]?.labOrder?.orderNumber;
		const num2 = extracted[1]?.labOrder?.orderNumber;
		assert.ok(num1?.startsWith("ЗТЛ-"));
		assert.ok(num2?.startsWith("ЗТЛ-"));
		assert.notEqual(num1, num2);
	});

	test("extractAppointments skips unrelated lab orders for 'Поверхностный кариес' and 'поверхностного кариеса' (Cyrillic /u)", () => {
		const report = makeReport(orgId);
		const labOrder: typeof schema.labOrders.$inferSelect = {
			id: "01a2b3c4-d5e6-7000-8000-0000000003a1",
			organizationId: orgId,
			patientId,
			treatmentPlanId: null,
			appointmentId: null,
			fittingAppointmentId: null,
			parentLabOrderId: null,
			doctorId: null,
			doctorName: "Врач",
			laboratoryId: null,
			labPartnerId: null,
			laboratoryName: "Лаборатория",
			orderNumber: null,
			secureToken: "tok-rot037-2",
			toothFdi: "26",
			material: "ZrO2",
			colorVita: "A2",
			status: "received",
			stage: null,
			dueDate: now,
			priceKopecks: 1500000n,
			labCostKopecks: 0n,
			clinicalNotes: null,
			labComments: null,
			attachedImageUrl: null,
			isWarranty: false,
			warrantyLiabilityType: null,
			remakeReason: null,
			paidFromCashOperationId: null,
			linkedAppointmentId: null,
			settledActId: null,
			sentAt: now,
			completedAt: null,
			cancelledAt: null,
			installedAt: null,
			isLockedInstalled: false,
			createdAt: now,
			updatedAt: now,
		};
		const apptBase: typeof schema.appointments.$inferSelect = {
			id: "01a2b3c4-d5e6-7000-8000-000000000401",
			organizationId: orgId,
			patientId,
			doctorUserId: null,
			assistantUserId: null,
			chairId: null,
			status: "planned",
			startsAt: now,
			endsAt: new Date(now.getTime() + 1800_000),
			reason: "Поверхностный кариес, примерка пломбы",
			comment: null,
			parentAppointmentId: null,
			stageIndex: null,
			clinicalStage: null,
			toothNumber: 14,
			diagnosisMkb10: null,
			isOverbooking: false,
			hasScheduleConflict: false,
			conflictGroupId: null,
			treatmentPlanId: null,
			stageId: null,
			rebookingSourceVisitId: null,
			rebookingDeltaMinutes: null,
			attributedRole: null,
			attributedUserId: null,
			attributionReason: null,
			isTrainingSandbox: false,
			createdAt: now,
			updatedAt: now,
		};
		const [nom, gen, prosthetic] = extractAppointments(
			[
				apptBase,
				{
					...apptBase,
					id: "01a2b3c4-d5e6-7000-8000-000000000402",
					reason: "Лечение поверхностного кариеса, примерка матрицы",
				},
				{
					...apptBase,
					id: "01a2b3c4-d5e6-7000-8000-000000000403",
					reason: "Примерка коронки",
				},
			],
			report,
			[labOrder],
		);
		assert.equal(nom?.labOrder, null);
		assert.equal(gen?.labOrder, null);
		assert.equal(prosthetic?.labOrder?.id, labOrder.id);
	});
});
