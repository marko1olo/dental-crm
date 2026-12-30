import { kopecksToRubles } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	buildPatientLedgers,
	MoneyPrecisionError,
	type PaymentRow,
	patientAccountBalanceKopecks,
	QuantityContractError,
	rublesFromKopecks,
	type StandaloneInvoiceChargeRow,
	type TreatmentChargeRow,
} from "../../money/patientDebt.js";
import { db, type TenantDb } from "../client.js";
import * as schema from "../schema.js";

const logger = createApiLogger("patientBalanceAndDebtsQuery");

/**
 * САЛЬДО КАРТОЧКИ ПАЦИЕНТА — ИЗ ЕДИНОГО ДОМА ФОРМУЛЫ ДОЛГА.
 *
 * ЧТО БЫЛО ПЛОХО ДЛЯ КЛИНИКИ. В `rowToPatient` стояло `balanceRub: 0` — не
 * формула, а константа. То есть API картотеки утверждал, что клинике не должен
 * никто и клиника не должна никому. Замер боевым маршрутом `GET /api/patients`
 * на клинике `d0000000-…-d001` (2026-07-29): 14 пациентов, `balanceRub = 0` у
 * ВСЕХ, тогда как прямой SQL по той же клинике даёт четыре ненулевых сальдо —
 * `…0103` и `…0104` должны по 26 500,00 ₽, `…0100` и `…0101` переплатили по
 * 800,00 ₽. Администратор, открывший карточку перед звонком, видел ноль у
 * должника на 26 500 ₽.
 *
 * ВТОРОЙ ФОРМУЛЫ ЗДЕСЬ НЕ ЗАВЕДЕНО. Считает `money/patientDebt.ts` —
 * единственный дом этого вопроса; разбор всех девяти прежних расчётов и порядок
 * переезда — `.agents/lead/recon-debt-formula-sprawl.md`. В этом файле осталась
 * только пересадка строк базы в строки модуля и один SELECT на денежную таблицу.
 *
 * ЗНАК. Поле `Patient.balanceRub` объявлено контрактом как «оплачено минус
 * запланировано, отрицательное — долг» (`packages/shared/src/index.ts`), и тот
 * же знак печатает второй живой производитель этого поля —
 * `db/domainStateHydration.ts`. Поэтому берётся `patientAccountBalanceKopecks`,
 * а не канонический `patientOwesClinicKopecks`: иначе один и тот же пациент был
 * бы должником в картотеке и переплатившим в сводке.
 *
 * ЧТО ОЗНАЧАЕТ ОТВЕТ. Для КАЖДОГО запрошенного пациента в ответе есть запись:
 *   • число — сальдо посчитано;
 *   • `null` — посчитать не удалось, и это НЕ ноль (см. ниже);
 *   • число 0 бывает двух видов, и оба — измеренный ноль: у пациента нет ни
 *     одной денежной строки, либо все его позиции отменены и оплат нет.
 *
 * ПОЧЕМУ ОТКАЗ ИЗОЛИРУЕТСЯ ПО ПАЦИЕНТУ, А НЕ РОНЯЕТ СПИСОК. Модуль отвергает
 * суммы, потерявшие точность, и количество, нарушающее общий контракт
 * (`quantity: z.number().int().positive()`; колонка `numeric(10,2)` дробное
 * значение пропустит). Одна такая строка у одного пациента не должна лишать
 * клинику всей картотеки — это первый экран смены. Поэтому сальдо собирается по
 * пациенту отдельно, отказ пишется в журнал с именем пациента и причиной, а
 * остальные сальдо остаются точными.
 *
 * ЧЕСТНО О ГРАНИЦЕ, КОТОРУЮ ЗДЕСЬ НЕ ПЕРЕЙТИ. `balanceRub` объявлено
 * `moneyRubSchema.default(0)` — в этом поле нельзя выразить «не рассчитано», а
 * контракт правит другой агент. Значит для такого пациента карточка покажет 0,
 * то есть неизвестное напечатается нулём — ровно то, что запрещает
 * `tests/unknownIsNotZero.test.ts`. Единственное, что здесь можно сделать, — не
 * молчать: причина уходит в журнал целиком. Настоящее лечение — признак «сальдо
 * известно» рядом с суммой, и это долг, названный вслух, а не умолчание.
 *
 * СБОЙ БАЗЫ, В ОТЛИЧИЕ ОТ ГРЯЗНЫХ ДАННЫХ, НАРУЖУ ЛЕТИТ. Он означает, что
 * прочитать деньги нельзя вообще; молча отдать нули значило бы то же, против
 * чего написан весь остальной файл.
 */
