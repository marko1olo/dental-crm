import { and, eq, notInArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
	onTenantTxCommit,
	runDetachedInTenantCtx,
	withSavepoint,
	withTenantWriteCtx,
	type TenantDb,
} from "../../db/rls.js";
import { loadNonContactablePatients } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { appointments } from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { TelegramPostOpCarePipeline } from "../../services/telegram/TelegramPostOpCarePipeline.js";
import { syncRecallOnVisitCompleted } from "../../services/patients/recallSyncService.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { executeAutoBomWriteoff } from "../../services/treatmentConsumables/autoBomWriteoffService.js";

export interface VisitCompletionPayload {
	orgId: string;
	visit: {
		id: string;
		appointmentId?: string | null | undefined;
		patientId?: string | null | undefined;
		diagnosis?: string | null | undefined;
		treatmentPlan?: string | null | undefined;
		complaint?: string | null | undefined;
		objectiveStatus?: string | null | undefined;
		doctorSummary?: string | null | undefined;
	};
	doctorId?: string | null | undefined;
	log: FastifyBaseLogger;
	skipBomDeduction?: boolean | undefined;
	tx?: TenantDb | undefined;
}

export async function executeVisitCompletionSideEffects({
	orgId,
	visit,
	doctorId,
	log,
	skipBomDeduction,
	tx: externalTx,
}: VisitCompletionPayload): Promise<void> {
	const runEffects = async (tx: TenantDb) => {
			await withSavepoint(tx, async (spTx) => {
				if (visit.appointmentId) {
					const updatedAppointments = await spTx
						.update(appointments)
						.set({ status: "completed" })
						.where(
							and(
								eq(appointments.id, visit.appointmentId),
								eq(appointments.organizationId, orgId),
								notInArray(appointments.status, ["cancelled", "no_show"]),
							),
						)
						.returning({ id: appointments.id });
					if (updatedAppointments.length > 0) {
						const appointmentId = visit.appointmentId;
						onTenantTxCommit(() => {
							wsBroker.broadcastToOrganization(orgId, {
								type: "APPOINTMENT_UPDATED",
								payload: {
									appointmentId,
									visitId: visit.id,
									status: "completed",
								},
							});
						});
					}
				}
			});

			// Каноническое списание расходных материалов по техкартам (BOM - Мандаты 8e, 8v, 8bo)
			// Списание происходит строго 1 раз на сервере в транзакции с RLS (в SAVEPOINT, чтобы сбой BOM не отравил транзакцию)
			if (!skipBomDeduction) {
				try {
					await withSavepoint(tx, async (spTx) =>
						executeAutoBomWriteoff(spTx, {
							organizationId: orgId,
							visitId: visit.id,
							patientId: visit.patientId,
							userId: doctorId ?? null,
							allowOverdraft: true,
						}),
					);
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(orgId, {
							type: "INVENTORY_STOCK_CHANGED",
							payload: {
								visitId: visit.id,
								action: "auto_deduct",
							},
						});
					});
				} catch (bomErr) {
					log.warn(
						{ error: bomErr, visitId: visit.id },
						"Автоматическое списание по техкартам (BOM) завершилось с предупреждением (не блокирует подписание)",
					);
				}
			}

			// Post-commit scheduling avoids opening a nested PG pool connection inside an open transaction.
			if (visit.patientId) {
				const patientId = visit.patientId;
				const nonContactableReason = (
					await loadNonContactablePatients(tx, orgId, [patientId])
				).get(patientId);
				if (!nonContactableReason) {
					onTenantTxCommit(() => {
						void runDetachedInTenantCtx(orgId, async () => {
							await TelegramPostOpCarePipeline.schedulePostVisitSurveyIfNeeded({
								organizationId: orgId,
								clinicId: orgId,
								visitId: visit.id,
								patientId,
								doctorId: doctorId ?? null,
								appointmentId: visit.appointmentId,
								diagnosis: visit.diagnosis,
								treatmentPlan: visit.treatmentPlan,
								complaint: visit.complaint,
								objectiveStatus: visit.objectiveStatus,
								doctorSummary: visit.doctorSummary,
							});
						}).catch((postOpError) => {
							log.warn(
								{ error: postOpError, visitId: visit.id },
								"Не удалось автоматически поставить опрос после приёма (не блокирует подписание)",
							);
						});
					});
				}
			}

			onTenantTxCommit(() => {
				void enqueueVisitUnitMarginRecompute(orgId, visit.id, "visit_completed");
				void runDetachedInTenantCtx(orgId, async () => {
					await syncRecallOnVisitCompleted(orgId, visit.id);
				}).catch((err) => {
					log.warn(
						{ error: err, visitId: visit.id },
						"Фоновая синхронизация recall завершилась с ошибкой (не блокирует подписание)",
					);
				});
			});
	};

	if (externalTx) {
		await runEffects(externalTx);
	} else {
		await withTenantWriteCtx(orgId, runEffects);
	}
}
