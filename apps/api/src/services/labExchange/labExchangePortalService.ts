import {
	formatShortEntityCode,
	type AnonymizedPartnerLabOrderDto,
	CreateLabOrderRevisionBody,
	PartnerUpdateOrderStageBody,
} from "@dental/shared";
import { and, asc, desc, eq, max } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { LAB_ORDER_TECHNICIAN_TRANSITIONS, type LabOrderStatus } from "../../db/labQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	labOrderRevisions,
	labOrders,
	patients,
	type DentalLabPartnerRow,
	type LabOrderRevisionRow,
} from "../../db/schema.js";
import { LabExchangeDomainError } from "./labExchangeErrors.js";

const TERMINAL_ORDER_STATUSES = new Set(["completed", "cancelled"]);
const ALL_LAB_STATUSES: readonly LabOrderStatus[] = [
	"draft",
	"sent",
	"in_progress",
	"shipped",
	"received",
	"ready",
	"ready_in_clinic",
	"fitting",
	"refitting",
	"fitted",
	"completed",
	"cancelled",
	"rejected_remake",
];

function toLabOrderStatus(raw: string): LabOrderStatus {
	return ALL_LAB_STATUSES.find((s) => s === raw) ?? "draft";
}

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPatientCipher(patientId: string, orderNumber: string | null): string {
	const compactId = formatShortEntityCode(patientId, 6);
	return orderNumber ? `ЗТЛ-${compactId}/${orderNumber}` : `П-${compactId}`;
}

function extractBirthYear(birthDate: string | null): number | null {
	if (!birthDate) return null;
	const match = birthDate.match(/^(\d{4})/);
	if (!match?.[1]) return null;
	const yr = Number.parseInt(match[1], 10);
	return Number.isFinite(yr) && yr >= 1900 && yr <= 2100 ? yr : null;
}

/**
 * 152-ФЗ обезличивание заметок для внешней лаборатории:
 * удаляет токены ФИО пациента, телефоны, e-mail и коды МКБ-10.
 */
export function sanitizeClinicalNotesForLab(
	notes: string | null,
	patientFullName: string | null,
	anonymize: boolean,
): string | null {
	if (!notes) return null;
	let cleaned = notes
		// Удаляем телефоны (+7..., 89..., 10-11 цифр)
		.replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, "[скрыто]")
		// Удаляем email
		.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[скрыто]")
		// Удаляем МКБ-10 коды вида K02.1, Z96.5 и т.п.
		.replace(/\b[A-TV-Z]\d{2}(?:\.\d{1,2})?\b/g, "[диагноз скрыт]");

	if (anonymize && patientFullName) {
		const nameParts = patientFullName
			.split(/[\s,.-]+/)
			.map((part) => part.trim())
			.filter((part) => part.length >= 2);
		for (const part of nameParts) {
			const re = new RegExp(escapeRegExp(part), "gi");
			cleaned = cleaned.replace(re, "[пациент]");
		}
	}

	return cleaned.trim() || null;
}

export function buildAnonymizedPartnerOrderDto(
	order: typeof labOrders.$inferSelect,
	patient: {
		id: string;
		fullName: string | null;
		birthDate: string | null;
	} | null,
	linkedAppointmentStartsAt: Date | null,
	partner: DentalLabPartnerRow,
): AnonymizedPartnerLabOrderDto {
	const anonymize = partner.anonymizePatientFio;
	const patientCipher = buildPatientCipher(order.patientId, order.orderNumber);
	const displayLabel = anonymize
		? `Пациент ${patientCipher}`
		: (patient?.fullName?.trim() || `Пациент ${patientCipher}`);

	return {
		id: order.id,
		orderNumber: order.orderNumber,
		patientCipher,
		patientDisplayLabel: displayLabel,
		patientSex: null,
		patientBirthYear: anonymize ? null : extractBirthYear(patient?.birthDate ?? null),
		doctorName: order.doctorName,
		toothFdi: order.toothFdi,
		material: order.material,
		colorVita: order.colorVita,
		status: order.status,
		stage: order.stage,
		dueDate: order.dueDate ? order.dueDate.toISOString() : null,
		linkedAppointmentStartsAt: linkedAppointmentStartsAt
			? linkedAppointmentStartsAt.toISOString()
			: null,
		clinicalNotes: sanitizeClinicalNotesForLab(
			order.clinicalNotes,
			patient?.fullName ?? null,
			anonymize,
		),
		labComments: order.labComments,
		labCostKopecks: Number(order.labCostKopecks),
		isWarranty: order.isWarranty,
		warrantyLiabilityType: order.warrantyLiabilityType,
		createdAt: order.createdAt.toISOString(),
		updatedAt: order.updatedAt ? order.updatedAt.toISOString() : null,
	};
}

