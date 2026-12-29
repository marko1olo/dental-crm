/**
 * installmentsEngine.ts — Kopeck-Exact Clinic Internal 0% Installments Engine.
 * 
 * ДОМЕН ВНУТРЕННЕЙ БЕСПРОЦЕНТНОЙ РАССРОЧКИ КЛИНИКИ:
 * В стоматологической практике при ведении планов лечения дорогостоящие комплексы:
 * • Брекет-системы (200 000 – 350 000 ₽)
 * • Элайнеры (250 000 – 400 000 ₽)
 * • Имплантация All-on-4 / All-on-6 (350 000 – 600 000 ₽)
 * • Тотальное протезирование цирконием (400 000 – 800 000 ₽)
 * часто оплачиваются пациентами во внутреннюю беспроцентную рассрочку клиники БЕЗ участия банков,
 * грабительских кредитов, скорингов и процентов.
 * 
 * УСЛОВИЯ:
 * 1. Первоначальный взнос (30% - 50%) в день подписания договора.
 * 2. Равные ежемесячные платежи на N месяцев (3, 6, 10, 12, 18, 24 мес).
 * 3. Расчет строго в целочисленных копейках (Kopecks) без потери даже 1 копейки (остаток относится на 1-й платеж).
 * 4. Статусы договора и платежей:
 *    - "on_schedule" («По графику»)
 *    - "due" («Очередной платеж ожидает оплаты»)
 *    - "overdue" («Просрочен»)
 *    - "completed" («Полностью выплачен»)
 * 5. 1-клик прием очередного платежа с формированием фискального чека 54-ФЗ (тег 1214: аванс/предоплата).
 * 6. Автоматическое формирование вежливого текста напоминания пациенту (WhatsApp / СМС).
 */

import {
	type Kopecks,
	calculatePercentDiscountKopecks,
	formatKopecksRu,
	kopecksToNumericString,
	parseKopecks,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
} from "../money.js";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";

export type InstallmentPlanStatus = "on_schedule" | "due" | "overdue" | "completed";

export type InstallmentItemStatus = "paid" | "on_schedule" | "due" | "overdue";

export interface InternalInstallmentScheduleItem {
	readonly id: string;
	readonly paymentNumber: number; // 0 = первоначальный взнос, 1..N = ежемесячные платежи
	readonly title: string;
	readonly dueDateIso: string;
	readonly amountKopecks: Kopecks;
	readonly paidKopecks: Kopecks;
	readonly status: InstallmentItemStatus;
	readonly paidAtIso?: string | undefined;
	readonly paymentMethod?: "cash" | "card" | "sbp" | undefined;
	readonly fiscalReceiptNumber?: string | undefined;
	readonly fiscalSign?: string | undefined;
}

export type ClinicInstallmentItem = InternalInstallmentScheduleItem;

export interface InstallmentPlan {
	readonly id: string;
	readonly contractNumber: string; // e.g. "РАС-2026/042"
	readonly patientId: string;
	readonly patientName: string;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly treatmentTitle: string; // e.g. "Самолигирующая брекет-система на 2 челюсти"
	readonly totalAmountKopecks: Kopecks;
	readonly downPaymentKopecks: Kopecks;
	readonly monthsCount: number;
	readonly monthlyPaymentKopecks: Kopecks;
	readonly startDateIso: string;
	readonly schedule: readonly InternalInstallmentScheduleItem[];
	readonly paidAmountKopecks: Kopecks;
	readonly remainingDebtKopecks: Kopecks;
	readonly overdueDebtKopecks: Kopecks;
	readonly status: InstallmentPlanStatus;
	readonly nextPaymentDueItem?: InternalInstallmentScheduleItem | null | undefined;
	readonly daysUntilNextPayment?: number | null | undefined;
	readonly createdAtIso: string;
	readonly notes?: string | undefined;
}

