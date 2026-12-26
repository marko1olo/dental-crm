import {
	type DentalAnestheticInfo,
	type MdlpCarpuleQueueItem,
	type MdlpDisposalItem,
	type MdlpParsedBarcode,
	type MdlpSchema10560Document,
	type SeniorNurseDisposalActData,
	formatSeniorNurseDisposalActData,
	formatShortEntityCode,
	generateMdlpSchema10560Payload,
	generateSeniorNurseDisposalActHtml,
	kopecksToRubles,
	parseMdlpDataMatrix,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toSerializableMdlpItem(row: typeof mdlpItems.$inferSelect): Record<string, unknown> {
	return {
		...row,
		costKopecks: row.costKopecks != null ? Number(row.costKopecks) : null,
	};
}
import * as net from "node:net";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { getCryptoProCliStatus } from "../../crypto/cryptoProCliEngine.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { type TenantDb, withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { mdlpItems } from "../../db/schema.js";
import { inventoryItems } from "../../db/schema/inventory.js";
import { fefoStockService } from "../inventory/fefoStockService.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import { mdlpLogger } from "./logger.js";
import { mdlpOutboxService } from "./mdlpOutboxService.js";
import { mdlpQueueService } from "./MdlpQueueService.js";

export type MdlpVerificationStatus =
	| "verified"
	| "configured_unverified"
	| "unreachable"
	| "not_configured";

export interface MdlpStatusReport {
	status: "online" | "degraded" | "offline";
	mode: "direct_crpt" | "registrar_disposal" | "offline_autonomous";
	isConnected: boolean;
	verificationStatus: MdlpVerificationStatus;
	message: string;
	registeredItemsCount: number;
	disposedItemsCount: number;
	pendingQueueCount: number;
	lastCheckAt: string;
	tokenConfigured: boolean;
	registrarConfigured: boolean;
	cryptoProSigningAvailable: boolean;
	error?: string | undefined;
}

async function probeTcpEndpoint(
	host: string,
	port: number,
	timeoutMs = 1200,
): Promise<{ reachable: boolean; error?: string | undefined }> {
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let settled = false;
		const finish = (reachable: boolean, error?: string) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			resolve({ reachable, ...(error ? { error } : {}) });
		};
		socket.setTimeout(timeoutMs);
		socket.once("connect", () => finish(true));
		socket.once("timeout", () =>
			finish(false, `Таймаут TCP-соединения с ${host}:${port} (${timeoutMs}мс)`),
		);
		socket.once("error", (err: Error) => finish(false, err.message));
		try {
			socket.connect(port, host);
		} catch (err: unknown) {
			finish(false, err instanceof Error ? err.message : String(err));
		}
	});
}

async function probeCrptGatewayHttp(
	crptApiUrl: string,
	token: string,
	timeoutMs = 1500,
): Promise<{
	reachable: boolean;
	authorized: boolean;
	verificationStatus: MdlpVerificationStatus;
	error?: string | undefined;
}> {
	const baseUrl = crptApiUrl.replace(/\/+$/, "");
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref();
	try {
		const response = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"mdlp",
			`${baseUrl}/auth/users/current`,
			{
				method: "GET",
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: "application/json",
				},
				signal: controller.signal,
			},
			{ requestTimeoutMs: timeoutMs },
		);

		if (response.ok) {
			return {
				reachable: true,
				authorized: true,
				verificationStatus: "verified",
			};
		}
		if (response.status === 401 || response.status === 403) {
			return {
				reachable: true,
				authorized: false,
				verificationStatus: "unreachable",
				error: `Шлюз ЦРПТ отклонил токен авторизации (HTTP ${response.status})`,
			};
		}
		if (response.status === 404 || response.status === 405) {
			const headResp = await outboundCircuitBreakerRegistry.fetchWithCircuit(
				"mdlp",
				baseUrl,
				{
					method: "GET",
					headers: {
						Authorization: `Bearer ${token}`,
						Accept: "application/json",
					},
					signal: controller.signal,
				},
				{ requestTimeoutMs: timeoutMs },
			);
			if (headResp.ok) {
				return {
					reachable: true,
					authorized: true,
					verificationStatus: "verified",
				};
			}
			return {
				reachable: true,
				authorized: false,
				verificationStatus: "configured_unverified",
				error: `Шлюз ЦРПТ ответил HTTP ${headResp.status}; готовность приёма документов не подтверждена`,
			};
		}
		return {
			reachable: false,
			authorized: false,
			verificationStatus: "unreachable",
			error: `Шлюз ЦРПТ вернул ошибку HTTP ${response.status}`,
		};
	} catch (err: unknown) {
		return {
			reachable: false,
			authorized: false,
			verificationStatus: "unreachable",
			error: err instanceof Error ? err.message : String(err),
		};
	} finally {
		clearTimeout(timer);
	}
}

