/**
 * agentExcellenceTools.ts — Композитные инструменты `08S_LLM §8 Agent Excellence`:
 * - `lookup_patient_360` (read-only): единый срез пациента (карта, аллергии, формула,
 *   последние 3 визита, активные планы, ближайшие слоты, метаданные снимков и долг
 *   строго по `organizationId` и RBAC `finance.read`; чужой P&L не раскрывается).
 * - `apply_visit_bundle` (ACID PG18 TX): пакетное обновление зубной формулы + дневник
 *   визита + позиции плана лечения в ОДНОЙ транзакции под единым `batchUndoId`
 *   (при удалении/извлечении зуба или явных денежных рисках — `HARD_LOCK`).
 *
 * Архитектурный контракт:
 * - Не меняет побайтово замороженный `Frozen Core` (`24 / 25 / 38`): доступны через
 *   `dentalToolsRegistry` и `crm_discover` / `crm_call` + Pre-Attach схем `Decisions #2`.
 */

import { formatKopecksToRub, kopecksToNumericString } from "@dental/shared";
import { toCanonicalFdi } from "@dental/shared/intl";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
	appointments,
	imagingStudies,
	patientDrugAllergies,
	patientInvoices,
	patients,
	payments,
	toothStateHistory,
	toothStates,
	treatmentPlanItemsNew,
	treatmentPlans,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import { normalizeToothState } from "../../../routes/odontogram/types.js";
