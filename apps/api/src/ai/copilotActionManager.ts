/**
 * copilotActionManager.ts — Pending Action Registration & 2-Phase Confirmation Manager.
 *
 * Sweet Spot: ~220 lines.
 */

import { and, eq } from "drizzle-orm";
import { executeDentalTool, type DentalToolContext } from "./dentalTools.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { copilotPendingActions } from "../db/schema/copilot.js";
import { BoundedStringSet, BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { isPlainRecord, toPlainRecord } from "../lib/safeHttpJson.js";
import { aiLogger } from "./aiLogger.js";

export interface PendingAction {
	readonly sessionId: string;
	readonly callId: string;
	readonly toolName: string;
	readonly arguments: Record<string, unknown>;
	readonly createdAt: number;
	readonly organizationId?: string | undefined;
	readonly userId?: string | undefined;
}

export interface ActionManagerToolsRegistry {
	has?: (name: string) => boolean;
	call?: (
		ctx: ActionManagerContext,
		name: string,
		args: Record<string, unknown>,
	) => Promise<ActionToolResult>;
}

export interface ActionManagerContext {
	readonly organizationId: string;
	readonly clinicId?: string;
	readonly userId: string;
	readonly sessionId: string;
	readonly mode?: "autonomous" | "supervised" | "cautious";
	readonly permissions?: string[];
	readonly db?: unknown;
	readonly role?: string | undefined;
	readonly metadata?: Record<string, unknown>;
	readonly tools?: ActionManagerToolsRegistry | undefined;
}

export interface ActionToolResult {
	readonly ok: boolean;
	readonly data?: unknown;
	readonly error?: string;
	readonly executionTimeMs: number;
}

interface DentalToolResultEnvelope {
	success?: boolean | undefined;
	code?: string | undefined;
	error?: string | undefined;
	[key: string]: unknown;
}

function optionalNonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isDentalToolDb(value: unknown): value is NonNullable<DentalToolContext["db"]> {
	return (
		typeof value === "object" &&
		value !== null &&
		"select" in value &&
		typeof value.select === "function"
	);
}

function toDentalToolResultEnvelope(raw: unknown): DentalToolResultEnvelope {
	if (!isPlainRecord(raw)) return {};
	return {
		...raw,
		...(typeof raw.success === "boolean" ? { success: raw.success } : {}),
		...(typeof raw.code === "string" ? { code: raw.code } : {}),
		...(typeof raw.error === "string" ? { error: raw.error } : {}),
	};
}

export const COPILOT_ACTION_TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Manages pending actions requiring human-in-the-loop review or confirmation.
 * Backed by in-memory L1 cache + persistent PostgreSQL storage with tenant isolation.
 */
export class CopilotActionManager {
	private readonly pendingActions = new BoundedTtlMap<string, PendingAction>({
		maxEntries: 500,
		ttlMs: COPILOT_ACTION_TTL_MS,
	});
	private readonly pendingPersistPromises = new BoundedTtlMap<string, Promise<void>>({
		maxEntries: 500,
		ttlMs: 60_000,
	});
	private readonly inFlightConfirmations = new BoundedStringSet(500, 60_000);

	public registerPending(
		sessionId: string,
		callId: string,
		toolName: string,
		args: Record<string, unknown>,
		meta?: { organizationId?: string | undefined; userId?: string | undefined },
	): PendingAction {
		const action: PendingAction = {
			sessionId,
			callId,
			toolName,
			arguments: args,
			createdAt: Date.now(),
			organizationId: meta?.organizationId,
			userId: meta?.userId,
		};
		this.pendingActions.set(callId, action);

		// Asynchronously persist to PostgreSQL if organizationId is present
		if (meta?.organizationId) {
			const orgId = meta.organizationId;
			const expiresAt = new Date(action.createdAt + COPILOT_ACTION_TTL_MS);
			const persistPromise = withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(copilotPendingActions)
					.values({
						id: callId,
						sessionId,
						organizationId: orgId,
						userId: meta?.userId ?? null,
						toolName,
						arguments: args,
						status: "pending",
						createdAt: new Date(action.createdAt),
						expiresAt,
					})
					.onConflictDoUpdate({
						target: copilotPendingActions.id,
						set: {
							status: "pending",
							toolName,
							arguments: args,
							expiresAt,
						},
					});
			})
				.catch((err: unknown) => {
					aiLogger.warn("CopilotActionManager", "Failed to persist pending action to DB", err);
				})
				.finally(() => {
					if (this.pendingPersistPromises.get(callId) === persistPromise) {
						this.pendingPersistPromises.delete(callId);
					}
				});
			this.pendingPersistPromises.set(callId, persistPromise);
		}

		return action;
	}

	public getPending(callId: string): PendingAction | undefined {
		const action = this.pendingActions.get(callId);
		if (!action) return undefined;

		// Clean up expired actions older than 15 minutes
		if (Date.now() - action.createdAt > COPILOT_ACTION_TTL_MS) {
			this.pendingActions.delete(callId);
			return undefined;
		}

		return action;
	}

	public async resolvePending(
		callId: string,
		organizationId?: string,
	): Promise<PendingAction | undefined> {
		const pendingPersist = this.pendingPersistPromises.get(callId);
		if (pendingPersist) {
			await pendingPersist;
		}

		const cached = this.getPending(callId);
		if (cached) return cached;

		if (!organizationId) return undefined;

		try {
			const rows = await withTenantReadCtx(organizationId, async (tx) => {
				return tx
					.select()
					.from(copilotPendingActions)
					.where(
						and(
							eq(copilotPendingActions.id, callId),
							eq(copilotPendingActions.organizationId, organizationId),
							eq(copilotPendingActions.status, "pending"),
						),
					)
					.limit(1);
			});

			const row = rows[0];
			if (!row) return undefined;
			if (row.expiresAt.getTime() <= Date.now()) {
				return undefined;
			}

			const action: PendingAction = {
				sessionId: row.sessionId,
				callId: row.id,
				toolName: row.toolName,
				arguments: toPlainRecord(row.arguments),
				createdAt: row.createdAt.getTime(),
				organizationId: row.organizationId,
				userId: row.userId ?? undefined,
			};

			this.pendingActions.set(callId, action);
			return action;
		} catch (err: unknown) {
			aiLogger.warn("CopilotActionManager", "Failed to resolve pending action from DB", err);
			return undefined;
		}
	}

	public async confirmAction(
		ctx: ActionManagerContext,
		callId: string,
		modifiedArgs?: Record<string, unknown>,
	): Promise<ActionToolResult> {
		if (this.inFlightConfirmations.has(callId)) {
			return {
				ok: false,
				error: "Конфликт: действие уже подтверждено или находится в обработке",
				executionTimeMs: 0,
			};
		}

		this.inFlightConfirmations.add(callId);
		try {
			const action = await this.resolvePending(callId, ctx.organizationId);
			if (!action) {
				return {
					ok: false,
					error: "Запрос на действие не найден или истек срок ожидания",
					executionTimeMs: 0,
				};
			}

			const cachedSnapshot = this.pendingActions.get(callId);
			this.pendingActions.delete(callId);
			const effectiveArgs = modifiedArgs ?? action.arguments;

			// Атомарный SQL CAS: UPDATE copilot_pending_actions SET status = 'confirmed' WHERE id = ${callId} AND status = 'pending' RETURNING id
			if (ctx.organizationId) {
				try {
					let updatedRows = await withTenantWriteCtx(ctx.organizationId, async (tx) => {
						return tx
							.update(copilotPendingActions)
							.set({
								status: "confirmed",
								arguments: effectiveArgs,
								resolvedAt: new Date(),
							})
							.where(
								and(
									eq(copilotPendingActions.id, callId),
									eq(copilotPendingActions.organizationId, ctx.organizationId),
									eq(copilotPendingActions.status, "pending"),
								),
							)
							.returning({ id: copilotPendingActions.id });
					});

					// Fallback если экшен был зарегистрирован только в памяти и еще не сброшен в БД
					if ((!updatedRows || updatedRows.length === 0) && cachedSnapshot) {
						const expiresAt = new Date(cachedSnapshot.createdAt + COPILOT_ACTION_TTL_MS);
						updatedRows = await withTenantWriteCtx(ctx.organizationId, async (tx) => {
							const inserted = await tx
								.insert(copilotPendingActions)
								.values({
									id: callId,
									sessionId: cachedSnapshot.sessionId,
									organizationId: ctx.organizationId,
									userId: ctx.userId ?? null,
									toolName: cachedSnapshot.toolName,
									arguments: effectiveArgs,
									status: "confirmed",
									createdAt: new Date(cachedSnapshot.createdAt),
									expiresAt,
									resolvedAt: new Date(),
								})
								.onConflictDoNothing()
								.returning({ id: copilotPendingActions.id });

							if (inserted.length > 0) {
								return inserted;
							}

							return tx
								.update(copilotPendingActions)
								.set({
									status: "confirmed",
									arguments: effectiveArgs,
									resolvedAt: new Date(),
								})
								.where(
									and(
										eq(copilotPendingActions.id, callId),
										eq(copilotPendingActions.organizationId, ctx.organizationId),
										eq(copilotPendingActions.status, "pending"),
									),
								)
								.returning({ id: copilotPendingActions.id });
						});
					}

					if (!updatedRows || updatedRows.length === 0) {
						return {
							ok: false,
							error: "Конфликт: действие уже подтверждено или не находится в статусе ожидания",
							executionTimeMs: 0,
						};
					}
				} catch (dbErr: unknown) {
					aiLogger.warn("CopilotActionManager", "Failed to mark pending action as confirmed in DB", dbErr, {
						callId,
						organizationId: ctx.organizationId,
					});
					return {
						ok: false,
						error: dbErr instanceof Error ? dbErr.message : "Ошибка базы данных при подтверждении действия",
						executionTimeMs: 0,
					};
				}
			}

			const startTime = Date.now();
			// Execute with guardrail config overriding supervised requirement for this approved action
			const approvedCtx: ActionManagerContext = {
				...ctx,
				mode: "autonomous",
			};

			const serverAllowsDesktop =
				process.env.IS_DESKTOP_EXE === "true" ||
				process.env.WORKSTATION_MODE === "true";
			const resolvedRuntimeMode =
				serverAllowsDesktop && ctx.metadata?.runtimeMode === "desktop_native"
					? "desktop_native"
					: "web_browser";

			// 1. Canonical Dental Tools SSOT execution (Mandates 8e, 8s, 8wy)
			const dentalContext: DentalToolContext = {
				organizationId: ctx.organizationId,
				userId: ctx.userId,
				doctorId: ctx.userId,
				patientId:
					optionalNonEmptyString(effectiveArgs.patientId) ??
					optionalNonEmptyString(ctx.metadata?.patientId),
				activeVisitId:
					optionalNonEmptyString(effectiveArgs.visitId) ??
					optionalNonEmptyString(ctx.metadata?.activeVisitId),
				activeTooth:
					typeof effectiveArgs.toothNumber === "number"
						? effectiveArgs.toothNumber
						: typeof effectiveArgs.tooth === "number"
							? effectiveArgs.tooth
							: undefined,
				runtimeMode: resolvedRuntimeMode,
				localDropzonePath:
					typeof ctx.metadata?.localDropzonePath === "string"
						? ctx.metadata.localDropzonePath
						: undefined,
				db: isDentalToolDb(ctx.db) ? ctx.db : undefined,
				allowLocalExecution: resolvedRuntimeMode === "desktop_native",
			};

			try {
				const rawRes = await executeDentalTool(
					action.toolName,
					effectiveArgs,
					dentalContext,
				);
				const res = toDentalToolResultEnvelope(rawRes);
				const executionTimeMs = Date.now() - startTime;
				if (res.success === false) {
					// Fallback to legacy registry if tool not found in dentalTools
					if (
						res.code === "TOOL_NOT_FOUND" &&
						typeof ctx.tools?.has === "function" &&
						ctx.tools.has(action.toolName) &&
						typeof ctx.tools?.call === "function"
					) {
						return await ctx.tools.call(
							approvedCtx,
							action.toolName,
							effectiveArgs,
						);
					}
					return {
						ok: false,
						error: res.error || "Ошибка выполнения действия",
						data: res,
						executionTimeMs,
					};
				}
				return {
					ok: true,
					data: res,
					executionTimeMs,
				};
			} catch (err: unknown) {
				const executionTimeMs = Date.now() - startTime;
				// Fallback to legacy registry if error
				if (
					typeof ctx.tools?.has === "function" &&
					ctx.tools.has(action.toolName) &&
					typeof ctx.tools?.call === "function"
				) {
					try {
						return await ctx.tools.call(
							approvedCtx,
							action.toolName,
							effectiveArgs,
						);
					} catch (legacyErr: unknown) {
						aiLogger.warn("CopilotActionManager", "Legacy tool registry fallback failed", legacyErr);
					}
				}
				return {
					ok: false,
					error: err instanceof Error ? err.message : String(err),
					executionTimeMs,
				};
			}
		} finally {
			this.inFlightConfirmations.delete(callId);
		}
	}

	public rejectAction(
		callId: string,
		reason = "Действие отклонено пользователем",
		organizationId?: string,
	): { ok: boolean; reason: string } {
		const action = this.getPending(callId);

		this.pendingActions.delete(callId);

		// If organizationId or action.organizationId is available, update DB
		const orgId = organizationId ?? action?.organizationId;
		if (orgId) {
			withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.update(copilotPendingActions)
					.set({
						status: "rejected",
						rejectionReason: reason,
						resolvedAt: new Date(),
					})
					.where(
						and(
							eq(copilotPendingActions.id, callId),
							eq(copilotPendingActions.organizationId, orgId),
						),
					);
			}).catch((err: unknown) => {
				aiLogger.warn("CopilotActionManager", "Failed to persist rejected action to DB", err);
			});
		}

		if (!action && !organizationId) {
			return {
				ok: false,
				reason: "Запрос на действие не найден",
			};
		}

		return {
			ok: true,
			reason,
		};
	}

	public async rejectActionAsync(
		callId: string,
		reason = "Действие отклонено пользователем",
		organizationId?: string,
	): Promise<{ ok: boolean; reason: string }> {
		const action = await this.resolvePending(callId, organizationId);
		this.pendingActions.delete(callId);

		const orgId = organizationId ?? action?.organizationId;
		if (orgId) {
			try {
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx
						.update(copilotPendingActions)
						.set({
							status: "rejected",
							rejectionReason: reason,
							resolvedAt: new Date(),
						})
						.where(
							and(
								eq(copilotPendingActions.id, callId),
								eq(copilotPendingActions.organizationId, orgId),
							),
						);
				});
			} catch (err: unknown) {
				aiLogger.warn("CopilotActionManager", "Failed to reject pending action in DB", err);
			}
		}

		if (!action) {
			return {
				ok: false,
				reason: "Запрос на действие не найден",
			};
		}

		return {
			ok: true,
			reason,
		};
	}

	public clear(): void {
		this.pendingActions.clear();
		this.pendingPersistPromises.clear();
		this.inFlightConfirmations.clear();
	}
}

export const defaultCopilotActionManager = new CopilotActionManager();