export interface MdlpScanResult {
	parsed: MdlpParsedBarcode;
	isRegistered: boolean;
	isDisposed: boolean;
	status: "in_stock" | "disposed" | "unregistered";
	item: Record<string, unknown> | null;
}

export interface MdlpSingleDisposeInput {
	rawBarcode?: string | null | undefined;
	barcode?: string | null | undefined;
	sgtin?: string | null | undefined;
	gtin?: string | null | undefined;
	serialNumber?: string | null | undefined;
	series?: string | null | undefined;
	lot?: string | null | undefined;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	visitId?: string | null | undefined;
	doctorId?: string | null | undefined;
	doctorName?: string | null | undefined;
	docNum?: string | null | undefined;
	docDate?: string | null | undefined;
	costRub?: number | null | undefined;
	costKopecks?: number | null | undefined;
	reason?: string | null | undefined;
	tradeName?: string | null | undefined;
	inn?: string | null | undefined;
	crptReceiptNumber?: string | null | undefined;
	warehouseId?: string | null | undefined;
}

export interface MdlpBatchDisposeInput {
	warehouseId?: string | null | undefined;
	docNum?: string | null | undefined;
	docDate?: string | null | undefined;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	visitId?: string | null | undefined;
	doctorId?: string | null | undefined;
	doctorName?: string | null | undefined;
	reason?: string | null | undefined;
	items?: MdlpSingleDisposeInput[] | undefined;
	useQueue?: boolean | undefined;
	crptReceiptNumber?: string | null | undefined;
}

export interface MdlpDisposeResult {
	success: boolean;
	message: string;
	disposedCount: number;
	failedSgtins?: string[] | undefined;
	schema10560Document: MdlpSchema10560Document;
	items: Record<string, unknown>[];
	crptReceiptNumber?: string | null | undefined;
}

export interface MdlpActGenerateInput {
	actNumber?: string | undefined;
	actDate?: string | undefined;
	organizationName?: string | undefined;
	organizationInn?: string | undefined;
	organizationAddress?: string | undefined;
	departmentName?: string | undefined;
	cabinetName?: string | undefined;
	seniorNurseName?: string | undefined;
	chiefDoctorName?: string | undefined;
	dentistName?: string | undefined;
	approverRole?: "senior_nurse" | "doctor" | "administrator" | "authorized_staff" | undefined;
	approverName?: string | undefined;
	approvedByFullName?: string | undefined;
	approvedByPositionRu?: string | undefined;
	paperJournalAcknowledged?: boolean | undefined;
	crptReceiptNumber?: string | undefined;
	notes?: string | undefined;
	items?: MdlpCarpuleQueueItem[] | undefined;
	useQueue?: boolean | undefined;
}

export class MdlpDisposalService {
	/**
	 * Scans and verifies a GS1 DataMatrix barcode, checking checksum,
	 * expiration date, catalog lookup, and registering in DB if required.
	 */
	public async scanBarcode(
		orgId: string,
		barcodeStr: string,
		autoRegister = true,
		externalTx?: TenantDb,
	): Promise<MdlpScanResult> {
		const parsed = parseMdlpDataMatrix(barcodeStr);
		if (!parsed.isValid) {
			throw new Error(
				parsed.errors[0] ??
					"Некорректный или повреждённый 2D-штрихкод Честный Знак / GS1 DataMatrix.",
			);
		}

		const runScan = async (tx: TenantDb): Promise<Record<string, unknown> | null> => {
				const [existing] = await tx
					.select()
					.from(mdlpItems)
					.where(
						and(
							eq(mdlpItems.organizationId, orgId),
							eq(mdlpItems.sgtin, parsed.sgtin),
						),
					)
					.limit(1);

				if (existing) {
					return toSerializableMdlpItem(existing);
				}
				if (!autoRegister) {
					return null;
				}
				const drug: Partial<DentalAnestheticInfo> = parsed.recognizedDrug ?? {};
				const [inserted] = await tx
					.insert(mdlpItems)
					.values({
						organizationId: orgId,
						sgtin: parsed.sgtin,
						gtin: parsed.gtin,
						serialNumber: parsed.serialNumber,
						rawBarcode: parsed.rawBarcode,
						tradeName: drug.tradeName ?? "Неизвестный медицинский препарат",
						inn: drug.inn ?? "Не указано",
						series: parsed.series ?? parsed.lot ?? null,
						expirationDate: parsed.expirationDate,
						status: "in_stock",
						costKopecks: null,
					})
					.onConflictDoNothing()
					.returning();
				if (inserted) {
					return toSerializableMdlpItem(inserted);
				}
				const [afterConflict] = await tx
					.select()
					.from(mdlpItems)
					.where(
						and(
							eq(mdlpItems.organizationId, orgId),
							eq(mdlpItems.sgtin, parsed.sgtin),
						),
					)
					.limit(1);
				return afterConflict ? toSerializableMdlpItem(afterConflict) : null;
			};
		const itemRecord: Record<string, unknown> | null = externalTx
			? await runScan(externalTx)
			: await withTenantWriteCtx(orgId, runScan);

		const isRegistered = Boolean(itemRecord);
		const isDisposed = itemRecord?.status === "disposed";

		return {
			parsed,
			isRegistered,
			isDisposed,
			status: isDisposed
				? "disposed"
				: isRegistered
					? "in_stock"
					: "unregistered",
			item: itemRecord,
		};
	}