export async function listPartnerOrders(
	tx: TenantDb,
	organizationId: string,
	partner: DentalLabPartnerRow,
	status?: string | undefined,
): Promise<AnonymizedPartnerLabOrderDto[]> {
	const conditions = [
		eq(labOrders.organizationId, organizationId),
		eq(labOrders.labPartnerId, partner.id),
	];
	if (status) {
		conditions.push(eq(labOrders.status, status));
	}

	const rows = await tx
		.select({
			order: labOrders,
			patientId: patients.id,
			patientFullName: patients.fullName,
			patientBirthDate: patients.birthDate,
			linkedApptStartsAt: appointments.startsAt,
		})
		.from(labOrders)
		.leftJoin(
			patients,
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, labOrders.patientId),
			),
		)
		.leftJoin(
			appointments,
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.id, labOrders.linkedAppointmentId),
			),
		)
		.where(and(...conditions))
		.orderBy(desc(labOrders.createdAt), asc(labOrders.id));

	return rows.map((row) =>
		buildAnonymizedPartnerOrderDto(
			row.order,
			row.patientId
				? {
						id: row.patientId,
						fullName: row.patientFullName,
						birthDate: row.patientBirthDate,
					}
				: null,
			row.linkedApptStartsAt ?? null,
			partner,
		),
	);
}

export async function updatePartnerOrderStage(
	tx: TenantDb,
	organizationId: string,
	partner: DentalLabPartnerRow,
	orderId: string,
	body: PartnerUpdateOrderStageBody,
): Promise<AnonymizedPartnerLabOrderDto> {
	const [order] = await tx
		.select()
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, orderId),
				eq(labOrders.labPartnerId, partner.id),
			),
		)
		.orderBy(asc(labOrders.id))
		.for("update");

	if (!order) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			"Наряд-заказ не найден или не назначен этой лаборатории.",
		);
	}

	const currentStatus = toLabOrderStatus(order.status);
	if (currentStatus === "completed" || currentStatus === "cancelled") {
		throw new LabExchangeDomainError(
			409,
			"InvalidStageTransition",
			`Нельзя изменить этап закрытого заказа (${order.status}).`,
		);
	}

	const nextStatus = body.status ?? order.status;
	if (body.status !== undefined && body.status !== order.status) {
		const allowed = LAB_ORDER_TECHNICIAN_TRANSITIONS[currentStatus];
		if (!allowed || !allowed.includes(body.status)) {
			throw new LabExchangeDomainError(
				409,
				"InvalidStageTransition",
				`Недопустимый переход статуса заказа из «${currentStatus}» в «${body.status}».`,
			);
		}
	}
	const [updated] = await tx
		.update(labOrders)
		.set({
			...(body.status !== undefined ? { status: nextStatus } : {}),
			...(body.stage !== undefined ? { stage: body.stage } : {}),
			...(body.labComments !== undefined ? { labComments: body.labComments } : {}),
			...(body.estimatedReadyAt !== undefined
				? { dueDate: body.estimatedReadyAt ? new Date(body.estimatedReadyAt) : null }
				: {}),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, orderId),
				eq(labOrders.labPartnerId, partner.id),
			),
		)
		.returning();

	if (!updated) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			"Наряд-заказ не найден.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_order",
			entityId: orderId,
			action: "partner_stage_update",
			actorUserId: null,
			reason: `${partner.id}:${updated.status}:${updated.stage ?? "-"}`,
		},
		tx,
	);

	const [patient] = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			birthDate: patients.birthDate,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, updated.patientId),
			),
		)
		.limit(1);

	let linkedApptStartsAt: Date | null = null;
	if (updated.linkedAppointmentId) {
		const [appt] = await tx
			.select({ startsAt: appointments.startsAt })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.id, updated.linkedAppointmentId),
				),
			)
			.limit(1);
		linkedApptStartsAt = appt?.startsAt ?? null;
	}

	return buildAnonymizedPartnerOrderDto(
		updated,
		patient ?? null,
		linkedApptStartsAt,
		partner,
	);
}

