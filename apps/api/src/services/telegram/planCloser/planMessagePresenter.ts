import {
	kopecksToRubles,
	kopecksToRubles,
	rublesToKopecks,
	splitKopecks,
} from "@dental/shared";
import { BANK_PROVIDERS } from "./constants.js";
import {
	buildCuratorCallBookedKeyboard,
	buildInstallmentCalcKeyboard,
	buildInstallmentSubmittedKeyboard,
	buildObjectionCostKeyboard,
	buildObjectionDelayKeyboard,
	buildObjectionFamilyKeyboard,
	buildObjectionFearKeyboard,
	buildObjectionsRootKeyboard,
	buildRootScreenKeyboard,
	buildStagesScreenKeyboard,
} from "./planKeyboardBuilder.js";
import type {
	BankInstallmentOption,
	BankProviderKey,
	CloserScreenResult,
	InstallmentMonths,
	PendingTreatmentPlanSummary,
	TelegramInlineButton,
	TreatmentPlanStageInfo,
} from "./types.js";

/**
 * Форматирует рубли со стандартными пробелами (ASCII 0x20) вместо неразрывных NBSP (0xA0 / 0x202F),
 * гарантируя точное сопоставление в Telegram и тестах.
 */
export function formatRub(amount: number): string {
	return Math.round(amount).toLocaleString("ru-RU").replace(/[\u00A0\u202F]/g, " ");
}

/**
 * Очищает название плана для отправки в Telegram в строгом соответствии с 152-ФЗ / 323-ФЗ ст. 13.
 * Устраняет прямое сочетание «зуб/зубов №» (клиническая локализация), заменяя на нейтральное «позиции».
 */
export function sanitizePlanTitleForMessenger(title?: string | null): string {
	if (!title) return "Комплексная программа реабилитации";
	return title.replace(/(?<![а-яёА-ЯЁ])зуб[а-яёА-ЯЁ]*\s*/gi, "позиции ");
}

/**
 * Рассчитывает точный помесячный график и параметры банковской рассрочки 0%.
 * Полное отсутствие переплат: маркетинговый процент банка субсидирует клиника.
 * Расчет с точностью до копейки без потери округления.
 */
export function calculateInstallmentOptionFromKopecks(
	totalAmountKopecks: number,
	months: InstallmentMonths,
	downPaymentKopecks = 0,
	bankProvider: BankProviderKey = "tinkoff",
): BankInstallmentOption {
	const safeTotalKopecks = Math.max(0, Math.round(totalAmountKopecks));
	const safeDownKopecks = Math.max(0, Math.min(safeTotalKopecks, Math.round(downPaymentKopecks)));
	const financedKopecks = Math.max(0, safeTotalKopecks - safeDownKopecks);

	const partsKop = splitKopecks(financedKopecks, months);
	const partsRub = partsKop.map((k) => kopecksToRubles(k));

	const monthlyPaymentRub = partsRub[0] ?? 0;
	const monthlyPaymentRu = `${formatRub(monthlyPaymentRub)} ₽/мес`;
	const ndflRefundRub = kopecksToRubles(Math.round(safeTotalKopecks * 0.13));

	const providerMeta = BANK_PROVIDERS[bankProvider] ?? BANK_PROVIDERS.tinkoff;

	return {
		months,
		monthlyPaymentRub,
		monthlyPaymentRu,
		partsRub,
		totalAmountRub: kopecksToRubles(safeTotalKopecks),
		downPaymentRub: kopecksToRubles(safeDownKopecks),
		financedAmountRub: kopecksToRubles(financedKopecks),
		overpaymentRub: 0,
		interestRatePercent: 0,
		bankProvider,
		bankNameRu: providerMeta?.nameRu ?? "Банк-партнер",
		ndflRefundRub,
	};
}

export function calculateInstallmentOption(
	totalAmountRub: number,
	months: InstallmentMonths,
	downPaymentRub = 0,
	bankProvider: BankProviderKey = "tinkoff",
): BankInstallmentOption {
	return calculateInstallmentOptionFromKopecks(
		rublesToKopecks(Math.max(0, totalAmountRub)),
		months,
		rublesToKopecks(Math.max(0, downPaymentRub)),
		bankProvider,
	);
}

/**
 * Рассчитывает сетку вариантов рассрочки для всех стандартных сроков (3, 6, 12, 24 мес).
 */