export interface GenerateInstallmentScheduleInput {
	readonly totalAmountKopecks: Kopecks;
	readonly downPaymentKopecks: Kopecks;
	readonly monthsCount: number;
	readonly startDateIso?: string | undefined;
	readonly dueDayOfMonth?: number | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

/**
 * Рассчитывает копеечно-точный график платежей по внутренней беспроцентной рассрочке.
 * Без потери ни одной копейки: неделимый остаток при делении относится на 1-й ежемесячный платеж.
 */
export function generateInstallmentSchedule(
	input: GenerateInstallmentScheduleInput,
): InternalInstallmentScheduleItem[] {
	const zeroKop = toExactKopecks(0);
	const totalKop = toExactKopecks(Math.max(0, Math.round(input.totalAmountKopecks)));
	const downPaymentKop = toExactKopecks(Math.max(0, Math.min(totalKop, Math.round(input.downPaymentKopecks))));
	const months = Math.max(1, Math.round(input.monthsCount));
	const startDate = input.startDateIso ? new Date(input.startDateIso) : new Date();
	const tz = resolveClinicTimeZone(input.clinicTimezone);
	const overrideDay =
		input.dueDayOfMonth !== undefined &&
		Number.isInteger(input.dueDayOfMonth) &&
		input.dueDayOfMonth >= 1 &&
		input.dueDayOfMonth <= 31
			? input.dueDayOfMonth
			: undefined;

	const schedule: InternalInstallmentScheduleItem[] = [];

	// 1. Первоначальный взнос (Пункт 0)
	if (downPaymentKop > 0) {
		schedule.push({
			id: `inst-pay-0`,
			paymentNumber: 0,
			title: `Первоначальный взнос (${Math.round((downPaymentKop / totalKop) * 100)}%)`,
			dueDateIso: startDate.toISOString(),
			amountKopecks: downPaymentKop,
			paidKopecks: zeroKop,
			status: "due",
		});
	}

	// 2. Ежемесячные платежи на остаток суммы
	const remainingDebtKop = toExactKopecks(totalKop - downPaymentKop);
	if (remainingDebtKop > 0) {
		const baseMonthlyKop = toExactKopecks(Math.floor(remainingDebtKop / months));
		const remainderKop = toExactKopecks(remainingDebtKop - baseMonthlyKop * months);

		for (let i = 1; i <= months; i++) {
			const payDate = addCalendarMonthsInClinicTz(startDate, i, tz, overrideDay);

			// Неделимый остаток копеек прибавляется к первому ежемесячному платежу
			const amountKopecks = toExactKopecks(i === 1 ? baseMonthlyKop + remainderKop : baseMonthlyKop);

			schedule.push({
				id: `inst-pay-${i}`,
				paymentNumber: i,
				title: `Ежемесячный платеж №${i} из ${months}`,
				dueDateIso: payDate.toISOString(),
				amountKopecks,
				paidKopecks: zeroKop,
				status: "on_schedule",
			});
		}
	}

	return schedule;
}

/**
 * Оценивает текущий статус графика рассрочки на заданную дату:
 * - "overdue" («Просрочен»), если дата платежа прошла, а взнос не оплачен;
 * - "due" («Очередной платеж ожидает оплаты»), если дата платежа наступает в течение 5 дней или сегодня;
 * - "on_schedule" («По графику»), если всё оплачено в срок и следующий платеж в будущем (> 5 дней);
 * - "completed" («Полностью выплачен»), если сумма оплат покрыла 100% договора.
 */
export function evaluateInstallmentStatus(
	schedule: readonly InternalInstallmentScheduleItem[],
	currentDateIso: string = new Date().toISOString(),
): {
	status: InstallmentPlanStatus;
	overdueDebtKopecks: Kopecks;
	paidAmountKopecks: Kopecks;
	remainingDebtKopecks: Kopecks;
	nextPaymentDueItem: InternalInstallmentScheduleItem | null;
	daysUntilNextPayment: number | null;
	updatedSchedule: InternalInstallmentScheduleItem[];
} {
	const currentMs = new Date(currentDateIso).getTime();
	const todayDateStr = currentDateIso.split("T")[0] ?? currentDateIso.slice(0, 10);

	let paidAmountKopecks = toExactKopecks(0);
	let totalAmountKopecks = toExactKopecks(0);
	let overdueDebtKopecks = toExactKopecks(0);
	let nextPaymentDueItem: InternalInstallmentScheduleItem | null = null;
	let daysUntilNextPayment: number | null = null;

	const updatedSchedule: InternalInstallmentScheduleItem[] = [];

	for (const item of schedule) {
		totalAmountKopecks = toExactKopecks(totalAmountKopecks + item.amountKopecks);
		paidAmountKopecks = toExactKopecks(paidAmountKopecks + item.paidKopecks);

		const remainingItemKop = toExactKopecks(Math.max(0, item.amountKopecks - item.paidKopecks));
		const dueMs = new Date(item.dueDateIso).getTime();
		const dueDateStr = item.dueDateIso.split("T")[0] ?? item.dueDateIso.slice(0, 10);

		let itemStatus: InstallmentItemStatus = item.status;

		if (remainingItemKop <= 0) {
			itemStatus = "paid";
		} else {
			// Разница в полных сутках
			const diffDays = Math.floor((dueMs - currentMs) / (24 * 60 * 60 * 1000));

			if (dueDateStr < todayDateStr) {
				itemStatus = "overdue";
				overdueDebtKopecks = toExactKopecks(overdueDebtKopecks + remainingItemKop);
			} else if (diffDays <= 5) {
				itemStatus = "due";
			} else {
				itemStatus = "on_schedule";
			}

			// Находим ближайший ожидающий платеж
			if (!nextPaymentDueItem) {
				nextPaymentDueItem = { ...item, status: itemStatus };
				daysUntilNextPayment = diffDays;
			}
		}

		updatedSchedule.push({
			...item,
			status: itemStatus,
		});
	}

	const remainingDebtKopecks = toExactKopecks(Math.max(0, totalAmountKopecks - paidAmountKopecks));

	let planStatus: InstallmentPlanStatus = "on_schedule";
	if (remainingDebtKopecks <= 0) {
		planStatus = "completed";
	} else if (overdueDebtKopecks > 0) {
		planStatus = "overdue";
	} else if (nextPaymentDueItem && (nextPaymentDueItem.status === "due" || (daysUntilNextPayment !== null && daysUntilNextPayment <= 5))) {
		planStatus = "due";
	} else {
		planStatus = "on_schedule";
	}

	return {
		status: planStatus,
		overdueDebtKopecks,
		paidAmountKopecks,
		remainingDebtKopecks,
		nextPaymentDueItem,
		daysUntilNextPayment,
		updatedSchedule,
	};
}

export interface RecordInstallmentPaymentInput {
	readonly plan: InstallmentPlan;
	readonly paymentItemId?: string | undefined;
	readonly paidAmountKopecks?: Kopecks | undefined;
	readonly paymentMethod?: "cash" | "card" | "sbp" | undefined;
	readonly paidAtIso?: string | undefined;
	readonly cashierName?: string | undefined;
	/**
	 * S55 P1: реквизиты РЕАЛЬНОГО чека ККТ (ФФД 1.2). Синтетика ФПД/ФН
	 * запрещена — чек только от реальной ККТ, иначе честная ошибка
	 * «чек не выпущен».
	 */
	readonly realKktReceipt?:
		| {
				readonly fnSerial: string;
				readonly fiscalDocumentNumber: number;
				readonly fiscalSign: string;
		  }
		| undefined;
}

export interface FiscalReceiptResult {
	readonly receiptNumber: string;
	readonly fiscalSign: string;
	readonly fiscalDocumentNumber: number;
	readonly paymentMethodRu: string;
	readonly amountKopecks: Kopecks;
	readonly formattedAmount: string;
	readonly calculationTypeTag1214: number; // 2 = частичная предоплата/аванс, 4 = полный расчет
	readonly calculationTypeNameRu: string;
	readonly timestampIso: string;
	readonly qrPayload: string;
}

export type FiscalReceipt54FzResult = FiscalReceiptResult;

/**
 * 1-клик прием очередного платежа по рассрочке с выбиванием фискального чека.
 */
export function recordInstallmentPayment(
	input: RecordInstallmentPaymentInput,
): {
	updatedPlan: InstallmentPlan;
	receipt: FiscalReceiptResult;
} {
	const currentIso = input.paidAtIso || new Date().toISOString();
	const paymentMethod = input.paymentMethod || "card";
	const methodRu = paymentMethod === "cash" ? "Наличные" : paymentMethod === "sbp" ? "СБП (0%)" : "Банковская карта";

	// Находим целевой элемент для оплаты
	let targetItemIndex = -1;
	if (input.paymentItemId) {
		targetItemIndex = input.plan.schedule.findIndex((s) => s.id === input.paymentItemId);
	}
	if (targetItemIndex === -1) {
		// Берем первый неоплаченный
		targetItemIndex = input.plan.schedule.findIndex((s) => s.paidKopecks < s.amountKopecks);
	}

	if (targetItemIndex === -1) {
		throw new Error("Все платежи по данному договору рассрочки уже оплачены 100%");
	}

	const targetItem = input.plan.schedule[targetItemIndex];
	if (!targetItem) {
		throw new Error("Все платежи по данному договору рассрочки уже оплачены 100%");
	}
	const payAmountKop = (input.paidAmountKopecks !== undefined && input.paidAmountKopecks > 0)
		? input.paidAmountKopecks
		: toExactKopecks(targetItem.amountKopecks - targetItem.paidKopecks);

	const newPaidKop = toExactKopecks(Math.min(targetItem.amountKopecks, targetItem.paidKopecks + payAmountKop));
	const isFullyPaid = newPaidKop >= targetItem.amountKopecks;

	// S55 P1: никаких синтетических фискальных реквизитов (FNV-хэш ФПД,
	// фиктивный ФН 999907890001). Чек 54-ФЗ печатает только реальная ККТ:
	// без реальных реквизитов — честная ошибка «чек не выпущен», план не
	// мутируется, ложного подтверждения оплаты нет.
	const realKkt = input.realKktReceipt;
	if (!realKkt || !realKkt.fnSerial || !realKkt.fiscalSign || !Number.isInteger(realKkt.fiscalDocumentNumber) || realKkt.fiscalDocumentNumber <= 0) {
		throw new Error(
			"FISCAL_RECEIPT_NOT_ISSUED: чек 54-ФЗ не выпущен — оплата взноса по рассрочке должна фискализироваться через реальную ККТ (ФФД 1.2). Синтетические фискальные реквизиты запрещены.",
		);
	}
	const docNum = realKkt.fiscalDocumentNumber;
	const fpd = realKkt.fiscalSign;
	const receiptNumber = `ФД-${docNum}`;

	// Тег 1214: Признак способа расчета (2 — предоплата, 4 — полный расчет при закрытии последнего взноса)
	const isLastPayment = input.plan.schedule.filter((s, idx) => idx !== targetItemIndex && s.paidKopecks < s.amountKopecks).length === 0 && isFullyPaid;
	const tag1214 = isLastPayment ? 4 : 2;
	const tag1214NameRu = isLastPayment ? "Полный расчет" : "Аванс / Взнос по рассрочке";

	const qrPayload = `t=${currentIso.replace(/[-:]/g, "").slice(0, 15)}&s=${kopecksToNumericString(payAmountKop)}&fn=${realKkt.fnSerial}&i=${docNum}&fp=${fpd}&n=1`;

	const updatedSchedule = input.plan.schedule.map((item, idx) => {
		if (idx === targetItemIndex) {
			const nextStatus: InstallmentItemStatus = isFullyPaid ? "paid" : item.status;
			return {
				...item,
				paidKopecks: newPaidKop,
				status: nextStatus,
				paidAtIso: currentIso,
				paymentMethod,
				fiscalReceiptNumber: receiptNumber,
				fiscalSign: fpd,
			};
		}
		return item;
	});

	const evalResult = evaluateInstallmentStatus(updatedSchedule, currentIso);

	const updatedPlan: InstallmentPlan = {
		...input.plan,
		schedule: evalResult.updatedSchedule,
		paidAmountKopecks: evalResult.paidAmountKopecks,
		remainingDebtKopecks: evalResult.remainingDebtKopecks,
		overdueDebtKopecks: evalResult.overdueDebtKopecks,
		status: evalResult.status,
		nextPaymentDueItem: evalResult.nextPaymentDueItem,
		daysUntilNextPayment: evalResult.daysUntilNextPayment,
	};

	const receipt: FiscalReceipt54FzResult = {
		receiptNumber,
		fiscalSign: fpd,
		fiscalDocumentNumber: docNum,
		paymentMethodRu: methodRu,
		amountKopecks: payAmountKop,
		formattedAmount: formatKopecksRu(payAmountKop),
		calculationTypeTag1214: tag1214,
		calculationTypeNameRu: tag1214NameRu,
		timestampIso: currentIso,
		qrPayload,
	};

	return {
		updatedPlan,
		receipt,
	};
}

export interface InstallmentReminderOutput {
	readonly patientName: string;
	readonly clinicName: string;
	readonly messageText: string;
	readonly whatsappUrl: string;
	readonly smsText: string;
	readonly dueDateRu: string;
	readonly amountFormatted: string;
	readonly remainingDebtFormatted: string;
}

/**
 * Формирует автоматическое вежливое напоминание пациенту о приближении или наличии очередного платежа.
 */
export function generateInstallmentReminder(params: {
	patientName: string;
	clinicName: string;
	clinicPhone?: string | undefined;
	plan: InstallmentPlan;
	targetItem?: InternalInstallmentScheduleItem | null | undefined;
	sbpQrUrl?: string | undefined;
}): InstallmentReminderOutput {
	const item = params.targetItem || params.plan.nextPaymentDueItem || params.plan.schedule.find((s) => s.paidKopecks < s.amountKopecks);
	const targetAmountKop = item ? toExactKopecks(item.amountKopecks - item.paidKopecks) : params.plan.remainingDebtKopecks;
	const amountFormatted = formatKopecksRu(targetAmountKop);
	const remainingDebtFormatted = formatKopecksRu(params.plan.remainingDebtKopecks);

	const dueDate = item ? new Date(item.dueDateIso) : new Date();
	const dueDateRu = dueDate.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });

	const isOverdue = item ? item.status === "overdue" : params.plan.status === "overdue";
	const headerTone = isOverdue
		? `⚠️ Напоминаем о необходимости внесения очередного платежа по договору рассрочки №${params.plan.contractNumber}`
		: `Напоминаем о приближении даты очередного платежа по внутренней рассрочке`;

	const sbpLink = params.sbpQrUrl ? `\n📲 Оплата через СБП без комиссии: ${params.sbpQrUrl}` : "";

	const messageText =
		`Здравствуйте, ${params.patientName}!\n\n` +
		`${headerTone} в клинике ${params.clinicName}.\n` +
		`План лечения: ${params.plan.treatmentTitle}\n` +
		`Сумма к оплате: ${amountFormatted}\n` +
		`Срок оплаты: до ${dueDateRu}\n` +
		`Остаток задолженности по договору: ${remainingDebtFormatted}` +
		`${sbpLink}\n\n` +
		`Если вы уже внесли оплату, спасибо! При любых вопросах мы на связи.`;

	const cleanPhone = (params.plan.patientPhone || "").replace(/\D/g, "");
	const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`;

	const clinicPhone = params.clinicPhone?.trim() || "";
	const smsPhoneSuffix = clinicPhone ? `. Тел: ${clinicPhone}` : "";
	const smsText = `Клиника ${params.clinicName}: очередной платеж по рассрочке ${amountFormatted} до ${dueDateRu}. Остаток: ${remainingDebtFormatted}${smsPhoneSuffix}`;

	return {
		patientName: params.patientName,
		clinicName: params.clinicName,
		messageText,
		whatsappUrl,
		smsText,
		dueDateRu,
		amountFormatted,
		remainingDebtFormatted,
	};
}

export type TreatmentPresetType = "aligners" | "all_on_4" | "braces" | "total_rehab";

export interface TreatmentPresetConfig {
	readonly title: string;
	readonly totalRubles: number;
	readonly downPaymentPercent: number;
	readonly months: number;
	readonly notes: string;
}

export const TREATMENT_INSTALLMENT_PRESETS: Record<TreatmentPresetType, TreatmentPresetConfig> = {
	aligners: {
		title: "Ортодонтическое лечение: Элайнеры (2 челюсти)",
		totalRubles: 360000,
		downPaymentPercent: 30, // 108 000 ₽ взнос
		months: 10, // 10 месяцев по 25 200 ₽
		notes: "Полный курс прозрачных капп, виртуальный 3D-план лечения, контрольные приёмы и ретенционные аппараты.",
	},
	all_on_4: {
		title: "Имплантация и несъемное протезирование All-on-4 (титановые имплантаты)",
		totalRubles: 450000,
		downPaymentPercent: 40, // 180 000 ₽ взнос
		months: 6, // 6 месяцев по 45 000 ₽
		notes: "Хирургический этап: 4 имплантата + мульти-юнит абатменты + несъемный адаптационный протез с винтовой фиксацией.",
	},
	braces: {
		title: "Ортодонтия: самолигирующая брекет-система (обе челюсти)",
		totalRubles: 240000,
		downPaymentPercent: 30, // 72 000 ₽ взнос
		months: 12, // 12 месяцев по 14 000 ₽
		notes: "Фиксация брекетов, замена дуг, плановые активации раз в 4-6 недель, снятие и установка ретейнеров.",
	},
	total_rehab: {
		title: "Тотальная реабилитация: цельноциркониевые коронки (до 14 ед.)",
		totalRubles: 600000,
		downPaymentPercent: 50, // 300 000 ₽ взнос
		months: 6, // 6 месяцев по 50 000 ₽
		notes: "Препарирование, временные коронки PMMA, индивидуальные циркониевые реставрации CAD/CAM, постоянная фиксация.",
	},
};

/**
 * Честная детерминированная нумерация договоров рассрочки без случайных чисел (Мандаты 8b, 8e).
 * Формат: РАС-YYYY/NNN-SS, где NNN - код пациента/клиники, SS - порядковый номер договора.
 */
export function generateInstallmentContractNumber(
	patientId: string,
	startDateIso: string = new Date().toISOString(),
	sequence: number = 1,
): string {
	const year = new Date(startDateIso).getFullYear();
	const digits = patientId.replace(/\D/g, "");
	let patientHash = 0;
	for (let i = 0; i < patientId.length; i++) {
		patientHash = ((patientHash << 5) - patientHash + patientId.charCodeAt(i)) | 0;
	}
	const patientCode = digits
		? String(parseInt(digits.slice(-4), 10)).padStart(3, "0")
		: String((Math.abs(patientHash) % 900) + 100);
	const seqStr = String(sequence).padStart(2, "0");
	return `РАС-${year}/${patientCode}-${seqStr}`;
}

/**
 * Создает готовый типовой договор внутренней рассрочки для клиники.
 */
export function createDefaultInternalInstallmentsPreset(
	patientId: string,
	patientName: string,
	presetType: TreatmentPresetType = "aligners",
	startDateIso: string = new Date().toISOString(),
	patientPhone: string = "",
): InstallmentPlan {
	const cfg = TREATMENT_INSTALLMENT_PRESETS[presetType];
	const totalKop = rublesToKopecks(cfg.totalRubles);
	const downPaymentKop = toExactKopecks(calculatePercentDiscountKopecks(totalKop, cfg.downPaymentPercent));

	const schedule = generateInstallmentSchedule({
		totalAmountKopecks: totalKop,
		downPaymentKopecks: downPaymentKop,
		monthsCount: cfg.months,
		startDateIso,
		dueDayOfMonth: 15,
	});

	const evalResult = evaluateInstallmentStatus(schedule, startDateIso);

	const secondInstallment = schedule[1];
	const monthlyPaymentKop = secondInstallment ? secondInstallment.amountKopecks : toExactKopecks(0);
	const contractNumber = generateInstallmentContractNumber(patientId, startDateIso, 1);

	return {
		id: `inst-plan-${presetType}-${patientId}-${Date.now()}`,
		contractNumber,
		patientId,
		patientName,
		patientPhone,
		doctorName: "Врач-куратор клиники",
		treatmentTitle: cfg.title,
		totalAmountKopecks: totalKop,
		downPaymentKopecks: downPaymentKop,
		monthsCount: cfg.months,
		monthlyPaymentKopecks: monthlyPaymentKop,
		startDateIso,
		schedule: evalResult.updatedSchedule,
		paidAmountKopecks: evalResult.paidAmountKopecks,
		remainingDebtKopecks: evalResult.remainingDebtKopecks,
		overdueDebtKopecks: evalResult.overdueDebtKopecks,
		status: evalResult.status,
		nextPaymentDueItem: evalResult.nextPaymentDueItem,
		daysUntilNextPayment: evalResult.daysUntilNextPayment,
		createdAtIso: startDateIso,
		notes: cfg.notes,
	};
}
