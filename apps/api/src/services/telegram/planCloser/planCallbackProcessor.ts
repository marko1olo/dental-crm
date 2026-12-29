import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { kopecksToRubles, parseStrictRublesToKopecks, rublesToKopecks } from "@dental/shared";
import {
	onTenantTxCommit,
	type TenantDb,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../../db/rls.js";
import {
	crmLeads,
	denteTelegramChatLinks,
	organizations,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	treatmentPlanStages,
	users,
} from "../../../db/schema.js";
import {
	answerTelegramCallbackQuery,
	editTelegramMessageText,
} from "../../../telegramTransport.js";
import { decryptTelegramChatId } from "../../../utils/telegramChatRef.js";
import { wsBroker } from "../../websocketBroker.js";
import { formatDoctorSpecialtyLabelForCda } from "../../../routes/egisz/helpers.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { BANK_PROVIDERS } from "./constants.js";

const logger = createApiLogger("telegramPlanCloser");

function parseInstallmentMonths(raw: string): 3 | 6 | 12 | 24 {
	const parsed = Number.parseInt(raw, 10);
	return parsed === 3 || parsed === 6 || parsed === 12 || parsed === 24 ? parsed : 12;
}
import {
	buildDefaultStages,
	calculateAllInstallmentOptions,
	calculateInstallmentOptionFromKopecks,
	formatRub,
	getCuratorCallBookedScreen,
	getInstallmentCalcScreen,
	getInstallmentSubmittedScreen,
	getObjectionCostScreen,
	getObjectionDelayScreen,
	getObjectionFamilyScreen,
	getObjectionFearScreen,
	getObjectionsRootScreen,
	getPlanCloserRootScreen,
	getPlanStagesScreen,
	parseTeethNumbers,
	sanitizePlanTitleForMessenger,
} from "./planMessagePresenter.js";
import type {
	CloserCallbackParams,
	CloserCallbackResult,
	CloserScreenResult,
	CreateCuratorCallInput,
	CreateInstallmentLeadInput,
	PendingTreatmentPlanSummary,
	TreatmentPlanStageInfo,
} from "./types.js";

/**
 * Находит ожидающие согласования планы лечения для пациента (Pending Treatment Plans).
 */
export async function getPendingTreatmentPlansForPatient(
	patientId: string,
	organizationId?: string,
	externalTx?: TenantDb,
): Promise<PendingTreatmentPlanSummary[]> {
	try {
		if (!organizationId) {
			return [];
		}
		const resolvedOrgId = organizationId;

		const runLoad = async (tx: TenantDb) => {
			const [patient] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					phone: patients.phone,
				})
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, resolvedOrgId)))
				.limit(1);
			const [orgRow] = await tx
				.select({
					name: organizations.name,
					clinicMode: organizations.clinicMode,
				})
				.from(organizations)
				.where(eq(organizations.id, resolvedOrgId))
				.limit(1);
			const [chatLink] = await tx
				.select({
					id: denteTelegramChatLinks.id,
					chatTransportRef: denteTelegramChatLinks.chatTransportRef,
					chatFingerprint: denteTelegramChatLinks.chatFingerprint,
					status: denteTelegramChatLinks.status,
				})
				.from(denteTelegramChatLinks)
				.where(
					and(
						eq(denteTelegramChatLinks.organizationId, resolvedOrgId),
						eq(denteTelegramChatLinks.subjectId, patientId),
						eq(denteTelegramChatLinks.status, "active"),
					),
				)
				.limit(1);

			if (!patient) return [];

			const decryptedChatId = chatLink?.chatTransportRef
				? decryptTelegramChatId(chatLink.chatTransportRef)
				: null;

			const rawPlans = await tx
				.select({
					id: treatmentPlans.id,
					organizationId: treatmentPlans.organizationId,
					patientId: treatmentPlans.patientId,
					doctorId: treatmentPlans.doctorId,
					title: treatmentPlans.title,
					name: treatmentPlans.name,
					status: treatmentPlans.status,
					totalPrice: treatmentPlans.totalPrice,
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
					planDiscountKopecks: treatmentPlans.planDiscountKopecks,
					createdAt: treatmentPlans.createdAt,
				})
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.organizationId, resolvedOrgId),
						eq(treatmentPlans.patientId, patientId),
						inArray(treatmentPlans.status, ["Draft", "Active"]),
					),
				)
				.orderBy(desc(treatmentPlans.createdAt))
				.limit(10);

			if (rawPlans.length === 0) return [];

			const planIds = rawPlans.map((p) => p.id);
			const doctorIds = Array.from(
				new Set(rawPlans.map((p) => p.doctorId).filter((id): id is string => Boolean(id))),
			);

			const docRows: Array<{ id: string; fullName: string; role: string; specialties: unknown }> =
				doctorIds.length > 0
					? await tx
							.select({
								id: users.id,
								fullName: users.fullName,
								role: users.role,
								specialties: users.specialties,
							})
							.from(users)
							.where(and(eq(users.organizationId, resolvedOrgId), inArray(users.id, doctorIds)))
					: [];
			const itemRows = await tx
				.select({
					planId: treatmentPlanItemsNew.planId,
					stageId: treatmentPlanItemsNew.stageId,
					toothNumber: treatmentPlanItemsNew.toothNumber,
					priceKopecks: treatmentPlanItemsNew.priceKopecks,
					quantity: treatmentPlanItemsNew.quantity,
					phase: treatmentPlanItemsNew.phase,
				})
				.from(treatmentPlanItemsNew)
				.where(
					and(
						eq(treatmentPlanItemsNew.organizationId, resolvedOrgId),
						inArray(treatmentPlanItemsNew.planId, planIds),
					),
				);
			const stageRows = await tx
				.select({
					id: treatmentPlanStages.id,
					planId: treatmentPlanStages.planId,
					stageOrder: treatmentPlanStages.stageOrder,
					stageName: treatmentPlanStages.stageName,
					completionPercentage: treatmentPlanStages.completionPercentage,
					autoArchived: treatmentPlanStages.autoArchived,
				})
				.from(treatmentPlanStages)
				.where(
					and(
						eq(treatmentPlanStages.organizationId, resolvedOrgId),
						inArray(treatmentPlanStages.planId, planIds),
					),
				);

			const doctorMap = new Map(docRows.map((d) => [d.id, d]));
			const itemsByPlan = new Map<string, typeof itemRows>();
			for (const item of itemRows) {
				const arr = itemsByPlan.get(item.planId) ?? [];
				arr.push(item);
				itemsByPlan.set(item.planId, arr);
			}
			const stagesByPlan = new Map<string, typeof stageRows>();
			for (const st of stageRows) {
				const arr = stagesByPlan.get(st.planId) ?? [];
				arr.push(st);
				stagesByPlan.set(st.planId, arr);
			}

			const clinicName = orgRow?.name?.trim() || "клиники";
			const isSoloDoctor = orgRow?.clinicMode === "solo_doctor";
			const summaries: PendingTreatmentPlanSummary[] = [];

			for (const plan of rawPlans) {
				const docUser = plan.doctorId ? doctorMap.get(plan.doctorId) : undefined;
				const doctorName = docUser?.fullName?.trim() || "";
				const formattedSpec = docUser
					? formatDoctorSpecialtyLabelForCda(docUser.specialties)
					: null;
				const doctorTitle = formattedSpec
					? formattedSpec.charAt(0).toUpperCase() + formattedSpec.slice(1)
					: "";

				const items = itemsByPlan.get(plan.id) ?? [];
				const teeth = parseTeethNumbers(items);

				const itemsSumKopecks = items.reduce(
					(acc, it) => acc + Math.max(0, Number(it.priceKopecks ?? 0)) * Math.max(1, it.quantity ?? 1),
					0,
				);
				const planRawKopecks = Math.max(0, Math.trunc(Number(plan.totalPriceKopecks ?? 0)));
				const parsedFallbackPriceKop =
					plan.totalPrice !== null && plan.totalPrice !== undefined && plan.totalPrice.trim().length > 0
						? parseStrictRublesToKopecks(plan.totalPrice)
						: 0;
				const grossKopecks =
					planRawKopecks > 0
						? planRawKopecks
						: itemsSumKopecks > 0
							? itemsSumKopecks
							: Math.max(0, parsedFallbackPriceKop ?? 0);
				const netKopecks = Math.max(
					0,
					grossKopecks - Math.max(0, Math.trunc(Number(plan.planDiscountKopecks ?? 0))),
				);
				const totalPriceRub = kopecksToRubles(netKopecks);

				const dbStages = (stagesByPlan.get(plan.id) ?? [])
					.filter((st) => !st.autoArchived)
					.sort((a, b) => a.stageOrder - b.stageOrder);

				let stages: TreatmentPlanStageInfo[];
				if (dbStages.length > 0) {
					stages = dbStages.map((st) => {
						const stageItemsKop = items
							.filter((it) => it.stageId === st.id)
							.reduce(
								(acc, it) => acc + Math.max(0, Number(it.priceKopecks ?? 0)) * Math.max(1, it.quantity ?? 1),
								0,
							);
						return {
							stageIndex: st.stageOrder,
							name: st.stageName,
							description: `Выполнено: ${st.completionPercentage}%`,
							priceKopecks: stageItemsKop,
							priceRub: kopecksToRubles(stageItemsKop),
							isCompleted: st.completionPercentage >= 100,
						};
					});
				} else {
					stages = buildDefaultStages(totalPriceRub);
				}

				const nowMs = Date.now();
				const createdMs = plan.createdAt ? new Date(plan.createdAt).getTime() : nowMs;
				const hoursSinceCreation = Math.max(0, (nowMs - createdMs) / (3600 * 1000));
				const followUpEligible = hoursSinceCreation >= 48;

				const installments = calculateAllInstallmentOptions(totalPriceRub);

				summaries.push({
					planId: plan.id,
					organizationId: resolvedOrgId,
					patientId: patient.id,
					patientName: patient.fullName?.trim() || "",
					patientPhone: patient.phone,
					doctorId: plan.doctorId,
					doctorName,
					doctorTitle,
					clinicName,
					isSoloDoctor,
					title: plan.title || plan.name || "Комплексный план лечения",
					name: plan.name || plan.title || "Комплексный план лечения",
					status: String(plan.status),
					totalPriceKopecks: netKopecks,
					totalPriceRub,
					teeth,
					createdAt: plan.createdAt ? new Date(plan.createdAt) : new Date(),
					hoursSinceCreation: Math.round(hoursSinceCreation * 10) / 10,
					followUpEligible,
					telegramChatLinked: Boolean(chatLink && chatLink.status === "active"),
					telegramChatId: decryptedChatId,
					stages,
					installments: {
						3: {
							monthlyPaymentRub: installments[3]?.monthlyPaymentRub ?? 0,
							monthlyPaymentFormatted: installments[3]?.monthlyPaymentRu ?? "0 ₽/мес",
						},
						6: {
							monthlyPaymentRub: installments[6]?.monthlyPaymentRub ?? 0,
							monthlyPaymentFormatted: installments[6]?.monthlyPaymentRu ?? "0 ₽/мес",
						},
						12: {
							monthlyPaymentRub: installments[12]?.monthlyPaymentRub ?? 0,
							monthlyPaymentFormatted: installments[12]?.monthlyPaymentRu ?? "0 ₽/мес",
						},
						24: {
							monthlyPaymentRub: installments[24]?.monthlyPaymentRub ?? 0,
							monthlyPaymentFormatted: installments[24]?.monthlyPaymentRu ?? "0 ₽/мес",
						},
					},
				});
			}

			return summaries;
		};
		return externalTx
			? await runLoad(externalTx)
			: await withTenantReadCtx(resolvedOrgId, runLoad);
	} catch (err) {
		logger.error({ err: safeLogError(err), patientId, organizationId }, "getPendingTreatmentPlansForPatient error");
		return [];
	}
}