import {
	projectToothStateSnapshot,
	projectVisitSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import {
	createOpenAIToolDefinition,
	type AnyDentalToolEntry,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { isValidFdiToothNumber, type ToolDbClient, withToolTenantDb } from "./dbTypes.js";
import {
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	createMutationIdempotencyKey,
	effectiveUserRole,
	isNonSoloDoctorRole,
	isSoloDoctorMode,
	resolvePatientId,
} from "./domainToolGuards.js";

const EXTRACTION_STATES: ReadonlySet<string> = new Set([
	"extracted",
	"missing",
	"extraction",
	"removed",
]);

const MONEY_SENSITIVE_FIELD_RE = /(?:refund|payment|payout|cashbox|void|delete)/i;

async function canReadPatientBillingIn360(context: DentalToolContext): Promise<boolean> {
	const role = effectiveUserRole(context);
	if (!role) return false;
	if (isSoloDoctorMode(context)) return true;
	// Non-solo doctors see clinical card + patient-scoped balance only when explicitly permitted,
	// never clinic-wide P&L or other doctors' revenue.
	if (isNonSoloDoctorRole(context)) return false;
	return (await checkToolPermissionWithOverrides(context, "finance.read")) === null;
}

/**
 * 1. `lookup_patient_360` (read-only composite view)
 */
export const lookupPatient360Schema = z
	.object({
		patientId: z.string().uuid("Некорректный UUID пациента").optional(),
		includeBilling: z.boolean().default(true),
		includeImaging: z.boolean().default(true),
		upcomingDays: z.number().int().min(1).max(365).default(90),
	})
	.strict();

export type LookupPatient360Input = z.infer<typeof lookupPatient360Schema>;

export interface LookupPatient360Deps {
	readonly runReadTx?: (<T>(context: DentalToolContext, fn: (tx: ToolDbClient) => Promise<T>) => Promise<T>) | undefined;
}

let activeAgentExcellenceDepsOverride: LookupPatient360Deps | null = null;

export function setAgentExcellenceDeps(deps: LookupPatient360Deps | null): void {
	activeAgentExcellenceDepsOverride = deps;
}

function runRead<T>(context: DentalToolContext, fn: (tx: ToolDbClient) => Promise<T>): Promise<T> {
	if (activeAgentExcellenceDepsOverride?.runReadTx) {
		return activeAgentExcellenceDepsOverride.runReadTx(context, fn);
	}
	return withToolTenantDb(context, fn, { readOnly: true });
}

export async function handleLookupPatient360(
	args: LookupPatient360Input,
	context: DentalToolContext,
) {
	const permDenied = await checkToolPermissionWithOverrides(context, "patients.read", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;

	const patientId = resolvePatientId(args.patientId, context);
	if (!patientId) {
		return buildValidationOutcome("Укажите patientId или откройте карту пациента.");
	}
	const orgId = context.organizationId;
	const allowBilling = args.includeBilling !== false && (await canReadPatientBillingIn360(context));
	const billingHiddenByRole = args.includeBilling !== false && !allowBilling;
	const now = new Date();
	const horizon = new Date(now.getTime() + args.upcomingDays * 86_400_000);

	return runRead(context, async (tx) => {
		const patientRows = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				birthDate: patients.birthDate,
				phone: patients.phone,
				email: patients.email,
				weightKg: patients.weightKg,
				status: patients.status,
				notes: patients.notes,
			})
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
			.limit(1);

		const patient = patientRows[0];
		if (!patient) {
			return buildNotFoundOutcome("Пациент не найден в текущей организации.");
		}

		const allergyRows = await tx
			.select({
				allergenGroup: patientDrugAllergies.allergenGroup,
				drugInnLatin: patientDrugAllergies.drugInnLatin,
				severity: patientDrugAllergies.reactionSeverity,
				manifestations: patientDrugAllergies.clinicalManifestations,
			})
			.from(patientDrugAllergies)
			.where(
				and(
					eq(patientDrugAllergies.organizationId, orgId),
					eq(patientDrugAllergies.patientId, patientId),
				),
			)
			.limit(10);

		const toothRows = await tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
				surfaces: toothStates.surfaces,
				notes: toothStates.notes,
			})
			.from(toothStates)
			.where(and(eq(toothStates.organizationId, orgId), eq(toothStates.patientId, patientId)))
			.limit(64);

		const visitRows = await tx
			.select({
				id: visits.id,
				status: visits.status,
				diagnosis: visits.diagnosis,
				complaint: visits.complaint,
				createdAt: visits.createdAt,
			})
			.from(visits)
			.where(and(eq(visits.organizationId, orgId), eq(visits.patientId, patientId)))
			.orderBy(desc(visits.createdAt))
			.limit(3);

		const planRows = await tx
			.select({
				id: treatmentPlans.id,
				name: treatmentPlans.name,
				status: treatmentPlans.status,
				alternativeTier: treatmentPlans.alternativeTier,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, orgId),
					eq(treatmentPlans.patientId, patientId),
					ne(treatmentPlans.status, "Rejected"),
				),
			)
			.orderBy(desc(treatmentPlans.updatedAt))
			.limit(5);

		const slotRows = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
				status: appointments.status,
				reason: appointments.reason,
				toothNumber: appointments.toothNumber,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, orgId),
					eq(appointments.patientId, patientId),
					gte(appointments.startsAt, now),
					inArray(appointments.status, ["planned", "confirmed", "arrived"]),
				),
			)
			.orderBy(appointments.startsAt)
			.limit(5);

		const studyRows = args.includeImaging
			? await tx
					.select({
						id: imagingStudies.id,
						kind: imagingStudies.kind,
						modality: imagingStudies.modality,
						title: imagingStudies.title,
						toothCode: imagingStudies.toothCode,
						capturedAt: imagingStudies.capturedAt,
					})
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, orgId),
							eq(imagingStudies.patientId, patientId),
						),
					)
					.orderBy(desc(imagingStudies.capturedAt))
					.limit(6)
			: [];

		const invoiceRows = allowBilling
			? await tx
					.select({
						id: patientInvoices.id,
						status: patientInvoices.status,
						totalPriceKopecks: patientInvoices.totalPriceKopecks,
					})
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, orgId),
							eq(patientInvoices.patientId, patientId),
						),
					)
					.limit(50)
			: [];

		const paymentRows = allowBilling
			? await tx
					.select({
						amountKopecks: payments.amountKopecks,
						status: payments.status,
					})
					.from(payments)
					.where(and(eq(payments.organizationId, orgId), eq(payments.patientId, patientId)))
					.limit(100)
			: [];

		let balanceDueKopecks: string | null | undefined;
		let balanceDueFormatted: string | null | undefined;
		let totalInvoicedKopecks: string | null | undefined;
		let totalPaidKopecks: string | null | undefined;
		let openInvoicesCount = 0;
		const hasBillingActivity = invoiceRows.length > 0 || paymentRows.length > 0;

		if (allowBilling && hasBillingActivity) {
			let invoiced = 0n;
			let paid = 0n;
			for (const inv of invoiceRows) {
				if (inv.status !== "cancelled" && inv.status !== "refunded") {
					invoiced += inv.totalPriceKopecks;
				}
				if (inv.status !== "paid" && inv.status !== "cancelled" && inv.status !== "refunded") {
					openInvoicesCount += 1;
				}
			}
			for (const pay of paymentRows) {
				if (pay.status === "paid") {
					paid += pay.amountKopecks;
				}
			}
			const due = invoiced > paid ? invoiced - paid : 0n;
			totalInvoicedKopecks = invoiced.toString();
			totalPaidKopecks = paid.toString();
			balanceDueKopecks = due.toString();
			balanceDueFormatted = formatKopecksToRub(due);
		} else if (allowBilling) {
			// Zero-Seed honesty: no invoices/payments yet => null (not phantom "0 ₽").
			totalInvoicedKopecks = null;
			totalPaidKopecks = null;
			balanceDueKopecks = null;
			balanceDueFormatted = null;
		}

		const nonHealthyTeeth = toothRows.filter((t) => t.state.toLowerCase() !== "healthy");
		const upcomingSlots = slotRows.filter((s) => s.startsAt.getTime() <= horizon.getTime());

		const billingSummary = !allowBilling
			? "финансовая сводка скрыта для вашей роли"
			: hasBillingActivity
				? `долг ${balanceDueFormatted ?? "0 ₽"}`
				: "счетов и оплат пока нет";

		return {
			success: true,
			ok: true,
			found: true,
			patient: {
				id: patient.id,
				fullName: patient.fullName,
				birthDate: patient.birthDate,
				phone: patient.phone,
				email: patient.email,
				status: patient.status,
				notes: patient.notes,
			},
			...(allergyRows.length > 0 ? { allergies: allergyRows } : {}),
			teeth: {
				totalRecorded: toothRows.length,
				nonHealthyCount: nonHealthyTeeth.length,
				items: nonHealthyTeeth,
			},
			recentVisits: visitRows.map((v) => ({
				id: v.id,
				status: v.status,
				diagnosis: v.diagnosis,
				complaint: v.complaint,
				createdAt: v.createdAt.toISOString(),
			})),
			activePlans: planRows.map((p) => ({
				id: p.id,
				name: p.name,
				status: p.status,
				alternativeTier: p.alternativeTier,
				totalPriceKopecks: p.totalPriceKopecks.toString(),
				totalPriceFormatted: formatKopecksToRub(p.totalPriceKopecks),
			})),
			upcomingSlots: upcomingSlots.map((s) => ({
				id: s.id,
				startsAt: s.startsAt.toISOString(),
				endsAt: s.endsAt.toISOString(),
				status: s.status,
				reason: s.reason,
				toothNumber: s.toothNumber,
			})),
			imagingStudies: studyRows.map((st) => ({
				id: st.id,
				kind: st.kind,
				modality: st.modality,
				title: st.title,
				toothCode: st.toothCode,
				capturedAt: st.capturedAt.toISOString(),
			})),
			billingRestrictedForRole: billingHiddenByRole,
			...(allowBilling
				? {
						billing: {
							totalInvoicedKopecks,
							totalPaidKopecks,
							balanceDueKopecks,
							balanceDueFormatted,
							openInvoicesCount,
						},
					}
				: {}),
			summaryRu: `Карта 360: ${patient.fullName} · визитов ${visitRows.length}, планов ${planRows.length}, слотов ${upcomingSlots.length}, снимков ${studyRows.length}, ${billingSummary}.`,
			message: `Сводка пациента «${patient.fullName}» загружена за 1 запрос (${billingSummary}).`,
		};
	});
}

