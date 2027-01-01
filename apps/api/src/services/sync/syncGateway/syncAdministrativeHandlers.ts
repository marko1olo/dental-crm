import crypto from "node:crypto";
import {
	type PatientAdministrativeProfile,
	type SyncMutationEnvelope,
	type SyncMutationStatus,
	isValidUuid as isPgUuid,
	patientAdministrativeProfileBaseSchema,
	updatePatientAdministrativeProfileSchema,
} from "@dental/shared";
import { and, eq, gt, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { type TenantDb, onTenantTxCommit } from "../../../db/rls.js";
import {
	appointments,
	clinicalTasks,
	patientInvoices,
	patients,
	payments,
	syncEntityVectors,
} from "../../../db/schema.js";
import { processCashboxPayment } from "../../../routes/cashbox/cashboxPaymentProcessor.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../../routes/payrollModules/payrollTypesAndQueries.js";
import { wsBroker } from "../../websocketBroker.js";
import {
	performFieldLevelCrdtMerge,
	resolveAppointmentStatusConflict,
} from "./syncConflictResolver.js";
import { SyncQueueManager } from "./syncQueueManager.js";
import {
	type EntityMutationHandlerResult,
	type SyncProcessOptions,
	ensureEntityRecord,
	parseStrictSyncKopecks,
	toEntityRecord,
	toMutationVector,
} from "./types.js";

function isValidUuid(val: unknown): val is string {
	return typeof val === "string" && val.trim() === val && isPgUuid(val);
}

const SYNC_ALLOWED_INVOICE_STATUS_SCHEMA = z.enum(["draft", "issued", "unpaid"]);

type SyncAppointmentStatus =
	| "planned"
	| "confirmed"
	| "arrived"
	| "in_treatment"
	| "completed"
	| "cancelled"
	| "no_show";

function normalizeAppointmentStatus(raw: unknown): SyncAppointmentStatus {
	switch (raw) {
		case "planned":
		case "confirmed":
		case "arrived":
		case "in_treatment":
		case "completed":
		case "cancelled":
		case "no_show":
			return raw;
		default:
			return "planned";
	}
}

function isFastifyBaseLogger(logger: SyncProcessOptions["logger"]): logger is FastifyBaseLogger {
	return Boolean(logger && typeof logger === "object" && "child" in logger && typeof logger.child === "function");
}

type SyncCashboxMethod =
	| "card"
	| "cash"
	| "sbp"
	| "family_wallet"
	| "deposit"
	| "loyalty"
	| "split"
	| "warranty"
	| "online"
	| "insurance"
	| "certificate";

function normalizeSyncCashboxMethod(rawMethod: unknown): SyncCashboxMethod | null {
	if (typeof rawMethod !== "string") return null;
	const raw = rawMethod.trim().toLowerCase();
	if (!raw) return null;
	if (
		raw === "card" ||
		raw === "cash" ||
		raw === "sbp" ||
		raw === "family_wallet" ||
		raw === "deposit" ||
		raw === "loyalty" ||
		raw === "split" ||
		raw === "warranty" ||
		raw === "online" ||
		raw === "insurance" ||
		raw === "certificate"
	) {
		return raw;
	}
	if (raw === "bank_transfer") return "online";
	return null;
}

async function insertClinicalTaskCompat(
	tx: TenantDb,
	input: {
		organizationId: string;
		patientId: string;
		assignedDoctorId?: string | null | undefined;
		taskType: string;
		status: "pending" | "in_progress" | "completed" | "cancelled";
		title: string;
		description: string;
	},
): Promise<string> {
	const taskId = crypto.randomUUID();
	const doctorId =
		input.assignedDoctorId && isValidUuid(input.assignedDoctorId)
			? input.assignedDoctorId
			: null;
	const now = new Date();
	await tx.insert(clinicalTasks).values({
		id: taskId,
		organizationId: input.organizationId,
		patientId: input.patientId,
		treatmentPlanId: null,
		assignedDoctorId: doctorId,
		taskType: input.taskType,
		status: input.status,
		title: input.title,
		description: input.description,
		dueAt: null,
		completedAt: input.status === "completed" ? now : null,
		updatedAt: now,
	});
	return taskId;
}

function buildCashboxPayloadFromSync(
	payload: Record<string, unknown>,
	patientId: string,
	amountKopecks: bigint,
	method: SyncCashboxMethod,
	clientMutationId: string,
): Record<string, unknown> {
	const out: Record<string, unknown> = {
		patientId,
		amountKopecks: Number(amountKopecks),
		method,
		clientMutationId,
		idempotencyKey: clientMutationId,
	};
	const optionalUuidKeys = [
		"visitId",
		"invoiceId",
		"serviceId",
		"catalogItemId",
		"documentId",
		"familyGroupId",
		"cashierUserId",
		"operatorId",
		"dmsGuaranteeLetterId",
	] as const;
	for (const key of optionalUuidKeys) {
		if (isValidUuid(payload[key])) {
			out[key] = payload[key];
		}
	}
	const optionalPassKeys = [
		"payerFullName",
		"note",
		"paidAt",
		"taxCategory",
		"taxDeductionCode",
		"cashierFullName",
		"isElectronicReceiptOnly",
		"customerContact",
		"isAdvanceDeposit",
		"advanceDepositTarget",
		"clientType",
		"buyerInn",
		"fiscalReceiptNumber",
		"fiscalReceiptIssuedAt",
		"splitCashKopecks",
		"splitElectronicKopecks",
		"depositUsedKopecks",
		"giftCertificateNumber",
	] as const;
	for (const key of optionalPassKeys) {
		if (payload[key] !== undefined && payload[key] !== null) {
			out[key] = payload[key];
		}
	}
	return out;
}

/**
 * Administrative mutation handlers (Financial Payments, Patient records, Appointments).
 */
export class SyncAdministrativeHandlers {
	/**
	 * Financial Payment Handler (SYNC-1): routes payments through canonical `processCashboxPayment`
	 * so 54-FZ fiscal queue, cashbox shifts/ledger, invoice settlement, and BOM deduction run atomically.
	 * Offline refunds and uncovered deposit/family deductions are deferred cleanly into `"planned"`
	 * status + high-priority verification task without bypassing balances or receipts.
	 */
	public static async handlePaymentMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		logger?: SyncProcessOptions["logger"],
	): Promise<EntityMutationHandlerResult> {
		const payload = mutation.payload;
		const clientMutationId = mutation.idempotencyKey;

		const paymentTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "payment",
			entityId: mutation.entityId,
			payload,
		});
		if (paymentTombstone) {
			return { status: "rejected", entity: paymentTombstone.entity };
		}

		const [existingPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					or(
						eq(payments.clientMutationId, clientMutationId),
						eq(payments.clientMutationId, `${clientMutationId}:card`),
						eq(payments.clientMutationId, `${clientMutationId}:sbp`),
						eq(payments.clientMutationId, `${clientMutationId}:electronic`),
						eq(payments.clientMutationId, `${clientMutationId}:cash`),
						eq(payments.clientMutationId, `${clientMutationId}:deposit`),
						eq(payments.clientMutationId, `${clientMutationId}:bonus`),
						eq(payments.clientMutationId, `${clientMutationId}:certificate`),
						eq(payments.clientMutationId, `${clientMutationId}:dms`),
					),
				),
			)
			.limit(1);

		if (existingPayment) {
			return {
				status: "duplicate",
				entity: ensureEntityRecord(existingPayment),
			};
		}

		const parsedAmount = parseStrictSyncKopecks(payload.amountKopecks, "amountKopecks");
		if (!parsedAmount.ok) {
			return {
				status: "rejected",
				entity: {
					id: mutation.entityId,
					errorCode: "INVALID_AMOUNT_KOPECKS",
					error: parsedAmount.error,
				},
			};
		}
		const amountKopecks = parsedAmount.value;

		if (!isValidUuid(payload.patientId)) {
			throw new Error(
				`Invalid or missing patientId UUID for payment mutation: ${String(payload.patientId)}`,
			);
		}
		const patientId = String(payload.patientId);
		const normalizedMethod = normalizeSyncCashboxMethod(
			payload.paymentMethod ?? payload.method,
		);
		if (normalizedMethod === null) {
			return {
				status: "rejected",
				entity: {
					id: mutation.entityId,
					errorCode: "INVALID_PAYMENT_METHOD",
					error: `Неизвестный способ оплаты в офлайн-платеже: ${String(payload.paymentMethod ?? payload.method ?? "")}`,
				},
			};
		}
		const isOfflineRefund =
			payload.isRefund === true ||
			payload.action === "refund" ||
			payload.status === "refunded" ||
			amountKopecks < 0n;

		const deferOfflinePayment = async (
			reasonCode: string,
			reasonText: string,
			methodForRecord: "card" | "cash" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "other",
		): Promise<EntityMutationHandlerResult> => {
			const paymentId = isValidUuid(mutation.entityId)
				? mutation.entityId
				: crypto.randomUUID();
			const absAmount = amountKopecks < 0n ? -amountKopecks : amountKopecks;
			const [deferredPayment] = await tx
				.insert(payments)
				.values({
					id: paymentId,
					organizationId,
					patientId,
					visitId: isValidUuid(payload.visitId) ? String(payload.visitId) : null,
					invoiceId: isValidUuid(payload.invoiceId) ? String(payload.invoiceId) : null,
					documentId: isValidUuid(payload.documentId) ? String(payload.documentId) : null,
					clientMutationId,
					amountKopecks: absAmount,
					method: methodForRecord,
					status: "planned",
					payerFullName: payload.payerFullName ? String(payload.payerFullName) : null,
					note: `[OFFLINE_DEFERRED:${reasonCode}] ${reasonText}`,
				})
				.returning();

			const reviewTaskId = await insertClinicalTaskCompat(tx, {
				organizationId,
				patientId,
				taskType: "cashbox_offline_review",
				status: "pending",
				title: "Требуется проверка отложенного офлайн-платежа/возврата",
				description: reasonText,
			});

			const entityOut = {
				...ensureEntityRecord(deferredPayment),
				deferred: true,
				deferredReason: reasonCode,
				reviewTaskId,
			};
			return {
				status: "conflict_resolved",
				conflicts: [
					{
						field: "status",
						clientValue: payload.status ?? "paid",
						serverValue: "planned",
						resolvedValue: "planned",
						strategy: "status_priority",
						winner: "server",
						reason: reasonText,
					},
				],
				entity: entityOut,
			};
		};

		if (isOfflineRefund) {
			return deferOfflinePayment(
				"offline_refund_requires_cashier",
				"Офлайн-возврат переведён в безопасный отложенный статус 'planned' до сверки в кассе.",
				normalizedMethod === "family_wallet" ? "family_wallet" : "card",
			);
		}

		const cashboxPayload = buildCashboxPayloadFromSync(
			payload,
			patientId,
			amountKopecks,
			normalizedMethod,
			clientMutationId,
		);
		const fastifyLogger = isFastifyBaseLogger(logger) ? logger : undefined;
		const outcome = await processCashboxPayment(
			organizationId,
			cashboxPayload,
			clientMutationId,
			fastifyLogger,
			tx,
		);

		if (outcome.statusCode === 200) {
			const data = outcome.body.data;
			const isReplay = data.idempotentReplay === true;
			const resolvedPayment = data.payment ?? data;
			return {
				status: isReplay ? "duplicate" : "applied",
				entity: ensureEntityRecord(resolvedPayment),
			};
		}

		if (
			(normalizedMethod === "deposit" || normalizedMethod === "family_wallet") &&
			(outcome.statusCode === 400 || outcome.statusCode === 402 || outcome.statusCode === 404)
		) {
			return deferOfflinePayment(
				outcome.body.error,
				`Офлайн-списание аванса/семейного кошелька отложено: ${outcome.body.message}`,
				normalizedMethod === "family_wallet" ? "family_wallet" : "other",
			);
		}

		throw new Error(`Cashbox sync rejection (${outcome.statusCode}): ${outcome.body.message}`);
	}

	/**
	 * Invoice Mutation Handler with exact kopeck precision and idempotent upsert.
	 */
	public static async handleInvoiceMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
	): Promise<{ status: SyncMutationStatus; entity: Record<string, unknown> }> {
		const payload = mutation.payload;
		if (!isValidUuid(payload.patientId)) {
			throw new Error(
				`Invalid or missing patientId UUID for invoice mutation: ${String(payload.patientId)}`,
			);
		}

		const invoiceTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
			payload,
		});
		if (invoiceTombstone) {
			return { status: "rejected", entity: invoiceTombstone.entity };
		}

		const rawKopecksInput =
			payload.totalPriceKopecks !== undefined && payload.totalPriceKopecks !== null
				? payload.totalPriceKopecks
				: payload.amountKopecks !== undefined && payload.amountKopecks !== null
					? payload.amountKopecks
					: undefined;
		const parsedTotalKopecks = parseStrictSyncKopecks(rawKopecksInput, "totalPriceKopecks");
		if (!parsedTotalKopecks.ok) {
			return {
				status: "rejected",
				entity: {
					id: mutation.entityId,
					errorCode: "INVALID_AMOUNT_KOPECKS",
					error: parsedTotalKopecks.error,
				},
			};
		}
		const totalPriceKopecks = parsedTotalKopecks.value;

		const patientId = String(payload.patientId);
		const treatmentPlanId = isValidUuid(payload.treatmentPlanId)
			? String(payload.treatmentPlanId)
			: null;
		const visitId = isValidUuid(payload.visitId) ? String(payload.visitId) : null;
		const requestedStatusRaw = payload.status;
		const parsedStatus =
			requestedStatusRaw === undefined || requestedStatusRaw === null
				? ({ success: true, data: "draft" as const } as const)
				: SYNC_ALLOWED_INVOICE_STATUS_SCHEMA.safeParse(
						typeof requestedStatusRaw === "string" ? requestedStatusRaw.trim() : requestedStatusRaw,
					);

		const invoiceId = isValidUuid(mutation.entityId)
			? mutation.entityId
			: crypto.randomUUID();

		const existingInvoice = isValidUuid(mutation.entityId)
			? (
					await tx
						.select()
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, organizationId),
								eq(patientInvoices.id, mutation.entityId),
							),
						)
						.limit(1)
				)[0]
			: undefined;

		if (existingInvoice) {
			const statusRawStr =
				typeof requestedStatusRaw === "string" ? requestedStatusRaw.trim() : undefined;
			if (
				existingInvoice.status === "paid" &&
				((statusRawStr !== undefined && statusRawStr !== "paid") ||
					totalPriceKopecks !== existingInvoice.totalPriceKopecks)
			) {
				return {
					status: "rejected",
					entity: {
						...ensureEntityRecord(existingInvoice),
						errorCode: "INVOICE_ALREADY_PAID",
						error: "Оплаченный счёт защищён от перезаписи при офлайн-синхронизации",
					},
				};
			}
			const lockedStatuses = new Set(["partially_paid", "refunded", "voided", "cancelled"]);
			if (
				lockedStatuses.has(existingInvoice.status) &&
				((statusRawStr !== undefined && statusRawStr !== existingInvoice.status) ||
					totalPriceKopecks !== existingInvoice.totalPriceKopecks)
			) {
				return {
					status: "rejected",
					entity: {
						...ensureEntityRecord(existingInvoice),
						errorCode: "INVOICE_LOCKED_STATUS",
						error: `Счёт в статусе «${existingInvoice.status}» защищён от отката или изменения суммы при офлайн-синхронизации`,
					},
				};
			}
			if (
				!parsedStatus.success &&
				!(
					(existingInvoice.status === "paid" || lockedStatuses.has(existingInvoice.status)) &&
					statusRawStr === existingInvoice.status
				)
			) {
				return {
					status: "rejected",
					entity: {
						id: mutation.entityId,
						errorCode: "INVALID_INVOICE_STATUS",
						error: "Недопустимый статус счёта для офлайн-синхронизации. Оплата и возврат проводятся только через кассу.",
					},
				};
			}

			const nextStatus = parsedStatus.success ? parsedStatus.data : existingInvoice.status;
			const [updated] = await tx
				.update(patientInvoices)
				.set({
					totalPriceKopecks,
					status: nextStatus,
					isSynced: true,
				})
				.where(
					and(
						eq(patientInvoices.organizationId, organizationId),
						eq(patientInvoices.id, mutation.entityId),
					),
				)
				.returning();

			return {
				status: "applied",
				entity: ensureEntityRecord(updated),
			};
		}

		if (!parsedStatus.success) {
			return {
				status: "rejected",
				entity: {
					id: mutation.entityId,
					errorCode: "INVALID_INVOICE_STATUS",
					error: "Новый офлайн-счёт нельзя создать сразу в статусе оплаты или возврата.",
				},
			};
		}
		const status = parsedStatus.data;

		const [createdInvoice] = await tx
			.insert(patientInvoices)
			.values({
				id: invoiceId,
				organizationId,
				patientId,
				treatmentPlanId,
				visitId,
				totalPriceKopecks,
				status,
				isSynced: true,
			})
			.returning();

		return {
			status: "applied",
			entity: ensureEntityRecord(createdInvoice),
		};
	}

	/**
	 * Patient Entity Handler with field-level CRDT merging.
	 */
	public static async handlePatientMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		const patientTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "patient",
			entityId: mutation.entityId,
			payload: mutation.payload,
		});
		if (patientTombstone) {
			return { status: "rejected", entity: patientTombstone.entity };
		}

		const serverPatient = isValidUuid(mutation.entityId)
			? (
					await tx
						.select()
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, organizationId),
								eq(patients.id, mutation.entityId),
							),
						)
						.limit(1)
				)[0]
			: undefined;

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "patient"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "patient",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverPatient),
			serverVector,
			clientPatch: mutation.payload,
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				serverPatient?.updatedAt?.toISOString() ||
				vectorRow?.updatedAt?.toISOString() ||
				null,
			clientId,
			authorUserId,
		});

		if (!serverPatient) {
			const newPatientPayload = mergeResult.mergedEntity;
			const trimmedFullName = String(newPatientPayload.fullName ?? "").trim();
			if (!trimmedFullName) {
				return {
					status: "rejected",
					entity: {
						id: mutation.entityId,
						errorCode: "PATIENT_FULL_NAME_REQUIRED",
						error: "ФИО пациента обязательно для создания карточки",
					},
				};
			}
			const patientId = isValidUuid(mutation.entityId)
				? mutation.entityId
				: crypto.randomUUID();
			const [inserted] = await tx
				.insert(patients)
				.values({
					id: patientId,
					organizationId,
					fullName: trimmedFullName,
					phone: newPatientPayload.phone
						? String(newPatientPayload.phone)
						: null,
					birthDate: newPatientPayload.birthDate
						? String(newPatientPayload.birthDate)
						: null,
					email: newPatientPayload.email
						? String(newPatientPayload.email)
						: null,
					notes: newPatientPayload.notes
						? String(newPatientPayload.notes)
						: null,
					administrativeProfile: newPatientPayload.administrativeProfile ?? null,
				})
				.returning();

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"patient",
				inserted?.id ?? patientId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			return {
				status: "applied",
				mergedFields: mergeResult.changedFields,
				conflicts: [],
				entity: ensureEntityRecord(inserted),
			};
		}

		const merged = mergeResult.mergedEntity;
		const updateData: Record<string, unknown> = {
			updatedAt: new Date(),
		};

		if ("fullName" in merged) {
			const trimmedUpdatedName = String(merged.fullName ?? "").trim();
			if (!trimmedUpdatedName) {
				return {
					status: "rejected",
					entity: {
						...ensureEntityRecord(serverPatient),
						errorCode: "PATIENT_FULL_NAME_REQUIRED",
						error: "Нельзя очистить ФИО пациента при офлайн-синхронизации",
					},
				};
			}
			updateData.fullName = trimmedUpdatedName;
		}
		if ("phone" in merged) updateData.phone = merged.phone;
		if ("birthDate" in merged) updateData.birthDate = merged.birthDate;
		if ("email" in merged) updateData.email = merged.email;
		if ("notes" in merged) updateData.notes = merged.notes;
		if ("administrativeProfile" in merged)
			updateData.administrativeProfile = merged.administrativeProfile;

		const [updated] = await tx
			.update(patients)
			.set(updateData)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, mutation.entityId),
				),
			)
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"patient",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated || merged),
		};
	}

	/**
	 * Appointment Entity Handler with field-level CRDT merging & scheduling conflict guards.
	 */
	public static async handleAppointmentMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		const serverAppointment = isValidUuid(mutation.entityId)
			? (
					await tx
						.select()
						.from(appointments)
						.where(
							and(
								eq(appointments.organizationId, organizationId),
								eq(appointments.id, mutation.entityId),
							),
						)
						.limit(1)
				)[0]
			: undefined;

		const apptTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "appointment",
			entityId: mutation.entityId,
			payload: mutation.payload,
			patientId: serverAppointment?.patientId,
		});
		if (apptTombstone) {
			return { status: "rejected", entity: apptTombstone.entity };
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "appointment"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const incomingStatus = mutation.payload.status
			? String(mutation.payload.status)
			: undefined;
		const existingStatus = serverAppointment?.status
			? String(serverAppointment.status)
			: undefined;

		const statusResolution = resolveAppointmentStatusConflict({
			incomingStatus,
			existingStatus,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				vectorRow?.updatedAt?.toISOString() ||
				serverAppointment?.createdAt?.toISOString() ||
				null,
		});

		const effectivePayload = {
			...mutation.payload,
			...(incomingStatus && incomingStatus !== statusResolution.effectiveStatus
				? { status: statusResolution.effectiveStatus }
				: {}),
		};

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "appointment",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverAppointment),
			serverVector,
			clientPatch: effectivePayload,
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				vectorRow?.updatedAt?.toISOString() ||
				serverAppointment?.createdAt?.toISOString() ||
				null,
			clientId,
			authorUserId,
		});

		if (statusResolution.conflictDetail) {
			mergeResult.conflicts.push(statusResolution.conflictDetail);
			mergeResult.hasConflicts = true;
		}

		const detectAndFlagOverlap = async (params: {
			appointmentId: string;
			patientId: string | null;
			doctorUserId: string | null;
			chairId: string | null;
			status: string;
			startsAt: Date;
			endsAt: Date;
		}): Promise<{ hasScheduleConflict: boolean; conflictGroupId: string | null; isOverbooking: boolean }> => {
			if (params.status === "cancelled" || params.status === "no_show") {
				return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
			}
			if (params.endsAt.getTime() <= params.startsAt.getTime()) {
				return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
			}

			const clinicTimeZone = await resolveClinicTimeZone(tx, organizationId);
			const dateKey = formatDateIsoInTimeZone(params.startsAt, clinicTimeZone);
			const lockKeys: string[] = [];
			if (params.doctorUserId) lockKeys.push(`sync:sched:doc:${organizationId}:${params.doctorUserId}:${dateKey}`);
			if (params.chairId) lockKeys.push(`sync:sched:chair:${organizationId}:${params.chairId}:${dateKey}`);
			if (params.patientId) lockKeys.push(`sync:sched:pat:${organizationId}:${params.patientId}:${dateKey}`);
			lockKeys.sort();
			for (const lockKey of lockKeys) {
				await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
			}

			const resourcePredicates: SQL[] = [];
			if (params.doctorUserId) resourcePredicates.push(eq(appointments.doctorUserId, params.doctorUserId));
			if (params.chairId) resourcePredicates.push(eq(appointments.chairId, params.chairId));
			if (params.patientId) resourcePredicates.push(eq(appointments.patientId, params.patientId));
			if (resourcePredicates.length === 0) {
				return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
			}

			const overlapping = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					conflictGroupId: appointments.conflictGroupId,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						ne(appointments.id, params.appointmentId),
						notInArray(appointments.status, ["cancelled", "no_show"]),
						lt(appointments.startsAt, params.endsAt),
						gt(appointments.endsAt, params.startsAt),
						or(...resourcePredicates),
					),
				);

			if (overlapping.length === 0) {
				return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
			}

			const conflictGroupId =
				overlapping.find((row) => row.conflictGroupId !== null)?.conflictGroupId ??
				crypto.randomUUID();

			for (const row of overlapping) {
				await tx
					.update(appointments)
					.set({
						hasScheduleConflict: true,
						conflictGroupId,
					})
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, row.id),
						),
					);
			}

			const taskPatientId =
				params.patientId ??
				overlapping.find((row) => isValidUuid(row.patientId))?.patientId ??
				null;
			if (taskPatientId) {
				await insertClinicalTaskCompat(tx, {
					organizationId,
					patientId: taskPatientId,
					assignedDoctorId: params.doctorUserId,
					taskType: "schedule_overlap_conflict",
					status: "pending",
					title: "Конфликт расписания после офлайн-синхронизации",
					description: `Обнаружено пересечение слота ${params.startsAt.toISOString()} — ${params.endsAt.toISOString()} (группа ${conflictGroupId}). Необходимо перенести одного из пациентов без потери записи.`,
				});
			}

			mergeResult.conflicts.push({
				field: "schedule_slot",
				clientValue: `${params.startsAt.toISOString()}..${params.endsAt.toISOString()}`,
				serverValue: overlapping.map((o) => o.id),
				resolvedValue: { conflictGroupId, hasScheduleConflict: true },
				strategy: "status_priority",
				winner: "merged",
				reason: "Schedule slot overlap detected during offline sync; preserved both appointments with conflict flag and created coordinator task",
			});
			mergeResult.hasConflicts = true;

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "SCHEDULE_OVERLAP_CONFLICT",
					payload: {
						organizationId,
						appointmentId: params.appointmentId,
						conflictGroupId,
						overlappingAppointmentIds: overlapping.map((o) => o.id),
						doctorUserId: params.doctorUserId,
						chairId: params.chairId,
						startsAt: params.startsAt.toISOString(),
						endsAt: params.endsAt.toISOString(),
					},
				});
			});

			return { hasScheduleConflict: true, conflictGroupId, isOverbooking: true };
		};

		if (!serverAppointment) {
			const p = mergeResult.mergedEntity;
			const startsAt = p.startsAt ? new Date(String(p.startsAt)) : new Date();
			const endsAt = p.endsAt
				? new Date(String(p.endsAt))
				: new Date(startsAt.getTime() + 30 * 60000);

			const rawStatus = String(p.status || "planned");
			const appointmentState = normalizeAppointmentStatus(rawStatus);

			const appointmentId = isValidUuid(mutation.entityId)
				? mutation.entityId
				: crypto.randomUUID();
			const patientId = isValidUuid(p.patientId) ? String(p.patientId) : null;
			const doctorUserId = isValidUuid(p.doctorUserId) ? String(p.doctorUserId) : null;
			const chairId = isValidUuid(p.chairId) ? String(p.chairId) : null;

			const overlapState = await detectAndFlagOverlap({
				appointmentId,
				patientId,
				doctorUserId,
				chairId,
				status: appointmentState,
				startsAt,
				endsAt,
			});

			const [inserted] = await tx
				.insert(appointments)
				.values({
					id: appointmentId,
					organizationId,
					patientId,
					doctorUserId,
					assistantUserId: isValidUuid(p.assistantUserId) ? String(p.assistantUserId) : null,
					chairId,
					status: appointmentState,
					startsAt,
					endsAt,
					reason: p.reason ? String(p.reason) : null,
					comment: p.comment ? String(p.comment) : null,
					isOverbooking: Boolean(p.isOverbooking) || overlapState.isOverbooking,
					hasScheduleConflict: overlapState.hasScheduleConflict,
					conflictGroupId: overlapState.conflictGroupId,
				})
				.returning();

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"appointment",
				inserted?.id ?? appointmentId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			return {
				status: overlapState.hasScheduleConflict ? "conflict_resolved" : "applied",
				mergedFields: mergeResult.changedFields,
				conflicts: mergeResult.conflicts,
				entity: ensureEntityRecord(inserted),
			};
		}

		const merged = mergeResult.mergedEntity;
		const updateData: Record<string, unknown> = {
			updatedAt: new Date(),
		};
		const nextPatientId =
			"patientId" in merged
				? isValidUuid(merged.patientId)
					? String(merged.patientId)
					: null
				: serverAppointment.patientId;
		const nextDoctorId =
			"doctorUserId" in merged
				? isValidUuid(merged.doctorUserId)
					? String(merged.doctorUserId)
					: null
				: serverAppointment.doctorUserId;
		const nextChairId =
			"chairId" in merged
				? isValidUuid(merged.chairId)
					? String(merged.chairId)
					: null
				: serverAppointment.chairId;
		const rawStat =
			"status" in merged && merged.status
				? String(merged.status)
				: String(serverAppointment.status);
		const nextStatus = normalizeAppointmentStatus(rawStat);
		const nextStartsAt =
			"startsAt" in merged && merged.startsAt
				? new Date(String(merged.startsAt))
				: serverAppointment.startsAt;
		const nextEndsAt =
			"endsAt" in merged && merged.endsAt
				? new Date(String(merged.endsAt))
				: serverAppointment.endsAt;

		const overlapState = await detectAndFlagOverlap({
			appointmentId: serverAppointment.id,
			patientId: nextPatientId,
			doctorUserId: nextDoctorId,
			chairId: nextChairId,
			status: nextStatus,
			startsAt: nextStartsAt,
			endsAt: nextEndsAt,
		});

		if ("patientId" in merged) updateData.patientId = nextPatientId;
		if ("doctorUserId" in merged) updateData.doctorUserId = nextDoctorId;
		if ("chairId" in merged) updateData.chairId = nextChairId;
		if ("status" in merged && merged.status) updateData.status = nextStatus;
		if ("startsAt" in merged && merged.startsAt) updateData.startsAt = nextStartsAt;
		if ("endsAt" in merged && merged.endsAt) updateData.endsAt = nextEndsAt;
		if ("reason" in merged)
			updateData.reason = merged.reason ? String(merged.reason) : null;
		if ("comment" in merged)
			updateData.comment = merged.comment ? String(merged.comment) : null;
		if (overlapState.hasScheduleConflict) {
			updateData.hasScheduleConflict = true;
			updateData.conflictGroupId = overlapState.conflictGroupId;
			updateData.isOverbooking = true;
		}

		const [updated] = await tx
			.update(appointments)
			.set(updateData)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.id, mutation.entityId),
				),
			)
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"appointment",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated || merged),
		};
	}

	/**
	 * Patient Administrative Profile Handler with schema validation & CRDT field-level merging.
	 */
	public static async handlePatientAdministrativeProfileMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		if (!isValidUuid(mutation.entityId)) {
			throw new Error(
				`Invalid patient UUID for patient_administrative_profile mutation: ${mutation.entityId}`,
			);
		}

		const profileTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "patient_administrative_profile",
			entityId: mutation.entityId,
			payload: mutation.payload,
		});
		if (profileTombstone) {
			return { status: "rejected", entity: profileTombstone.entity };
		}

		const [serverPatient] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, mutation.entityId),
				),
			)
			.limit(1);

		if (!serverPatient) {
			throw new Error(
				`Patient not found in organization for patient_administrative_profile mutation: ${mutation.entityId}`,
			);
		}

		const rawAdminProfile = mutation.payload.administrativeProfile;
		const rawSource: Record<string, unknown> =
			rawAdminProfile &&
			typeof rawAdminProfile === "object" &&
			!Array.isArray(rawAdminProfile)
				? Object.fromEntries(Object.entries(rawAdminProfile))
				: mutation.payload;

		const envelopeKeys = new Set([
			"id",
			"patientId",
			"organizationId",
			"updatedAt",
			"createdAt",
			"version",
			"schemaMigratedFrom",
		]);
		const sanitizedPatch: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(rawSource)) {
			if (!envelopeKeys.has(k)) {
				sanitizedPatch[k] = v;
			}
		}

		const parsedProfile =
			updatePatientAdministrativeProfileSchema.safeParse(sanitizedPatch);
		if (!parsedProfile.success) {
			throw new Error(
				`Invalid patient_administrative_profile payload: ${parsedProfile.error.issues
					.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
					.join("; ")}`,
			);
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "patient_administrative_profile"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "patient_administrative_profile",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverPatient.administrativeProfile),
			serverVector,
			clientPatch: { ...parsedProfile.data },
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				vectorRow?.updatedAt?.toISOString() ||
				serverPatient.updatedAt?.toISOString() ||
				null,
			clientId,
			authorUserId,
		});

		const nextProfileRaw: Record<string, unknown> = {
			...mergeResult.mergedEntity,
		};
		for (const envKey of envelopeKeys) {
			delete nextProfileRaw[envKey];
		}
		const mergedProfileParsed = patientAdministrativeProfileBaseSchema
			.partial()
			.strip()
			.safeParse(nextProfileRaw);
		if (!mergedProfileParsed.success) {
			throw new Error(
				`Invalid merged patient_administrative_profile: ${mergedProfileParsed.error.issues
					.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
					.join("; ")}`,
			);
		}
		const nextProfile: Partial<PatientAdministrativeProfile> = {};
		for (const key of Object.keys(mergedProfileParsed.data)) {
			if (Object.prototype.hasOwnProperty.call(nextProfileRaw, key)) {
				Reflect.set(nextProfile, key, Reflect.get(mergedProfileParsed.data, key));
			}
		}

		const [updated] = await tx
			.update(patients)
			.set({
				administrativeProfile: nextProfile,
				updatedAt: new Date(),
				version: (serverPatient.version ?? 0) + 1,
			})
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, mutation.entityId),
				),
			)
			.returning({
				id: patients.id,
				organizationId: patients.organizationId,
				administrativeProfile: patients.administrativeProfile,
				updatedAt: patients.updatedAt,
			});

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"patient_administrative_profile",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated ?? { id: mutation.entityId, administrativeProfile: nextProfile }),
		};
	}
}