export async function getPendingPlanById(
	planId: string,
	organizationId?: string,
	externalTx?: TenantDb,
): Promise<PendingTreatmentPlanSummary | null> {
	try {
		if (!organizationId) {
			logger.warn({ planId }, "getPendingPlanById rejected: organizationId is required");
			return null;
		}

		const loadPlanRow = async (tx: TenantDb) => {
			const [row] = await tx
				.select()
				.from(treatmentPlans)
				.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, organizationId)))
				.limit(1);
			return row;
		};
		const planRow = externalTx
			? await loadPlanRow(externalTx)
			: await withTenantReadCtx(organizationId, loadPlanRow);

		if (!planRow) {
			return null;
		}

		const list = await getPendingTreatmentPlansForPatient(planRow.patientId, organizationId, externalTx);
		const found = list.find((p) => p.planId === planId);
		if (found) return found;

		return null;
	} catch (err) {
		logger.error({ err: safeLogError(err), planId, organizationId }, "getPendingPlanById error");
		return null;
	}
}

/**
 * Создает заявку на рассрочку в CRM со статусом INSTALLMENT_REQUEST.
 */
export async function createInstallmentLead(input: CreateInstallmentLeadInput): Promise<{
	ok: boolean;
	leadId: string;
	plan: PendingTreatmentPlanSummary;
}> {
	const plan = await getPendingPlanById(input.planId, input.organizationId);
	if (!plan) {
		throw new Error(`План лечения с идентификатором ${input.planId} не найден.`);
	}

	const orgId = input.organizationId || plan.organizationId;
	const leadId = randomUUID();
	const provider = input.bankProvider || "tinkoff";
	const bankMeta = BANK_PROVIDERS[provider] ?? BANK_PROVIDERS.tinkoff;
	const providerName = bankMeta?.nameRu ?? "Банк-партнер";
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const option = calculateInstallmentOptionFromKopecks(
		totalKopecks,
		input.monthsCount,
		rublesToKopecks(input.downPaymentRub ?? 0),
		provider,
	);

	const noteText = [
		`[ЗАЯВКА НА РАССРОЧКУ 0% ИЗ TELEGRAM]`,
		`План лечения: ${plan.title || plan.name} (${plan.planId})`,
		...(plan.teeth.length > 0 ? [`Позиции: ${plan.teeth.join(", ")}`] : []),
		`Врач: ${plan.doctorName}`,
		`Сумма лечения: ${formatRub(kopecksToRubles(totalKopecks))} ₽`,
		`Срок рассрочки: ${input.monthsCount} месяцев (${option.monthlyPaymentRu})`,
		`Банк-партнер: ${providerName}`,
		`Первый взнос: ${formatRub(input.downPaymentRub ?? 0)} ₽`,
		`Налоговый вычет 13%: до ${formatRub(option.ndflRefundRub)} ₽`,
		input.notes ? `Комментарий: ${input.notes}` : "",
	]
		.filter(Boolean)
		.join("\n");

	try {
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(crmLeads).values({
				id: leadId,
				organizationId: orgId,
				name: plan.patientName,
				patientName: plan.patientName,
				phone: plan.patientPhone?.trim() || "",
				source: "telegram_plan_closer",
				status: "INSTALLMENT_REQUEST",
				expectedRevenue: String(kopecksToRubles(totalKopecks)),
				expectedRevenueKopecks: BigInt(totalKopecks),
				notes: noteText,
				clinicalTags: [
					"installment_request",
					"telegram_plan_closer",
					`bank_installment_0_0_${input.monthsCount}`,
					`bank_${provider}`,
				],
				priority: "high",
				stageEnteredAt: new Date(),
				createdAt: new Date(),
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "LEAD_CREATED",
					payload: {
						id: leadId,
						patientName: plan.patientName,
						phone: plan.patientPhone,
						status: "INSTALLMENT_REQUEST",
						expectedRevenue: kopecksToRubles(totalKopecks),
						source: "telegram_plan_closer",
						notes: noteText,
					},
				});
			});
		});
	} catch (err) {
		logger.error({ err: safeLogError(err), planId: input.planId, orgId }, "createInstallmentLead error");
		throw err;
	}

	return { ok: true, leadId, plan };
}

