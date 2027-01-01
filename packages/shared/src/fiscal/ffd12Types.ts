/**
 * Statutory 54-FZ & FFD 1.2 (ФФД 1.2) Fiscal Tag Constants & Data Types.
 * Strictly compliant with Order of FTS Russia No. ED-7-20/662@ and Federal Law No. 54-FZ.
 */

import { z } from "zod";

/**
 * FFD 1.2 Tag 1054: Operation Type (Признак расчета)
 * 1 = Income (Приход)
 * 2 = Income Return (Возврат прихода)
 * 3 = Expense (Расход)
 * 4 = Expense Return (Возврат расхода)
 */
export const FFD12_TAG_1054_OPERATION_CODES = {
	income: 1,
	income_return: 2,
	expense: 3,
	expense_return: 4,
} as const;

export const ffd12OperationTypeSchema = z.enum([
	"income",
	"income_return",
	"expense",
	"expense_return",
]);
export type Ffd12OperationType = z.infer<typeof ffd12OperationTypeSchema>;

/**
 * FFD 1.2 Tag 1214: Payment Calculation Method (Признак способа расчета)
 * 1 = Full Prepayment (Предоплата 100%)
 * 2 = Partial Prepayment (Частичная предоплата)
 * 3 = Advance (Аванс)
 * 4 = Full Payment / Settlement (Полный расчет / Окончательный расчет с зачетом аванса)
 * 5 = Partial Payment & Credit (Частичный расчет и кредит)
 * 6 = Credit Handover (Передача в кредит)
 * 7 = Credit Payment (Оплата кредита)
 */
export const FFD12_TAG_1214_METHOD_CODES = {
	full_prepayment: 1,
	prepayment: 2,
	advance: 3,
	full_payment: 4,
	partial_payment_and_credit: 5,
	credit_handover: 6,
	credit_payment: 7,
} as const;

export const ffd12PaymentMethodSchema = z.enum([
	"full_prepayment",
	"prepayment",
	"advance",
	"full_payment",
	"partial_payment_and_credit",
	"credit_handover",
	"credit_payment",
]);
export type Ffd12PaymentMethod = z.infer<typeof ffd12PaymentMethodSchema>;

/**
 * FFD 1.2 Tag 1212: Payment Subject (Признак предмета расчета)
 * 1 = Commodity (Товар)
 * 3 = Job (Работа)
 * 4 = Service (Услуга — стоматологическая/медицинская помощь)
 * 10 = Payment / Advance (Платеж / Аванс / Взнос)
 * 11 = Agency Fee (Агентское вознаграждение)
 * 13 = Composite Subject (Составной предмет расчета)
 * 14 = Other (Иной предмет расчета)
 * 30 = Excisable Goods without Marking (Подакцизный товар без маркировки — АТНМ)
 * 31 = Excisable Goods with Marking (Подакцизный товар с маркировкой — АТМ)
 * 32 = Goods without Marking (Товар, не подлежащий/без кода маркировки — ТНМ)
 * 33 = Goods with Marking (Товар с кодом маркировки Честный ЗНАК / МДЛП — ТМ)
 */
export const FFD12_TAG_1212_SUBJECT_CODES = {
	commodity: 1,
	job: 3,
	service: 4,
	payment: 10,
	agency_fee: 11,
	composite: 13,
	other: 14,
	excisable_goods_without_marking: 30,
	excisable_goods_with_marking: 31,
	goods_without_marking: 32,
	goods_with_marking: 33,
} as const;

export const ffd12PaymentSubjectSchema = z.enum([
	"commodity",
	"job",
	"service",
	"payment",
	"agency_fee",
	"composite",
	"other",
	"excisable_goods_with_marking",
	"excisable_goods_without_marking",
	"goods_with_marking",
	"goods_without_marking",
]);
export type Ffd12PaymentSubject = z.infer<typeof ffd12PaymentSubjectSchema>;

/**
 * FFD 1.2 Tag 1057: Agent Sign in Receipt (Признак агента в чеке)
 * FFD 1.2 Tag 1222: Agent Sign per Subject (Признак агента по предмету расчета)
 * 1 = Bank paying agent (Банковский платежный агент)
 * 2 = Bank paying subagent (Банковский платежный субагент)
 * 3 = Paying agent (Платежный агент)
 * 4 = Paying subagent (Платежный субагент)
 * 5 = Attorney (Поверенный)
 * 6 = Commission agent (Комиссионер)
 * 7 = Agent (Агент)
 */
export const FFD12_TAG_1057_AGENT_CODES = {
	bank_paying_agent: 1,
	bank_paying_subagent: 2,
	paying_agent: 3,
	paying_subagent: 4,
	attorney: 5,
	commission_agent: 6,
	agent: 7,
} as const;

export const FFD12_TAG_1222_AGENT_CODES = FFD12_TAG_1057_AGENT_CODES;

export const ffd12AgentSignSchema = z.enum([
	"bank_paying_agent",
	"bank_paying_subagent",
	"paying_agent",
	"paying_subagent",
	"attorney",
	"commission_agent",
	"agent",
]);
export type Ffd12AgentSign = z.infer<typeof ffd12AgentSignSchema>;

/**
 * FFD 1.2 Tag 1055: Taxation System (Применяемая система налогообложения — СНО)
 * Bitmask per FNS Order ED-7-20/662@ (bit 3 = 8 was abolished ENVD):
 * 1 = OSN (Общая — ОСН)
 * 2 = USN Income (УСН Доходы)
 * 4 = USN Income-Expense (УСН Доходы минус Расходы)
 * 16 = ESXN (Единый сельскохозяйственный налог)
 * 32 = PSN (Патентная система налогообложения — ПСН)
 */
