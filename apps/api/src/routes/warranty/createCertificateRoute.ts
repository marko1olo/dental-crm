import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	patientRecalls,
	patients,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { ensureInitialWarrantyCheckupCycleInTx } from "../../services/medlegal/warrantyCycleService.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { createCertificateBodySchema } from "./types.js";

class CrossTenantCertificateConflictError extends Error {
	constructor() {
		super("CertificateNumberConflict");
		this.name = "CrossTenantCertificateConflictError";
	}
}

class WarrantyReferenceNotFoundError extends Error {
	readonly errorCode: "PatientNotFound" | "VisitNotFound";

	constructor(
		errorCode: "PatientNotFound" | "VisitNotFound",
		message: string,
	) {
		super(message);
		this.name = "WarrantyReferenceNotFoundError";
		this.errorCode = errorCode;
	}
}

function getPgConstraintName(error: unknown): string | undefined {
	if (typeof error !== "object" || error === null) return undefined;
	const direct: unknown = Reflect.get(error, "constraint");
	if (typeof direct === "string") return direct;
	for (const nestedKey of ["cause", "originalError", "driverError"] as const) {
		const nested: unknown = Reflect.get(error, nestedKey);
		if (typeof nested === "object" && nested !== null) {
			const nestedConstraint: unknown = Reflect.get(nested, "constraint");
			if (typeof nestedConstraint === "string") return nestedConstraint;
		}
	}
	return undefined;
}