/**
 * Создает заявку на звонок куратора лечения в CRM (CURATOR_CALL_REQUEST).
 */
export async function createCuratorCallRequest(input: CreateCuratorCallInput): Promise<{
	ok: boolean;
	leadId: string;
	plan: PendingTreatmentPlanSummary;
}> {
	const plan = await getPendingPlanById(input.planId, input.organizationId);
	if (!plan) {
		throw new Error(`План лечения с идентификатором ${input.planId} не найден.`);
	}

	const orgId = input.organizationId || plan.organizationId;
	const leadId = randomUUID();
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const noteText = [
		`[ЗАКАЗ ЗВОНКА ИЗ TELEGRAM]`,
		`Пациент изучает план лечения: ${plan.title || plan.name} (${plan.planId})`,
		...(plan.teeth.length > 0 ? [`Позиции: ${plan.teeth.join(", ")}`] : []),
		`Врач: ${plan.doctorName}`,
		`Сумма плана: ${formatRub(kopecksToRubles(totalKopecks))} ₽`,
		plan.isSoloDoctor
			? `Требуется обратный звонок пациенту от клиники/врача.`
			: `Требуется обратный звонок куратора заботы в течение 10–15 минут.`,
		input.notes ? `Примечание: ${input.notes}` : "",
	]
		.filter(Boolean)
		.join("\n");

	try {
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(crmLeads).values({
				id: leadId,
				organizationId: orgId,
				name: plan.patientName,
				patientName: plan.patientName,
				phone: plan.patientPhone?.trim() || "",
				source: "telegram_plan_closer",
				status: "CURATOR_CALL_REQUEST",
				expectedRevenue: String(kopecksToRubles(totalKopecks)),
				expectedRevenueKopecks: BigInt(totalKopecks),
				notes: noteText,
				clinicalTags: ["curator_call_request", "telegram_plan_closer"],
				priority: "high",
				stageEnteredAt: new Date(),
				createdAt: new Date(),
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "LEAD_CREATED",
					payload: {
						id: leadId,
						patientName: plan.patientName,
						phone: plan.patientPhone,
						status: "CURATOR_CALL_REQUEST",
						expectedRevenue: kopecksToRubles(totalKopecks),
						source: "telegram_plan_closer",
						notes: noteText,
					},
				});
			});
		});
	} catch (err) {
		logger.error({ err: safeLogError(err), planId: input.planId, orgId }, "createCuratorCallRequest error");
		throw err;
	}

	return { ok: true, leadId, plan };
}

