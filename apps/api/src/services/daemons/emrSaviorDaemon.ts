/**
 * emrSaviorDaemon.ts — Вечерняя проверка незаполненных медкарт приёма и подготовка черновиков дневника.
 *
 * Находит визиты за день, по которым нет итогового дневника врача,
 * и формирует спокойный черновик без блокировки закрытия смены (Мандат 8e).
 *
 * Правило клинической точности:
 * - Не придумывает номер зуба FDI (если зуб не передан, пишет «[Укажите зуб]»).
 * - Не подставляет фиктивные коды услуг, аллергоанамнез или анестезию.
 * - Автоматически закрывает прежние оповещения по заполненным и подписанным визитам.
 */

import { formatDateRu, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { listActiveOrganizationIds } from "../../db/tenantIterator.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	appointments,
	patients,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import {
	type SoapNoteStructure,
	renderForm043Diary,
} from "../../ai/clinicalNotes/soapDiaryRenderer.js";
import { resolveFilledEmrAlertsInTx } from "../tasks/actionTaskMaterializer.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";

const logger = createApiLogger("emrSaviorDaemon");

function resolveRowKopecks(
	kopecksVal: bigint | number | null | undefined,
	legacyRubVal: number | string | null | undefined,
): number {
	const kop = kopecksVal != null ? Number(kopecksVal) : 0;
	if (Number.isFinite(kop) && kop !== 0) return Math.round(kop);
	const rub = legacyRubVal != null ? Number(legacyRubVal) : 0;
	return Number.isFinite(rub) ? rublesToKopecks(rub) : 0;
}

export interface EmrSaviorDraftAlert {
	readonly id: string;
	readonly organizationId: string;
	readonly visitId: string;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly doctorId: string | null;
	readonly doctorName: string;
	readonly visitDate: string;
	readonly billedServices: Array<{
		readonly code: string | null;
		readonly title: string;
		readonly priceRub: number;
	}>;
	readonly totalBilledRub: number;
	readonly generatedSoapDraft: SoapNoteStructure;
	readonly renderedDiaryText: string;
	readonly createdAt: string;
}

/**
 * Строит структурированный черновик дневника по списку оказанных услуг из прейскуранта.
 * Не подставляет фиктивный зуб FDI, анамнез аллергий или анестезию.
 */
export function draftSoapFromNomenclatureServices(
	serviceList: Array<{ code: string | null; title: string }>,
	_patientName?: string,
	toothCode?: string | null,
): SoapNoteStructure {
	const procedures = serviceList.map((s) => s.title).filter((t) => t.trim().length > 0);
	const codes = serviceList.map((s) => s.code || "").filter(Boolean);
	const lowerProcedures = procedures.map((p) => p.toLowerCase());

	// Validate FDI tooth code (11..48 or 51..85)
	const cleanTooth = toothCode?.trim() ?? "";
	const isValidFdi = /^[1-4][1-8]$|^[5-8][1-5]$/.test(cleanTooth);
	const parsedToothNumber = isValidFdi ? parseInt(cleanTooth, 10) : undefined;
	const localizationStr = parsedToothNumber ? `зуб ${parsedToothNumber}` : "[Укажите зуб]";

	let icd10Code = "";
	let diagnosisTitleRu = "";
	let complaints: string[] = [];
	const anamnesis = "";
	let materials: string[] = [];
	let specialty: SoapNoteStructure["specialty"] = "general";

	const hasEndo = codes.some(
		(c) =>
			c.startsWith("A16.07.030") ||
			c.startsWith("A16.07.008") ||
			c.includes("эндодонт"),
	) || lowerProcedures.some((p) => p.includes("пульпит") || p.includes("периодонтит") || p.includes("канал"));
	const hasSurgery = codes.some(
		(c) => c.startsWith("A16.07.001") || c.startsWith("A16.07.054"),
	) || lowerProcedures.some((p) => p.includes("удаление") || p.includes("имплантат"));
	const hasHygiene = codes.some((c) => c.startsWith("A16.07.051")) ||
		lowerProcedures.some((p) => p.includes("гигиен") || p.includes("чистк"));
	const hasOrtho = codes.some((c) => c.startsWith("A16.07.004")) ||
		lowerProcedures.some((p) => p.includes("коронк") || p.includes("протез"));
	const hasTherapy = codes.some((c) => c.startsWith("A16.07.002")) ||
		lowerProcedures.some((p) => p.includes("кариес") || p.includes("пломб") || p.includes("реставрац"));

	if (hasEndo) {
		specialty = "endodontics";
		icd10Code = "K04.0";
		diagnosisTitleRu = "Острый очаговый пульпит / Обострение хронического пульпита";
		complaints = ["Самопроизвольные приступообразные ночные боли"];
		materials = ["Гипохлорит натрия 3%", "ЭДТА 17%", "Кальцийсодержащая паста", "Гуттаперчевые штифты", "Эпоксидный силер", "Стеклоиономерный цемент"];
	} else if (hasSurgery) {
		specialty = "surgery";
		icd10Code = "K04.7";
		diagnosisTitleRu = "Периапикальный абсцесс без свища / Дистопия, ретенция";
		complaints = ["Боли при накусывании, подвижность или дискомфорт в области причинного зуба"];
		materials = ["Гемостатическая коллагеновая губка с антисептиком", "Рассасывающийся шовный материал 4-0"];
	} else if (hasHygiene) {
		specialty = "periodontics";
		icd10Code = "K05.0";
		diagnosisTitleRu = "Острый гингивит / Зубные отложения";
		complaints = ["Кровоточивость десен при чистке зубов, наличие твердого зубного налета"];
		materials = ["Полировочная паста низкой абразивности", "Порошок для воздушно-абразивной полировки на основе глицина", "Фторсодержащий лак 5% NaF"];
	} else if (hasOrtho) {
		specialty = "orthopedics";
		icd10Code = "K08.1";
		diagnosisTitleRu = "Частичное отсутствие зубов (потеря зубов вследствие удаления)";
		complaints = ["Нарушение жевательной эффективности, эстетический дефект зубного ряда"];
		materials = ["А-силиконовая оттискная масса", "Временный фиксирующий цемент", "Композитный цемент для фиксации"];
	} else if (hasTherapy) {
		specialty = "therapy";
		icd10Code = "K02.1";
		diagnosisTitleRu = "Кариес дентина";
		complaints = ["Периодические боли от температурных раздражителей"];
		materials = ["Наногибридный композит", "Адгезивная система универсальная", "Лечебная прокладка на основе гидроксида кальция"];
	}

	const rawObjective = parsedToothNumber
		? `Локализация: зуб ${parsedToothNumber}. Требуется подтвердить объективный статус врачом.`
		: "Локализация: [Укажите зуб]. Требуется подтвердить объективный статус врачом.";

	const procSummary = procedures.length > 0 ? procedures.slice(0, 3).join(", ") : "позиции не указаны";
	const clinicalReasoning = parsedToothNumber
		? `Черновик подготовлен по данным приёма (зуб ${parsedToothNumber}): ${procSummary}.`
		: `Локализация зуба требует ручного указания врачом: [Укажите зуб]. Данные приёма: ${procSummary}.`;

	const soap: Omit<SoapNoteStructure, "form043Text"> = {
		specialty,
		toothNumber: parsedToothNumber,
		subjective: {
			complaints,
			anamnesis,
			painCharacteristics: hasEndo ? "Интенсивная пульсирующая боль" : undefined,
		},
		objective: {
			rawObjectiveText: rawObjective,
			...(hasEndo ? { percussion: "slightly_positive" as const, coldTest: "lingering" as const } : {}),
		},
		assessment: {
			icd10Code,
			diagnosisTitleRu,
			toothNumber: parsedToothNumber,
			isToothSpecific: Boolean(parsedToothNumber),
			validationStatus: icd10Code ? "valid" : "invalid",
			clinicalReasoning,
		},
		plan: {
			procedures,
			materials,
			homeCareRecommendations: [
				"При нарастании боли или отёка свяжитесь с клиникой.",
				"Контрольный осмотр по согласованному графику.",
			],
		},
	};

	let form043Text = renderForm043Diary(soap);
	if (!parsedToothNumber) {
		form043Text = form043Text.replace("Локализация: Полость рта / Зубной ряд", `Локализация: ${localizationStr}`);
	}

	return {
		...soap,
		form043Text,
	};
}

/**
 * Выполняет вечернюю проверку незаполненных медкарт приёма и готовит черновики дневника.
 */
export async function runEmrSaviorScan(options?: {
	organizationId?: string | undefined;
	targetDate?: Date | undefined;
	timezone?: string | undefined;
}): Promise<EmrSaviorDraftAlert[]> {
	try {
		const now = options?.targetDate ?? new Date();

		const targetOrgId = options?.organizationId;
		const orgIdsToScan = targetOrgId
			? [targetOrgId]
			: await listActiveOrganizationIds();

		const orgTzByOrg = new Map<string, string>();

		const unwrittenVisits: Array<{
			visitId: string;
			organizationId: string;
			patientId: string;
			appointmentId: string | null;
			status: "draft" | "signed" | "voided";
			patientFullName: string | null;
			doctorUserId: string | null;
			doctorFullName: string | null;
		}> = [];
		const batchPayments: Array<{
			id: string;
			organizationId: string;
			visitId: string | null;
			amountKopecks: number;
			note: string | null;
		}> = [];
		const batchTreatmentItems: Array<{
			id: string;
			organizationId: string;
			visitId: string | null;
			toothCode: string | null;
			title: string;
			priceKopecks: number;
		}> = [];

		for (const orgId of orgIdsToScan) {
			await withTenantReadCtx(orgId, async (tx) => {
				const rawTz =
					options?.timezone?.trim() ||
					(await clinicTimeZone(orgId, tx)) ||
					DEFAULT_CLINIC_TIMEZONE;
				const orgTz = isValidIanaTimeZone(rawTz)
					? rawTz
					: DEFAULT_CLINIC_TIMEZONE;
				orgTzByOrg.set(orgId, orgTz);
				const { startUtc, endUtc } = getClinicDayBoundsUtc(
					getClinicTodayYmd(orgTz, now),
					orgTz,
				);

				// Find visits created on the clinic's calendar day with no complaint/summary/protocol text
				const orgVisits = await tx
					.select({
						visitId: visits.id,
						organizationId: visits.organizationId,
						patientId: visits.patientId,
						appointmentId: visits.appointmentId,
						status: visits.status,
						patientFullName: patients.fullName,
						doctorUserId: appointments.doctorUserId,
						doctorFullName: users.fullName,
					})
					.from(visits)
					.leftJoin(patients, eq(visits.patientId, patients.id))
					.leftJoin(appointments, eq(visits.appointmentId, appointments.id))
					.leftJoin(users, eq(appointments.doctorUserId, users.id))
					.where(
						and(
							eq(visits.organizationId, orgId),
							gte(visits.createdAt, startUtc),
							lt(visits.createdAt, endUtc),
							or(
								isNull(visits.doctorSummary),
								eq(visits.doctorSummary, ""),
							),
						),
					);

				if (orgVisits.length === 0) return;
				unwrittenVisits.push(...orgVisits);
				const orgVisitIds = Array.from(new Set(orgVisits.map((v) => v.visitId)));

				const pRows = await tx
					.select({
						id: payments.id,
						organizationId: payments.organizationId,
						visitId: payments.visitId,
						amountKopecks: payments.amountKopecks,
						note: payments.note,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							inArray(payments.visitId, orgVisitIds),
						),
					);
				const tRows = await tx
					.select({
						id: treatmentItems.id,
						organizationId: treatmentItems.organizationId,
						visitId: treatmentItems.visitId,
						toothCode: treatmentItems.toothCode,
						title: treatmentItems.title,
						priceKopecks: treatmentItems.priceKopecks,
					})
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							inArray(treatmentItems.visitId, orgVisitIds),
						),
					);
				batchPayments.push(
					...pRows.map((p) => ({
						...p,
						amountKopecks: Number(p.amountKopecks),
					})),
				);
				batchTreatmentItems.push(
					...tRows.map((t) => ({
						...t,
						priceKopecks: Number(t.priceKopecks),
					})),
				);
			});
		}

		if (unwrittenVisits.length === 0) {
			for (const orgId of orgIdsToScan) {
				await withTenantWriteCtx(orgId, async (tx) => {
					await resolveFilledEmrAlertsInTx(tx, orgId, now);
				});
			}
			return [];
		}

		const paymentsByOrgVisit = new Map<string, typeof batchPayments>();
		for (const p of batchPayments) {
			if (!p.visitId) continue;
			const key = `${p.organizationId}:${p.visitId}`;
			const bucket = paymentsByOrgVisit.get(key);
			if (bucket) {
				bucket.push(p);
			} else {
				paymentsByOrgVisit.set(key, [p]);
			}
		}

		const itemsByOrgVisit = new Map<string, typeof batchTreatmentItems>();
		for (const item of batchTreatmentItems) {
			if (!item.visitId) continue;
			const key = `${item.organizationId}:${item.visitId}`;
			const bucket = itemsByOrgVisit.get(key);
			if (bucket) {
				bucket.push(item);
			} else {
				itemsByOrgVisit.set(key, [item]);
			}
		}

		const alerts: EmrSaviorDraftAlert[] = [];
		const draftUpdates: Array<{
			visitId: string;
			organizationId: string;
			soapDraft: SoapNoteStructure;
		}> = [];

		for (const v of unwrittenVisits) {
			const orgVisitKey = `${v.organizationId}:${v.visitId}`;
			const visitPayments = paymentsByOrgVisit.get(orgVisitKey) ?? [];
			const visitTreatmentItems = itemsByOrgVisit.get(orgVisitKey) ?? [];

			// Determine tooth code (or null if not specified)
			let detectedToothCode: string | null = null;
			for (const item of visitTreatmentItems) {
				if (item.toothCode && /^[1-4][1-8]$|^[5-8][1-5]$/.test(item.toothCode.trim())) {
					detectedToothCode = item.toothCode.trim();
					break;
				}
			}

			const billedItems: Array<{ code: string | null; title: string; priceRub: number }> = [];
			let totalBilledKopecks = 0;

			for (const p of visitPayments) {
				const amountKop = resolveRowKopecks(p.amountKopecks, null);
				totalBilledKopecks += amountKop;
				billedItems.push({
					code: null,
					title: p.note?.trim() || "Оказанная услуга",
					priceRub: kopecksToRubles(amountKop),
				});
			}

			for (const item of visitTreatmentItems) {
				const priceKop = resolveRowKopecks(item.priceKopecks, null);
				totalBilledKopecks += priceKop;
				billedItems.push({
					code: null,
					title: item.title,
					priceRub: kopecksToRubles(priceKop),
				});
			}

			if (billedItems.length === 0) {
				billedItems.push({
					code: null,
					title: "Приём без указанных позиций",
					priceRub: 0,
				});
			}

			const patientFullName = v.patientFullName?.trim() || "";
			const doctorName = v.doctorFullName?.trim() || "";

			const soapDraft = draftSoapFromNomenclatureServices(billedItems, patientFullName, detectedToothCode);

			draftUpdates.push({
				visitId: v.visitId,
				organizationId: v.organizationId,
				soapDraft,
			});

			alerts.push({
				id: `emr_savior_${v.visitId}`,
				organizationId: v.organizationId,
				visitId: v.visitId,
				patientId: v.patientId,
				patientFullName,
				doctorId: v.doctorUserId ?? null,
				doctorName,
				visitDate: formatDateRu(
					now,
					orgTzByOrg.get(v.organizationId) ?? DEFAULT_CLINIC_TIMEZONE,
				),
				billedServices: billedItems,
				totalBilledRub: kopecksToRubles(totalBilledKopecks),
				generatedSoapDraft: soapDraft,
				renderedDiaryText: soapDraft.form043Text,
				createdAt: now.toISOString(),
			});
		}

		// Persist generated drafts grouped by organization inside tenant-scoped transactions
		const updatesByOrg = new Map<string, typeof draftUpdates>();
		for (const upd of draftUpdates) {
			const bucket = updatesByOrg.get(upd.organizationId);
			if (bucket) {
				bucket.push(upd);
			} else {
				updatesByOrg.set(upd.organizationId, [upd]);
			}
		}

		const savedAt = new Date();
		const generatedAtIso = savedAt.toISOString();
		for (const orgId of orgIdsToScan) {
			const orgUpdates = updatesByOrg.get(orgId) ?? [];
			await withTenantWriteCtx(orgId, async (tx) => {
				for (const upd of orgUpdates) {
					await tx
						.update(visits)
						.set({
							draftAutosave: {
								autoGeneratedByAi: true,
								generatedAt: generatedAtIso,
								soap: upd.soapDraft,
							},
							updatedAt: savedAt,
						})
						.where(
							and(
								eq(visits.id, upd.visitId),
								eq(visits.organizationId, orgId),
							),
						);
				}
				await resolveFilledEmrAlertsInTx(tx, orgId, savedAt);
			});
		}

		return alerts;
	} catch (err: unknown) {
		logger.error(
			{ err: safeLogError(err), organizationId: options?.organizationId },
			"[emrSaviorDaemon] Failed to run shift closure EMR scan",
		);
		return [];
	}
}