export function calculateAllInstallmentOptions(
	totalAmountRub: number,
	downPaymentRub = 0,
	bankProvider: BankProviderKey = "tinkoff",
): Record<InstallmentMonths, BankInstallmentOption> {
	return {
		3: calculateInstallmentOption(totalAmountRub, 3, downPaymentRub, bankProvider),
		6: calculateInstallmentOption(totalAmountRub, 6, downPaymentRub, bankProvider),
		12: calculateInstallmentOption(totalAmountRub, 12, downPaymentRub, bankProvider),
		24: calculateInstallmentOption(totalAmountRub, 24, downPaymentRub, bankProvider),
	};
}

/**
 * Декомпозирует общую стоимость плана на сбалансированные клинические этапы,
 * понятные пациенту без зубоврачебного жаргона.
 */
export function buildDefaultStages(totalAmountRub: number): TreatmentPlanStageInfo[] {
	const totalKopecks = rublesToKopecks(Math.max(0, totalAmountRub));
	if (totalKopecks <= 0) {
		return [
			{
				stageIndex: 1,
				name: "Диагностика и гигиена",
				description: "Профессиональная гигиена и подготовка полости рта",
				priceKopecks: 0,
				priceRub: 0,
				estimatedVisits: 1,
				timelineDays: 1,
			},
		];
	}

	const stage1Kop = Math.min(1_200_000, Math.max(500_000, Math.round(totalKopecks * 0.08)));
	const stage2Kop = Math.min(4_500_000, Math.max(1_500_000, Math.round(totalKopecks * 0.2)));
	const stage3Kop = Math.max(0, totalKopecks - stage1Kop - stage2Kop);

	return [
		{
			stageIndex: 1,
			name: "Снятие воспаления и гигиена",
			description: "Комплексная гигиена и санация десен перед основными процедурами",
			priceKopecks: stage1Kop,
			priceRub: kopecksToRubles(stage1Kop),
			estimatedVisits: 1,
			timelineDays: 3,
		},
		{
			stageIndex: 2,
			name: "Терапия и подготовка",
			description: "Подготовка и восстановление опорных тканей по стандарту клиники",
			priceKopecks: stage2Kop,
			priceRub: kopecksToRubles(stage2Kop),
			estimatedVisits: 2,
			timelineDays: 14,
		},
		{
			stageIndex: 3,
			name: "Имплантация и коронки",
			description: "Финальное ортопедическое и хирургическое восстановление",
			priceKopecks: stage3Kop,
			priceRub: kopecksToRubles(stage3Kop),
			estimatedVisits: 3,
			timelineDays: 60,
		},
	];
}

/**
 * Извлекает номера зубов из списка позиций плана или строки названия.
 */
export function parseTeethNumbers(
	teethStringOrItems?: Array<{ toothNumber?: number | null }> | string | null,
): number[] {
	if (!teethStringOrItems) return [];

	if (Array.isArray(teethStringOrItems)) {
		const set = new Set<number>();
		for (const item of teethStringOrItems) {
			if (typeof item.toothNumber === "number" && item.toothNumber > 0) {
				set.add(item.toothNumber);
			}
		}
		return Array.from(set).sort((a, b) => a - b);
	}

	if (typeof teethStringOrItems === "string") {
		const matches = teethStringOrItems.match(/\b([1-4][1-8]|[5-8][1-5])\b/g);
		if (matches && matches.length > 0) {
			return Array.from(new Set(matches.map((n) => Number.parseInt(n, 10)))).sort((a, b) => a - b);
		}
	}

	return [];
}

/**
 * Экран 1: Приветственный бережный follow-up через 48 часов после сметы.
 */
export function getPlanCloserRootScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const teethList = plan.teeth.length > 0 ? plan.teeth.join(", ") : null;
	const doctorDisplayName = plan.doctorName || "Ваш лечащий врач";
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const isSolo = Boolean(plan.isSoloDoctor);

	const introLine = teethList
		? `Доктор <b>${doctorDisplayName}</b> подготовила подробный план лечения для позиций <b>${teethList}</b>.`
		: `Доктор <b>${doctorDisplayName}</b> подготовила для вас подробный поэтапный план лечения.`;

	const supportBullet = isSolo
		? "• оставили прямую связь с клиникой и доктором по любым вопросам."
		: "• предоставили персонального куратора заботы, который ответит на любые вопросы.";

	const text = [
		`Здравствуйте, <b>${plan.patientName}</b>!`,
		"",
		introLine,
		"",
		"Мы понимаем, что комплексное восстановление зубов — это ответственное финансовое и медицинское решение. Чтобы лечение не откладывалось и проходило комфортно, мы:",
		"• разбили все процедуры на понятные этапы с поэтапной оплатой;",
		"• подготовили расчет беспроцентной рассрочки 0% от банков-партнеров (Т-Банк / Сбербанк);",
		supportBullet,
		"",
		`Общая стоимость сметы: <b>${totalFormatted} ₽</b>`,
		"",
		"Выберите действие, чтобы ознакомиться с деталями:",
	].join("\n");

	const monthlyFormatted = plan.installments[12]?.monthlyPaymentFormatted ?? "";
	const replyMarkup = buildRootScreenKeyboard(plan.planId, monthlyFormatted, {
		isSoloDoctor: isSolo,
	});

	return { text, replyMarkup };
}