/**
 * Центральный роутер callback-кнопок дожима планов лечения.
 * Реализует In-place UI: обновляет текущее сообщение через `editMessageText`
 * без спама и визуального мусора в чате.
 */
export async function handleCallbackQuery(
	params: CloserCallbackParams,
): Promise<CloserCallbackResult> {
	const { callbackData, callbackQueryId, chatId, messageId, botToken, organizationId } = params;

	// Сразу подтверждаем нажатие кнопки, чтобы убрать часики в клиенте
	if (callbackQueryId) {
		await answerTelegramCallbackQuery({
			botToken,
			callbackQueryId,
		});
	}

	const parts = callbackData.split(":");
	const action = parts[1] ?? "";
	const planId = parts[2] ?? "";
	const extraArg = parts[3] ?? "";

	const plan = await getPendingPlanById(planId, organizationId ? organizationId : undefined);
	if (!plan) {
		return {
			handled: false,
			action,
			error: "План лечения не найден",
		};
	}

	let screen: CloserScreenResult | null = null;

	switch (action) {
		case "root": {
			screen = getPlanCloserRootScreen(plan);
			break;
		}
		case "stages": {
			screen = getPlanStagesScreen(plan);
			break;
		}
		case "calc": {
			const months = parseInstallmentMonths(extraArg);
			screen = getInstallmentCalcScreen(plan, months);
			break;
		}
		case "apply_installment": {
			const months = parseInstallmentMonths(extraArg);
			const leadResult = await createInstallmentLead({
				planId: plan.planId,
				monthsCount: months,
				organizationId: plan.organizationId,
			});
			screen = getInstallmentSubmittedScreen(plan, months, leadResult.leadId);
			break;
		}
		case "objections": {
			screen = getObjectionsRootScreen(plan);
			break;
		}
		case "obj_fear": {
			screen = getObjectionFearScreen(plan);
			break;
		}
		case "obj_cost": {
			screen = getObjectionCostScreen(plan);
			break;
		}
		case "obj_family": {
			screen = getObjectionFamilyScreen(plan);
			break;
		}
		case "obj_delay": {
			screen = getObjectionDelayScreen(plan);
			break;
		}
		case "call_curator": {
			await createCuratorCallRequest({
				planId: plan.planId,
				organizationId: plan.organizationId,
			});
			screen = getCuratorCallBookedScreen(plan);
			break;
		}
		default: {
			screen = getPlanCloserRootScreen(plan);
			break;
		}
	}

	if (screen && messageId && chatId && botToken) {
		await editTelegramMessageText({
			botToken,
			chatId,
			messageId,
			text: screen.text,
			replyMarkup: screen.replyMarkup,
		});
	}

	return {
		handled: true,
		action: `closer_${action}`,
		screen: screen ?? undefined,
	};
}
