import fs from "node:fs/promises";
import path from "node:path";
import { isValidUuid } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { scheduleBackgroundPhotoTriage } from "../../ai/vision/photoTriageVisionService.js";
import { definePublicRoute } from "../../core/routeFactories.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../db/rls.js";
import { attachments, systemBackgroundJobs } from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { loadPhotoBridgeSession, sessionsMap } from "./photoBridgeSessionStore.js";
import {
	PHOTO_BRIDGE_QUEUE,
	type PhotoBridgeSession,
	type PhotoBridgeUploadedItem,
	photoBridgeSessionSchema,
	tokenParamSchema,
} from "./photoBridgeTypes.js";
import { processIncomingPhotoUpload } from "./photoBridgeUploadProcessor.js";

export function registerPhotoBridgeUploadRoute(app: FastifyInstance): void {
	/**
	 * Загрузка снимка со смартфона врача
	 * POST /api/photo-bridge/upload/:token
	 * Поддерживает как multipart/raw бинарные потоки, так и JSON payload
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/photo-bridge/upload/:token",
		bodyLimit: 26 * 1024 * 1024,
		handler: async ({ request, reply }) => {
			const paramParse = tokenParamSchema.safeParse(request.params);
			if (!paramParse.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат токена QR-сессии.",
				});
			}
			const { token } = paramParse.data;
			const session = await loadPhotoBridgeSession(token, request.log);

			if (!session || session.expiresAt <= Date.now()) {
				return reply.code(410).send({
					error: "SessionExpired",
					message: "Время сессии истекло. Обновите QR-код на экране монитора врача.",
				});
			}

			const idempotencyKey = extractIdempotencyKey(request);
			const processed = await processIncomingPhotoUpload(request);
			if (!processed.ok) {
				return reply.code(processed.statusCode).send({
					error: processed.error,
					message: processed.message,
				});
			}

			const {
				storageFilename,
				storagePath,
				filename,
				normalizedMime,
				sha256,
				uploadedSizeBytes,
				slotId,
				triageImageBuffer,
			} = processed;

			// Создаём запись в attachments в PostgreSQL 18 под RLS-контекстом клиники
			let attachment: typeof attachments.$inferSelect | undefined;
			let persistedPhotoItem: PhotoBridgeUploadedItem | undefined;
			let replayedPhotoItem: PhotoBridgeUploadedItem | undefined;
			try {
				const txResult = await withTenantWriteCtx(session.organizationId, async (tx) => {
					const [lockedJob] = await tx
						.select({
							id: systemBackgroundJobs.id,
							payload: systemBackgroundJobs.payload,
						})
						.from(systemBackgroundJobs)
						.where(
							and(
								eq(systemBackgroundJobs.queueName, PHOTO_BRIDGE_QUEUE),
								eq(systemBackgroundJobs.taskName, session.token),
							),
						)
						.orderBy(asc(systemBackgroundJobs.id))
						.for("update")
						.limit(1);

					const parsedLocked =
						lockedJob?.payload && typeof lockedJob.payload === "object"
							? photoBridgeSessionSchema.safeParse(lockedJob.payload)
							: null;
					const currentSession = parsedLocked?.success ? parsedLocked.data : session;
					if (currentSession.expiresAt <= Date.now()) {
						return { expired: true as const };
					}

					if (idempotencyKey) {
						const existingByKey = currentSession.photos.find(
							(item) => item.idempotencyKey === idempotencyKey,
						);
						if (existingByKey) {
							return { expired: false as const, replayed: existingByKey };
						}
					}

					const [row] = await tx
						.insert(attachments)
						.values({
							organizationId: currentSession.organizationId,
							patientId:
								currentSession.patientId.trim() === currentSession.patientId &&
								isValidUuid(currentSession.patientId)
									? currentSession.patientId
									: null,
							visitId:
								currentSession.visitId &&
								currentSession.visitId.trim() === currentSession.visitId &&
								isValidUuid(currentSession.visitId)
									? currentSession.visitId
									: null,
							fileName: path.basename(filename).slice(0, 255),
							mimeType: normalizedMime,
							storagePath: storageFilename,
							sha256,
						})
						.returning();
					if (!row) return undefined;

					const nextPhoto: PhotoBridgeUploadedItem = {
						id: row.id,
						slotId,
						url: `/api/attachments/${row.id}/download`,
						fileName: row.fileName,
						mimeType: row.mimeType,
						sizeBytes: uploadedSizeBytes,
						uploadedAt: new Date().toISOString(),
						...(idempotencyKey ? { idempotencyKey } : {}),
					};
					const updatedSession: PhotoBridgeSession = {
						...currentSession,
						photos: [...currentSession.photos, nextPhoto],
					};
					await tx
						.update(systemBackgroundJobs)
						.set({
							payload: updatedSession,
						})
						.where(
							and(
								eq(systemBackgroundJobs.queueName, PHOTO_BRIDGE_QUEUE),
								eq(systemBackgroundJobs.taskName, currentSession.token),
							),
						);
					onTenantTxCommit(() => {
						sessionsMap.set(currentSession.token, updatedSession);
					});
					return { expired: false as const, row, nextPhoto };
				});
				if (txResult?.expired) {
					await fs.rm(storagePath, { force: true }).catch((rmErr) => {
						request.log.warn(
							{ err: safeLogError(rmErr) },
							"[photo-bridge] Failed to remove photo file for expired session",
						);
					});
					return reply.code(410).send({
						error: "SessionExpired",
						message: "Время сессии истекло. Обновите QR-код на экране монитора врача.",
					});
				}
				if (txResult && "replayed" in txResult && txResult.replayed) {
					await fs.rm(storagePath, { force: true }).catch((rmErr) => {
						request.log.debug(
							{ err: safeLogError(rmErr) },
							"[photo-bridge] Failed to remove duplicate idempotent file",
						);
					});
					replayedPhotoItem = txResult.replayed;
				} else if (txResult && "row" in txResult) {
					attachment = txResult.row;
					persistedPhotoItem = txResult.nextPhoto;
				}
			} catch (dbErr) {
				await fs.rm(storagePath, { force: true }).catch((rmErr) => {
					request.log.warn(
						{ err: safeLogError(rmErr) },
						"[photo-bridge] Failed to remove orphan photo file after DB error",
					);
				});
				request.log.error(
					{ err: safeLogError(dbErr) },
					"[photo-bridge] Failed to insert attachment row",
				);
				return reply.code(500).send({
					error: "AttachmentSaveFailed",
					message: "Не удалось сохранить снимок на сервере.",
				});
			}

			if (replayedPhotoItem) {
				if (idempotencyKey) {
					reply.header("Idempotency-Key", idempotencyKey);
					reply.header("idempotency-replayed", "true");
				}
				return reply.code(201).send({
					success: true,
					photo: replayedPhotoItem,
				});
			}

			if (!attachment || !persistedPhotoItem) {
				await fs.rm(storagePath, { force: true }).catch((rmErr) => {
					request.log.warn(
						{ err: safeLogError(rmErr) },
						"[photo-bridge] Failed to remove orphan photo file",
					);
				});
				return reply.code(500).send({
					error: "AttachmentSaveFailed",
					message: "Не удалось сохранить снимок на сервере.",
				});
			}

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			wsBroker.broadcastToOrganization(session.organizationId, {
				type: "photo_bridge:item_received",
				payload: {
					token: session.token,
					photo: persistedPhotoItem,
				},
			});
			if (triageImageBuffer && persistedPhotoItem.mimeType.startsWith("image/")) {
				scheduleBackgroundPhotoTriage({
					organizationId: session.organizationId,
					attachmentId: persistedPhotoItem.id,
					patientId: session.patientId,
					token: session.token,
					currentSlotId: persistedPhotoItem.slotId,
					mimeType: persistedPhotoItem.mimeType,
					imageBuffer: triageImageBuffer,
					onSessionItemUpdated: (triage) => {
						const activeSess = sessionsMap.get(session.token);
						if (!activeSess) return;
						const updatedPhotos = activeSess.photos.map((item) => {
							if (item.id !== triage.attachmentId) return item;
							const nextSlot =
								triage.decision === "auto_assigned" &&
								triage.protocolSlotId &&
								(item.slotId === "extra" ||
									item.slotId === "auto" ||
									item.slotId === "unknown")
									? triage.protocolSlotId
									: item.slotId;
							return { ...item, slotId: nextSlot, triage };
						});
						sessionsMap.set(session.token, {
							...activeSess,
							photos: updatedPhotos,
						});
					},
				});
			}
			return reply.code(201).send({
				success: true,
				photo: persistedPhotoItem,
			});
		},
	});
}