	/**
	 * Disposes a single medication under official MDLP Schema 10560.
	 */
	public async disposeSingle(
		orgId: string,
		input: MdlpSingleDisposeInput,
		externalTx?: TenantDb,
	): Promise<MdlpDisposeResult> {
		return this.disposeBatch(
			orgId,
			{
				docNum: input.docNum,
				docDate: input.docDate,
				patientId: input.patientId,
				patientName: input.patientName,
				visitId: input.visitId,
				doctorId: input.doctorId,
				doctorName: input.doctorName,
				reason: input.reason,
				items: [input],
			},
			externalTx,
		);
	}

	/**
	 * Disposes a batch of medications or current queue items under Schema 10560.
	 */
	public async disposeBatch(
		orgId: string,
		input: MdlpBatchDisposeInput,
		externalTx?: TenantDb,
	): Promise<MdlpDisposeResult> {
		if (!input.useQueue && (!input.items || input.items.length === 0)) {
			throw new Error("Не указаны медикаменты для вывода из оборота.");
		}

		const now = new Date();
		let docNum = input.docNum ?? (input.visitId ? `VI-${formatShortEntityCode(input.visitId, 8)}` : "");
		let docDate = input.docDate ?? "";
		const crptReceiptNumber = input.crptReceiptNumber ?? null;

		const updatedItems: Record<string, unknown>[] = [];
		const failedSgtins: string[] = [];
		let disposedSgtins: string[] = [];
		let schemaDoc: MdlpSchema10560Document | null = null;

		// Persist each item in PostgreSQL, lock queued items, and deduct from FEFO warehouse stock within an atomic transaction
		const runDispose = async (tx: TenantDb) => {
			if (!docDate || !docNum) {
				const resolvedClinicTz = resolveValidIanaTimeZone(
					await clinicTimeZone(orgId, tx),
					DEFAULT_CLINIC_TIMEZONE,
				);
				if (!docDate) {
					docDate = todayDateKeyInTimeZone(resolvedClinicTz, now);
				}
				if (!docNum) {
					const wallYear = getClinicWallClockParts(now, resolvedClinicTz).year;
					docNum = `MED-${wallYear}-${now.getTime().toString(36).toUpperCase()}`;
				}
			}
			const rawItems: MdlpSingleDisposeInput[] = [];

			if (input.useQueue) {
				const queuedRows = await tx
					.select()
					.from(mdlpItems)
					.where(
						and(
							eq(mdlpItems.organizationId, orgId),
							eq(mdlpItems.status, "queued"),
						),
					)
					.orderBy(asc(mdlpItems.id))
					.for("update");

				if (queuedRows.length > 0) {
					for (const q of queuedRows) {
						rawItems.push({
							rawBarcode: q.rawBarcode,
							sgtin: q.sgtin,
							gtin: q.gtin,
							serialNumber: q.serialNumber,
							series: q.series,
							costKopecks: q.costKopecks != null ? Number(q.costKopecks) : null,
							costRub: q.costKopecks != null ? kopecksToRubles(Number(q.costKopecks)) : null,
							patientId: q.patientId ?? input.patientId,
							visitId: q.visitId ?? input.visitId,
							doctorId: q.doctorId ?? input.doctorId,
							patientName: input.patientName,
							doctorName: input.doctorName,
						});
					}
				} else if (mdlpQueueService.isInMemoryFallbackAllowed()) {
					const fallbackQueue = mdlpQueueService.getQueue(orgId);
					for (const q of fallbackQueue.items) {
						rawItems.push({
							rawBarcode: q.rawBarcode,
							sgtin: q.sgtin,
							gtin: q.gtin,
							serialNumber: q.serialNumber,
							series: q.series,
							costRub: q.costRub,
							patientId: q.patientId ?? input.patientId,
							patientName: q.patientName ?? input.patientName,
							visitId: q.visitId ?? input.visitId,
							doctorId: q.doctorId ?? input.doctorId,
							doctorName: q.doctorName ?? input.doctorName,
						});
					}
				}

				if (rawItems.length === 0) {
					throw new Error("Очередь списания пуста.");
				}
			} else if (input.items && input.items.length > 0) {
				rawItems.push(...input.items);
			}

			const readyToDispose: Array<{
				item: MdlpDisposalItem;
				rawBarcode: string;
				resolvedKopecks: number | null;
				existingRow: typeof mdlpItems.$inferSelect | null;
				inventoryItemId: string | null;
				batchId: string | null;
				inventoryTransactionId: string | null;
			}> = [];
			const skippedAlreadyDisposedSgtins: string[] = [];
			const seenSgtins = new Set<string>();
			const warehouseId = input.warehouseId ?? null;

			for (const it of rawItems) {
				let sgtin = it.sgtin?.trim();
				let gtin = it.gtin?.trim();
				let serial = it.serialNumber?.trim();
				let series = it.series?.trim() ?? it.lot?.trim();
				let expirationDate: string | null = null;
				let parsedBarcode: MdlpParsedBarcode | null = null;

				const rawCode = it.rawBarcode ?? it.barcode;
				if (rawCode && rawCode.trim().length > 0) {
					parsedBarcode = parseMdlpDataMatrix(rawCode);
					if (parsedBarcode.isValid) {
						sgtin = parsedBarcode.sgtin;
						gtin = parsedBarcode.gtin;
						serial = parsedBarcode.serialNumber;
						series = series ?? parsedBarcode.series ?? parsedBarcode.lot ?? undefined;
						expirationDate = parsedBarcode.expirationDate;
					}
				}

				if (!sgtin && gtin && serial) {
					sgtin = `${gtin}${serial}`;
				}

				if (!sgtin) {
					throw new Error(
						"Для каждой позиции списания необходим корректный SGTIN или DataMatrix.",
					);
				}

				// Дубль того же SGTIN внутри одного вызова: второй раз не списываем и не выбываем
				if (seenSgtins.has(sgtin)) {
					continue;
				}
				seenSgtins.add(sgtin);

				const resolvedKopecks =
					it.costKopecks != null
						? Math.round(it.costKopecks)
						: it.costRub != null
							? rublesToKopecks(it.costRub)
							: null;

				const disposalItem: MdlpDisposalItem = {
					sgtin,
					gtin: gtin ?? sgtin.slice(0, 14),
					serialNumber: serial ?? sgtin.slice(14),
					series: series ?? null,
					lot: series ?? null,
					expirationDate: expirationDate ?? null,
					costRub: resolvedKopecks != null ? kopecksToRubles(resolvedKopecks) : (it.costRub ?? null),
					tradeName: it.tradeName ?? parsedBarcode?.recognizedDrug?.tradeName ?? null,
					inn: it.inn ?? parsedBarcode?.recognizedDrug?.inn ?? null,
				};

				// M-2 (досье R17): guard повторного выбытия — ДО складского списания.
				// FOR UPDATE сериализует конкурентные выбытия одного SGTIN: второй вызов
				// дождётся коммита первого и честно увидит status = "disposed".
				const [existingRow] = await tx
					.select()
					.from(mdlpItems)
					.where(
						and(
							eq(mdlpItems.organizationId, orgId),
							eq(mdlpItems.sgtin, sgtin),
						),
					)
					.orderBy(asc(mdlpItems.id))
					.limit(1)
					.for("update");

				if (existingRow && existingRow.status === "disposed") {
					skippedAlreadyDisposedSgtins.push(sgtin);
					continue;
				}

				let inventoryItemId: string | null = null;
				let batchId: string | null = null;
				let inventoryTransactionId: string | null = null;

				// Синхронное списание 1 единицы препарата со склада по FEFO при наличии в номенклатуре
				// SAVEPOINT защищает внешнюю транзакцию от 25P02 при сбое склада
				let stockSyncFailed = false;
				try {
					await withSavepoint(tx, async (spTx) => {
						const exactNameMatches = [
							...(disposalItem.tradeName
								? [sql`lower(${inventoryItems.name}) = ${disposalItem.tradeName.trim().toLowerCase()}`]
								: []),
						];
						const [inv] = await spTx
							.select()
							.from(inventoryItems)
							.where(
								and(
									eq(inventoryItems.organizationId, orgId),
									or(
										eq(inventoryItems.barcode, disposalItem.gtin),
										eq(inventoryItems.barcode, disposalItem.sgtin),
										...exactNameMatches,
									),
								),
							)
							.orderBy(asc(inventoryItems.id))
							.limit(1)
							.for("update");

						if (inv) {
							inventoryItemId = inv.id;
							const fefoRes = await fefoStockService.deductFefo(spTx, {
								organizationId: orgId,
								inventoryItemId: inv.id,
								requiredQty: 1,
								warehouseId: warehouseId ?? undefined,
								visitId: input.visitId ?? undefined,
								userId: input.doctorId ?? undefined,
								allowOverdraft: true,
								transactionType: "write_off_mdlp",
								notes: `Выбытие МДЛП Схема 10560 (${disposalItem.sgtin})`,
							});

							const firstBatch = fefoRes.batchesUsed[0];
							if (firstBatch) {
								batchId = firstBatch.batchId;
							}
							inventoryTransactionId = fefoRes.transactionIds?.[0] ?? null;
						}
					});
				} catch (stockErr) {
					stockSyncFailed = true;
					mdlpLogger.warn(
						stockErr,
						`[MdlpDisposalService] Сбой синхронизации склада для ${disposalItem.sgtin} — статус disposed не установлен`,
					);
				}

				if (stockSyncFailed) {
					failedSgtins.push(disposalItem.sgtin);
					continue;
				}

				readyToDispose.push({
					item: disposalItem,
					rawBarcode: parsedBarcode?.rawBarcode ?? rawCode?.trim() ?? disposalItem.sgtin,
					resolvedKopecks,
					existingRow: existingRow ?? null,
					inventoryItemId,
					batchId,
					inventoryTransactionId,
				});
			}

			if (readyToDispose.length === 0 && failedSgtins.length > 0) {
				throw new Error(
					`Не удалось списать маркированные препараты со склада (SGTIN: ${failedSgtins.join(", ")}). Статус МДЛП не переведён в disposed.`,
				);
			}

			// M-2: повторное выбытие заблокировано — это ошибка вызова, а не тихий успех
			if (readyToDispose.length === 0 && skippedAlreadyDisposedSgtins.length > 0) {
				throw new Error(
					`Повторное выбытие заблокировано: SGTIN уже выведен из оборота (${skippedAlreadyDisposedSgtins.join(", ")}).`,
				);
			}

			// Generate official Schema 10560 XML & JSON payload — строго по фактически выбывшим позициям
			schemaDoc = generateMdlpSchema10560Payload({
				subjectId: orgId,
				operationDate: now.toISOString(),
				docNum,
				docDate,
				withdrawalType: 13,
				patientId: input.patientId ?? null,
				visitId: input.visitId ?? null,
				doctorId: input.doctorId ?? null,
				items: readyToDispose.map((r) => r.item),
				notes: input.reason ?? "Оказание медицинской помощи (Схема 10560)",
			});

			for (const r of readyToDispose) {
				const disposalReason = input.reason ?? "Оказание медицинской помощи (Схема 10560)";
				if (r.existingRow) {
					const [res] = await tx
						.update(mdlpItems)
						.set({
							status: "disposed",
							disposedAt: now,
							disposalReason,
							disposalType: "13",
							patientId: input.patientId ?? r.existingRow.patientId,
							visitId: input.visitId ?? r.existingRow.visitId,
							doctorId: input.doctorId ?? r.existingRow.doctorId,
							warehouseId: warehouseId ?? r.existingRow.warehouseId,
							inventoryItemId: r.inventoryItemId ?? r.existingRow.inventoryItemId,
							batchId: r.batchId ?? r.existingRow.batchId,
							inventoryTransactionId: r.inventoryTransactionId ?? r.existingRow.inventoryTransactionId,
							costKopecks:
								r.resolvedKopecks != null
									? BigInt(r.resolvedKopecks)
									: r.existingRow.costKopecks,
							crptReceiptNumber,
							schema10560Xml: schemaDoc.xmlContent,
							schema10560Json: schemaDoc.jsonContent,
							updatedAt: now,
						})
						.where(eq(mdlpItems.id, r.existingRow.id))
						.returning();
					if (res) {
						updatedItems.push(toSerializableMdlpItem(res));
						disposedSgtins.push(r.item.sgtin);
					}
				} else {
					const [res] = await tx
						.insert(mdlpItems)
						.values({
							organizationId: orgId,
							sgtin: r.item.sgtin,
							gtin: r.item.gtin,
							serialNumber: r.item.serialNumber,
							rawBarcode: r.rawBarcode,
							tradeName: r.item.tradeName ?? "Медицинский препарат (МДЛП)",
							inn: r.item.inn ?? null,
							series: r.item.series ?? null,
							expirationDate: r.item.expirationDate ?? null,
							status: "disposed",
							disposedAt: now,
							disposalReason,
							disposalType: "13",
							patientId: input.patientId ?? null,
							visitId: input.visitId ?? null,
							doctorId: input.doctorId ?? null,
							warehouseId,
							inventoryItemId: r.inventoryItemId,
							batchId: r.batchId,
							inventoryTransactionId: r.inventoryTransactionId,
							costKopecks: r.resolvedKopecks != null ? BigInt(r.resolvedKopecks) : null,
							crptReceiptNumber,
							schema10560Xml: schemaDoc.xmlContent,
							schema10560Json: schemaDoc.jsonContent,
						})
						.returning();
					if (res) {
						updatedItems.push(toSerializableMdlpItem(res));
						disposedSgtins.push(r.item.sgtin);
					}
				}
			}

			// M-1 (досье R17): транзакционный outbox «Честный Знак» — строго в ЭТОЙ ЖЕ
			// транзакции, что и бизнес-мутация (образец visitDeductionHandler).
			// Сбой постановки откатывает выбытие целиком: XML 10560 больше не может
			// остаться локальной строкой mdlp_items, не долетев до государства.
			if (readyToDispose.length > 0) {
				await mdlpOutboxService.enqueueDisposalOutbox(tx, {
					organizationId: orgId,
					docNum,
					docDate,
					patientId: input.patientId ?? null,
					visitId: input.visitId ?? null,
					doctorId: input.doctorId ?? null,
					reason: input.reason ?? null,
					disposalItems: readyToDispose.map((r) => r.item),
					schemaDoc,
				});
			}
		};
		if (externalTx) {
			await runDispose(externalTx);
		} else {
			await withTenantWriteCtx(orgId, runDispose);
		}

		// Sync local session cache strictly for the SGTINs actually disposed in this transaction
		if (input.useQueue && disposedSgtins.length > 0) {
			mdlpQueueService.evictDisposedFromCache(orgId, disposedSgtins);
		}
		if (!schemaDoc) {
			throw new Error("Не удалось сформировать документ МДЛП Схемы 10560.");
		}

		const hasPartialFailures = failedSgtins.length > 0;
		return {
			success: !hasPartialFailures,
			message: hasPartialFailures
				? `Списано ${disposedSgtins.length} позиций; не удалось списать со склада: ${failedSgtins.join(", ")}.`
				: `Успешно списано ${disposedSgtins.length} позиций по схеме 10560 (оказание медицинской помощи).`,
			disposedCount: disposedSgtins.length,
			...(hasPartialFailures ? { failedSgtins } : {}),
			schema10560Document: schemaDoc,
			items: updatedItems,
			crptReceiptNumber,
		};
	}

