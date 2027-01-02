/**
 * manageClinicalSpecialtiesTool.ts — Domain multiplexer for dental specialties:
 * - Periodontogram (snapshots, teeth, 6-site probing measurements, close with frozen indices)
 * - Orthodontics (treatment courses)
 * - Pediatric dentistry (dynamic DMF/dmf + Fedorov-Volodkina indices from toothStates)
 * - Surgery / Implants (implant passports with GS1 UDI / torque / ISQ)
 * - Diary templates (`outpatientTemplates`) and visit diaries (`visitDiaries`)
 */

import { createHash, randomBytes } from "node:crypto";
import {
	calculateFedorovVolodkinaScore,
	calculatePediatricIndices,
} from "@dental/shared";
import { and, asc, desc, eq, ilike, type SQL } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	orthoTreatmentCourses,
	outpatientTemplates,
	patientImplantPassports,
	patients,
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
	toothStateHistory,
	toothStates,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import { parseClinicalDataFromNotes } from "../../../routes/odontogram/types.js";
import { computeSnapshotIndices } from "../../../services/periodontogramIndices.js";
import {
	projectVisitSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	formatMoney,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const HARD_LOCK_ACTIONS = new Set([
	"close_perio_snapshot",
	"sign_diary",
	"create_implant_passport",
]);

const READ_ACTIONS = new Set([
	"get_periodontogram",
	"list_ortho_courses",
	"get_pediatric_indices",
	"list_implant_passports",
	"list_diary_templates",
	"get_visit_diary",
	"get_tooth_history",
]);

export const manageClinicalSpecialtiesSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("get_periodontogram"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_perio_snapshot"),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		notes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("record_perio_measurement"),
		snapshotId: z.string().uuid(),
		toothNumber: z.number().int().min(11).max(48),
		mobility: z.number().int().min(0).max(3).optional(),
		sites: z.array(z.object({
			siteCode: z.enum(["MV", "V", "DV", "ML", "L", "DL"]),
			probingDepthMm: z.number().int().min(0).max(15).optional(),
			gingivalMarginMm: z.number().int().min(-5).max(10).optional(),
			bleedingOnProbing: z.boolean().optional(),
			plaque: z.boolean().optional(),
			suppuration: z.boolean().optional(),
		}).strict()).min(1).max(6),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("close_perio_snapshot"),
		snapshotId: z.string().uuid(),
		notes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_ortho_courses"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_ortho_course"),
		patientId: z.string().uuid().optional(),
		courseType: z.enum(["aligners", "self_ligating_braces", "metal_braces", "ceramic_braces", "retention_only"]),
		paymentModel: z.enum(["lump_sum_advance", "installment_monthly", "milestone_based"]).default("milestone_based"),
		totalCoursePriceKopecks: z.number().int().nonnegative(),
		plannedStepsCount: z.number().int().min(1).max(200).default(12),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("get_pediatric_indices"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_implant_passports"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_implant_passport"),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		toothNumber: z.number().int().min(11).max(48),
		gtin: z.string().trim().min(4).max(32),
		lotNumber: z.string().trim().min(1).max(64),
		serialNumber: z.string().trim().max(64).optional(),
		manufacturerName: z.string().trim().max(120).optional(),
		systemName: z.string().trim().max(120).optional(),
		diameterMm: z.number().positive().max(12).optional(),
		lengthMm: z.number().positive().max(30).optional(),
		boneDensityType: z.enum(["D1", "D2", "D3", "D4"]).optional(),
		primaryTorqueNcm: z.number().min(0).max(120).optional(),
		primaryIsq: z.number().min(0).max(100).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_diary_templates"),
		query: z.string().trim().max(120).optional(),
		mkbCode: z.string().trim().max(32).optional(),
		limit: z.number().int().min(1).max(40).default(20),
	}).strict(),
	z.object({
		action: z.literal("save_visit_diary"),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid(),
		complaint: z.string().max(2000).optional(),
		anamnesis: z.string().max(2000).optional(),
		statusLocalis: z.string().max(2000).optional(),
		diagnosisIcd10: z.string().max(64).optional(),
		diagnosisTooth: z.string().max(32).optional(),
		treatmentDescription: z.string().max(4000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("get_visit_diary"),
		visitId: z.string().uuid().optional(),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(20).default(5),
	}).strict(),
	z.object({
		action: z.literal("get_tooth_history"),
		patientId: z.string().uuid().optional(),
		toothId: z.union([z.number().int().min(11).max(85), z.string().trim().min(1).max(16)]).optional(),
		toothNumber: z.number().int().min(11).max(85).optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("sign_diary"),
		diaryId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageClinicalSpecialtiesInput = z.infer<typeof manageClinicalSpecialtiesSchema>;

export async function handleManageClinicalSpecialties(
	args: ManageClinicalSpecialtiesInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);
	const permDenied = await checkToolPermissionWithOverrides(
		context,
		isRead ? "clinical.read" : "clinical.write",
	);
	if (permDenied) return permDenied;

	switch (args.action) {
		case "get_periodontogram": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для загрузки пародонтограммы.");
			return withTenantReadCtx(orgId, async (tx) => {
				const snapshots = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.organizationId, orgId),
							eq(periodontogramSnapshots.patientId, patientId),
						),
					)
					.orderBy(desc(periodontogramSnapshots.recordedAt))
					.limit(10);
				const latest = snapshots[0];
				const teeth = latest
					? await tx
							.select()
							.from(periodontogramTeeth)
							.where(eq(periodontogramTeeth.snapshotId, latest.id))
							.orderBy(asc(periodontogramTeeth.toothNumber))
					: [];
				const sites = latest
					? await tx
							.select()
							.from(periodontogramSites)
							.where(eq(periodontogramSites.snapshotId, latest.id))
					: [];
				return {
					success: true,
					patientId,
					snapshotsCount: snapshots.length,
					latestSnapshot: latest ?? null,
					teethCount: teeth.length,
					sitesCount: sites.length,
					message: latest
						? `Последняя пародонтограмма (${latest.status}): зубов ${teeth.length}, точек ${sites.length}.`
						: "Пародонтограмма для этого пациента ещё не создавалась.",
				};
			});
		}

		case "create_perio_snapshot": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для создания пародонтограммы.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"создание черновика пародонтограммы",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [existingDraft] = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.organizationId, orgId),
							eq(periodontogramSnapshots.patientId, patientId),
							eq(periodontogramSnapshots.status, "draft"),
						),
					)
					.limit(1);
				if (existingDraft) {
					return {
						success: true,
						patientId,
						snapshotId: existingDraft.id,
						status: existingDraft.status,
						reused: true,
						message: "Открыт существующий черновик пародонтограммы.",
					};
				}
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const [created] = await tx
					.insert(periodontogramSnapshots)
					.values({
						organizationId: orgId,
						patientId,
						visitId: args.visitId ?? null,
						status: "draft",
						recordedByUserId: context.userId ?? context.doctorId ?? null,
						notes: args.notes ?? null,
					})
					.returning();
				return {
					success: true,
					patientId,
					snapshotId: created?.id,
					status: created?.status ?? "draft",
					message: "Создан новый черновик пародонтограммы.",
				};
			});
		}

		case "record_perio_measurement": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`запись измерений пародонтограммы для зуба ${args.toothNumber}`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [snap] = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.id, args.snapshotId),
							eq(periodontogramSnapshots.organizationId, orgId),
						),
					)
					.limit(1);
				if (!snap) return buildNotFoundOutcome("Осмотр пародонтограммы не найден.");
				if (snap.status === "closed") {
					return buildConflictOutcome("Нельзя изменять закрытый снимок пародонтограммы.");
				}
				const [existingTooth] = await tx
					.select()
					.from(periodontogramTeeth)
					.where(
						and(
							eq(periodontogramTeeth.snapshotId, snap.id),
							eq(periodontogramTeeth.toothNumber, args.toothNumber),
						),
					)
					.limit(1);
				let toothId = existingTooth?.id;
				if (!toothId) {
					const [insertedTooth] = await tx
						.insert(periodontogramTeeth)
						.values({
							snapshotId: snap.id,
							toothNumber: args.toothNumber,
							isPresent: true,
							mobility: args.mobility ?? null,
						})
						.returning({ id: periodontogramTeeth.id });
					toothId = insertedTooth?.id;
				} else if (args.mobility !== undefined) {
					await tx
						.update(periodontogramTeeth)
						.set({ mobility: args.mobility, updatedAt: new Date() })
						.where(eq(periodontogramTeeth.id, toothId));
				}

				for (const site of args.sites) {
					const [existingSite] = await tx
						.select({ id: periodontogramSites.id })
						.from(periodontogramSites)
						.where(
							and(
								eq(periodontogramSites.snapshotId, snap.id),
								eq(periodontogramSites.toothNumber, args.toothNumber),
								eq(periodontogramSites.siteCode, site.siteCode),
							),
						)
						.limit(1);
					if (existingSite) {
						await tx
							.update(periodontogramSites)
							.set({
								...(site.probingDepthMm !== undefined ? { probingDepthMm: site.probingDepthMm } : {}),
								...(site.gingivalMarginMm !== undefined ? { gingivalMarginMm: site.gingivalMarginMm } : {}),
								...(site.bleedingOnProbing !== undefined ? { bleedingOnProbing: site.bleedingOnProbing } : {}),
								...(site.plaque !== undefined ? { plaque: site.plaque } : {}),
								...(site.suppuration !== undefined ? { suppuration: site.suppuration } : {}),
								updatedAt: new Date(),
							})
							.where(eq(periodontogramSites.id, existingSite.id));
					} else {
						await tx.insert(periodontogramSites).values({
							snapshotId: snap.id,
							toothId: toothId ?? null,
							toothNumber: args.toothNumber,
							siteCode: site.siteCode,
							probingDepthMm: site.probingDepthMm ?? null,
							gingivalMarginMm: site.gingivalMarginMm ?? null,
							bleedingOnProbing: site.bleedingOnProbing ?? false,
							plaque: site.plaque ?? false,
							suppuration: site.suppuration ?? false,
						});
					}
				}
				return {
					success: true,
					patientId: snap.patientId,
					snapshotId: snap.id,
					toothNumber: args.toothNumber,
					sitesRecorded: args.sites.length,
					message: `Сохранены измерения зуба ${args.toothNumber} (${args.sites.length} точек).`,
				};
			});
		}

		case "close_perio_snapshot": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"закрытие пародонтограммы и расчёт индексов",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [snap] = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.id, args.snapshotId),
							eq(periodontogramSnapshots.organizationId, orgId),
						),
					)
					.limit(1);
				if (!snap) return buildNotFoundOutcome("Осмотр пародонтограммы не найден.");
				if (snap.status === "closed") {
					return buildConflictOutcome("Осмотр пародонтограммы уже закрыт.");
				}
				const teethRows = await tx
					.select()
					.from(periodontogramTeeth)
					.where(eq(periodontogramTeeth.snapshotId, snap.id));
				const siteRows = await tx
					.select()
					.from(periodontogramSites)
					.where(eq(periodontogramSites.snapshotId, snap.id));
				const indices = computeSnapshotIndices(teethRows, siteRows);
				const [closed] = await tx
					.update(periodontogramSnapshots)
					.set({
						status: "closed",
						closedAt: new Date(),
						closedByUserId: context.userId ?? context.doctorId ?? null,
						indices,
						notes: args.notes ?? snap.notes,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(periodontogramSnapshots.id, snap.id),
							eq(periodontogramSnapshots.organizationId, orgId),
						),
					)
					.returning();
				return {
					success: true,
					patientId: snap.patientId,
					snapshotId: snap.id,
					status: closed?.status ?? "closed",
					indices,
					message: `Пародонтограмма закрыта (кровоточивость: ${indices.bop_pct}%, налёт: ${indices.pi_pct}%).`,
				};
			});
		}

		case "list_ortho_courses": {
			const patientId = resolvePatientId(args.patientId, context);
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(orthoTreatmentCourses.organizationId, orgId)];
				if (patientId) conds.push(eq(orthoTreatmentCourses.patientId, patientId));
				const rows = await tx
					.select()
					.from(orthoTreatmentCourses)
					.where(and(...conds))
					.orderBy(desc(orthoTreatmentCourses.createdAt))
					.limit(20);
				return {
					success: true,
					count: rows.length,
					courses: rows.map((c) => ({
						id: c.id,
						patientId: c.patientId,
						courseType: c.courseType,
						paymentModel: c.paymentModel,
						status: c.status,
						plannedStepsCount: c.plannedStepsCount,
						completedStepsCount: c.completedStepsCount,
						totalCoursePriceKopecks: c.totalCoursePriceKopecks.toString(),
						totalCoursePriceFormatted: formatMoney(c.totalCoursePriceKopecks).formatted,
						totalPaidKopecks: c.totalPaidKopecks.toString(),
					})),
					message: `Найдено ортодонтических курсов: ${rows.length}.`,
				};
			});
		}

		case "create_ortho_course": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для ортодонтического курса.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание ортодонтического курса (${args.courseType})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const totalKop = BigInt(args.totalCoursePriceKopecks);
				const [created] = await tx
					.insert(orthoTreatmentCourses)
					.values({
						organizationId: orgId,
						patientId,
						doctorUserId: context.doctorId ?? context.userId ?? null,
						courseType: args.courseType,
						paymentModel: args.paymentModel,
						totalCoursePriceKopecks: totalKop,
						plannedStepsCount: args.plannedStepsCount,
						status: "active",
					})
					.returning();
				return {
					success: true,
					patientId,
					courseId: created?.id,
					totalCoursePriceKopecks: totalKop.toString(),
					message: `Ортодонтический курс (${args.courseType}) создан на ${formatMoney(totalKop).formatted}.`,
				};
			});
		}

		case "get_pediatric_indices": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для расчёта детских индексов.");
			return withTenantReadCtx(orgId, async (tx) => {
				const teeth = await tx
					.select({
						toothNumber: toothStates.toothNumber,
						state: toothStates.state,
						surfaces: toothStates.surfaces,
						notes: toothStates.notes,
					})
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, orgId),
							eq(toothStates.patientId, patientId),
						),
					);
				const indicesResult = calculatePediatricIndices(teeth);
				const fedorovSet = new Set([83, 82, 81, 71, 72, 73, 43, 42, 41, 31, 32, 33]);
				const assessments: Array<{ toothNumber: number; fedorovScore?: number; debrisScore?: number }> = [];
				for (const t of teeth) {
					if (!fedorovSet.has(t.toothNumber)) continue;
					const clin = parseClinicalDataFromNotes(t.notes);
					const rec = typeof clin === "object" && clin !== null && !Array.isArray(clin) ? clin : null;
					const fedorovScore = rec && "fedorovScore" in rec && typeof rec.fedorovScore === "number" ? rec.fedorovScore : undefined;
					const debrisScore = rec && "debrisScore" in rec && typeof rec.debrisScore === "number" ? rec.debrisScore : undefined;
					assessments.push({
						toothNumber: t.toothNumber,
						...(fedorovScore !== undefined ? { fedorovScore } : {}),
						...(debrisScore !== undefined ? { debrisScore } : {}),
					});
				}
				const fedorovVolodkina = calculateFedorovVolodkinaScore(assessments);
				return {
					success: true,
					patientId,
					dentitionType: indicesResult.dentitionType,
					indices: {
						...indicesResult.indices,
						fedorovVolodkina,
					},
					counts: indicesResult.counts,
					message: `Детские индексы рассчитаны (прикус: ${indicesResult.dentitionType}, общий КПУ/кп: ${indicesResult.indices.totalMixedIndex}).`,
				};
			});
		}

		case "list_implant_passports": {
			const patientId = resolvePatientId(args.patientId, context);
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(patientImplantPassports.organizationId, orgId)];
				if (patientId) conds.push(eq(patientImplantPassports.patientId, patientId));
				const rows = await tx
					.select()
					.from(patientImplantPassports)
					.where(and(...conds))
					.orderBy(desc(patientImplantPassports.installedAt))
					.limit(30);
				return {
					success: true,
					count: rows.length,
					implants: rows.map((im) => ({
						id: im.id,
						patientId: im.patientId,
						toothNumber: im.toothNumber,
						gtin: im.gtin,
						lotNumber: im.lotNumber,
						serialNumber: im.serialNumber,
						manufacturerName: im.manufacturerName,
						systemName: im.systemName,
						boneDensityType: im.boneDensityType,
						primaryTorqueNcm: im.primaryTorqueNcm,
						primaryIsq: im.primaryIsq,
						status: im.status,
					})),
					message: `Найдено паспортов имплантатов: ${rows.length}.`,
				};
			});
		}

		case "create_implant_passport": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для паспорта имплантата.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`регистрация имплантата на зуб ${args.toothNumber}`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const tokenHash = createHash("sha256")
					.update(`${orgId}:${patientId}:${args.toothNumber}:${randomBytes(16).toString("hex")}`)
					.digest("hex");
				const [created] = await tx
					.insert(patientImplantPassports)
					.values({
						organizationId: orgId,
						patientId,
						visitId: args.visitId ?? null,
						installedByDoctorId: context.doctorId ?? context.userId ?? null,
						toothNumber: args.toothNumber,
						gtin: args.gtin,
						lotNumber: args.lotNumber,
						serialNumber: args.serialNumber ?? null,
						manufacturerName: args.manufacturerName ?? null,
						systemName: args.systemName ?? null,
						diameterMm: args.diameterMm !== undefined ? String(args.diameterMm) : null,
						lengthMm: args.lengthMm !== undefined ? String(args.lengthMm) : null,
						boneDensityType: args.boneDensityType ?? null,
						primaryTorqueNcm: args.primaryTorqueNcm !== undefined ? String(args.primaryTorqueNcm) : null,
						primaryIsq: args.primaryIsq !== undefined ? String(args.primaryIsq) : null,
						passportPublicTokenHash: tokenHash,
						status: "osseointegrating",
					})
					.returning();
				return {
					success: true,
					patientId,
					implantPassportId: created?.id,
					toothNumber: args.toothNumber,
					message: `Паспорт имплантата для зуба ${args.toothNumber} создан.`,
				};
			});
		}

		case "list_diary_templates": {
			return withTenantReadCtx(orgId, async (tx) => {
				const conds: SQL[] = [];
				if (args.query) conds.push(ilike(outpatientTemplates.name, `%${args.query}%`));
				if (args.mkbCode) conds.push(eq(outpatientTemplates.mkbCode, args.mkbCode));
				const rows = conds.length > 0
					? await tx
							.select({
								id: outpatientTemplates.id,
								name: outpatientTemplates.name,
								mkbCode: outpatientTemplates.mkbCode,
								contentJson: outpatientTemplates.contentJson,
							})
							.from(outpatientTemplates)
							.where(and(...conds))
							.orderBy(asc(outpatientTemplates.order))
							.limit(args.limit)
					: await tx
							.select({
								id: outpatientTemplates.id,
								name: outpatientTemplates.name,
								mkbCode: outpatientTemplates.mkbCode,
								contentJson: outpatientTemplates.contentJson,
							})
							.from(outpatientTemplates)
							.orderBy(asc(outpatientTemplates.order))
							.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					templates: rows,
					message: `Найдено шаблонов дневника: ${rows.length}.`,
				};
			});
		}

		case "save_visit_diary": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"сохранение дневника визита в медкарту",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [visit] = await tx
					.select()
					.from(visits)
					.where(and(eq(visits.id, args.visitId), eq(visits.organizationId, orgId)))
					.limit(1);
				if (!visit) return buildNotFoundOutcome("Визит не найден в текущей клинике.");
				const contentParts = [
					args.complaint ? `Жалобы: ${args.complaint}` : "",
					args.anamnesis ? `Анамнез: ${args.anamnesis}` : "",
					args.statusLocalis ? `Осмотр: ${args.statusLocalis}` : "",
					args.diagnosisIcd10 ? `Диагноз: ${args.diagnosisIcd10}` : "",
					args.treatmentDescription ? `Лечение: ${args.treatmentDescription}` : "",
				].filter(Boolean);
				const [diary] = await tx
					.insert(visitDiaries)
					.values({
						organizationId: orgId,
						visitId: visit.id,
						patientId: args.patientId ?? visit.patientId,
						authorId: context.userId ?? context.doctorId ?? null,
						doctorId: context.doctorId ?? context.userId ?? null,
						complaint: args.complaint ?? null,
						anamnesis: args.anamnesis ?? null,
						statusLocalis: args.statusLocalis ?? null,
						diagnosisIcd10: args.diagnosisIcd10 ?? null,
						diagnosisTooth: args.diagnosisTooth ?? null,
						treatmentDescription: args.treatmentDescription ?? null,
						content: contentParts.join("\n"),
					})
					.returning();
				let undoRecorded = false;
				if (visit.status !== "signed" && visit.signedAt === null) {
					const [updatedVisit] = await tx
						.update(visits)
						.set({
							...(args.complaint !== undefined ? { complaint: args.complaint } : {}),
							...(args.anamnesis !== undefined ? { anamnesis: args.anamnesis } : {}),
							...(args.statusLocalis !== undefined ? { objectiveStatus: args.statusLocalis } : {}),
							...(args.diagnosisIcd10 !== undefined ? { diagnosis: args.diagnosisIcd10 } : {}),
							...(args.treatmentDescription !== undefined ? { treatmentPlan: args.treatmentDescription } : {}),
							updatedAt: new Date(),
						})
						.where(and(eq(visits.id, visit.id), eq(visits.organizationId, orgId)))
						.returning();
					const effectiveDoctorId = context.doctorId || context.userId;
					if (context.undoBatchId && effectiveDoctorId && updatedVisit && !context.db) {
						await recordAiActionUndoEntry(tx, {
							organizationId: orgId,
							undoBatchId: context.undoBatchId,
							copilotSessionId: context.copilotSessionId ?? null,
							visitId: visit.id,
							patientId: visit.patientId,
							doctorId: effectiveDoctorId,
							toolName: "manage_clinical_specialties.save_visit_diary",
							actionSummaryRu: "Запись дневника приёма",
							entityType: "visits",
							entityId: updatedVisit.id,
							operationKind: "update",
							beforeSnapshot: projectVisitSnapshot(visit),
							afterSnapshot: projectVisitSnapshot(updatedVisit),
						});
						undoRecorded = true;
					}
				}
				return {
					success: true,
					patientId: visit.patientId,
					visitId: visit.id,
					diaryId: diary?.id,
					...(undoRecorded ? { undoRecorded: true } : {}),
					message: "Дневник приёма сохранён в медицинскую карту.",
				};
			});
		}

		case "get_visit_diary": {
			const resolvedVisitId = args.visitId ?? context.activeVisitId ?? undefined;
			const resolvedPatientId = resolvePatientId(args.patientId, context);
			if (!resolvedVisitId && !resolvedPatientId) {
				return buildValidationOutcome("Укажите visitId или patientId для просмотра дневника приёма.");
			}
			return withTenantReadCtx(orgId, async (tx) => {
				const conds: SQL[] = [eq(visitDiaries.organizationId, orgId)];
				if (resolvedVisitId) conds.push(eq(visitDiaries.visitId, resolvedVisitId));
				if (resolvedPatientId) conds.push(eq(visitDiaries.patientId, resolvedPatientId));
				const rows = await tx
					.select({
						id: visitDiaries.id,
						visitId: visitDiaries.visitId,
						patientId: visitDiaries.patientId,
						complaint: visitDiaries.complaint,
						anamnesis: visitDiaries.anamnesis,
						statusLocalis: visitDiaries.statusLocalis,
						diagnosisIcd10: visitDiaries.diagnosisIcd10,
						diagnosisTooth: visitDiaries.diagnosisTooth,
						treatmentDescription: visitDiaries.treatmentDescription,
						content: visitDiaries.content,
						createdAt: visitDiaries.createdAt,
					})
					.from(visitDiaries)
					.where(and(...conds))
					.orderBy(desc(visitDiaries.createdAt))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					diaries: rows.map((row) => ({
						...row,
						createdAt: row.createdAt.toISOString(),
					})),
					message:
						rows.length > 0
							? `Найдено записей дневника приёма: ${rows.length}.`
							: "Записей дневника по выбранному визиту пока нет.",
				};
			});
		}

		case "get_tooth_history": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) {
				return buildValidationOutcome("Укажите patientId для просмотра истории зуба.");
			}
			const parsedTooth =
				args.toothNumber ??
				(typeof args.toothId === "number"
					? args.toothId
					: typeof args.toothId === "string"
						? Number.parseInt(args.toothId, 10)
						: undefined);
			if (parsedTooth !== undefined && (!Number.isInteger(parsedTooth) || parsedTooth < 11 || parsedTooth > 85)) {
				return buildValidationOutcome("Укажите корректный номер зуба FDI (11–48 или 51–85).");
			}
			return withTenantReadCtx(orgId, async (tx) => {
				const histConds: SQL[] = [
					eq(toothStateHistory.organizationId, orgId),
					eq(toothStateHistory.patientId, patientId),
				];
				const stateConds: SQL[] = [
					eq(toothStates.organizationId, orgId),
					eq(toothStates.patientId, patientId),
				];
				if (parsedTooth !== undefined) {
					histConds.push(eq(toothStateHistory.toothNumber, parsedTooth));
					stateConds.push(eq(toothStates.toothNumber, parsedTooth));
				}
				const currentStates = await tx
					.select({
						toothNumber: toothStates.toothNumber,
						state: toothStates.state,
						surfaces: toothStates.surfaces,
						notes: toothStates.notes,
						updatedAt: toothStates.updatedAt,
					})
					.from(toothStates)
					.where(and(...stateConds))
					.limit(parsedTooth !== undefined ? 1 : 32);
				const historyRows = await tx
					.select({
						id: toothStateHistory.id,
						toothNumber: toothStateHistory.toothNumber,
						previousState: toothStateHistory.previousState,
						newState: toothStateHistory.newState,
						reason: toothStateHistory.reason,
						visitId: toothStateHistory.visitId,
						changedAt: toothStateHistory.changedAt,
					})
					.from(toothStateHistory)
					.where(and(...histConds))
					.orderBy(desc(toothStateHistory.changedAt))
					.limit(args.limit);
				return {
					success: true,
					patientId,
					...(parsedTooth !== undefined ? { toothNumber: parsedTooth } : {}),
					currentStates: currentStates.map((s) => ({
						...s,
						updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
					})),
					historyCount: historyRows.length,
					history: historyRows.map((h) => ({
						...h,
						changedAt: h.changedAt.toISOString(),
					})),
					message:
						parsedTooth !== undefined
							? `История зуба ${parsedTooth}: записей ${historyRows.length}.`
							: `История изменений зубной формулы: записей ${historyRows.length}.`,
				};
			});
		}

		case "sign_diary": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"подписание и фиксация дневника приёма",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [diary] = await tx
					.select()
					.from(visitDiaries)
					.where(and(eq(visitDiaries.id, args.diaryId), eq(visitDiaries.organizationId, orgId)))
					.limit(1);
				if (!diary) return buildNotFoundOutcome("Дневник приёма не найден в текущей клинике.");
				if (diary.isLocked) {
					return buildConflictOutcome("Дневник приёма уже подписан и зафиксирован.");
				}
				const now = new Date();
				const diaryHash = createHash("sha256")
					.update(
						JSON.stringify({
							id: diary.id,
							visitId: diary.visitId,
							content: diary.content,
							diagnosisIcd10: diary.diagnosisIcd10,
							signedAt: now.toISOString(),
						}),
					)
					.digest("hex");
				const [locked] = await tx
					.update(visitDiaries)
					.set({
						isLocked: true,
						lockedAt: now,
						lockedByUserId: context.userId ?? context.doctorId ?? null,
						diaryHash,
						updatedAt: now,
					})
					.where(and(eq(visitDiaries.id, diary.id), eq(visitDiaries.organizationId, orgId)))
					.returning({ id: visitDiaries.id, visitId: visitDiaries.visitId, lockedAt: visitDiaries.lockedAt });
				await tx
					.update(visits)
					.set({ status: "signed", signedAt: now, updatedAt: now })
					.where(and(eq(visits.id, diary.visitId), eq(visits.organizationId, orgId)));
				return {
					success: true,
					diaryId: locked?.id ?? diary.id,
					visitId: diary.visitId,
					patientId: diary.patientId,
					diaryHash,
					signedAt: now.toISOString(),
					message: "Дневник приёма подписан и защищён от изменений.",
				};
			});
		}
	}
}

export const manageClinicalSpecialtiesTool: DentalToolEntry<typeof manageClinicalSpecialtiesSchema> = {
	name: "manage_clinical_specialties",
	description:
		"Специализации клиники: пародонтограмма, ортодонтические курсы, детские индексы, паспорта имплантатов, шаблоны и запись дневника приёма.",
	titleRu: "Специализированные клинические карты",
	schema: manageClinicalSpecialtiesSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_clinical_specialties",
		"Пародонтограмма, ортодонтические курсы, детские индексы, паспорта имплантатов и дневники приёма.",
		manageClinicalSpecialtiesSchema,
	),
	handler: handleManageClinicalSpecialties,
};