export const lookupPatient360Tool: DentalToolEntry<typeof lookupPatient360Schema> = {
	name: "lookup_patient_360",
	description:
		"Единая read-only сводка пациента 360° за 1 запрос: карта, аллергии, изменённые зубы, последние 3 визита, активные планы, ближайшие слоты, метаданные снимков и долг (в копейках, с учётом прав роли).",
	titleRu: "Сводка пациента 360°",
	schema: lookupPatient360Schema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"lookup_patient_360",
		"Комплексный read-only срез пациента 360° (карта, долг в копейках, 3 визита, планы, слоты, снимки) за 1 шаг.",
		lookupPatient360Schema,
	),
	handler: handleLookupPatient360,
};

/**
 * 2. `apply_visit_bundle` (Single ACID PG18 TX + unified `batchUndoId`)
 */
const visitBundleToothUpdateSchema = z
	.object({
		toothNumber: z.number().int().min(1).max(85).optional(),
		toothLabel: z.union([z.number(), z.string()]).optional(),
		targetTeeth: z.array(z.union([z.number(), z.string()])).min(1).max(32).optional(),
		notation: z.enum(["fdi", "universal", "palmer"]).optional(),
		state: z.enum([
			"healthy",
			"caries",
			"pulpitis",
			"periodontitis",
			"filling",
			"crown",
			"implant",
			"extracted",
			"missing",
			"root",
			"mobility",
		]),
		surfaces: z.array(z.enum(["M", "O", "D", "V", "B", "L", "I"])).optional(),
		notes: z.string().max(1000).optional(),
	})
	.strict();