	/**
	 * Generates printable Senior Nurse Medication Disposal Act HTML and structured data.
	 */
	public async generateDisposalAct(
		orgId: string,
		input: MdlpActGenerateInput,
		externalTx?: TenantDb,
	): Promise<{ actData: SeniorNurseDisposalActData; html: string }> {
		let queueItems: MdlpCarpuleQueueItem[] = [];

		if (input.useQueue) {
			const queue = await mdlpQueueService.getQueueAsync(orgId, {}, externalTx);
			queueItems = queue.items;
		} else if (input.items && input.items.length > 0) {
			queueItems = input.items;
		}

		const actData = formatSeniorNurseDisposalActData({
			actNumber: input.actNumber,
			actDate: input.actDate,
			organizationName: input.organizationName,
			organizationInn: input.organizationInn,
			organizationAddress: input.organizationAddress,
			departmentName: input.departmentName,
			cabinetName: input.cabinetName,
			seniorNurseName: input.seniorNurseName,
			chiefDoctorName: input.chiefDoctorName,
			dentistName: input.dentistName,
			approverRole: input.approverRole,
			approverName: input.approverName,
			approvedByFullName: input.approvedByFullName,
			approvedByPositionRu: input.approvedByPositionRu,
			paperJournalAcknowledged: input.paperJournalAcknowledged,
			crptReceiptNumber: input.crptReceiptNumber,
			notes: input.notes,
			items: queueItems,
		});

		const html = generateSeniorNurseDisposalActHtml(actData);

		return {
			actData,
			html,
		};
	}