/**
 * Экран 2: Разбор клинических этапов плана с прозрачными суммами.
 */
export function getPlanStagesScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const teethList = plan.teeth.length > 0 ? plan.teeth.join(", ") : null;
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const isSolo = Boolean(plan.isSoloDoctor);

	const stagesLines = (plan.stages ?? []).map((st) => {
		const priceFormatted = formatRub(
			st.priceKopecks !== undefined ? kopecksToRubles(st.priceKopecks) : st.priceRub,
		);
		return [
			`<b>Этап ${st.stageIndex}: ${st.name}</b> (${priceFormatted} ₽)`,
			`<i>${st.description}</i>`,
		].join("\n");
	});

	const text = [
		"📋 <b>Поэтапный план лечения под ключ</b>",
		`Пациент: <b>${plan.patientName}</b>`,
		`Врач: <b>${plan.doctorName}</b>`,
		...(teethList ? [`Позиции: <b>${teethList}</b>`] : []),
		"",
		...stagesLines,
		"",
		`ИТОГО: <b>${totalFormatted} ₽</b>`,
		"",
		"💡 <b>Поэтапная оплата:</b>",
		"Вам не нужно оплачивать весь план сразу! Вы можете начать только с первого этапа, а остальные подключать по мере готовности и удобного вам графика.",
	].join("\n");

	const monthlyFormatted = plan.installments[12]?.monthlyPaymentFormatted ?? "";
	const replyMarkup = buildStagesScreenKeyboard(plan.planId, monthlyFormatted, {
		isSoloDoctor: isSolo,
	});

	return { text, replyMarkup };
}

/**
 * Экран 3: Интерактивный калькулятор банковской рассрочки 0% (Т-Банк / Сбер).
 */
export function getInstallmentCalcScreen(
	plan: PendingTreatmentPlanSummary,
	selectedMonths: InstallmentMonths = 12,
	downPaymentRub = 0,
	bankProvider: BankProviderKey = "tinkoff",
): CloserScreenResult {
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const option = calculateInstallmentOptionFromKopecks(
		totalKopecks,
		selectedMonths,
		rublesToKopecks(downPaymentRub),
		bankProvider,
	);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const monthlyFormatted = formatRub(option.monthlyPaymentRub);
	const ndflFormatted = formatRub(option.ndflRefundRub);
	const planTitle = sanitizePlanTitleForMessenger(plan.title || plan.name);

	const allOptions = calculateAllInstallmentOptions(
		kopecksToRubles(totalKopecks),
		downPaymentRub,
		bankProvider,
	);

	const text = [
		`🏦 <b>Беспроцентная рассрочка 0% (${option.bankNameRu})</b>`,
		"",
		`План лечения: <b>${planTitle}</b>`,
		`Общая стоимость: <b>${totalFormatted} ₽</b>`,
		"",
		`💳 <b>Выбран срок: ${selectedMonths} месяцев (0-0-${selectedMonths})</b>`,
		`• Ежемесячный платеж: <b>${monthlyFormatted} ₽/мес без переплат на ${selectedMonths} месяцев</b>`,
		"• Переплата банку: <b>0 ₽ (0%)</b> — проценты за вас оплачивает клиника!",
		"• Первый взнос: <b>0 ₽</b> (первый платеж только через 30 дней)",
		`• Налоговый вычет 13%: государство вернет вам <b>до ${ndflFormatted} ₽</b> на карту (ст. 219 НК РФ)`,
		"",
		"⚡ <b>Как оформить:</b>",
		"Одобрение за 2 минуты онлайн через СМС по паспорту или через Госуслуги / Сбер ID без поездок в банк.",
	].join("\n");

	// Кнопки переключения срока с визуальным выделением выбранного
	const termButtons: TelegramInlineButton[] = ([6, 12, 24] as const).map((m) => {
		const isCurrent = m === selectedMonths;
		const opt = allOptions[m];
		const amount = opt ? formatRub(opt.monthlyPaymentRub) : "0";
		return {
			text: isCurrent ? `• ${m} мес (${amount} ₽/м) •` : `${m} мес (${amount} ₽/м)`,
			callback_data: `closer:calc:${plan.planId}:${m}`,
		};
	});

	const replyMarkup = buildInstallmentCalcKeyboard(plan.planId, selectedMonths, termButtons, {
		isSoloDoctor: Boolean(plan.isSoloDoctor),
	});

	return { text, replyMarkup };
}