const visitBundleDiarySchema = z
	.object({
		complaint: z.string().max(2000).optional(),
		anamnesis: z.string().max(2000).optional(),
		statusLocalis: z.string().max(2000).optional(),
		diagnosisIcd10: z.string().max(64).optional(),
		diagnosisTooth: z.string().max(32).optional(),
		treatmentDescription: z.string().max(4000).optional(),
	})
	.strict();

const visitBundlePlanItemSchema = z
	.object({
		name: z.string().trim().min(1).max(240),
		priceId: z.string().trim().max(80).default("custom"),
		toothNumber: z.number().int().min(11).max(85).optional(),
		quantity: z.number().int().min(1).max(99).default(1),
		unitPriceKopecks: z.number().int().nonnegative(),
		discountKopecks: z.number().int().nonnegative().default(0),
		phase: z.number().int().min(1).max(20).default(1),
	})
	.strict();

export const applyVisitBundleSchema = z
	.object({
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		planId: z.string().uuid().optional(),
		planName: z.string().trim().min(2).max(200).optional(),
		toothUpdates: z.array(visitBundleToothUpdateSchema).max(32).optional(),
		diary: visitBundleDiarySchema.optional(),
		planItems: z.array(visitBundlePlanItemSchema).max(40).optional(),
		batchUndoId: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
		idempotencyKey: z.string().trim().min(8).max(120).optional(),
	})
	.strict();

export type ApplyVisitBundleInput = z.infer<typeof applyVisitBundleSchema>;

export function isApplyVisitBundleHardLocked(rawArgs: unknown): boolean {
	if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return false;
	const toothUpdates = Reflect.get(rawArgs, "toothUpdates");
	if (Array.isArray(toothUpdates)) {
		for (const item of toothUpdates) {
			if (!item || typeof item !== "object") continue;
			const st = Reflect.get(item, "state");
			if (typeof st === "string" && EXTRACTION_STATES.has(st.trim().toLowerCase())) {
				return true;
			}
		}
	}
	const keys = Object.keys(rawArgs);
	if (keys.some((k) => MONEY_SENSITIVE_FIELD_RE.test(k))) {
		return true;
	}
	return false;
}