	/**
	 * Lists scanned and tracked medications from database.
	 */
	public async listItems(
		orgId: string,
		query: {
			status?: "in_stock" | "disposed" | "all" | undefined;
			search?: string | null | undefined;
			patientId?: string | null | undefined;
			visitId?: string | null | undefined;
			limit?: number | undefined;
			cursor?: string | undefined;
		} = {},
		externalTx?: TenantDb,
	): Promise<{ total: number; items: Record<string, unknown>[] }> {
		const status = query.status ?? "all";
		const limit = query.limit ?? 50;
		const parsedCursor = decodeTimestampIdCursor(query.cursor);

		const conditions = [eq(mdlpItems.organizationId, orgId)];

		if (status && status !== "all") {
			conditions.push(eq(mdlpItems.status, status));
		}
		if (query.patientId) {
			conditions.push(eq(mdlpItems.patientId, query.patientId));
		}
		if (query.visitId) {
			conditions.push(eq(mdlpItems.visitId, query.visitId));
		}
		if (query.search && query.search.trim().length > 0) {
			const pattern = `%${escapeLikePattern(query.search.trim())}%`;
			const searchCondition = or(
				ilike(mdlpItems.sgtin, pattern),
				ilike(mdlpItems.gtin, pattern),
				ilike(mdlpItems.serialNumber, pattern),
				ilike(mdlpItems.tradeName, pattern),
				ilike(mdlpItems.inn, pattern),
				ilike(mdlpItems.series, pattern),
			);
			if (searchCondition) {
				conditions.push(searchCondition);
			}
		}

		const cursorCond = buildDescTimestampIdKeysetCondition(
			mdlpItems.createdAt,
			mdlpItems.id,
			parsedCursor,
		);
		const pageConditions = cursorCond ? [...conditions, cursorCond] : conditions;

		const runList = async (tx: TenantDb) => {
			const rows = await tx
				.select()
				.from(mdlpItems)
				.where(and(...pageConditions))
				.orderBy(desc(mdlpItems.createdAt), desc(mdlpItems.id))
				.limit(limit);

			const countRows = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(mdlpItems)
				.where(and(...conditions));

			return {
				itemsList: rows,
				totalCount: countRows[0]?.count ?? rows.length,
			};
		};
		const { itemsList, totalCount } = externalTx
			? await runList(externalTx)
			: await withTenantReadCtx(orgId, runList);

		return {
			total: totalCount,
			items: itemsList.map(toSerializableMdlpItem),
		};
	}

