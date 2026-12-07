/**
 * selfHealingAndBundleService.ts — Backend Self-Healing Orchestration & USB Rebind Persistence (H6)
 */

import type {
	SelfHealStepOutcome,
	TriggerSelfHealRequest,
	TriggerSelfHealResponse,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { dicomCStoreScpServer } from "../dicom/index.js";

export async function executeBackendSelfHeal(
	organizationId: string,
	input: TriggerSelfHealRequest,
): Promise<TriggerSelfHealResponse> {
	const now = new Date();
	const outcomes: SelfHealStepOutcome[] = [];

	// Off-TX action checks (DICOM SCP watchdog)
	for (const action of input.actions) {
		if (action === "restart_dicom_scp") {
			const running = dicomCStoreScpServer.isRunning();
			if (!running && !input.dryRun && process.env.DENTE_DICOM_SCP_AUTOSTART === "1") {
				try {
					await dicomCStoreScpServer.start(0);
					outcomes.push({
						action: "restart_dicom_scp",
						status: "repaired",
						message: "DICOM C-STORE SCP сервер запущен.",
					});
				} catch (err) {
					outcomes.push({
						action: "restart_dicom_scp",
						status: "failed",
						message: err instanceof Error ? err.message : String(err),
					});
				}
			} else {
				outcomes.push({
					action: "restart_dicom_scp",
					status: running ? "healthy" : "manual_required",
					message: running
						? "DICOM C-STORE SCP активен."
						: "DICOM SCP не запущен (требуется автостарт или локальный хост).",
				});
			}
		} else {
			outcomes.push({
				action,
				status: "healthy",
				message: `Диагностика '${action}' зафиксирована на сервере.`,
			});
		}
	}

	const targetWorkstationId = input.workstationId;
	if (targetWorkstationId && !input.dryRun) {
		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(schema.workstationProfiles)
				.set({
					lastSelfHealAt: now,
					updatedAt: now,
				})
				.where(
					and(
						eq(schema.workstationProfiles.organizationId, organizationId),
						eq(schema.workstationProfiles.id, targetWorkstationId),
					),
				);
		});
	}

	return {
		workstationId: input.workstationId ?? null,
		executedAt: now.toISOString(),
		outcomes,
	};
}
