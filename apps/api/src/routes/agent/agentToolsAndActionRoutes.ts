/**
 * agentToolsAndActionRoutes.ts — Tool Execution, Catalog & 2-Phase HITL Confirmations
 * Mandate 8b: Submodule decomposed from monolith agentRoutes.ts (< 300 lines).
 * T.A.R.S. Safety: Zero fallback to fake zero-UUID. Strictly 401 Unauthorized if unauthenticated.
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { getDoctorPreferencesFromDb } from "../../db/doctorPreferencesQuery.js";
import { clinics, organizations } from "../../db/schema/auth.js";
import {
	getDentalTools,
	getDentalToolEntry,
	executeDentalTool,
	isDestructiveDentalTool,
	isHardLockedDentalTool,
	normalizeToolName,
	type DentalToolContext,
} from "../../ai/dentalTools.js";
import { schemaAcceptsKey } from "../../ai/dentalTools/crmCoreMetaTools.js";
import {
	computeNewTaintLabels,
	getSessionTaintLabels,
	hydrateSessionUntrustedTaintFromDb,
	isSessionUntrustedTainted,
	isTaintLockedToolAction,
	persistSessionUntrustedTaintInTx,
} from "../../ai/c1c4/untrustedDataGuard.js";
import { findCrmActionSpec } from "../../ai/harness/discovery/index.js";
import {
	HARD_LOCK_TOOLS,
	isHardLockedMultiplexerAction,
} from "../../ai/harness/toolDispatcher.js";
import { defaultCopilotActionManager } from "../../ai/copilotActionManager.js";
import { listUndoItemsForBatch } from "../../ai/harness/aiUndoLedgerService.js";
import {
	ensureValidUuid,
	isForeignUserSession,
	UUID_REGEX,
} from "../../ai/session/copilotSessionTypes.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
import { generateUuidV7 } from "../../services/lanMeshModules/lanMeshEnvelope.pure.js";
import { isDesktopAttested, resolveRuntimeMode } from "./agentChatRoutes.js";

const agentActionBodySchema = z
	.object({
		sessionId: z.string().optional(),
		callId: z.string().trim().min(1).optional(),
		decision: z.enum(["confirm", "reject"]).optional(),
		reason: z.string().max(2000).optional(),
		modifiedArgs: z.record(z.unknown()).optional(),
		confirmed: z.boolean().optional(),
		toolName: z.string().trim().min(1).optional(),
		tool: z.string().trim().min(1).optional(),
		args: z.record(z.unknown()).optional(),
		arguments: z.record(z.unknown()).optional(),
		runtimeMode: z
			.enum(["web_browser", "desktop_native", "android_capacitor", "chairside_tablet", "mobile_tablet"])
			.optional(),
		localDropzonePath: z.string().max(500).optional(),
		patientId: z.string().uuid().nullish(),
		visitId: z.string().uuid().nullish(),
	})
	.strict();

function resolveActionErrorStatusCode(
	errorCode: string | undefined,
	errorMessage: string | undefined,
): number {
	if (errorCode === "DESKTOP_DENIED" || errorCode === "FORBIDDEN_ROLE" || errorCode === "SOLO_MODE_HIDDEN") return 403;
	if (errorCode === "TOOL_NOT_FOUND" || errorCode === "NOT_FOUND") return 404;
	if (errorCode === "CONFLICT") return 409;
	if (errorMessage) {
		if (errorMessage.includes("может только врач") || errorMessage.includes("недоступно для роли")) {
			return 403;
		}
		if (
			errorMessage.includes("Конфликт") ||
			errorMessage.includes("уже подтверждено")
		) {
			return 409;
		}
		if (errorMessage.includes("не найден") || errorMessage.includes("истек срок")) {
			return 404;
		}
	}
	return 400;
}

export function isActionToolResultSuccess(
	toolResult: Record<string, unknown> | null,
): boolean {
	if (!toolResult) return true;
	return (
		toolResult.success !== false &&
		toolResult.ok !== false &&
		toolResult.status !== "failed" &&
		toolResult.status !== "error" &&
		typeof toolResult.error !== "string"
	);
}

export async function registerAgentToolsAndActionRoutes(
	server: FastifyInstance,
): Promise<void> {
	// ─── GET /api/agent/tools ──────────────────────────────────────────────────
	defineStreamRoute(server, {
		method: "GET",
		path: "/api/agent/tools",
		permission: "agent.read",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async ({ request }) => {
			const runtimeMode = resolveRuntimeMode(request);
			const tools = getDentalTools(runtimeMode);

			return {
				tools,
				count: tools.length,
				runtimeMode,
			};
		},
	});

	// ─── ACTION CONFIRMATION & DIRECT EXECUTION (TWO-PHASE GUARD & HITL) ──────
	const actionEndpoints = [
		"/api/agent/action",
		"/api/agent/confirm",
	];

	for (const endpoint of actionEndpoints) {
		defineStreamRoute(server, {
			method: "POST",
			path: endpoint,
			permission: "agent.write",
			authOptions: {
				requireStaffToken: true,
				allowClinicTokenWithoutStaff: false,
			},
			handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
				const userId = principal.userId;
				if (!userId) {
					return reply.code(401).send({
						error: "StaffAuthRequired",
						message: "Необходима авторизация врача для выполнения клинического действия",
					});
				}

				const parsedBody = agentActionBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры выполнения действия",
						details: parsedBody.error.format(),
					});
				}

				const body = parsedBody.data;
				const rawSessionId = body.sessionId?.trim();
				const hasExplicitValidSessionId = Boolean(rawSessionId && UUID_REGEX.test(rawSessionId));
				const sessionId = ensureValidUuid(rawSessionId);
				const runtimeMode = resolveRuntimeMode(request, body.runtimeMode);
				const desktopAttested = isDesktopAttested(request);
				const allowLocalExecution = runtimeMode === "desktop_native" && desktopAttested;
				const callId = body.callId;
				const readSessionSecurityState = async (
					targetSessionId: string,
				): Promise<{ readonly tainted: boolean; readonly foreignOwner: boolean }> => {
					if (!UUID_REGEX.test(targetSessionId)) {
						return {
							tainted: isSessionUntrustedTainted(targetSessionId),
							foreignOwner: false,
						};
					}
					const hydrated = await runReadTx((tx) =>
						hydrateSessionUntrustedTaintFromDb(tx, organizationId, targetSessionId),
					);
					return {
						tainted: hydrated.tainted,
						foreignOwner: hydrated.found && isForeignUserSession(hydrated.userId, userId),
					};
				};
				const persistTaintDeltaIfChanged = async (
					targetSessionId: string,
					beforeLabels: readonly string[],
				): Promise<void> => {
					if (!UUID_REGEX.test(targetSessionId)) return;
					const newLabels = computeNewTaintLabels(
						beforeLabels,
						getSessionTaintLabels(targetSessionId),
					);
					if (newLabels.length === 0) return;
					try {
						await runWriteTx((tx) =>
							persistSessionUntrustedTaintInTx(
								tx,
								organizationId,
								targetSessionId,
								newLabels,
								{ userId, runtimeMode },
							),
						);
					} catch (taintErr: unknown) {
						request.log.error(
							{ err: taintErr, organizationId, sessionId: targetSessionId },
							"[agentToolsAndActionRoutes] Failed to persist session taint labels",
						);
					}
				};
				const rawIdempotencyHeader = request.headers["idempotency-key"];
				const requestIdempotencyKey =
					typeof rawIdempotencyHeader === "string" && rawIdempotencyHeader.trim().length >= 8
						? rawIdempotencyHeader.trim()
						: undefined;

				let effectiveLocalDropzonePath = body.localDropzonePath;
				if (!effectiveLocalDropzonePath && allowLocalExecution) {
					const prefRecord = await runReadTx((tx) =>
						getDoctorPreferencesFromDb(organizationId, userId, tx),
					);
					const prefs = toPlainRecord(prefRecord?.preferences);
					const copilotSettings = isPlainRecord(prefs.copilotSettings)
						? prefs.copilotSettings
						: undefined;
					if (
						typeof copilotSettings?.localDropzonePath === "string" &&
						copilotSettings.localDropzonePath.trim().length > 0
					) {
						effectiveLocalDropzonePath = copilotSettings.localDropzonePath.trim();
					}
				}

				const { clinicMode, clinicTimezone } = await runReadTx(async (tx) => {
					const [orgRow] = await tx
						.select({ clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, organizationId))
						.limit(1);
					const [clinicRow] = await tx
						.select({ timezone: clinics.timezone })
						.from(clinics)
						.where(eq(clinics.organizationId, organizationId))
						.limit(1);
					return {
						clinicMode: orgRow?.clinicMode ?? undefined,
						clinicTimezone: clinicRow?.timezone ?? undefined,
					};
				});

				// 1. Two-phase HITL confirmation / rejection via copilotActionManager (no held PG TX during tool I/O)
				if (callId) {
					const decision = body.decision ?? (body.confirmed !== false ? "confirm" : "reject");

					if (decision === "confirm") {
						const pendingAction = await defaultCopilotActionManager.resolvePending(
							callId,
							organizationId,
							runReadTx,
						);
						const effectivePendingSessionId = pendingAction?.sessionId ?? sessionId;
						const pendingSessionState = await readSessionSecurityState(effectivePendingSessionId);
						if (pendingSessionState.foreignOwner) {
							return reply.code(403).send({
								ok: false,
								error: "Forbidden",
								message: "Нет доступа к диалогу другого сотрудника",
							});
						}
						const confirmUndoBatchId = generateUuidV7();
						const beforeConfirmTaint = getSessionTaintLabels(effectivePendingSessionId);
						const result = await defaultCopilotActionManager.confirmAction(
							{
								organizationId,
								clinicId: organizationId,
								userId,
								role: principal.role,
								sessionId: effectivePendingSessionId,
								mode: "autonomous",
								metadata: {
									runtimeMode,
									desktopAttested,
									untrustedDataTainted: pendingSessionState.tainted,
									clinicMode,
									clinicTimezone,
									patientId: body.patientId,
									activeVisitId: body.visitId,
									undoBatchId: confirmUndoBatchId,
									localDropzonePath: effectiveLocalDropzonePath,
									...(requestIdempotencyKey ? { idempotencyKey: requestIdempotencyKey } : {}),
								},
							},
							callId,
							body.modifiedArgs,
							{ runReadTx, runWriteTx },
						);
						await persistTaintDeltaIfChanged(effectivePendingSessionId, beforeConfirmTaint);
						if (!result.ok) {
							const dataEnvelope = isPlainRecord(result.data) ? result.data : undefined;
							const envelopeCode =
								typeof dataEnvelope?.code === "string" ? dataEnvelope.code : undefined;
							const statusCode = resolveActionErrorStatusCode(
								envelopeCode,
								result.error,
							);
							return reply.code(statusCode).send({
								ok: false,
								result: result.data,
								data: result.data,
								error: result.error ?? "Не удалось подтвердить действие",
							});
						}
						let recordedUndoCount = 0;
						try {
							const undoItems = await runReadTx((tx) =>
								listUndoItemsForBatch(tx, organizationId, confirmUndoBatchId),
							);
							recordedUndoCount = undoItems.length;
						} catch (undoErr) {
							request.log.warn(
								{ err: undoErr, organizationId, confirmUndoBatchId },
								"[agentToolsAndActionRoutes] Failed to inspect confirmAction undo batch",
							);
						}
						return reply.code(200).send({
							ok: true,
							result: result.data,
							data: result.data,
							...(recordedUndoCount > 0
								? { undoBatchId: confirmUndoBatchId, undoItemCount: recordedUndoCount }
								: {}),
						});
					}

					const rejection = await defaultCopilotActionManager.rejectActionAsync(
						callId,
						body.reason ?? "Отклонено пользователем",
						organizationId,
						userId,
						{ runReadTx, runWriteTx },
					);
					if (!rejection.ok) {
						const rejectStatus = rejection.reason.includes("только врач") ? 403 : 404;
						return reply.code(rejectStatus).send({
							ok: false,
							rejected: false,
							error: rejectStatus === 403 ? "Forbidden" : "NotFound",
							message: rejection.reason,
						});
					}
					return reply.code(200).send({
						ok: true,
						rejected: true,
						reason: rejection.reason,
					});
				}

				const directToolName = body.toolName || body.tool;

				// 2. Direct tool execution via Canonical SSOT executeDentalTool
				if (directToolName) {
					const canonicalTool = normalizeToolName(directToolName);
					const effectiveArgs: Record<string, unknown> = {
						...(body.args || body.arguments || body.modifiedArgs || {}),
					};
					// Never let untrusted nested args self-confirm a direct execution.
					delete effectiveArgs.confirmed;
					if (canonicalTool === "crm_call" && isPlainRecord(effectiveArgs.args)) {
						effectiveArgs.args = { ...effectiveArgs.args };
						delete effectiveArgs.args.confirmed;
					}

					const crmSpec =
						canonicalTool === "crm_call" &&
						typeof effectiveArgs.domain === "string" &&
						typeof effectiveArgs.action === "string"
							? findCrmActionSpec(effectiveArgs.domain, effectiveArgs.action)
							: undefined;
					const isHardLocked =
						HARD_LOCK_TOOLS.has(canonicalTool) ||
						isHardLockedMultiplexerAction(canonicalTool, effectiveArgs) ||
						isHardLockedDentalTool(canonicalTool, effectiveArgs) ||
						crmSpec?.riskLevel === "hard_lock";
					if (isHardLocked) {
						return reply.code(403).send({
							ok: false,
							code: "CONFIRMATION_REQUIRED",
							error: "ConfirmationRequired",
							requiresCallId: true,
							message: "Действие с высоким риском требует двухфазного подтверждения врача через callId",
						});
					}

					const isDestructive =
						crmSpec !== undefined
							? crmSpec.riskLevel !== "read"
							: isDestructiveDentalTool(canonicalTool, effectiveArgs);
					const requiresTaintGuard =
						crmSpec !== undefined
							? crmSpec.taintLocked
							: isTaintLockedToolAction(canonicalTool, effectiveArgs);
					if ((requiresTaintGuard || isDestructive) && rawSessionId !== undefined && !hasExplicitValidSessionId) {
						return reply.code(400).send({
							ok: false,
							error: "ValidationError",
							message: "Некорректный идентификатор сессии для проверки безопасности действия",
						});
					}
					if (requiresTaintGuard && !hasExplicitValidSessionId) {
						return reply.code(400).send({
							ok: false,
							code: "SESSION_ID_REQUIRED",
							error: "ValidationError",
							message: "Укажите корректный идентификатор сессии для выполнения чувствительного действия",
						});
					}
					const directSessionState = hasExplicitValidSessionId
						? await readSessionSecurityState(sessionId)
						: { tainted: isSessionUntrustedTainted(sessionId), foreignOwner: false };
					if (directSessionState.foreignOwner) {
						return reply.code(403).send({
							ok: false,
							error: "Forbidden",
							message: "Нет доступа к диалогу другого сотрудника",
						});
					}
					const sessionTainted = directSessionState.tainted;
					const isTaintLocked =
						sessionTainted && (requiresTaintGuard || isDestructive);
					if (isTaintLocked) {
						return reply.code(403).send({
							ok: false,
							code: "TAINT_LOCKED",
							error: "TaintLocked",
							requiresCallId: true,
							message: "После чтения внешних данных действие требует подтверждения врача через callId",
						});
					}

					if (isDestructive && !desktopAttested && runtimeMode === "desktop_native") {
						return reply.code(403).send({
							ok: false,
							code: "DESKTOP_DENIED",
							error: "DesktopAttestationRequired",
							message: "Не подтверждена подпись локального рабочего места для выполнения действия",
						});
					}

					if (isDestructive && body.confirmed !== true) {
						return reply.code(403).send({
							ok: false,
							error: "ConfirmationRequired",
							message: "Действие требует подтверждения врача (передайте confirmed: true или callId)",
						});
					}

					const targetEntry = getDentalToolEntry(canonicalTool);
					const nestedAction =
						typeof effectiveArgs.action === "string" ? effectiveArgs.action : undefined;
					if (
						body.confirmed === true &&
						schemaAcceptsKey(targetEntry?.schema, "confirmed", nestedAction)
					) {
						effectiveArgs.confirmed = true;
					}
					if (
						requestIdempotencyKey &&
						schemaAcceptsKey(targetEntry?.schema, "idempotencyKey", nestedAction) &&
						effectiveArgs.idempotencyKey === undefined
					) {
						effectiveArgs.idempotencyKey = requestIdempotencyKey;
					}

					if (typeof effectiveArgs.patientId === "string" && !UUID_REGEX.test(effectiveArgs.patientId)) {
						return reply.code(400).send({
							ok: false,
							error: "ValidationError",
							message: "Некорректный UUID пациента в аргументах инструмента",
						});
					}
					if (typeof effectiveArgs.visitId === "string" && !UUID_REGEX.test(effectiveArgs.visitId)) {
						return reply.code(400).send({
							ok: false,
							error: "ValidationError",
							message: "Некорректный UUID приёма в аргументах инструмента",
						});
					}

					const directUndoBatchId = generateUuidV7();
					const dentalContext: DentalToolContext = {
						organizationId,
						userId,
						doctorId: userId,
						userRole: principal.role,
						clinicMode,
						clinicTimezone,
						copilotSessionId: sessionId,
						undoBatchId: directUndoBatchId,
						untrustedDataTainted: sessionTainted,
						patientId: (typeof effectiveArgs.patientId === "string" ? effectiveArgs.patientId : undefined) || body.patientId || undefined,
						activeVisitId: (typeof effectiveArgs.visitId === "string" ? effectiveArgs.visitId : undefined) || body.visitId || undefined,
						activeTooth: typeof effectiveArgs.toothNumber === "number"
							? effectiveArgs.toothNumber
							: typeof effectiveArgs.tooth === "number"
								? effectiveArgs.tooth
								: undefined,
						runtimeMode,
						localDropzonePath: effectiveLocalDropzonePath,
						allowLocalExecution,
					};

					const beforeDirectTaint = getSessionTaintLabels(sessionId);
					try {
						const rawToolResult = await executeDentalTool(canonicalTool, effectiveArgs, dentalContext);
						const toolResult = isPlainRecord(rawToolResult) ? rawToolResult : null;
						const toolError = typeof toolResult?.error === "string" ? toolResult.error : undefined;
						const toolCode = typeof toolResult?.code === "string" ? toolResult.code : undefined;
						const toolMessage = typeof toolResult?.message === "string" ? toolResult.message : undefined;
						const isSuccess = isActionToolResultSuccess(toolResult);

						if (!isSuccess) {
							const errorStatusCode = resolveActionErrorStatusCode(toolCode, toolError ?? toolMessage);
							return reply.code(errorStatusCode).send({
								ok: false,
								result: rawToolResult,
								data: rawToolResult,
								error: toolError ?? toolMessage ?? "Ошибка выполнения инструмента",
							});
						}

						let recordedUndoCount = 0;
						try {
							const undoItems = await runReadTx((tx) =>
								listUndoItemsForBatch(tx, organizationId, directUndoBatchId),
							);
							recordedUndoCount = undoItems.length;
						} catch (undoErr) {
							request.log.warn(
								{ err: undoErr, organizationId, directUndoBatchId },
								"[agentToolsAndActionRoutes] Failed to inspect direct action undo batch",
							);
						}

						return reply.code(200).send({
							ok: true,
							result: rawToolResult,
							data: rawToolResult,
							error: toolError,
							...(recordedUndoCount > 0
								? { undoBatchId: directUndoBatchId, undoItemCount: recordedUndoCount }
								: {}),
						});
					} catch (err: unknown) {
						request.log.error({ err, toolName: canonicalTool }, "[agentToolsAndActionRoutes] Tool execution failed");
						return reply.code(500).send({
							ok: false,
							error: "InternalServerError",
							message: "Не удалось выполнить действие. Повторите попытку.",
						});
					} finally {
						await persistTaintDeltaIfChanged(sessionId, beforeDirectTaint);
					}
				}

				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректный формат: укажите callId или toolName",
				});
			},
		});
	}
}
