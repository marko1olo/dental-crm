import { type SQL, and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	kopecksToRubles,
	parseStrictRublesToKopecks,
	rublesToKopecks,
	toExactKopecks,
} from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import {
	invoiceItems,
	patientInvoices,
	serviceCatalogItems,
	toothStates,
	treatmentItems,
} from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";
import { applyToothStateMutationsBatch } from "../odontogram/odontogramMutationService.js";
import type {
	PreviousToothStateRecord,
	ToothStateTransitionInput,
} from "../odontogram/odontogramStateMerge.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

const implantBillingLog = createApiLogger("installationBillingAndOdontogram");

type InstallationInput = ResolvedImplantInstallationInput;

export const IMPLANT_BILLING_UNRESOLVED_MESSAGE =
	"Имплантация сохранена. Для выставления счёта укажите цену в прайсе или в счёте вручную.";

export interface ImplantBillingSummary {
	readonly operationPriceRub: number | null;
	readonly operationPriceKopecks: string | null;
	readonly amountKopecks: string | null;
	readonly totalAmountRub: number | null;
	readonly totalAmountKopecks: string | null;
	readonly implantCostRub: number;
	readonly implantCostKopecks: string;
	readonly consumablesCostRub: number;
	readonly consumablesCostKopecks: string;
	readonly totalMaterialsCostRub: number;
	readonly totalMaterialsCostKopecks: string;
	readonly doctorGrossMarginRub: number | null;
	readonly doctorGrossMarginKopecks: string | null;
	readonly netDoctorIncomeRub: number | null;
	readonly netDoctorIncomeKopecks: string | null;
	readonly invoiceId: string | null;
	readonly invoiceCreated: boolean;
	readonly billingUnresolved: boolean;
	readonly duplicateBillingSkipped?: boolean | undefined;
	readonly marginPercent: number | null;
	readonly isClientPriceOverride: boolean;
	readonly messageRu?: string | undefined;
}

const IMPLANT_PLACEMENT_SERVICE_CODES = ["A16.07.054", "A16.07.054.001"] as const;
const CROSS_VISIT_DEDUP_INVOICE_STATUSES = new Set([
	"paid",
	"paid_warranty",
	"issued",
	"partially_paid",
]);

const IMPLANT_DUPLICATE_BILLING_SKIPPED_MESSAGE =
	"Повторное начисление за имплантацию этого зуба пропущено: позиция уже добавлена в счёт.";

function parseNonNegativeBigIntKopecks(raw: unknown): bigint | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "bigint") {
		return raw >= 0n ? raw : null;
	}
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isInteger(raw) || !Number.isSafeInteger(raw) || raw < 0) {
			return null;
		}
		return BigInt(raw);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^\d+$/.test(trimmed)) return null;
		return BigInt(trimmed);
	}
	return null;
}

function resolveCatalogPriceKopecks(item: {
	priceKopecks?: bigint | number | string | null;
}): bigint | null {
	return parseNonNegativeBigIntKopecks(item.priceKopecks);
}

function resolveInvoiceTotalKopecks(invoice: {
	totalPriceKopecks?: bigint | number | null;
}): bigint {
	return parseNonNegativeBigIntKopecks(invoice.totalPriceKopecks) ?? 0n;
}

export interface ImplantBillingBatchEntry {
	readonly input: InstallationInput;
	readonly implantCost: number | bigint;
	readonly consumablesCost: number | bigint;
	readonly effectiveLot: string;
	readonly isqMean: number | null;
	readonly protocol: string;
}

interface ResolvedEntryPricing {
	readonly index: number;
	readonly entry: ImplantBillingBatchEntry;
	readonly operationPriceKopecks: bigint | null;
	readonly resolvedServiceCatalogItemId: string | null;
	readonly isClientPriceOverride: boolean;
	readonly implantCostKopecks: bigint;
	readonly consumablesCostKopecks: bigint;
	readonly implantCostRub: number;
	readonly consumablesCostRub: number;
	readonly totalMaterialsCostKopecks: bigint;
	readonly totalMaterialsCostRub: number;
}