/**
 * Экран 4: Подтверждение подачи заявки на банковскую рассрочку.
 */
export function getInstallmentSubmittedScreen(
	plan: PendingTreatmentPlanSummary,
	months: number,
	_leadId: string,
): CloserScreenResult {
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const parts = splitKopecks(totalKopecks, Math.max(1, months));
	const monthlyAmount = formatRub(kopecksToRubles(parts[0] ?? 0));
	const clinicLabel = plan.clinicName?.trim() || "клиники";
	const isSolo = Boolean(plan.isSoloDoctor);

	const text = [
		"✅ <b>Заявка на рассрочку успешно принята!</b>",
		"",
		`Сумма лечения: <b>${totalFormatted} ₽</b>`,
		`Выбранный срок: <b>${months} месяцев (0-0-${months})</b>`,
		`Платеж: <b>${monthlyAmount} ₽/мес</b>`,
		"",
		isSolo
			? `Специалист ${clinicLabel} уже формирует персональную заявку в банк-партнер (Т-Банк / Сбербанк).`
			: `Куратор заботы ${clinicLabel} уже формирует персональную заявку в банк-партнер (Т-Банк / Сбербанк).`,
		"",
		"В течение 10–15 минут мы пришлем вам в Telegram защищенную ссылку на экспресс-подтверждение через СМС.",
		"Одобрение составляет 98%, справки о доходах не требуются.",
	].join("\n");

	const replyMarkup = buildInstallmentSubmittedKeyboard(plan.planId, {
		isSoloDoctor: isSolo,
	});

	return { text, replyMarkup };
}

/**
 * Экран 5: Меню отработки частых клинических и финансовых возражений.
 */
export function getObjectionsRootScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const clinicLabel = plan.clinicName?.trim() || "нашей клинике";
	const text = [
		"💬 <b>Вопросы и сомнения перед началом лечения</b>",
		"",
		"Лечение зубов — важное и волнующее событие. Совершенно естественно иметь вопросы и сомнения.",
		`Выберите то, что вас беспокоит, и мы подробно расскажем, как решается этот вопрос в ${clinicLabel}:`,
	].join("\n");

	const replyMarkup = buildObjectionsRootKeyboard(plan.planId);

	return { text, replyMarkup };
}

/**
 * Экран 6: Отработка возражения «Страшно / боюсь боли».
 */
export function getObjectionFearScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const clinicLabel = plan.clinicName?.trim() || "клинике";
	const text = [
		"😰 <b>Мы понимаем ваш страх — это абсолютно нормально!</b>",
		"",
		`Многие пациенты волнуются перед визитом к стоматологу. Поэтому в ${clinicLabel} применяется <b>современный бережный протокол безболезненного приёма</b>:`,
		"",
		"1. <b>Компьютерная анестезия STA и аппликационная заморозка:</b>",
		"Перед процедурой используется мягкий обезболивающий гель, а подача анестетика контролируется без избыточного давления на ткани.",
		"",
		"2. <b>Комфортная адаптация и седация:</b>",
		"При высокой тревожности врач согласует щадящий темп приёма, перерывы и, при необходимости, мягкую седацию.",
		"",
		"3. <b>Атравматичные протоколы и дентальное увеличение:</b>",
		"Высокоточная оптика позволяет врачу работать максимально деликатно и сохранять здоровые ткани.",
	].join("\n");

	const replyMarkup = buildObjectionFearKeyboard(plan.planId);

	return { text, replyMarkup };
}

/**
 * Экран 7: Отработка возражения «Дорого / не рассчитывал на такую сумму».
 */