	/**
	 * Health-check и статус интеграции со шлюзом МДЛП Честный Знак ЦРПТ.
	 * Честно сообщает о состоянии шлюза: `online` + `isConnected: true` возвращаются
	 * только после реальной проверки доступности шлюза ЦРПТ или TCP-пинга Регистратора Выбытия.
	 */
	public async getStatus(
		orgId: string,
		options?: {
			probeTimeoutMs?: number | undefined;
			forceLiveProbe?: boolean | undefined;
		},
	): Promise<MdlpStatusReport> {
		const now = new Date().toISOString();
		const queue = await mdlpQueueService.getQueueAsync(orgId);
		const pendingQueueCount = queue.items.length;

		// Проверяем наличие боевого токена или настроек регистратора в окружении
		const token = (process.env.MDLP_CLIENT_TOKEN || process.env.CRPT_API_KEY || "").trim();
		const tokenConfigured = token.length > 0;
		const registrarHost = (process.env.MDLP_REGISTRAR_IP || "").trim();
		const registrarPortRaw = (process.env.MDLP_REGISTRAR_PORT || "").trim();
		const registrarPort = registrarPortRaw ? Number.parseInt(registrarPortRaw, 10) : 8080;
		const registrarConfigured = Boolean(registrarHost || registrarPortRaw);
		const cryptoProStatus = await getCryptoProCliStatus();
		const probeTimeoutMs = options?.probeTimeoutMs ?? 1500;

		const { registeredCount, disposedCount } = await withTenantReadCtx(orgId, async (tx) => {
			const inStockRows = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(mdlpItems)
				.where(and(eq(mdlpItems.organizationId, orgId), eq(mdlpItems.status, "in_stock")));

			const disposedRows = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(mdlpItems)
				.where(and(eq(mdlpItems.organizationId, orgId), eq(mdlpItems.status, "disposed")));

			return {
				registeredCount: inStockRows[0]?.count ?? 0,
				disposedCount: disposedRows[0]?.count ?? 0,
			};
		});

		if (registrarConfigured) {
			if (!registrarHost || Number.isNaN(registrarPort) || registrarPort <= 0 || registrarPort > 65535) {
				return {
					status: "degraded",
					mode: "registrar_disposal",
					isConnected: false,
					verificationStatus: "configured_unverified",
					message: "Регистратор Выбытия настроен не полностью (проверьте IP-адрес и порт)",
					registeredItemsCount: registeredCount,
					disposedItemsCount: disposedCount,
					pendingQueueCount,
					lastCheckAt: now,
					tokenConfigured,
					registrarConfigured,
					cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				};
			}

			const probe = await probeTcpEndpoint(registrarHost, registrarPort, probeTimeoutMs);
			if (probe.reachable) {
				return {
					status: "online",
					mode: "registrar_disposal",
					isConnected: true,
					verificationStatus: "verified",
					message: "Аппаратный Регистратор Выбытия (РВ) доступен по сети",
					registeredItemsCount: registeredCount,
					disposedItemsCount: disposedCount,
					pendingQueueCount,
					lastCheckAt: now,
					tokenConfigured,
					registrarConfigured,
					cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				};
			}

			return {
				status: "degraded",
				mode: "registrar_disposal",
				isConnected: false,
				verificationStatus: "unreachable",
				message: `Регистратор Выбытия настроен, но не отвечает по сети (${registrarHost}:${registrarPort})`,
				registeredItemsCount: registeredCount,
				disposedItemsCount: disposedCount,
				pendingQueueCount,
				lastCheckAt: now,
				tokenConfigured,
				registrarConfigured,
				cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				error: probe.error,
			};
		}

		if (tokenConfigured) {
			const explicitApiUrl = (process.env.CRPT_API_URL || process.env.MDLP_API_URL || "").trim();
			const crptApiUrl = explicitApiUrl || "https://api.mdlp.crpt.ru/api/v1";
			const skipLiveProbe =
				process.env.MDLP_SKIP_LIVE_PROBE === "1" ||
				(!explicitApiUrl && options?.forceLiveProbe !== true);

			if (skipLiveProbe) {
				return {
					status: "degraded",
					mode: "direct_crpt",
					isConnected: false,
					verificationStatus: "configured_unverified",
					message:
						"Токен ЦРПТ настроен, доступность шлюза Честный Знак не подтверждена проверкой",
					registeredItemsCount: registeredCount,
					disposedItemsCount: disposedCount,
					pendingQueueCount,
					lastCheckAt: now,
					tokenConfigured,
					registrarConfigured: false,
					cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				};
			}

			const probe = await probeCrptGatewayHttp(crptApiUrl, token, probeTimeoutMs);
			if (probe.authorized) {
				return {
					status: "online",
					mode: "direct_crpt",
					isConnected: true,
					verificationStatus: "verified",
					message: cryptoProStatus.signingAvailable
						? "Шлюз Честный Знак ЦРПТ доступен, УКЭП КриптоПро готова"
						: "Шлюз Честный Знак ЦРПТ доступен (требуется КриптоПро УКЭП для отправки Схемы 10560)",
					registeredItemsCount: registeredCount,
					disposedItemsCount: disposedCount,
					pendingQueueCount,
					lastCheckAt: now,
					tokenConfigured,
					registrarConfigured: false,
					cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				};
			}

			return {
				status: "degraded",
				mode: "direct_crpt",
				isConnected: false,
				verificationStatus: probe.verificationStatus,
				message:
					probe.verificationStatus === "configured_unverified"
						? "Токен ЦРПТ настроен, но шлюз не подтвердил готовность приёма"
						: "Токен ЦРПТ настроен, но шлюз Честный Знак недоступен (списания буферизуются в очереди)",
				registeredItemsCount: registeredCount,
				disposedItemsCount: disposedCount,
				pendingQueueCount,
				lastCheckAt: now,
				tokenConfigured,
				registrarConfigured: false,
				cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
				error: probe.error,
			};
		}

		// Автономный режим клиники: шлюз не настроен, но приём врача не блокируется (Мандаты 8e, 8n)
		return {
			status: "offline",
			mode: "offline_autonomous",
			isConnected: false,
			verificationStatus: "not_configured",
			message: "Автономный контур клиники (шлюз ЦРПТ не настроен, выгрузка по актам и схемам 531/444)",
			registeredItemsCount: registeredCount,
			disposedItemsCount: disposedCount,
			pendingQueueCount,
			lastCheckAt: now,
			tokenConfigured: false,
			registrarConfigured: false,
			cryptoProSigningAvailable: cryptoProStatus.signingAvailable,
		};
	}
}

export const mdlpDisposalService = new MdlpDisposalService();