export async function patientAccountBalancesRub(
	organizationId: string,
	patientIds: readonly string[],
	tx?: TenantDb,
): Promise<Map<string, number | null>> {
	const balances = new Map<string, number | null>();
	if (patientIds.length === 0) return balances;
	const client = tx ?? db;

	/*
	 * Оптимизация выборки сальдо: запрашиваем начисления и платежи
	 * ИСКЛЮЧИТЕЛЬНО для запрашиваемого набора patientIds через inArray.
	 * Условие по organizationId строго сохраняется для multi-tenant изоляции.
	 */
	const firstPatientId = patientIds[0];
	const patientIdFilter =
		patientIds.length === 1 && firstPatientId !== undefined
			? eq(schema.treatmentItems.patientId, firstPatientId)
			: inArray(schema.treatmentItems.patientId, [...patientIds]);
	const chargeScope = and(
		eq(schema.treatmentItems.organizationId, organizationId),
		patientIdFilter,
	);

	const paymentPatientFilter =
		patientIds.length === 1 && firstPatientId !== undefined
			? eq(schema.payments.patientId, firstPatientId)
			: inArray(schema.payments.patientId, [...patientIds]);
	const paymentScope = and(
		eq(schema.payments.organizationId, organizationId),
		paymentPatientFilter,
	);

	const invoicePatientFilter =
		patientIds.length === 1 && firstPatientId !== undefined
			? eq(schema.patientInvoices.patientId, firstPatientId)
			: inArray(schema.patientInvoices.patientId, [...patientIds]);
	const invoiceScope = and(
		eq(schema.patientInvoices.organizationId, organizationId),
		eq(schema.patientInvoices.isTrainingSandbox, false),
		invoicePatientFilter,
	);

	const rawChargeRows = await client
		.select({
			organizationId: schema.treatmentItems.organizationId,
			patientId: schema.treatmentItems.patientId,
			visitId: schema.treatmentItems.visitId,
			invoiceId: schema.treatmentItems.invoiceId,
			status: schema.treatmentItems.status,
			unitPriceKopecks: schema.treatmentItems.unitPriceKopecks,
			quantity: schema.treatmentItems.quantity,
			discountKopecks: schema.treatmentItems.discountKopecks,
		})
		.from(schema.treatmentItems)
		.where(chargeScope);
	const rawPaymentRows = await client
		.select({
			organizationId: schema.payments.organizationId,
			patientId: schema.payments.patientId,
			status: schema.payments.status,
			method: schema.payments.method,
			amountKopecks: schema.payments.amountKopecks,
			fiscalReceipt: schema.payments.fiscalReceipt,
		})
		.from(schema.payments)
		.where(paymentScope);
	const rawInvoiceRows = await client
		.select({
			id: schema.patientInvoices.id,
			organizationId: schema.patientInvoices.organizationId,
			patientId: schema.patientInvoices.patientId,
			visitId: schema.patientInvoices.visitId,
			status: schema.patientInvoices.status,
			totalPriceKopecks: schema.patientInvoices.totalPriceKopecks,
		})
		.from(schema.patientInvoices)
		.where(invoiceScope);

	const paymentRows: PaymentRow[] = rawPaymentRows.map((row) => ({
		organizationId: row.organizationId,
		patientId: row.patientId,
		status: row.status,
		method: row.method,
		amountKopecks: row.amountKopecks ?? 0n,
		fiscalReceipt: row.fiscalReceipt ?? null,
	}));

	const invoiceRows: StandaloneInvoiceChargeRow[] = rawInvoiceRows.map((row) => ({
		id: row.id,
		organizationId: row.organizationId,
		patientId: row.patientId,
		visitId: row.visitId ?? null,
		status: row.status,
		totalPriceKopecks: row.totalPriceKopecks ?? 0n,
	}));

	/* Группировка по пациенту — один проход на таблицу. Фильтрация массива в
	   цикле по пациентам дала бы O(пациенты × строки): на клинике с тысячами
	   карт и десятками тысяч позиций это заметно на каждом открытии картотеки.
	   Сырые treatment_items преобразуются внутри по-пациентного try/catch ниже,
	   чтобы одна битая строка (overflow unitPriceKopecks/discountKopecks)
	   изолировалась в null только для этого пациента, не роняя всю картотеку. */
	const rawChargesByPatient = new Map<string, (typeof rawChargeRows)[number][]>();
	for (const row of rawChargeRows) {
		const bucket = rawChargesByPatient.get(row.patientId);
		if (bucket) bucket.push(row);
		else rawChargesByPatient.set(row.patientId, [row]);
	}
	const paymentsByPatient = new Map<string, PaymentRow[]>();
	for (const row of paymentRows) {
		const bucket = paymentsByPatient.get(row.patientId);
		if (bucket) bucket.push(row);
		else paymentsByPatient.set(row.patientId, [row]);
	}
	const invoicesByPatient = new Map<string, StandaloneInvoiceChargeRow[]>();
	for (const row of invoiceRows) {
		const bucket = invoicesByPatient.get(row.patientId);
		if (bucket) bucket.push(row);
		else invoicesByPatient.set(row.patientId, [row]);
	}

	for (const patientId of patientIds) {
		const rawPatientCharges = rawChargesByPatient.get(patientId) ?? [];
		const patientPayments = paymentsByPatient.get(patientId) ?? [];
		const patientInvoices = invoicesByPatient.get(patientId) ?? [];
		try {
			const charges: TreatmentChargeRow[] = rawPatientCharges.map((row) => ({
				organizationId: row.organizationId,
				patientId: row.patientId,
				visitId: row.visitId ?? null,
				invoiceId: row.invoiceId ?? null,
				status: row.status,
				quantity: row.quantity,
				unitPriceRub: kopecksToRubles(toSafeKopecksNumber(row.unitPriceKopecks)),
				discountRub: kopecksToRubles(toSafeKopecksNumber(row.discountKopecks)),
			}));
			const ledger = buildPatientLedgers(charges, patientPayments, {
				organizationId,
				standaloneInvoices: patientInvoices,
			}).get(patientId);
			/* Сальдо нет в ответе модуля, когда ни одна строка не пошла в зачёт:
			   нет денежных строк вовсе либо все позиции отменены и оплат нет. Это
			   ИЗМЕРЕННЫЙ ноль, и он обязан отличаться от «не рассчитано» ниже. */
			balances.set(
				patientId,
				ledger ? rublesFromKopecks(patientAccountBalanceKopecks(ledger)) : 0,
			);
		} catch (error) {
			if (
				error instanceof MoneyPrecisionError ||
				error instanceof QuantityContractError ||
				error instanceof RangeError
			) {
				logger.error(
					{
						err: safeLogError(error),
						patientId,
						organizationId,
					},
					"Сальдо пациента не рассчитано: ошибка точности денег или количества",
				);
				balances.set(patientId, null);
				continue;
			}
			throw error;
		}
	}
	return balances;
}