export function registerCreateCertificateRoute(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/warranty/certificates",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		onHandlerError: (err, reply) => {
			if (err instanceof CrossTenantCertificateConflictError) {
				reply.code(409).send({
					error: "CertificateNumberConflict",
					message: "Гарантийный сертификат с таким номером уже зарегистрирован.",
				});
				return true;
			}
			if (err instanceof WarrantyReferenceNotFoundError) {
				reply.code(404).send({
					error: err.errorCode,
					message: err.message,
				});
				return true;
			}
			const pgCode = getPgErrorCode(err);
			if (pgCode === "23505") {
				reply.code(409).send({
					error: "CertificateNumberConflict",
					message: "Гарантийный сертификат с таким номером уже зарегистрирован.",
				});
				return true;
			}
			if (pgCode === "23503") {
				const constraint = getPgConstraintName(err);
				if (constraint?.includes("patient_id")) {
					reply.code(404).send({
						error: "PatientNotFound",
						message: "Пациент не найден в этой клинике.",
					});
					return true;
				}
				if (constraint?.includes("visit_id")) {
					reply.code(404).send({
						error: "VisitNotFound",
						message: "Визит не найден в этой клинике.",
					});
					return true;
				}
			}
			return false;
		},
		handler: async ({ organizationId, principal, req, reply, tx }) => {
			const parsed = createCertificateBodySchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Проверьте данные гарантийного паспорта.",
					issues: parsed.error.issues,
				});
			}

			const data = parsed.data;
			const [ownedPatient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.id, data.patientId),
						eq(patients.organizationId, organizationId),
					),
				)
				.limit(1);
			if (!ownedPatient) {
				throw new WarrantyReferenceNotFoundError(
					"PatientNotFound",
					"Пациент не найден в этой клинике.",
				);
			}

			if (data.visitId) {
				const [ownedVisit] = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(
						and(
							eq(visits.id, data.visitId),
							eq(visits.organizationId, organizationId),
							eq(visits.patientId, data.patientId),
						),
					)
					.limit(1);
				if (!ownedVisit) {
					throw new WarrantyReferenceNotFoundError(
						"VisitNotFound",
						"Визит не найден в этой клинике.",
					);
				}
			}

			const issuedAtDate = data.issuedAt ? new Date(data.issuedAt) : new Date();

			// Точное календарное добавление месяцев в часовом поясе клиники без потери дней
			let cachedClinicTz: string | null = null;
			const getClinicTz = async (): Promise<string> => {
				if (!cachedClinicTz) {
					cachedClinicTz = resolveClinicTimeZone(
						await clinicTimeZone(organizationId, tx),
					);
				}
				return cachedClinicTz;
			};

			const expiresAtDate = data.expiresAt
				? new Date(data.expiresAt)
				: addCalendarMonthsInClinicTz(
						issuedAtDate,
						data.warrantyMonths,
						await getClinicTz(),
					);

			const nextRecallDate = data.nextRecallDate
				? new Date(data.nextRecallDate)
				: addCalendarMonthsInClinicTz(issuedAtDate, 6, await getClinicTz());

			const normalizedItems = data.items.map((it) => {
				const title = it.clinicalWorkTitle || it.name || it.restorationType || "Стоматологическая работа";
				const lowerTitle = title.toLowerCase();
				const explicitCategory = it.category?.trim();
				const isOrthopedicOrImplantTitle =
					/(коронк|винир|протез|вкладк|имплант|мост|абатмент|cad\/cam|циркон|e\.max|ортопед)/i.test(
						lowerTitle,
					);
				const isTherapyTitle =
					/(пломб|кариес|реставрац|эндодонт|канал|терап|гигиен|чистк)/i.test(lowerTitle);
				const effectiveCategory =
					explicitCategory ||
					(isOrthopedicOrImplantTitle
						? /(имплант|абатмент)/i.test(lowerTitle)
							? "implantology"
							: "orthopedics"
						: isTherapyTitle
							? "therapy"
							: "therapy");

				const tooth = it.toothNumber !== undefined ? String(it.toothNumber) : (it.tooth !== undefined ? String(it.tooth) : "—");
				const mat =
					it.material?.trim() ||
					it.materialName?.trim() ||
					null;
				const shade =
					it.color?.trim() ||
					it.shade?.trim() ||
					it.vitaShade?.trim() ||
					null;
				const lot = it.lot?.trim() || it.lotNumber?.trim() || it.batchCode?.trim() || null;
				return {
					id: it.id || generateUuidV7(),
					name: title,
					clinicalWorkTitle: title,
					category: effectiveCategory,
					tooth,
					toothNumber: tooth,
					surface: it.surface,
					material: mat,
					materialName: mat,
					color: shade,
					shade,
					vitaShade: shade,
					shadeStump: it.shadeStump ?? null,
					lot,
					lotNumber: lot,
					batchCode: lot,
					restorationType: it.restorationType || title,
					laboratoryName: it.laboratoryName?.trim() || null,
					cementationProtocol: it.cementationProtocol?.trim() || null,
					warrantyMonths: it.warrantyMonths ?? data.warrantyMonths,
					serviceLifeMonths: it.serviceLifeMonths ?? data.serviceLifeMonths,
					notes: it.notes,
				};
			});

			const hasLabItems = normalizedItems.some(
				(item) =>
					item.category === "orthopedics" ||
					item.category === "prosthetics" ||
					item.category === "implantology",
			);

			const [cert] = await tx
				.insert(warrantyCertificates)
						.values({
							organizationId,
							patientId: data.patientId,
							visitId: data.visitId || null,
							certificateNumber: data.certificateNumber,
							status: data.status,
							itemsJson: normalizedItems,
							warrantyMonths: data.warrantyMonths,
							serviceLifeMonths: data.serviceLifeMonths,
							issuedAt: issuedAtDate,
							expiresAt: expiresAtDate,
							nextRecallDate,
							integritySha256: data.integritySha256,
							notes: data.notes || null,
							createdAt: new Date(),
							updatedAt: new Date(),
						})
						.onConflictDoUpdate({
							target: [
								warrantyCertificates.organizationId,
								warrantyCertificates.certificateNumber,
							],
							set: {
								status: data.status,
								itemsJson: normalizedItems,
								warrantyMonths: data.warrantyMonths,
								serviceLifeMonths: data.serviceLifeMonths,
								expiresAt: expiresAtDate,
								nextRecallDate,
								integritySha256: data.integritySha256,
								notes: data.notes || null,
								updatedAt: new Date(),
							},
							setWhere: eq(warrantyCertificates.patientId, data.patientId),
						})
						.returning();

					if (!cert) {
						throw new CrossTenantCertificateConflictError();
					}

					const recallReason = `Контрольный осмотр по гарантийному паспорту ${data.certificateNumber}`;
					const recallCohortType = hasLabItems ? "orthopedic_warranty" : "clinical_warranty";
					const existingRecalls = await tx
						.select()
						.from(patientRecalls)
						.where(
							and(
								eq(patientRecalls.organizationId, organizationId),
								eq(patientRecalls.patientId, data.patientId),
								or(
									eq(patientRecalls.warrantyCertificateId, cert.id),
									and(
										isNull(patientRecalls.warrantyCertificateId),
										eq(patientRecalls.reason, recallReason),
									),
								),
							),
						)
						.orderBy(desc(patientRecalls.createdAt), desc(patientRecalls.id));

					const activeRecall =
						existingRecalls.find((r) => r.status === "pending") ??
						existingRecalls.find(
							(r) =>
								r.completedAt === null &&
								r.status !== "completed" &&
								r.status !== "cancelled",
						);
					const hasCompletedRecall = existingRecalls.some(
						(r) => r.status === "completed" || r.completedAt !== null,
					);

					let rec: typeof patientRecalls.$inferSelect | undefined;
					if (activeRecall) {
						const [updatedRecall] = await tx
							.update(patientRecalls)
							.set({
								doctorId: activeRecall.doctorId ?? principal.userId ?? null,
								reason: recallReason,
								cohortType: recallCohortType,
								dueDate: nextRecallDate,
								warrantyCertificateId: cert.id,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(patientRecalls.organizationId, organizationId),
									eq(patientRecalls.id, activeRecall.id),
								),
							)
							.returning();
						rec = updatedRecall ?? activeRecall;
					} else if (!hasCompletedRecall) {
						const [insertedRecall] = await tx
							.insert(patientRecalls)
							.values({
								organizationId,
								patientId: data.patientId,
								doctorId: principal.userId || null,
								reason: recallReason,
								cohortType: recallCohortType,
								status: "pending",
								dueDate: nextRecallDate,
								warrantyCertificateId: cert.id,
								notes: `Автоматически запланирован при выдаче гарантийного паспорта ${data.certificateNumber}`,
								createdAt: new Date(),
								updatedAt: new Date(),
							})
							.returning();
						rec = insertedRecall;
					}

					if (rec) {
						await ensureInitialWarrantyCheckupCycleInTx(tx, {
							organizationId,
							certificateId: cert.id,
							patientId: data.patientId,
							patientRecallId: rec.id,
							nextRecallDate,
							syncWindowIfScheduled: Boolean(activeRecall),
						});
						const recallForEvent = rec;
						onTenantTxCommit(() => {
							wsBroker.broadcastToOrganization(organizationId, {
								type: "PATIENT_RECALL_UPDATED",
								payload: {
									recallId: recallForEvent.id,
									patientId: data.patientId,
									status: recallForEvent.status,
									dueDate: nextRecallDate.toISOString(),
									updatedAt: new Date().toISOString(),
								},
							});
						});
					}

			const createdCert = cert;
			const createdRecall = rec ?? null;

			const responsePayload = {
				success: true,
				data: {
					certificate: createdCert,
					recall: createdRecall,
				},
				certificate: createdCert,
				recall: createdRecall,
			};

			return reply.code(201).send(responsePayload);
		},
	});
}
