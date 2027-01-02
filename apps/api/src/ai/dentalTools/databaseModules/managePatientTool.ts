/**
 * managePatientTool.ts — Full lifecycle domain multiplexer for patients, duplicates,
 * family links, waitlist, recalls, and CRM leads.
 * Reuses `mergePatients` (`patientMergeExecutor.ts`) and PG18 tables with strict tenant isolation.
 */

import { and, desc, eq, ilike, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";
import {
	appointmentWaitlists,
	crmLeads,
	familyGroups,
	patientInvoices,
	patientRecalls,
	patientRelationships,
	patients,
	visits,
} from "../../../db/schema.js";
import { mergePatients } from "../../../services/patients/patientMergeModules/patientMergeExecutor.js";
import { nameKey, phoneKey } from "../../../services/patients/duplicateFuzzyMetrics.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import {
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildSoloHiddenOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	formatMoney,
	isSoloDoctorMode,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const READ_ACTIONS = new Set([
	"find_duplicates",
	"list_family",
	"list_waitlist",
	"list_recalls",
	"list_leads",
]);

const HARD_LOCK_ACTIONS = new Set(["merge_duplicates", "delete_draft", "bulk_assign_leads", "link_family"]);

export const managePatientSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("create"),
		fullName: z.string().trim().min(2).max(200),
		phone: z.string().trim().max(40).optional(),
		email: z.string().trim().max(160).optional(),
		birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		notes: z.string().max(2000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update"),
		patientId: z.string().uuid().optional(),
		fullName: z.string().trim().min(2).max(200).optional(),
		phone: z.string().trim().max(40).optional(),
		email: z.string().trim().max(160).optional(),
		birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		notes: z.string().max(2000).optional(),
		status: z.enum(["active", "archived"]).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("find_duplicates"),
		query: z.string().trim().max(160).optional(),
		limit: z.number().int().min(1).max(30).default(15),
	}).strict(),
	z.object({
		action: z.literal("merge_duplicates"),
		primaryPatientId: z.string().uuid(),
		duplicatePatientId: z.string().uuid(),
		reason: z.string().trim().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_family"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("link_family"),
		patientId: z.string().uuid(),
		relatedPatientId: z.string().uuid(),
		relationshipType: z.string().trim().min(2).max(40).default("relative"),
		canSpendFamilyWallet: z.boolean().default(false),
		isLegalRepresentative: z.boolean().default(false),
		canSignConsents: z.boolean().default(false),
		groupName: z.string().trim().max(120).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_waitlist"),
		status: z.enum(["waiting", "matched", "booked", "cancelled", "all"]).default("waiting"),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("add_waitlist"),
		patientId: z.string().uuid().optional(),
		preferredDoctorId: z.string().uuid().optional(),
		priorityLevel: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
		preferredTimeRanges: z.array(z.string().max(80)).max(8).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_recalls"),
		patientId: z.string().uuid().optional(),
		status: z.enum(["pending", "contacted", "scheduled", "completed", "cancelled", "all"]).default("pending"),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("create_recall"),
		patientId: z.string().uuid().optional(),
		dueDate: z.string().trim().min(8).max(40),
		reason: z.string().trim().min(2).max(300).default("Плановый профилактический осмотр и гигиена"),
		cohortType: z.string().trim().max(60).default("hygiene_therapy"),
		channel: z.enum(["phone", "sms", "whatsapp", "telegram", "vk", "max", "email"]).optional(),
		notes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_leads"),
		status: z.string().trim().max(40).optional(),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("create_lead"),
		patientName: z.string().trim().min(2).max(200),
		phone: z.string().trim().max(40).optional(),
		source: z.string().trim().max(80).default("phone"),
		notes: z.string().max(1000).optional(),
		expectedRevenueKopecks: z.number().int().nonnegative().optional(),
		priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_lead_status"),
		leadId: z.string().uuid(),
		status: z.enum(["new", "contacted", "consult_booked", "converted", "lost"]),
		dropReason: z.string().max(400).optional(),
		notes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("convert_lead"),
		leadId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("delete_draft"),
		patientId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("bulk_assign_leads"),
		leadIds: z.array(z.string().uuid()).min(1).max(100),
		assigneeId: z.string().uuid(),
		stage: z.enum(["new", "contacted", "consult_booked", "converted", "lost"]).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManagePatientInput = z.infer<typeof managePatientSchema>;

function normalizePhoneForTool(raw: string | null | undefined): string {
	return phoneKey(raw ?? null) ?? (raw ?? "").replace(/\D+/g, "");
}

export async function handleManagePatient(
	args: ManagePatientInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);
	const permDenied = await checkToolPermissionWithOverrides(
		context,
		isRead ? "patients.read" : "patients.write",
	);
	if (permDenied) return permDenied;

	const isLeadAction =
		args.action === "list_leads" ||
		args.action === "create_lead" ||
		args.action === "update_lead_status" ||
		args.action === "convert_lead" ||
		args.action === "bulk_assign_leads";
	if (isLeadAction && isSoloDoctorMode(context)) {
		return buildSoloHiddenOutcome("Обращения и воронка заявок");
	}

	switch (args.action) {
		case "create": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание карточки пациента «${args.fullName}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [created] = await tx
					.insert(patients)
					.values({
						organizationId: orgId,
						fullName: args.fullName,
						phone: args.phone ?? null,
						email: args.email ?? null,
						birthDate: args.birthDate ?? null,
						notes: args.notes ?? null,
						status: "active",
					})
					.returning({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
						email: patients.email,
						birthDate: patients.birthDate,
						status: patients.status,
					});
				if (!created) {
					return buildConflictOutcome("Не удалось создать карточку пациента.");
				}
				return {
					success: true,
					patientId: created.id,
					patient: created,
					message: `Карточка пациента «${created.fullName}» создана.`,
				};
			});
		}

		case "update": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) {
				return buildValidationOutcome("Укажите patientId или откройте карту пациента.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"обновление профиля пациента",
			);
			if (guard) return guard;
			const patch: Partial<typeof patients.$inferInsert> = { updatedAt: new Date() };
			if (args.fullName !== undefined) patch.fullName = args.fullName;
			if (args.phone !== undefined) patch.phone = args.phone;
			if (args.email !== undefined) patch.email = args.email;
			if (args.birthDate !== undefined) patch.birthDate = args.birthDate;
			if (args.notes !== undefined) patch.notes = args.notes;
			if (args.status !== undefined) patch.status = args.status;

			return withToolTenantDb(context, async (tx) => {
				const [updated] = await tx
					.update(patients)
					.set(patch)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.returning({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
						email: patients.email,
						birthDate: patients.birthDate,
						status: patients.status,
						notes: patients.notes,
					});
				if (!updated) {
					return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				}
				return {
					success: true,
					patientId: updated.id,
					patient: updated,
					message: `Профиль пациента «${updated.fullName}» обновлён.`,
				};
			});
		}

		case "find_duplicates": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [
						eq(patients.organizationId, orgId),
						ne(patients.status, "archived"),
					];
					if (args.query) {
						const pat = `%${args.query}%`;
						const matched = or(ilike(patients.fullName, pat), ilike(patients.phone, pat));
						if (matched) conds.push(matched);
					}
					const rows = await tx
						.select({
							id: patients.id,
							fullName: patients.fullName,
							phone: patients.phone,
							birthDate: patients.birthDate,
						})
						.from(patients)
						.where(and(...conds))
						.orderBy(desc(patients.createdAt))
						.limit(200);

					const byPhone = new Map<string, typeof rows>();
					const byName = new Map<string, typeof rows>();
					for (const r of rows) {
						const digits = normalizePhoneForTool(r.phone);
						if (digits.length >= 7) {
							const list = byPhone.get(digits) ?? [];
							list.push(r);
							byPhone.set(digits, list);
						}
						const normalizedNameKey = nameKey(r.fullName);
						if (normalizedNameKey.length >= 3) {
							const list = byName.get(normalizedNameKey) ?? [];
							list.push(r);
							byName.set(normalizedNameKey, list);
						}
					}

					const groups: Array<{
						readonly reason: "phone" | "full_name";
						readonly key: string;
						readonly candidates: typeof rows;
					}> = [];
					const seenPairs = new Set<string>();
					for (const [phoneKey, group] of byPhone) {
						if (group.length > 1) {
							const sig = group.map((g) => g.id).sort().join("|");
							seenPairs.add(sig);
							groups.push({ reason: "phone", key: phoneKey, candidates: group });
						}
					}
					for (const [nameKey, group] of byName) {
						if (group.length > 1) {
							const sig = group.map((g) => g.id).sort().join("|");
							if (!seenPairs.has(sig)) {
								groups.push({ reason: "full_name", key: nameKey, candidates: group });
							}
						}
					}

					const limited = groups.slice(0, args.limit);
					return {
						success: true,
						duplicateGroupsCount: limited.length,
						duplicateGroups: limited,
						message:
							limited.length > 0
								? `Найдено групп возможных дублей: ${limited.length}.`
								: "Дублей пациентов не обнаружено.",
					};
				},
				{ readOnly: true },
			);
		}

		case "merge_duplicates": {
			if (args.primaryPatientId === args.duplicatePatientId) {
				return buildValidationOutcome("Нельзя объединить карточку пациента саму с собой.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"объединение карточек дубликатов пациентов",
			);
			if (guard) return guard;
			const merged = await mergePatients({
				organizationId: orgId,
				primaryPatientId: args.primaryPatientId,
				duplicatePatientId: args.duplicatePatientId,
				performedByUserId: context.userId ?? null,
				reason: args.reason ?? "Объединение дублей через ассистента",
			});
			if (!merged.ok) {
				return buildConflictOutcome(merged.reason || "Не удалось объединить карточки пациентов.");
			}
			return {
				success: true,
				patientId: merged.primaryPatientId,
				primaryPatientId: merged.primaryPatientId,
				mergedPatientId: merged.mergedPatientId,
				movedRows: merged.movedRows,
				filledFields: merged.filledFields,
				message: "Карточки пациентов объединены, архивная ссылка сохранена.",
			};
		}

		case "list_family": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) {
				return buildValidationOutcome("Укажите patientId или откройте карту пациента.");
			}
			return withToolTenantDb(
				context,
				async (tx) => {
					const [pat] = await tx
						.select({ id: patients.id, familyGroupId: patients.familyGroupId })
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
						.limit(1);
					if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");

					const rels = await tx
						.select()
						.from(patientRelationships)
						.where(
							and(
								eq(patientRelationships.organizationId, orgId),
								or(
									eq(patientRelationships.patientId, patientId),
									eq(patientRelationships.relatedPatientId, patientId),
								),
							),
						)
						.limit(30);

					let familyGroup: {
						id: string;
						name: string | null;
						balanceKopecks: string;
						balanceFormatted: string;
					} | null = null;
					if (pat.familyGroupId) {
						const [fg] = await tx
							.select()
							.from(familyGroups)
							.where(
								and(
									eq(familyGroups.id, pat.familyGroupId),
									eq(familyGroups.organizationId, orgId),
								),
							)
							.limit(1);
						if (fg) {
							const money = formatMoney(fg.balanceKopecks);
							familyGroup = {
								id: fg.id,
								name: fg.name ?? fg.groupName,
								balanceKopecks: money.kopecks,
								balanceFormatted: money.formatted,
							};
						}
					}
					return {
						success: true,
						patientId,
						familyGroup,
						relationships: rels,
						message: `Семейных связей найдено: ${rels.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "link_family": {
			if (args.patientId === args.relatedPatientId) {
				return buildValidationOutcome("Нельзя связать пациента с самим собой.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"добавление семейной связи и общего счёта",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const found = await tx
					.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							or(eq(patients.id, args.patientId), eq(patients.id, args.relatedPatientId)),
						),
					);
				if (found.length < 2) {
					return buildNotFoundOutcome("Один или оба пациента не найдены в текущей клинике.");
				}
				const primary = found.find((p) => p.id === args.patientId);
				const secondary = found.find((p) => p.id === args.relatedPatientId);
				let groupId = primary?.familyGroupId ?? secondary?.familyGroupId ?? null;
				if (!groupId) {
					const [createdGroup] = await tx
						.insert(familyGroups)
						.values({
							organizationId: orgId,
							name: args.groupName ?? `Семья ${primary?.fullName ?? ""}`.trim(),
							groupName: args.groupName ?? `Семья ${primary?.fullName ?? ""}`.trim(),
							headPatientId: args.patientId,
							primaryPatientId: args.patientId,
							balance: "0.00",
							balanceKopecks: 0n,
						})
						.returning({ id: familyGroups.id });
					groupId = createdGroup?.id ?? null;
				}
				if (groupId) {
					await tx
						.update(patients)
						.set({ familyGroupId: groupId, updatedAt: new Date() })
						.where(
							and(
								eq(patients.organizationId, orgId),
								or(eq(patients.id, args.patientId), eq(patients.id, args.relatedPatientId)),
							),
						);
				}
				const [existingRel] = await tx
					.select({ id: patientRelationships.id })
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, orgId),
							eq(patientRelationships.patientId, args.patientId),
							eq(patientRelationships.relatedPatientId, args.relatedPatientId),
						),
					)
					.limit(1);
				if (!existingRel) {
					await tx.insert(patientRelationships).values({
						organizationId: orgId,
						patientId: args.patientId,
						relatedPatientId: args.relatedPatientId,
						relationshipType: args.relationshipType,
						canSpendFamilyWallet: args.canSpendFamilyWallet,
						isLegalRepresentative: args.isLegalRepresentative,
						canSignConsents: args.canSignConsents,
					});
				}
				return {
					success: true,
					patientId: args.patientId,
					relatedPatientId: args.relatedPatientId,
					familyGroupId: groupId,
					message: "Семейная связь и общий семейный счёт настроены.",
				};
			});
		}

		case "list_waitlist": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [eq(appointmentWaitlists.organizationId, orgId)];
					if (args.status !== "all") {
						conds.push(eq(appointmentWaitlists.status, args.status));
					}
					const rows = await tx
						.select()
						.from(appointmentWaitlists)
						.where(and(...conds))
						.orderBy(desc(appointmentWaitlists.createdAt))
						.limit(args.limit);
					return {
						success: true,
						items: rows,
						count: rows.length,
						message: `В листе ожидания записей: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "add_waitlist": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для листа ожидания.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"добавление пациента в лист ожидания",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const [created] = await tx
					.insert(appointmentWaitlists)
					.values({
						organizationId: orgId,
						patientId,
						patientName: pat.fullName,
						patientPhone: pat.phone,
						preferredDoctorId: args.preferredDoctorId ?? null,
						priorityLevel: args.priorityLevel,
						preferredTimeRanges: args.preferredTimeRanges ?? null,
						status: "waiting",
					})
					.returning();
				return {
					success: true,
					patientId,
					waitlistEntry: created,
					message: `Пациент «${pat.fullName}» добавлен в лист ожидания.`,
				};
			});
		}

		case "list_recalls": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [eq(patientRecalls.organizationId, orgId)];
					if (args.patientId) conds.push(eq(patientRecalls.patientId, args.patientId));
					if (args.status !== "all") conds.push(eq(patientRecalls.status, args.status));
					const rows = await tx
						.select()
						.from(patientRecalls)
						.where(and(...conds))
						.orderBy(desc(patientRecalls.dueDate))
						.limit(args.limit);
					return {
						success: true,
						recalls: rows,
						count: rows.length,
						message: `Повторных вызовов найдено: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "create_recall": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для повторного вызова.");
			const due = new Date(args.dueDate);
			if (Number.isNaN(due.getTime())) {
				return buildValidationOutcome(`Некорректная дата повторного вызова: ${args.dueDate}.`);
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`планирование повторного вызова «${args.reason}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const [created] = await tx
					.insert(patientRecalls)
					.values({
						organizationId: orgId,
						patientId,
						doctorId: context.doctorId ?? context.userId ?? null,
						reason: args.reason,
						cohortType: args.cohortType,
						dueDate: due,
						channel: args.channel ?? null,
						notes: args.notes ?? null,
						status: "pending",
					})
					.returning();
				return {
					success: true,
					patientId,
					recall: created,
					message: `Повторный вызов «${args.reason}» запланирован.`,
				};
			});
		}

		case "list_leads": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const conds = [eq(crmLeads.organizationId, orgId)];
					if (args.status) conds.push(eq(crmLeads.status, args.status));
					const rows = await tx
						.select()
						.from(crmLeads)
						.where(and(...conds))
						.orderBy(desc(crmLeads.createdAt))
						.limit(args.limit);
					return {
						success: true,
						leads: rows.map((l) => {
							const rev = l.expectedRevenueKopecks !== null
								? formatMoney(l.expectedRevenueKopecks)
								: null;
							return {
								...l,
								expectedRevenueKopecks: rev?.kopecks ?? null,
								expectedRevenueFormatted: rev?.formatted ?? null,
							};
						}),
						count: rows.length,
						message: `Найдено обращений: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "create_lead": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание обращения «${args.patientName}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const revKop = args.expectedRevenueKopecks !== undefined
					? BigInt(args.expectedRevenueKopecks)
					: null;
				const [created] = await tx
					.insert(crmLeads)
					.values({
						organizationId: orgId,
						name: args.patientName,
						patientName: args.patientName,
						phone: args.phone ?? null,
						source: args.source,
						notes: args.notes ?? null,
						priority: args.priority,
						status: "new",
						expectedRevenueKopecks: revKop,
					})
					.returning();
				return {
					success: true,
					lead: created
						? {
								...created,
								expectedRevenueKopecks:
									created.expectedRevenueKopecks !== null
										? created.expectedRevenueKopecks.toString()
										: null,
							}
						: null,
					message: `Обращение «${args.patientName}» добавлено в воронку.`,
				};
			});
		}

		case "update_lead_status": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`смена статуса обращения на «${args.status}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [updated] = await tx
					.update(crmLeads)
					.set({
						status: args.status,
						...(args.dropReason !== undefined ? { dropReason: args.dropReason } : {}),
						...(args.notes !== undefined ? { notes: args.notes } : {}),
						stageEnteredAt: new Date(),
						lastContactedAt: new Date(),
					})
					.where(and(eq(crmLeads.id, args.leadId), eq(crmLeads.organizationId, orgId)))
					.returning({ id: crmLeads.id, status: crmLeads.status, patientName: crmLeads.patientName });
				if (!updated) return buildNotFoundOutcome("Обращение не найдено в текущей клинике.");
				return {
					success: true,
					lead: updated,
					message: `Статус обращения обновлён на «${updated.status}».`,
				};
			});
		}

		case "convert_lead": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"конвертация обращения в карточку пациента",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [lead] = await tx
					.select()
					.from(crmLeads)
					.where(and(eq(crmLeads.id, args.leadId), eq(crmLeads.organizationId, orgId)))
					.limit(1);
				if (!lead) return buildNotFoundOutcome("Обращение не найдено в текущей клинике.");
				if (lead.patientId) {
					return {
						success: true,
						patientId: lead.patientId,
						leadId: lead.id,
						message: "Обращение уже привязано к карточке пациента.",
					};
				}
				const [patient] = await tx
					.insert(patients)
					.values({
						organizationId: orgId,
						fullName: lead.patientName || lead.name || "Пациент из обращения",
						phone: lead.phone ?? null,
						notes: lead.notes ?? null,
						status: "active",
					})
					.returning({ id: patients.id, fullName: patients.fullName });
				if (!patient) return buildConflictOutcome("Не удалось создать карточку пациента.");
				await tx
					.update(crmLeads)
					.set({
						patientId: patient.id,
						status: "converted",
						stageEnteredAt: new Date(),
					})
					.where(and(eq(crmLeads.id, lead.id), eq(crmLeads.organizationId, orgId)));
				return {
					success: true,
					patientId: patient.id,
					leadId: lead.id,
					patientName: patient.fullName,
					message: `Обращение конвертировано в карточку пациента «${patient.fullName}».`,
				};
			});
		}

		case "delete_draft": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"удаление ошибочного черновика карточки пациента",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(and(eq(patients.id, args.patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const [hasVisit] = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(and(eq(visits.patientId, pat.id), eq(visits.organizationId, orgId)))
					.limit(1);
				if (hasVisit) {
					return buildConflictOutcome("Нельзя удалить карту с историей визитов — используйте архивацию.");
				}
				const [hasInvoice] = await tx
					.select({ id: patientInvoices.id })
					.from(patientInvoices)
					.where(and(eq(patientInvoices.patientId, pat.id), eq(patientInvoices.organizationId, orgId)))
					.limit(1);
				if (hasInvoice) {
					return buildConflictOutcome("Нельзя удалить карту с выставленными счетами — используйте архивацию.");
				}
				await tx
					.delete(patients)
					.where(and(eq(patients.id, pat.id), eq(patients.organizationId, orgId)));
				return {
					success: true,
					deletedPatientId: pat.id,
					message: `Черновик карточки пациента «${pat.fullName}» удалён.`,
				};
			});
		}

		case "bulk_assign_leads": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`массовое распределение обращений (${args.leadIds.length} шт.)`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const updated = await tx
					.update(crmLeads)
					.set({
						assignedDoctorId: args.assigneeId,
						...(args.stage ? { status: args.stage, stageEnteredAt: new Date() } : {}),
					})
					.where(
						and(
							eq(crmLeads.organizationId, orgId),
							inArray(crmLeads.id, args.leadIds),
						),
					)
					.returning({ id: crmLeads.id, status: crmLeads.status });
				return {
					success: true,
					updatedCount: updated.length,
					assigneeId: args.assigneeId,
					leadIds: updated.map((u) => u.id),
					message: `Обращений распределено ответственному: ${updated.length}.`,
				};
			});
		}
	}
}

export const managePatientTool: DentalToolEntry<typeof managePatientSchema> = {
	name: "manage_patient",
	description:
		"Полный жизненный цикл пациента: создание и обновление профиля, поиск и объединение дублей, семейные связи и общий счёт, лист ожидания, повторные вызовы и воронка обращений.",
	titleRu: "Управление пациентами, семьёй, ожиданием и заявками",
	schema: managePatientSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => {
		const action = readActionName(raw);
		if (HARD_LOCK_ACTIONS.has(action)) return true;
		if (action === "update" && raw && typeof raw === "object") {
			const rawStatus = Reflect.get(raw, "status");
			const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
			if (status === "archived" || status === "deceased") {
				return true;
			}
		}
		return false;
	},
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_patient",
		"Создание/редактирование пациентов, поиск и объединение дублей, семейные связи, лист ожидания, повторные вызовы и обращения.",
		managePatientSchema,
	),
	handler: handleManagePatient,
};