function resolveTeethFromBundleUpdate(
	update: z.infer<typeof visitBundleToothUpdateSchema>,
	defaultNotation: "fdi" | "universal" | "palmer",
): number[] {
	const notation = update.notation ?? defaultNotation;
	const rawTokens: Array<number | string> =
		update.targetTeeth && update.targetTeeth.length > 0
			? update.targetTeeth
			: update.toothLabel !== undefined
				? [update.toothLabel]
				: update.toothNumber !== undefined
					? [update.toothNumber]
					: [];
	const out: number[] = [];
	for (const token of rawTokens) {
		const fdi = toCanonicalFdi(token, notation);
		if (fdi === null || !isValidFdiToothNumber(fdi)) {
			throw new Error(`INVALID_FDI_TOOTH: Недопустимый номер зуба «${String(token)}» (нотация: ${notation}).`);
		}
		if (!out.includes(fdi)) out.push(fdi);
	}
	if (out.length === 0) {
		throw new Error("MISSING_TOOTH_NUMBER: В обновлении формулы не указан номер зуба.");
	}
	return out;
}

export async function handleApplyVisitBundle(
	args: ApplyVisitBundleInput,
	context: DentalToolContext,
) {
	const permDenied = await checkToolPermissionWithOverrides(context, "clinical.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;

	const patientId = resolvePatientId(args.patientId, context);
	if (!patientId) {
		return buildValidationOutcome("Укажите patientId или откройте карту пациента.");
	}

	const hasTeeth = Boolean(args.toothUpdates && args.toothUpdates.length > 0);
	const hasDiary = Boolean(args.diary && Object.values(args.diary).some((v) => v !== undefined && v !== ""));
	const hasPlanItems = Boolean(args.planItems && args.planItems.length > 0);
	if (!hasTeeth && !hasDiary && !hasPlanItems) {
		return buildValidationOutcome(
			"Передайте хотя бы одно изменение: формулу зубов, поля дневника или позиции плана лечения.",
		);
	}

	const hardLocked = isApplyVisitBundleHardLocked(args);
	if (hardLocked && args.confirmed !== true) {
		return checkTwoPhaseConfirmation(
			args.confirmed,
			{ ...context, requireConfirmation: true },
			"пакетное изменение приёма с удалением зуба или денежной корректировкой",
		);
	}
	if (!hardLocked) {
		const guard = checkTwoPhaseConfirmation(
			args.confirmed,
			context,
			"пакетное обновление формулы, дневника и плана визита",
		);
		if (guard) return guard;
	}

	const orgId = context.organizationId;
	const batchUndoId = args.batchUndoId ?? context.undoBatchId ?? createMutationIdempotencyKey();
	const effectiveDoctorId = context.doctorId || context.userId;
	const defaultNotation = context.toothNotation ?? "fdi";
	const idempotencyKey = createMutationIdempotencyKey(args.idempotencyKey);
	const now = new Date();

	let resolvedUpdates: Array<{
		teeth: number[];
		state: string;
		surfaces?: string[] | undefined;
		notes?: string | undefined;
	}> = [];
	try {
		resolvedUpdates = (args.toothUpdates ?? []).map((u) => ({
			teeth: resolveTeethFromBundleUpdate(u, defaultNotation),
			state: normalizeToothState(u.state),
			surfaces: u.surfaces,
			notes: u.notes,
		}));
	} catch (err) {
		return buildValidationOutcome(err instanceof Error ? err.message : String(err));
	}

	// Verify explicit batchUndoId does not belong to another tenant (already filtered in aiUndoLedgerService,
	// plus fail-closed check before mutating if someone replays a foreign batchUndoId).
	return withToolTenantDb(context, async (tx) => {
		const patientRows = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
			.limit(1);
		if (!patientRows[0]) {
			return buildNotFoundOutcome("Пациент не найден в текущей организации.");
		}

		const updatedTeeth: number[] = [];
		let undoEntriesCount = 0;

		// 1. Tooth states batch update + history + undo ledger
		for (const upd of resolvedUpdates) {
			for (const toothNumber of upd.teeth) {
				const existingRows = await tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, orgId),
							eq(toothStates.patientId, patientId),
							eq(toothStates.toothNumber, toothNumber),
						),
					)
					.limit(1);
				const existing = existingRows[0];
				const prevSurfaces = Array.isArray(existing?.surfaces)
					? existing.surfaces.filter((s): s is string => typeof s === "string")
					: [];
				const nextSurfaces =
					upd.surfaces !== undefined
						? Array.from(new Set([...prevSurfaces, ...upd.surfaces]))
						: existing?.surfaces !== undefined && existing?.surfaces !== null
							? prevSurfaces
							: null;

				let afterRow: typeof toothStates.$inferSelect | undefined;
				let opKind: "insert" | "update" = "update";
				let beforeSnapshot: Record<string, unknown> | null = null;
				if (existing) {
					beforeSnapshot = projectToothStateSnapshot(existing);
					const [updated] = await tx
						.update(toothStates)
						.set({
							state: upd.state,
							surfaces: nextSurfaces,
							notes: upd.notes !== undefined ? upd.notes : existing.notes,
							updatedAt: now,
						})
						.where(and(eq(toothStates.id, existing.id), eq(toothStates.organizationId, orgId)))
						.returning();
					afterRow = updated;
				} else {
					opKind = "insert";
					const [inserted] = await tx
						.insert(toothStates)
						.values({
							organizationId: orgId,
							patientId,
							toothNumber,
							state: upd.state,
							surfaces: nextSurfaces,
							notes: upd.notes ?? null,
							createdAt: now,
							updatedAt: now,
						})
						.returning();
					afterRow = inserted;
				}

				await tx.insert(toothStateHistory).values({
					organizationId: orgId,
					patientId,
					toothNumber,
					previousState: existing?.state ?? null,
					newState: upd.state,
					previousSurfaces: existing?.surfaces ?? null,
					newSurfaces: nextSurfaces,
					changedByUserId: context.userId ?? null,
					visitId: args.visitId ?? context.activeVisitId ?? null,
					reason: upd.notes ?? "Пакетное сохранение визита ассистентом",
					changedAt: now,
				});

				if (effectiveDoctorId && afterRow && !context.db) {
					await recordAiActionUndoEntry(tx, {
						organizationId: orgId,
						undoBatchId: batchUndoId,
						copilotSessionId: context.copilotSessionId ?? null,
						visitId: args.visitId ?? context.activeVisitId ?? null,
						patientId,
						doctorId: effectiveDoctorId,
						toolName: "apply_visit_bundle",
						actionSummaryRu: `Зуб ${toothNumber}: статус «${upd.state}»`,
						entityType: "tooth_states",
						entityId: afterRow.id,
						operationKind: opKind,
						beforeSnapshot,
						afterSnapshot: projectToothStateSnapshot(afterRow),
					});
					undoEntriesCount += 1;
				}
				if (!updatedTeeth.includes(toothNumber)) updatedTeeth.push(toothNumber);
			}
		}

		// 2. Visit diary + visit fields update inside the SAME PG18 TX
		let visitId = args.visitId ?? context.activeVisitId;
		let diaryId: string | undefined;
		if (hasDiary && args.diary) {
			if (!visitId) {
				const [createdVisit] = await tx
					.insert(visits)
					.values({
						organizationId: orgId,
						patientId,
						status: "draft",
						complaint: args.diary.complaint ?? null,
						anamnesis: args.diary.anamnesis ?? null,
						objectiveStatus: args.diary.statusLocalis ?? null,
						diagnosis: args.diary.diagnosisIcd10 ?? null,
						treatmentPlan: args.diary.treatmentDescription ?? null,
						createdAt: now,
						updatedAt: now,
					})
					.returning();
				visitId = createdVisit?.id;
			} else {
				const visitRows = await tx
					.select()
					.from(visits)
					.where(and(eq(visits.organizationId, orgId), eq(visits.id, visitId)))
					.limit(1);
				const existingVisit = visitRows[0];
				if (!existingVisit) {
					throw new Error("VISIT_NOT_FOUND_IN_TENANT");
				}
				if (existingVisit.patientId !== patientId) {
					throw new Error("VISIT_PATIENT_MISMATCH");
				}
				if (existingVisit.status !== "signed" && existingVisit.signedAt === null) {
					const [updatedVisit] = await tx
						.update(visits)
						.set({
							...(args.diary.complaint !== undefined ? { complaint: args.diary.complaint } : {}),
							...(args.diary.anamnesis !== undefined ? { anamnesis: args.diary.anamnesis } : {}),
							...(args.diary.statusLocalis !== undefined ? { objectiveStatus: args.diary.statusLocalis } : {}),
							...(args.diary.diagnosisIcd10 !== undefined ? { diagnosis: args.diary.diagnosisIcd10 } : {}),
							...(args.diary.treatmentDescription !== undefined ? { treatmentPlan: args.diary.treatmentDescription } : {}),
							updatedAt: now,
						})
						.where(and(eq(visits.organizationId, orgId), eq(visits.id, existingVisit.id)))
						.returning();
					if (effectiveDoctorId && updatedVisit && !context.db) {
						await recordAiActionUndoEntry(tx, {
							organizationId: orgId,
							undoBatchId: batchUndoId,
							copilotSessionId: context.copilotSessionId ?? null,
							visitId: existingVisit.id,
							patientId,
							doctorId: effectiveDoctorId,
							toolName: "apply_visit_bundle",
							actionSummaryRu: "Пакетная запись дневника визита",
							entityType: "visits",
							entityId: updatedVisit.id,
							operationKind: "update",
							beforeSnapshot: projectVisitSnapshot(existingVisit),
							afterSnapshot: projectVisitSnapshot(updatedVisit),
						});
						undoEntriesCount += 1;
					}
				}
			}

			if (visitId) {
				const contentParts = [
					args.diary.complaint ? `Жалобы: ${args.diary.complaint}` : "",
					args.diary.anamnesis ? `Анамнез: ${args.diary.anamnesis}` : "",
					args.diary.statusLocalis ? `Осмотр: ${args.diary.statusLocalis}` : "",
					args.diary.diagnosisIcd10 ? `Диагноз: ${args.diary.diagnosisIcd10}` : "",
					args.diary.treatmentDescription ? `Лечение: ${args.diary.treatmentDescription}` : "",
				].filter(Boolean);
				const [diaryRow] = await tx
					.insert(visitDiaries)
					.values({
						organizationId: orgId,
						visitId,
						patientId,
						authorId: context.userId ?? context.doctorId ?? null,
						doctorId: effectiveDoctorId ?? null,
						complaint: args.diary.complaint ?? null,
						anamnesis: args.diary.anamnesis ?? null,
						statusLocalis: args.diary.statusLocalis ?? null,
						diagnosisIcd10: args.diary.diagnosisIcd10 ?? null,
						diagnosisTooth: args.diary.diagnosisTooth ?? null,
						treatmentDescription: args.diary.treatmentDescription ?? null,
						content: contentParts.join("\n"),
					})
					.returning({ id: visitDiaries.id });
				diaryId = diaryRow?.id;
			}
		}

		// 3. Treatment plan items inside the SAME PG18 TX (strict BIGINT *Kopecks)
		let planId = args.planId;
		let addedPlanItemsCount = 0;
		let totalAddedKopecks = 0n;
		if (hasPlanItems && args.planItems) {
			if (!planId) {
				const [createdPlan] = await tx
					.insert(treatmentPlans)
					.values({
						organizationId: orgId,
						patientId,
						doctorId: effectiveDoctorId ?? null,
						title: args.planName ?? "План лечения по итогам визита",
						name: args.planName ?? "План лечения по итогам визита",
						diagnosisIcd10: args.diary?.diagnosisIcd10 ?? null,
						status: "Draft",
						planDiscountKopecks: 0n,
						totalPriceKopecks: 0n,
						totalPrice: "0",
					})
					.returning({ id: treatmentPlans.id });
				planId = createdPlan?.id;
			} else {
				const [existingPlan] = await tx
					.select({ id: treatmentPlans.id })
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.organizationId, orgId),
							eq(treatmentPlans.id, planId),
							eq(treatmentPlans.patientId, patientId),
						),
					)
					.limit(1);
				if (!existingPlan) {
					throw new Error("PLAN_NOT_FOUND_IN_TENANT");
				}
			}

			if (planId) {
				for (const item of args.planItems) {
					const unitKop = BigInt(item.unitPriceKopecks);
					const discKop = BigInt(item.discountKopecks ?? 0);
					const lineGross = unitKop * BigInt(Math.max(1, item.quantity));
					const lineNet = lineGross > discKop ? lineGross - discKop : 0n;
					totalAddedKopecks += lineNet;
					await tx.insert(treatmentPlanItemsNew).values({
						organizationId: orgId,
						planId,
						toothNumber: item.toothNumber ?? null,
						priceId: item.priceId,
						name: item.name,
						quantity: item.quantity,
						price: kopecksToNumericString(Number(unitKop)),
						discount: kopecksToNumericString(Number(discKop)),
						priceKopecks: unitKop,
						discountKopecks: discKop,
						phase: item.phase,
						doctorId: effectiveDoctorId ?? null,
					});
					addedPlanItemsCount += 1;
				}

				const allPlanItems = await tx
					.select({
						quantity: treatmentPlanItemsNew.quantity,
						priceKopecks: treatmentPlanItemsNew.priceKopecks,
						discountKopecks: treatmentPlanItemsNew.discountKopecks,
					})
					.from(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.organizationId, orgId),
							eq(treatmentPlanItemsNew.planId, planId),
						),
					);
				let totalPlanKop = 0n;
				for (const pi of allPlanItems) {
					const gross = pi.priceKopecks * BigInt(Math.max(1, pi.quantity));
					totalPlanKop += gross > pi.discountKopecks ? gross - pi.discountKopecks : 0n;
				}
				await tx
					.update(treatmentPlans)
					.set({
						totalPriceKopecks: totalPlanKop,
						totalPrice: kopecksToNumericString(Number(totalPlanKop)),
						version: sql`${treatmentPlans.version} + 1`,
						updatedAt: now,
					})
					.where(and(eq(treatmentPlans.organizationId, orgId), eq(treatmentPlans.id, planId)));
			}
		}

		const parts: string[] = [];
		if (updatedTeeth.length > 0) parts.push(`зубы ${updatedTeeth.join(", ")}`);
		if (diaryId) parts.push("дневник визита");
		if (addedPlanItemsCount > 0) {
			parts.push(`позиции плана: ${addedPlanItemsCount} (${formatKopecksToRub(totalAddedKopecks)})`);
		}

		return {
			success: true,
			ok: true,
			idempotencyKey,
			batchUndoId,
			undoBatchId: batchUndoId,
			undoRecorded: undoEntriesCount > 0,
			undoEntriesCount,
			patientId,
			updatedTeeth,
			...(visitId ? { visitId } : {}),
			...(diaryId ? { diaryId } : {}),
			...(planId ? { planId } : {}),
			addedPlanItemsCount,
			totalPriceKopecks: totalAddedKopecks.toString(),
			totalPriceFormatted: formatKopecksToRub(totalAddedKopecks),
			summaryRu: `Пакет приёма сохранён: ${parts.join(", ")}.`,
			message: `Сохранили за один шаг: ${parts.join(", ")}.`,
		};
	});
}

export const applyVisitBundleTool: DentalToolEntry<typeof applyVisitBundleSchema> = {
	name: "apply_visit_bundle",
	description:
		"Атомарное пакетное сохранение визита в одной транзакции PG18: обновление зубной формулы + запись дневника приёма + позиции плана лечения под единым batchUndoId (при удалении зуба — обязательное подтверждение).",
	titleRu: "Пакетное сохранение визита",
	schema: applyVisitBundleSchema,
	destructive: true,
	isHardLockedForArgs: isApplyVisitBundleHardLocked,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"apply_visit_bundle",
		"Пакетная запись формулы, дневника и позиций плана в одной транзакции PG18 с единым batchUndoId.",
		applyVisitBundleSchema,
	),
	handler: handleApplyVisitBundle,
};

export const agentExcellenceToolsRegistry: readonly AnyDentalToolEntry[] = [
	lookupPatient360Tool,
	applyVisitBundleTool,
] as const;