export const FFD12_TAG_1055_TAXATION_CODES = {
	osn: 1,
	usn_income: 2,
	usn_income_expense: 4,
	esxn: 16,
	psn: 32,
} as const;

export const ffd12TaxationSystemSchema = z.enum([
	"osn",
	"usn_income",
	"usn_income_expense",
	"esxn",
	"psn",
]);
export type Ffd12TaxationSystem = z.infer<typeof ffd12TaxationSystemSchema>;

/**
 * FFD 1.2 Tag 1199: VAT Rate (Ставка НДС)
 * 1 = VAT 20%
 * 2 = VAT 10%
 * 3 = VAT 20/120 (расчетная)
 * 4 = VAT 10/110 (расчетная)
 * 5 = VAT 0%
 * 6 = Without VAT (Без НДС — освобождение по пп. 2 п. 2 ст. 149 НК РФ для медуслуг)
 * 7 = VAT 5% (УСН 2025+)
 * 8 = VAT 7% (УСН 2025+)
 * 9 = VAT 5/105 (расчетная УСН 2025+)
 * 10 = VAT 7/107 (расчетная УСН 2025+)
 */
export const FFD12_TAG_1199_VAT_CODES = {
	vat_20: 1,
	vat_10: 2,
	vat_20_120: 3,
	vat_10_110: 4,
	vat_0: 5,
	vat_none: 6,
	vat_5: 7,
	vat_7: 8,
	vat_5_105: 9,
	vat_7_107: 10,
	vat_22: 11,
	vat_22_122: 12,
} as const;

export const ffd12VatRateSchema = z.enum([
	"vat_20",
	"vat_10",
	"vat_20_120",
	"vat_10_110",
	"vat_0",
	"vat_none",
	"vat_5",
	"vat_7",
	"vat_5_105",
	"vat_7_107",
	"vat_22",
	"vat_22_122",
]);
export type Ffd12VatRate = z.infer<typeof ffd12VatRateSchema>;

/**
 * FFD 1.2 Tag 2108: Quantity Measure (Мера количества предмета расчета)
 * Statutory values per Order FNS No. ED-7-20/662@, Table 114
 * (20 = cm, 21 = dm, 22 = m — NOT time units!):
 * 0 = piece / unit (штука / единица)
 * 10 = gram (грамм)
 * 11 = kilogram (килограмм)
 * 70 = day (сутки)
 * 71 = hour (час)
 * 72 = minute (минута)
 * 255 = other (иное)
 */
export const FFD12_TAG_2108_MEASURE_CODES = {
	piece: 0,
	gram: 10,
	kilogram: 11,
	minute: 72,
	hour: 71,
	day: 70,
	other: 255,
} as const;

export const ffd12QuantityMeasureSchema = z.enum([
	"piece",
	"gram",
	"kilogram",
	"minute",
	"hour",
	"day",
	"other",
]);
export type Ffd12QuantityMeasure = z.infer<typeof ffd12QuantityMeasureSchema>;

/**
 * FFD 1.2 Tag 1173: Correction Type (Тип коррекции чека)
 * 0 = Self-initiated (Самостоятельно)
 * 1 = By instruction of tax authority (По предписанию налогового органа)
 */
export const FFD12_TAG_1173_CORRECTION_CODES = {
	self_initiated: 0,
	by_instruction: 1,
} as const;

export const ffd12CorrectionTypeSchema = z.enum([
	"self_initiated",
	"by_instruction",
]);
export type Ffd12CorrectionType = z.infer<typeof ffd12CorrectionTypeSchema>;

/**
 * Tax deduction category according to Russian Tax Code (Art. 219) & Minzdrav 804n:
 * - code_1_standard: Standard medical care (Терапия, гигиена, брекеты, элайнеры — лимит 150 000 руб.)
 * - code_2_expensive_treatment: Expensive medical care (Хирургическая имплантация, костная пластика, синус-лифтинг — без лимита)
 */
export const taxDeductionCategorySchema = z.enum([
	"code_1_standard",
	"code_2_expensive_treatment",
]);
export type TaxDeductionCategory = z.infer<typeof taxDeductionCategorySchema>;

/**
 * FFD 1.2 Tag 2000 / Tag 1162 / Tag 1163: Marking Code Structure (Код товара / Честный ЗНАК / МДЛП)
 */
export interface Ffd12MarkingCodeDescriptor {
	/** Raw GS1 DataMatrix string or ASCII sequence */
	readonly rawDataMatrix: string;
	/** Recognized GTIN (14 digits) */
	readonly gtin: string;
	/** Individual serial number (13-16 alphanumeric chars) */
	readonly serialNumber: string;
	/** Crypto verification key / check code (4 chars) */
	readonly cryptoKey?: string | undefined;
	/** Crypto signature / crypto tail (44 alphanumeric chars) */
	readonly cryptoTail?: string | undefined;
	/** Tag 2106: Check code mode / recognition status */
	readonly checkResultCode?: number | undefined;
	/** Tag 2107: Product check status (1 = checked in KM buffer, planned for sale) */
	readonly productCheckStatus?: number | undefined;
	/** Recognized pharmaceutical / medical device trade name */
	readonly medicationTradeName?: string | undefined;
}