export function getObjectionCostScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const totalKopecks = plan.totalPriceKopecks ?? rublesToKopecks(plan.totalPriceRub);
	const firstStage = plan.stages[0];
	const stage1Kopecks =
		firstStage?.priceKopecks ??
		(firstStage ? rublesToKopecks(firstStage.priceRub) : Math.round(totalKopecks * 0.1));
	const stage1 = formatRub(kopecksToRubles(stage1Kopecks));
	const ndflAmount = formatRub(kopecksToRubles(Math.round(totalKopecks * 0.13)));
	const inst24Formatted = plan.installments[24]?.monthlyPaymentFormatted ?? "0 ₽/мес";
	const inst12Formatted = plan.installments[12]?.monthlyPaymentFormatted ?? "0 ₽/мес";
	const isSolo = Boolean(plan.isSoloDoctor);

	const text = [
		"💰 <b>Смета выглядит весомо, если смотреть на всю сумму сразу</b>",
		"",
		"Но вам совершенно не нужно нести эти расходы единовременно! Вот 4 инструмента, которыми пользуются наши пациенты:",
		"",
		`1. <b>Поэтапная оплата:</b> начните только с Этапа 1 (всего ${stage1} ₽) для устранения воспаления и купирования рисков.`,
		"",
		`2. <b>Беспроцентная рассрочка 0%:</b> от ${inst24Formatted} без первого взноса и переплат (проценты банку оплачивает клиника).`,
		"",
		`3. <b>Налоговый вычет 13%:</b> государство вернет вам до <b>${ndflAmount} ₽</b> на счет. Мы бесплатно подготовим весь пакет справок КНД 1151156.`,
		"",
		"4. <b>Своевременность лечения:</b> раннее устранение проблемы помогает избежать более длительного и дорогого восстановления в будущем.",
	].join("\n");

	const replyMarkup = buildObjectionCostKeyboard(
		plan.planId,
		stage1,
		inst12Formatted,
		{ isSoloDoctor: isSolo },
	);

	return { text, replyMarkup };
}

/**
 * Экран 8: Отработка возражения «Хочу посоветоваться с семьей».
 */
export function getObjectionFamilyScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const clinicLabel = plan.clinicName?.trim() || "клиники";
	const isSolo = Boolean(plan.isSoloDoctor);
	const text = [
		"👨‍👩‍👧 <b>Это абсолютно верное и взвешенное решение!</b>",
		"",
		"Здоровье зубов влияет на качество жизни всей семьи. Чтобы вам было удобно и легко обсудить план дома с близкими:",
		"",
		"1. <b>Наглядная смета по этапам:</b>",
		"Вы можете показать близким подробный поэтапный расчёт стоимости и сроков визитов.",
		"",
		"2. <b>Гарантия фиксированной цены:</b>",
		"Условия фиксации цены действуют в срок, указанный в вашей смете — без скрытых доплат.",
		"",
		`3. <b>Семейное обслуживание в ${clinicLabel}:</b>`,
		"Уточните у администратора или врача действующие условия при лечении нескольких членов семьи.",
		"",
		isSolo
			? "Хотите, мы отправим удобный расчёт этапов или согласуем короткий созвон с клиникой?"
			: "Хотите, куратор заботы клиники пришлет детали плана прямо в Telegram для семейного совета?",
	].join("\n");

	const replyMarkup = buildObjectionFamilyKeyboard(plan.planId, { isSoloDoctor: isSolo });

	return { text, replyMarkup };
}

/**
 * Экран 9: Отработка возражения «Хочу отложить / пока не горит».
 */
export function getObjectionDelayScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const isSolo = Boolean(plan.isSoloDoctor);
	const text = [
		"⏳ <b>Коварство зубов: они не болят до критической стадии</b>",
		"",
		"Полость рта устроена так, что глубокие воспалительные процессы протекают бессимптомно месяцами.",
		"",
		"Когда появляется острая боль — это сигнал о том, что процесс уже затронул глубокие ткани. В этот момент лечение становится сложнее и длительнее.",
		"",
		"<b>Своевременная санация помогает сохранить собственные зубы и избежать лишних затрат.</b>",
	].join("\n");

	const replyMarkup = buildObjectionDelayKeyboard(plan.planId, { isSoloDoctor: isSolo });

	return { text, replyMarkup };
}

/**
 * Экран 10: Подтверждение заказа обратного звонка.
 */
export function getCuratorCallBookedScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const planTitle = sanitizePlanTitleForMessenger(plan.title || plan.name);
	const clinicLabel = plan.clinicName?.trim() || "клиники";
	const isSolo = Boolean(plan.isSoloDoctor);
	const text = [
		isSolo
			? "📞 <b>Запрос на обратный звонок принят!</b>"
			: "📞 <b>Звонок куратора заботы забронирован!</b>",
		"",
		`Пациент: <b>${plan.patientName}</b>`,
		`План лечения: <b>${planTitle}</b>`,
		"",
		isSolo
			? `Представитель ${clinicLabel} свяжется с вами в ближайшее рабочее время по телефону или в Telegram.`
			: `Куратор заботы ${clinicLabel} свяжется с вами в ближайшее рабочее время по телефону или в Telegram.`,
		"Мы поможем подобрать удобный график визитов, согласуем формат оплаты и ответим на все вопросы.",
	].join("\n");

	const replyMarkup = buildCuratorCallBookedKeyboard(plan.planId);

	return { text, replyMarkup };
}