export async function linkBillingAndOdontogramBatch(
	tx: TenantDb,
	orgId: string,
	entries: ReadonlyArray<ImplantBillingBatchEntry>,
	actorUserId?: string | null | undefined,
	options?: { shareNewInvoiceAcrossBatch?: boolean | undefined },
): Promise<ImplantBillingSummary[]> {
	if (entries.length === 0) return [];

	// Advisory locks prevent concurrent double-billing for the same (org, patient, tooth)
	const sortedLockKeys = Array.from(
		new Set(
			entries.map(
				(entry) =>
					`${orgId}:implant_billing:${entry.input.patientId}:${entry.input.toothNumberFdi}`,
			),
		),
	);
	if (sortedLockKeys.length === 1) {
		const singleKey = sortedLockKeys[0];
		if (singleKey) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${singleKey}::text, 0))`,
			);
		}
	} else if (sortedLockKeys.length > 1) {
		const lockKeyValues = sortedLockKeys.map((key) => sql`(${key}::text)`);
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(s.lock_id)
				FROM (
					SELECT DISTINCT hashtextextended(v.k, 0) AS lock_id
					FROM (VALUES ${sql.join(lockKeyValues, sql`, `)}) AS v(k)
					ORDER BY lock_id ASC
					LIMIT ${sortedLockKeys.length}
				) AS s`,
		);
	}

	// Предзагрузка прайскуранта клиники ОДНИМ запросом на весь пакет
	const explicitServiceIds = Array.from(
		new Set(
			entries
				.map((e) => e.input.serviceCatalogItemId ?? e.input.catalogItemId)
				.filter((id): id is string => Boolean(id)),
		),
	);
	const catalogOrConds: SQL[] = [];
	if (explicitServiceIds.length > 0) {
		catalogOrConds.push(inArray(serviceCatalogItems.id, explicitServiceIds));
	}
	const activeImplantCodeCond = and(
		eq(serviceCatalogItems.isActive, true),
		inArray(serviceCatalogItems.code, [...IMPLANT_PLACEMENT_SERVICE_CODES]),
	);
	if (activeImplantCodeCond) {
		catalogOrConds.push(activeImplantCodeCond);
	}
	const catalogRows =
		catalogOrConds.length > 0
			? await tx
					.select()
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, orgId),
							or(...catalogOrConds),
						),
					)
			: [];

	const catalogById = new Map<string, (typeof catalogRows)[number]>();
	let fallbackImplantService: (typeof catalogRows)[number] | undefined;
	for (const row of catalogRows) {
		catalogById.set(row.id, row);
		if (
			row.isActive &&
			IMPLANT_PLACEMENT_SERVICE_CODES.some((code) => code === row.code) &&
			(!fallbackImplantService || row.code < fallbackImplantService.code)
		) {
			fallbackImplantService = row;
		}
	}

	const resolvedPricingList: ResolvedEntryPricing[] = entries.map((entry, index) => {
		const { input, implantCost, consumablesCost } = entry;
		let operationPriceKopecks: bigint | null = null;
		let resolvedServiceCatalogItemId: string | null = null;
		let isClientPriceOverride = false;

		// Приоритет live-прайскуранта клиники в PostgreSQL (service_catalog_items) над клиентским вводом
		const explicitServiceCandidateId = input.serviceCatalogItemId ?? input.catalogItemId;
		if (explicitServiceCandidateId) {
			const catalogItem = catalogById.get(explicitServiceCandidateId);
			if (catalogItem) {
				const catalogPrice = resolveCatalogPriceKopecks(catalogItem);
				if (catalogPrice !== null) {
					operationPriceKopecks = catalogPrice;
					resolvedServiceCatalogItemId = catalogItem.id;
				}
			}
		}

		if (operationPriceKopecks === null && fallbackImplantService) {
			const implantPrice = resolveCatalogPriceKopecks(fallbackImplantService);
			if (implantPrice !== null) {
				operationPriceKopecks = implantPrice;
				resolvedServiceCatalogItemId = fallbackImplantService.id;
			}
		}

		if (
			operationPriceKopecks === null &&
			input.operationPriceKopecks !== undefined &&
			input.operationPriceKopecks !== null
		) {
			const parsedKopecks = parseNonNegativeBigIntKopecks(input.operationPriceKopecks);
			if (parsedKopecks !== null) {
				operationPriceKopecks = parsedKopecks;
				isClientPriceOverride = true;
			} else {
				implantBillingLog.warn(
					{ operationPriceKopecks: input.operationPriceKopecks },
					"Invalid operationPriceKopecks ignored (price remains unresolved)",
				);
			}
		}

		if (
			operationPriceKopecks === null &&
			input.operationPriceRub !== undefined &&
			input.operationPriceRub !== null
		) {
			const parsedRubKopecks = parseStrictRublesToKopecks(input.operationPriceRub);
			if (parsedRubKopecks !== null && parsedRubKopecks >= 0) {
				operationPriceKopecks = BigInt(parsedRubKopecks);
				isClientPriceOverride = true;
			} else {
				implantBillingLog.warn(
					{ operationPriceRub: input.operationPriceRub },
					"Invalid operationPriceRub ignored (price remains unresolved)",
				);
			}
		}

		if (isClientPriceOverride && operationPriceKopecks !== null) {
			implantBillingLog.info(
				{
					organizationId: orgId,
					patientId: input.patientId,
					toothNumberFdi: input.toothNumberFdi,
					operationPriceKopecks: operationPriceKopecks.toString(),
				},
				"[implantBilling] Doctor client price override applied (no matching service_catalog_items row)",
			);
		}

		const implantCostKopecks =
			typeof implantCost === "bigint" ? implantCost : BigInt(rublesToKopecks(implantCost));
		const consumablesCostKopecks =
			typeof consumablesCost === "bigint"
				? consumablesCost
				: BigInt(rublesToKopecks(consumablesCost));
		const implantCostRub = kopecksToRubles(implantCostKopecks);
		const consumablesCostRub = kopecksToRubles(consumablesCostKopecks);
		const totalMaterialsCostKopecks = implantCostKopecks + consumablesCostKopecks;
		const totalMaterialsCostRub = kopecksToRubles(totalMaterialsCostKopecks);

		return {
			index,
			entry,
			operationPriceKopecks,
			resolvedServiceCatalogItemId,
			isClientPriceOverride,
			implantCostKopecks,
			consumablesCostKopecks,
			implantCostRub,
			consumablesCostRub,
			totalMaterialsCostKopecks,
			totalMaterialsCostRub,
		};
	});

	const summaries = new Array<ImplantBillingSummary>(entries.length);
	const resolvedBillable = resolvedPricingList.filter(
		(item): item is ResolvedEntryPricing & { operationPriceKopecks: bigint } =>
			item.operationPriceKopecks !== null,
	);

	// Незаполненные цены (Мандат 8e, День 1 без прайса): сохраняем имплантат и формулу зуба без фейкового счёта.
	for (const item of resolvedPricingList) {
		if (item.operationPriceKopecks !== null) continue;
		summaries[item.index] = {
			operationPriceRub: null,
			operationPriceKopecks: null,
			amountKopecks: null,
			totalAmountRub: null,
			totalAmountKopecks: null,
			implantCostRub: item.implantCostRub,
			implantCostKopecks: item.implantCostKopecks.toString(),
			consumablesCostRub: item.consumablesCostRub,
			consumablesCostKopecks: item.consumablesCostKopecks.toString(),
			totalMaterialsCostRub: item.totalMaterialsCostRub,
			totalMaterialsCostKopecks: item.totalMaterialsCostKopecks.toString(),
			doctorGrossMarginRub: null,
			doctorGrossMarginKopecks: null,
			netDoctorIncomeRub: null,
			netDoctorIncomeKopecks: null,
			invoiceId: null,
			invoiceCreated: false,
			billingUnresolved: true,
			marginPercent: null,
			isClientPriceOverride: false,
			messageRu: IMPLANT_BILLING_UNRESOLVED_MESSAGE,
		};
	}

	if (resolvedBillable.length > 0) {
		const patientIds = Array.from(new Set(resolvedBillable.map((b) => b.entry.input.patientId)));
		const explicitInvoiceIds = Array.from(
			new Set(
				resolvedBillable
					.map((b) => b.entry.input.invoiceId)
					.filter((id): id is string => Boolean(id)),
			),
		);
		const visitIds = Array.from(
			new Set(
				resolvedBillable
					.map((b) => b.entry.input.visitId)
					.filter((id): id is string => Boolean(id)),
			),
		);
		const toothCodes = Array.from(
			new Set(resolvedBillable.map((b) => String(b.entry.input.toothNumberFdi))),
		);

		const invoiceOrConds: SQL[] = [];
		if (explicitInvoiceIds.length > 0) {
			invoiceOrConds.push(inArray(patientInvoices.id, explicitInvoiceIds));
		}
		if (visitIds.length > 0) {
			invoiceOrConds.push(inArray(patientInvoices.visitId, visitIds));
		}

		const maxExistingInvoicesLimit = Math.min(
			Math.max((explicitInvoiceIds.length + visitIds.length) * 4, 16),
			250,
		);
		const existingInvoices =
			invoiceOrConds.length > 0
				? await tx
						.select()
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								inArray(patientInvoices.patientId, patientIds),
								notInArray(patientInvoices.status, ["voided", "paid", "cancelled"]),
								or(...invoiceOrConds),
							),
						)
						.orderBy(asc(patientInvoices.id))
						.limit(maxExistingInvoicesLimit)
						.for("update")
				: [];

		const existingInvoiceById = new Map<string, typeof patientInvoices.$inferSelect>();
		const existingInvoiceByPatientVisit = new Map<string, typeof patientInvoices.$inferSelect>();
		const existingInvoiceTotalById = new Map<string, bigint>();
		const dirtyExistingInvoiceIds = new Set<string>();
		for (const inv of existingInvoices) {
			existingInvoiceById.set(inv.id, inv);
			existingInvoiceTotalById.set(inv.id, resolveInvoiceTotalKopecks(inv));
			if (inv.visitId) {
				const pvKey = `${inv.patientId}:${inv.visitId}`;
				if (!existingInvoiceByPatientVisit.has(pvKey)) {
					existingInvoiceByPatientVisit.set(pvKey, inv);
				}
			}
		}

		// Дедупликация повторного биллинга имплантации того же зуба по семейству A16.07.054 / A16.07.054.001
		// (включая открытые неоплаченные/частично оплаченные и уже оплаченные счета на других визитах).
		const dupCandidates = await tx
			.select({
				patientId: patientInvoices.patientId,
				toothCode: invoiceItems.toothCode,
				invoiceId: invoiceItems.invoiceId,
				visitId: patientInvoices.visitId,
				status: patientInvoices.status,
			})
			.from(invoiceItems)
			.innerJoin(
				patientInvoices,
				and(
					eq(patientInvoices.id, invoiceItems.invoiceId),
					eq(patientInvoices.organizationId, orgId),
					inArray(patientInvoices.patientId, patientIds),
					notInArray(patientInvoices.status, ["voided", "cancelled"]),
				),
			)
			.where(
				and(
					eq(invoiceItems.organizationId, orgId),
					inArray(invoiceItems.serviceCode, [...IMPLANT_PLACEMENT_SERVICE_CODES]),
					inArray(invoiceItems.toothCode, toothCodes),
				),
			);

		interface DupCandidateRow {
			invoiceIdOrKey: string;
			visitId: string | null;
			status: string;
		}
		const dupCandidatesByPatientTooth = new Map<string, DupCandidateRow[]>();
		for (const row of dupCandidates) {
			if (!row.toothCode) continue;
			const ptKey = `${row.patientId}:${row.toothCode}`;
			const bucket = dupCandidatesByPatientTooth.get(ptKey);
			const candidate: DupCandidateRow = {
				invoiceIdOrKey: row.invoiceId,
				visitId: row.visitId,
				status: row.status,
			};
			if (bucket) {
				bucket.push(candidate);
			} else {
				dupCandidatesByPatientTooth.set(ptKey, [candidate]);
			}
		}

		interface PendingNewInvoice {
			key: string;
			patientId: string;
			visitId: string | null;
			totalPriceKopecks: bigint;
		}
		const pendingNewInvoices: PendingNewInvoice[] = [];
		const pendingNewInvoiceByKey = new Map<string, PendingNewInvoice>();
		const sharedNewInvoiceByPatient = new Map<string, PendingNewInvoice>();
		const sharedExistingInvoiceByPatient = new Map<string, typeof patientInvoices.$inferSelect>();

		const pendingInvoiceItems: Array<{
			invoiceIdOrKey: string;
			values: Omit<typeof invoiceItems.$inferInsert, "invoiceId">;
		}> = [];
		const pendingTreatmentItems: Array<{
			invoiceIdOrKey: string;
			values: Omit<typeof treatmentItems.$inferInsert, "invoiceId">;
		}> = [];
		const summaryInvoiceRefByIndex = new Map<number, string>();
		const shareNewInvoiceAcrossBatch = options?.shareNewInvoiceAcrossBatch ?? false;

		for (const item of resolvedBillable) {
			const { input, isqMean } = item.entry;
			const operationPriceKopecks = item.operationPriceKopecks;
			const operationPriceRub = kopecksToRubles(operationPriceKopecks);
			const doctorGrossMarginKopecks = operationPriceKopecks - item.totalMaterialsCostKopecks;
			const netDoctorIncomeKopecks = doctorGrossMarginKopecks > 0n ? doctorGrossMarginKopecks : 0n;
			const doctorGrossMarginRub = kopecksToRubles(doctorGrossMarginKopecks);
			const netDoctorIncomeRub = kopecksToRubles(netDoctorIncomeKopecks);
			const toothCodeStr = String(input.toothNumberFdi);
			const ptKey = `${input.patientId}:${toothCodeStr}`;

			let targetExistingInvoice: typeof patientInvoices.$inferSelect | undefined;
			if (input.invoiceId) {
				const candidate = existingInvoiceById.get(input.invoiceId);
				if (candidate && candidate.patientId === input.patientId) {
					targetExistingInvoice = candidate;
				}
			}
			if (!targetExistingInvoice && shareNewInvoiceAcrossBatch) {
				targetExistingInvoice = sharedExistingInvoiceByPatient.get(input.patientId);
			}
			if (!targetExistingInvoice && input.visitId) {
				targetExistingInvoice = existingInvoiceByPatientVisit.get(`${input.patientId}:${input.visitId}`);
			}

			const candidates = dupCandidatesByPatientTooth.get(ptKey) ?? [];
			const matchedDup = candidates.find(
				(row) =>
					(targetExistingInvoice && row.invoiceIdOrKey === targetExistingInvoice.id) ||
					(Boolean(input.visitId) && row.visitId === input.visitId) ||
					(!input.visitId && !input.invoiceId) ||
					CROSS_VISIT_DEDUP_INVOICE_STATUSES.has(row.status),
			);

			let linkedInvoiceIdOrKey: string | null = null;
			let invoiceCreated = false;
			let duplicateBillingSkipped = false;

			if (matchedDup) {
				linkedInvoiceIdOrKey = matchedDup.invoiceIdOrKey;
				duplicateBillingSkipped = true;
				implantBillingLog.info(
					{
						organizationId: orgId,
						patientId: input.patientId,
						toothNumberFdi: input.toothNumberFdi,
						invoiceId: matchedDup.invoiceIdOrKey,
					},
					"[implantBilling] Duplicate implant billing skipped for same tooth/operation",
				);
			} else {
				let invoiceVisitIdForDup: string | null = input.visitId ?? null;
				if (targetExistingInvoice) {
					linkedInvoiceIdOrKey = targetExistingInvoice.id;
					invoiceVisitIdForDup = targetExistingInvoice.visitId ?? null;
					const currentTotal = existingInvoiceTotalById.get(targetExistingInvoice.id) ?? 0n;
					existingInvoiceTotalById.set(targetExistingInvoice.id, currentTotal + operationPriceKopecks);
					dirtyExistingInvoiceIds.add(targetExistingInvoice.id);
					if (shareNewInvoiceAcrossBatch && !sharedExistingInvoiceByPatient.has(input.patientId)) {
						sharedExistingInvoiceByPatient.set(input.patientId, targetExistingInvoice);
					}
				} else if (shareNewInvoiceAcrossBatch && sharedNewInvoiceByPatient.has(input.patientId)) {
					const existingPending = sharedNewInvoiceByPatient.get(input.patientId);
					if (existingPending) {
						linkedInvoiceIdOrKey = existingPending.key;
						invoiceVisitIdForDup = existingPending.visitId;
						existingPending.totalPriceKopecks += operationPriceKopecks;
					}
				}

				if (!linkedInvoiceIdOrKey) {
					const pendingKey = `pending:${item.index}`;
					const newPending: PendingNewInvoice = {
						key: pendingKey,
						patientId: input.patientId,
						visitId: input.visitId ?? null,
						totalPriceKopecks: operationPriceKopecks,
					};
					pendingNewInvoices.push(newPending);
					pendingNewInvoiceByKey.set(pendingKey, newPending);
					if (shareNewInvoiceAcrossBatch) {
						sharedNewInvoiceByPatient.set(input.patientId, newPending);
					}
					linkedInvoiceIdOrKey = pendingKey;
					invoiceCreated = true;
				}

				const safeItemKopecks = BigInt(toExactKopecks(operationPriceKopecks));
				pendingInvoiceItems.push({
					invoiceIdOrKey: linkedInvoiceIdOrKey,
					values: {
						organizationId: orgId,
						priceListItemId: item.resolvedServiceCatalogItemId,
						name: `Внутрикостная дентальная имплантация системы ${input.implantBrand} (Зуб FDI #${input.toothNumberFdi})`,
						quantity: "1",
						unitPriceKopecks: safeItemKopecks,
						discountPercent: "0",
						totalPriceKopecks: safeItemKopecks,
						serviceCode: "A16.07.054",
						toothCode: toothCodeStr,
					},
				});

				pendingTreatmentItems.push({
					invoiceIdOrKey: linkedInvoiceIdOrKey,
					values: {
						organizationId: orgId,
						patientId: input.patientId,
						visitId: input.visitId ?? null,
						toothCode: toothCodeStr,
						title: `Внутрикостная дентальная имплантация системы ${input.implantBrand} (Зуб FDI #${input.toothNumberFdi})`,
						priceKopecks: operationPriceKopecks,
						unitPriceKopecks: operationPriceKopecks,
						quantity: "1",
						status: "completed",
						notes: `Установлен имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм. Торк: ${input.finalInsertionTorqueNcm} Н·см.${isqMean !== null ? ` ISQ: ${Math.round(isqMean)}.` : ""}`,
					},
				});

				const newDupRecord: DupCandidateRow = {
					invoiceIdOrKey: linkedInvoiceIdOrKey,
					visitId: invoiceVisitIdForDup,
					status: targetExistingInvoice?.status ?? "issued",
				};
				const bucket = dupCandidatesByPatientTooth.get(ptKey);
				if (bucket) {
					bucket.push(newDupRecord);
				} else {
					dupCandidatesByPatientTooth.set(ptKey, [newDupRecord]);
				}
			}

			if (linkedInvoiceIdOrKey) {
				summaryInvoiceRefByIndex.set(item.index, linkedInvoiceIdOrKey);
			}

			const marginTenthsPercent =
				operationPriceKopecks > 0n
					? Number(
							(doctorGrossMarginKopecks * 1000n +
								(doctorGrossMarginKopecks >= 0n
									? operationPriceKopecks / 2n
									: -(operationPriceKopecks / 2n))) /
								operationPriceKopecks,
						)
					: 0;

			summaries[item.index] = {
				operationPriceRub,
				operationPriceKopecks: operationPriceKopecks.toString(),
				amountKopecks: operationPriceKopecks.toString(),
				totalAmountRub: operationPriceRub,
				totalAmountKopecks: operationPriceKopecks.toString(),
				implantCostRub: item.implantCostRub,
				implantCostKopecks: item.implantCostKopecks.toString(),
				consumablesCostRub: item.consumablesCostRub,
				consumablesCostKopecks: item.consumablesCostKopecks.toString(),
				totalMaterialsCostRub: item.totalMaterialsCostRub,
				totalMaterialsCostKopecks: item.totalMaterialsCostKopecks.toString(),
				doctorGrossMarginRub,
				doctorGrossMarginKopecks: doctorGrossMarginKopecks.toString(),
				netDoctorIncomeRub,
				netDoctorIncomeKopecks: netDoctorIncomeKopecks.toString(),
				invoiceId: linkedInvoiceIdOrKey && !linkedInvoiceIdOrKey.startsWith("pending:") ? linkedInvoiceIdOrKey : null,
				invoiceCreated,
				billingUnresolved: false,
				...(duplicateBillingSkipped
					? {
							duplicateBillingSkipped: true,
							messageRu: IMPLANT_DUPLICATE_BILLING_SKIPPED_MESSAGE,
						}
					: {}),
				marginPercent: marginTenthsPercent / 10,
				isClientPriceOverride: item.isClientPriceOverride,
			};
		}

		// Пакетное обновление существующих открытых счетов
		const existingUpdates = Array.from(dirtyExistingInvoiceIds)
			.sort()
			.map((id) => ({
				id,
				totalPriceKopecks: existingInvoiceTotalById.get(id) ?? 0n,
			}));
		if (existingUpdates.length === 1) {
			const upd = existingUpdates[0];
			if (upd) {
				await tx
					.update(patientInvoices)
					.set({ totalPriceKopecks: upd.totalPriceKopecks })
					.where(
						and(
							eq(patientInvoices.id, upd.id),
							eq(patientInvoices.organizationId, orgId),
						),
					);
			}
		} else if (existingUpdates.length > 1) {
			for (const chunk of chunkBatchRows(existingUpdates)) {
				const valuesSql = sql.join(
					chunk.map((u) => sql`(${u.id}::uuid, ${u.totalPriceKopecks.toString()}::bigint)`),
					sql`, `,
				);
				await tx.execute(sql`
					UPDATE patient_invoices AS pi
					SET total_price_kopecks = v.total_price_kopecks
					FROM (VALUES ${valuesSql}) AS v(id, total_price_kopecks)
					WHERE pi.id = v.id
						AND pi.organization_id = ${orgId}::uuid
				`);
			}
		}

		// Пакетная вставка новых счетов
		const pendingKeyToId = new Map<string, string>();
		if (pendingNewInvoices.length > 0) {
			const issuedAt = new Date();
			for (const chunk of chunkBatchRows(pendingNewInvoices)) {
				const insertedInvoices = await tx
					.insert(patientInvoices)
					.values(
						chunk.map((p) => ({
							organizationId: orgId,
							patientId: p.patientId,
							visitId: p.visitId,
							totalPriceKopecks: p.totalPriceKopecks,
							status: "issued",
							issuedAt,
						})),
					)
					.returning();
				for (let i = 0; i < chunk.length; i++) {
					const pending = chunk[i];
					const inserted = insertedInvoices[i];
					if (pending && inserted?.id) {
						pendingKeyToId.set(pending.key, inserted.id);
					}
				}
			}
		}

		const resolveInvoiceId = (idOrKey: string | null | undefined): string | null => {
			if (!idOrKey) return null;
			if (idOrKey.startsWith("pending:")) {
				return pendingKeyToId.get(idOrKey) ?? null;
			}
			return idOrKey;
		};

		for (const [summaryIdx, invoiceRef] of summaryInvoiceRefByIndex.entries()) {
			const existingSummary = summaries[summaryIdx];
			if (!existingSummary) continue;
			const resolvedId = resolveInvoiceId(invoiceRef);
			if (resolvedId !== existingSummary.invoiceId) {
				summaries[summaryIdx] = {
					...existingSummary,
					invoiceId: resolvedId,
					invoiceCreated: existingSummary.invoiceCreated && Boolean(resolvedId),
				};
			}
		}

		const invoiceItemsToInsert: Array<typeof invoiceItems.$inferInsert> = [];
		for (const row of pendingInvoiceItems) {
			const invoiceId = resolveInvoiceId(row.invoiceIdOrKey);
			if (!invoiceId) continue;
			invoiceItemsToInsert.push({ ...row.values, invoiceId });
		}
		if (invoiceItemsToInsert.length > 0) {
			for (const chunk of chunkBatchRows(invoiceItemsToInsert)) {
				await tx.insert(invoiceItems).values(chunk);
			}
		}

		const treatmentItemsToInsert: Array<typeof treatmentItems.$inferInsert> = [];
		for (const row of pendingTreatmentItems) {
			const invoiceId = resolveInvoiceId(row.invoiceIdOrKey);
			treatmentItemsToInsert.push({ ...row.values, invoiceId });
		}
		if (treatmentItemsToInsert.length > 0) {
			for (const chunk of chunkBatchRows(treatmentItemsToInsert)) {
				await tx.insert(treatmentItems).values(chunk);
			}
		}
	}

	// Пакетная предзагрузка и обновление одонтограммы (1 SELECT FOR UPDATE + 1 INSERT history + 1 INSERT states на пациента)
	const entriesByPatientId = new Map<string, ImplantBillingBatchEntry[]>();
	for (const entry of entries) {
		const bucket = entriesByPatientId.get(entry.input.patientId);
		if (bucket) {
			bucket.push(entry);
		} else {
			entriesByPatientId.set(entry.input.patientId, [entry]);
		}
	}

	for (const [patientId, patientEntries] of entriesByPatientId.entries()) {
		const sortedToothNumbers = Array.from(
			new Set(patientEntries.map((e) => e.input.toothNumberFdi)),
		).sort((a, b) => a - b);
		const lockedToothRows = await tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
				surfaces: toothStates.surfaces,
				notes: toothStates.notes,
				clinicalData: toothStates.clinicalData,
				canalMeasurements: toothStates.canalMeasurements,
				updatedAt: toothStates.updatedAt,
				version: toothStates.version,
			})
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, orgId),
					eq(toothStates.patientId, patientId),
					inArray(toothStates.toothNumber, sortedToothNumbers),
				),
			)
			.orderBy(asc(toothStates.toothNumber))
			.for("update");

		const latestMetaByTooth = new Map<number, { surfaces: unknown; notes: string | null }>();
		for (const row of lockedToothRows) {
			latestMetaByTooth.set(row.toothNumber, {
				surfaces: row.surfaces,
				notes: row.notes,
			});
		}

		const transitions: ToothStateTransitionInput[] = [];
		for (const entry of patientEntries) {
			const { input, effectiveLot, isqMean, protocol } = entry;
			const existingTooth = latestMetaByTooth.get(input.toothNumberFdi);
			const existingSurfaces = Array.isArray(existingTooth?.surfaces)
				? existingTooth.surfaces.filter((s): s is string => typeof s === "string")
				: [];
			const mergedSurfaces = Array.from(new Set([...existingSurfaces, "implant_site"]));

			const newNote = `Имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм (${isqMean !== null ? `ISQ: ${Math.round(isqMean)}, ` : ""}${input.finalInsertionTorqueNcm} Н·см, LOT: ${effectiveLot})`;
			const existingPlainNotes =
				existingTooth?.notes && !existingTooth.notes.trim().startsWith("{")
					? existingTooth.notes
					: null;
			const mergedNotes = existingPlainNotes ? `${existingPlainNotes}; ${newNote}` : newNote;

			latestMetaByTooth.set(input.toothNumberFdi, {
				surfaces: mergedSurfaces,
				notes: mergedNotes,
			});

			transitions.push({
				toothNumbers: [input.toothNumberFdi],
				state: "Implant",
				surfaces: mergedSurfaces,
				notes: mergedNotes,
				visitId: input.visitId ?? null,
				reason: `Хирургическая установка имплантата ${input.implantBrand}. Протокол: ${protocol}`,
			});
		}

		await applyToothStateMutationsBatch(
			orgId,
			patientId,
			actorUserId ?? null,
			transitions,
			{
				skipBroadcast: true,
				skipReadBack: true,
				prelockedPreviousStates: lockedToothRows as PreviousToothStateRecord[],
			},
			tx,
		);
	}

	return summaries;
}

export async function linkBillingAndOdontogram(
	tx: TenantDb,
	orgId: string,
	input: InstallationInput,
	implantCost: number | bigint,
	consumablesCost: number | bigint,
	effectiveLot: string,
	isqMean: number | null,
	protocol: string,
	actorUserId?: string | null | undefined,
): Promise<ImplantBillingSummary> {
	const [summary] = await linkBillingAndOdontogramBatch(
		tx,
		orgId,
		[{ input, implantCost, consumablesCost, effectiveLot, isqMean, protocol }],
		actorUserId,
	);
	if (!summary) {
		throw new Error("IMPLANT_BILLING_EMPTY: Не удалось сформировать финансовую сводку имплантации.");
	}
	return summary;
}
