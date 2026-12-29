import {
	MAX_SAFE_RUB_ABS,
	escapeHtml,
	formatKopecksWholeRubRu,
	kopecksToRub,
	kopecksToRubles,
	rubToKopecks,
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
	if (!Number.isFinite(amount) || Math.abs(amount) > MAX_SAFE_RUB_ABS) {
		return "0";
	}
	return formatKopecksWholeRubRu(rubToKopecks(amount))
		.replace(/[\u00A0\u202F]/g, " ")
		.replace(/\s*₽$/, "");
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
	const partsRub = partsKop.map((k) => kopecksToRub(k));

	const monthlyPaymentRub = partsRub[0] ?? 0;
	const monthlyPaymentRu = `${formatRub(monthlyPaymentRub)} ₽/мес`;
	const ndflRefundRub = kopecksToRub(Math.round(safeTotalKopecks * 0.13));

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
		rubToKopecks(Math.max(0, totalAmountRub)),
		months,
		rubToKopecks(Math.max(0, downPaymentRub)),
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
	const totalKopecks = rubToKopecks(Math.max(0, totalAmountRub));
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
	const teethList = plan.teeth.length > 0 ? escapeHtml(plan.teeth.join(", ")) : null;
	const doctorDisplayName = escapeHtml(plan.doctorName.trim());
	const totalKopecks = plan.totalPriceKopecks ?? rubToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const isSolo = Boolean(plan.isSoloDoctor);

	const introLine = doctorDisplayName
		? teethList
			? `У вас готов подробный план лечения от доктора <b>${doctorDisplayName}</b> (позиции <b>${teethList}</b>).`
			: `У вас готов поэтапный план лечения от доктора <b>${doctorDisplayName}</b>.`
		: teethList
			? `У вас готов подробный план лечения (позиции <b>${teethList}</b>).`
			: "У вас готов поэтапный план лечения.";

	const supportBullet = isSolo
		? "• оставили прямую связь с клиникой и врачом по любым вопросам."
		: "• оставили связь с куратором, который поможет с графиком и ответит на вопросы.";

	const greetingLine = plan.patientName.trim()
		? `Здравствуйте, <b>${escapeHtml(plan.patientName.trim())}</b>!`
		: "Здравствуйте!";

	const text = [
		greetingLine,
		"",
		introLine,
		"",
		"Комплексное лечение — большое решение и по времени, и по бюджету. Чтобы вам было спокойнее:",
		"• разбили процедуры на понятные шаги — оплачивать можно поэтапно;",
		"• посчитали рассрочку 0% от Т-Банка и Сбербанка;",
		supportBullet,
		"",
		`Общая стоимость сметы: <b>${totalFormatted} ₽</b>`,
		"",
		"Нажмите кнопку ниже, чтобы посмотреть детали:",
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
	const teethList = plan.teeth.length > 0 ? escapeHtml(plan.teeth.join(", ")) : null;
	const totalKopecks = plan.totalPriceKopecks ?? rubToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const isSolo = Boolean(plan.isSoloDoctor);

	const stagesLines = (plan.stages ?? []).map((st) => {
		const priceFormatted = formatRub(
			st.priceKopecks !== undefined ? kopecksToRubles(st.priceKopecks) : st.priceRub,
		);
		return [
			`<b>Этап ${st.stageIndex}: ${escapeHtml(st.name)}</b> (${priceFormatted} ₽)`,
			`<i>${escapeHtml(st.description)}</i>`,
		].join("\n");
	});

	const text = [
		"📋 <b>Поэтапный план лечения под ключ</b>",
		...(plan.patientName.trim() ? [`Пациент: <b>${escapeHtml(plan.patientName.trim())}</b>`] : []),
		...(plan.doctorName.trim() ? [`Врач: <b>${escapeHtml(plan.doctorName.trim())}</b>`] : []),
		...(teethList ? [`Позиции: <b>${teethList}</b>`] : []),
		"",
		...stagesLines,
		"",
		`ИТОГО: <b>${totalFormatted} ₽</b>`,
		"",
		"💡 <b>Поэтапная оплата:</b>",
		"Оплачивать весь план сразу не нужно. Можно начать с первого этапа, а остальные проходить в удобном для вас темпе.",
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
	const totalKopecks = plan.totalPriceKopecks ?? rubToKopecks(plan.totalPriceRub);
	const option = calculateInstallmentOptionFromKopecks(
		totalKopecks,
		selectedMonths,
		rubToKopecks(downPaymentRub),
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
		`🏦 <b>Беспроцентная рассрочка 0% (${escapeHtml(option.bankNameRu)})</b>`,
		"",
		`План лечения: <b>${escapeHtml(planTitle)}</b>`,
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
	const totalKopecks = plan.totalPriceKopecks ?? rubToKopecks(plan.totalPriceRub);
	const totalFormatted = formatRub(kopecksToRubles(totalKopecks));
	const parts = splitKopecks(totalKopecks, Math.max(1, months));
	const monthlyAmount = formatRub(kopecksToRub(parts[0] ?? 0));
	const clinicLabel = escapeHtml(plan.clinicName?.trim() || "клиники");
	const isSolo = Boolean(plan.isSoloDoctor);

	const text = [
		"✅ <b>Заявка на рассрочку принята</b>",
		"",
		`Сумма лечения: <b>${totalFormatted} ₽</b>`,
		`Выбранный срок: <b>${months} месяцев (0-0-${months})</b>`,
		`Платеж: <b>${monthlyAmount} ₽/мес</b>`,
		"",
		isSolo
			? `Администратор ${clinicLabel} уже готовит заявку в банк-партнёр (Т-Банк или Сбербанк).`
			: `Куратор ${clinicLabel} уже готовит заявку в банк-партнёр (Т-Банк или Сбербанк).`,
		"",
		"Через 10–15 минут пришлём сюда ссылку, чтобы подтвердить заявку по СМС.",
		"Справки о доходах не нужны — обычно банк отвечает за пару минут.",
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
	const clinicLabel = escapeHtml(plan.clinicName?.trim() || "нашей клинике");
	const text = [
		"💬 <b>Вопросы и сомнения перед началом лечения</b>",
		"",
		"Нормально, если перед большим лечением есть вопросы или сомнения.",
		`Выберите тему ниже — расскажем, как мы с этим помогаем в ${clinicLabel}:`,
	].join("\n");

	const replyMarkup = buildObjectionsRootKeyboard(plan.planId);

	return { text, replyMarkup };
}

/**
 * Экран 6: Отработка возражения «Страшно / боюсь боли».
 */
export function getObjectionFearScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const clinicLabel = escapeHtml(plan.clinicName?.trim() || "клинике");
	const text = [
		"😰 <b>Мы понимаем ваш страх — это абсолютно нормально!</b>",
		"",
		`Многие волнуются перед приёмом. В ${clinicLabel} мы делаем всё, чтобы вы не чувствовали боли и спешки:`,
		"",
		"1. <b>Компьютерная анестезия STA и аппликационная заморозка:</b>",
		"Сначала наносим охлаждающий гель, потом аккуратно подаём анестетик без резкого давления.",
		"",
		"2. <b>Комфортная адаптация и седация:</b>",
		"Если вы переживаете, договоримся о стоп-сигнале, паузах и спокойном темпе. При желании обсудим лечение во сне (седацию).",
		"",
		"3. <b>Атравматичные протоколы и дентальное увеличение:</b>",
		"Врач работает под оптическим увеличением и бережёт здоровые ткани.",
	].join("\n");

	const replyMarkup = buildObjectionFearKeyboard(plan.planId);

	return { text, replyMarkup };
}

/**
 * Экран 7: Отработка возражения «Дорого / не рассчитывал на такую сумму».
 */
export function getObjectionCostScreen(plan: PendingTreatmentPlanSummary): CloserScreenResult {
	const totalKopecks = plan.totalPriceKopecks ?? rubToKopecks(plan.totalPriceRub);
	const firstStage = plan.stages[0];
	const stage1Kopecks =
		firstStage?.priceKopecks ??
		(firstStage ? rubToKopecks(firstStage.priceRub) : Math.round(totalKopecks * 0.1));
	const stage1 = formatRub(kopecksToRubles(stage1Kopecks));
	const ndflAmount = formatRub(kopecksToRub(Math.round(totalKopecks * 0.13)));
	const inst24Formatted = plan.installments[24]?.monthlyPaymentFormatted ?? "0 ₽/мес";
	const inst12Formatted = plan.installments[12]?.monthlyPaymentFormatted ?? "0 ₽/мес";
	const isSolo = Boolean(plan.isSoloDoctor);

	const text = [
		"💰 <b>Смета выглядит весомо, если смотреть на всю сумму сразу</b>",
		"",
		"Платить всё сразу не нужно. Вот как обычно снижают нагрузку наши пациенты:",
		"",
		`1. <b>Поэтапная оплата:</b> начните с первого этапа (${stage1} ₽) — он снимает воспаление и закрывает срочные задачи.`,
		"",
		`2. <b>Беспроцентная рассрочка 0%:</b> от ${inst24Formatted} без первого взноса и переплат (проценты банку оплачивает клиника).`,
		"",
		`3. <b>Налоговый вычет 13%:</b> государство вернёт вам до <b>${ndflAmount} ₽</b> на счёт. Мы бесплатно подготовим справку КНД 1151156.`,
		"",
		"4. <b>Не затягивать:</b> на ранней стадии лечение проходит быстрее и обходится дешевле.",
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
	const clinicLabel = escapeHtml(plan.clinicName?.trim() || "клиники");
	const isSolo = Boolean(plan.isSoloDoctor);
	const text = [
		"👨‍👩‍👧 <b>Правильно, что хотите обсудить план с близкими</b>",
		"",
		"Чтобы вам было проще показать расчёт дома:",
		"",
		"1. <b>Наглядная смета по этапам:</b>",
		"Покажите близким подробный расчёт стоимости и сроков по каждому этапу.",
		"",
		"2. <b>Гарантия фиксированной цены:</b>",
		"Цена держится в срок, указанный в смете — без скрытых доплат.",
		"",
		`3. <b>Семейное обслуживание в ${clinicLabel}:</b>`,
		"Если планируете лечиться всей семьёй, спросите у администратора о семейных условиях.",
		"",
		isSolo
			? "Хотите, пришлём удобный расчёт этапов или договоримся о коротком звонке?"
			: "Хотите, куратор пришлёт детали плана прямо сюда для семейного обсуждения?",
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
	const clinicLabel = escapeHtml(plan.clinicName?.trim() || "клиники");
	const isSolo = Boolean(plan.isSoloDoctor);
	const text = [
		isSolo
			? "📞 <b>Запрос на обратный звонок принят!</b>"
			: "📞 <b>Звонок куратора заботы забронирован!</b>",
		"",
		...(plan.patientName.trim() ? [`Пациент: <b>${escapeHtml(plan.patientName.trim())}</b>`] : []),
		`План лечения: <b>${escapeHtml(planTitle)}</b>`,
		"",
		isSolo
			? `Администратор или врач ${clinicLabel} напишет или позвонит в ближайшее рабочее время.`
			: `Куратор ${clinicLabel} напишет или позвонит в ближайшее рабочее время.`,
		"Поможем подобрать удобные даты, выбрать способ оплаты и ответим на вопросы.",
	].join("\n");

	const replyMarkup = buildCuratorCallBookedKeyboard(plan.planId);

	return { text, replyMarkup };
}