export async function addLabOrderRevision(
	tx: TenantDb,
	organizationId: string,
	orderId: string,
	actorKind: "clinic_staff" | "lab_partner",
	actorId: string | null,
	partnerFilterId: string | null,
	body: CreateLabOrderRevisionBody,
): Promise<LabOrderRevisionRow> {
	if (
		body.stage === "remake_warranty" &&
		body.faultParty === "lab" &&
		body.deltaCostKopecks !== 0
	) {
		throw new LabExchangeDomainError(
			422,
			"InvalidWarrantyCost",
			"Гарантийная переделка по вине лаборатории обязана иметь deltaCostKopecks = 0.",
		);
	}

	const conditions = [
		eq(labOrders.organizationId, organizationId),
		eq(labOrders.id, orderId),
	];
	if (partnerFilterId) {
		conditions.push(eq(labOrders.labPartnerId, partnerFilterId));
	}

	const [order] = await tx
		.select()
		.from(labOrders)
		.where(and(...conditions))
		.orderBy(asc(labOrders.id))
		.for("update");

	if (!order) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			"Наряд-заказ не найден.",
		);
	}

	if (TERMINAL_ORDER_STATUSES.has(order.status)) {
		throw new LabExchangeDomainError(
			409,
			"InvalidStageTransition",
			`Нельзя добавить ревизию в закрытый наряд (${order.status}).`,
		);
	}

	const [revStats] = await tx
		.select({
			maxRev: max(labOrderRevisions.revisionNumber),
		})
		.from(labOrderRevisions)
		.where(
			and(
				eq(labOrderRevisions.organizationId, organizationId),
				eq(labOrderRevisions.labOrderId, orderId),
			),
		);

	const nextRevisionNumber = (revStats?.maxRev ?? 0) + 1;
	const [created] = await tx
		.insert(labOrderRevisions)
		.values({
			organizationId,
			labOrderId: orderId,
			labPartnerId: order.labPartnerId ?? partnerFilterId ?? null,
			revisionNumber: nextRevisionNumber,
			stage: body.stage,
			faultParty: body.faultParty,
			deltaCostKopecks: BigInt(body.deltaCostKopecks),
			cadFileAssetId: body.cadFileAssetId ?? null,
			comment: body.comment ?? null,
			actorKind,
			actorId,
		})
		.returning();

	if (!created) {
		throw new LabExchangeDomainError(
			500,
			"BadRequest",
			"Не удалось сохранить ревизию наряд-заказа.",
		);
	}

	const updatePatch: Partial<typeof labOrders.$inferInsert> = {
		stage: body.stage,
		updatedAt: new Date(),
	};
	if (body.stage === "remake_warranty") {
		if (order.parentLabOrderId !== null) {
			updatePatch.isWarranty = true;
		}
		updatePatch.status = "refitting";
		if (body.faultParty === "lab") {
			updatePatch.warrantyLiabilityType = "lab_defect";
		} else if (body.faultParty === "clinic_doctor") {
			updatePatch.warrantyLiabilityType = "clinic_warranty";
		} else if (body.faultParty === "patient") {
			updatePatch.warrantyLiabilityType = "patient_fault";
		}
	}

	await tx
		.update(labOrders)
		.set(updatePatch)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, orderId),
			),
		);

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_order_revision",
			entityId: created.id,
			action: actorKind === "lab_partner" ? "partner_revision" : "clinic_revision",
			actorUserId: actorKind === "clinic_staff" ? actorId : null,
			reason: `${body.stage}:${body.faultParty}:delta=${body.deltaCostKopecks}`,
		},
		tx,
	);

	return created;
}

export async function listLabOrderRevisions(
	tx: TenantDb,
	organizationId: string,
	orderId: string,
	partnerFilterId?: string | undefined,
): Promise<LabOrderRevisionRow[]> {
	const orderConditions = [
		eq(labOrders.organizationId, organizationId),
		eq(labOrders.id, orderId),
	];
	if (partnerFilterId) {
		orderConditions.push(eq(labOrders.labPartnerId, partnerFilterId));
	}
	const [order] = await tx
		.select({ id: labOrders.id })
		.from(labOrders)
		.where(and(...orderConditions))
		.limit(1);
	if (!order) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			partnerFilterId
				? "Наряд-заказ не найден или не назначен этой лаборатории."
				: "Наряд-заказ не найден.",
		);
	}

	return tx
		.select()
		.from(labOrderRevisions)
		.where(
			and(
				eq(labOrderRevisions.organizationId, organizationId),
				eq(labOrderRevisions.labOrderId, orderId),
			),
		)
		.orderBy(asc(labOrderRevisions.revisionNumber));
}
