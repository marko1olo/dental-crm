/**
 * triageScreenPresenter.ts
 *
 * Layer 2: Clinical screen presentation layer.
 * Formats Telegram messages and integrates inline keyboard layouts.
 */

import { escapeHtml } from "@dental/shared";
import {
	findCrownPreset,
	findImplantPreset,
} from "./presets.js";
import {
	calculateImplantBudget,
	calculateResolvedImplantBudget,
	formatNullableRubles,
	formatRubles,
} from "./triageCostCalculator.js";
import {
	buildAestheticColorKeyboard,
	buildAestheticKeyboard,
	buildAestheticOrthoKeyboard,
	buildAestheticVeneersKeyboard,
	buildBrokenToothKeyboard,
	buildBrokenToothPainKeyboard,
	buildBrokenToothPhotoHintKeyboard,
	buildBrokenToothSharpKeyboard,
	buildCalculatorRootKeyboard,
	buildCariesCalculatorKeyboard,
	buildCitoBookKeyboard,
	buildCrownCalculatorKeyboard,
	buildEmergencyKeyboard,
	buildGeneralLockSuccessKeyboard,
	buildGumsKeyboard,
	buildHumanTakeoverKeyboard,
	buildImplantCrownSelectionKeyboard,
	buildImplantLockSuccessKeyboard,
	buildImplantResultKeyboard,
	buildImplantSelectionKeyboard,
	buildKidsKeyboard,
	buildPhotoIntakeFailedKeyboard,
	buildPhotoIntakeSuccessKeyboard,
	buildRootTriageKeyboard,
	buildWhiteningCalculatorKeyboard,
} from "./triageKeyboardBuilder.js";
import type { TriageLivePriceOverrides, TriageScreenResult } from "./types.js";

function formatClinicNameSuffix(clinicName?: string | null): string {
	const safe = escapeHtml(typeof clinicName === "string" ? clinicName.trim() : "");
	return safe ? ` клиники «${safe}»` : "";
}

/**
 * Главное меню интерактивного триажа симптомов.
 */
export function presentRootTriageScreen(clinicName?: string | null): TriageScreenResult {
	const text = [
		`🩺 <b>Клинический экспресс-опросник${formatClinicNameSuffix(clinicName)}</b>`,
		"",
		"Выберите, что вас беспокоит — подскажем, как помочь себе до приёма, сориентируем по цене и поможем записаться к врачу:",
	].join("\n");

	return {
		text,
		replyMarkup: buildRootTriageKeyboard(),
	};
}

/**
 * Ветка: Экстренная острая боль / отёк (CITO).
 */
export function presentEmergencyScreen(): TriageScreenResult {
	const text = [
		"<b>ЭКСТРЕННАЯ СИТУАЦИЯ (CITO)</b>",
		"",
		"<b>Памятка неотложной доврачебной помощи:</b>",
		"1. 🛑 <b>КАТЕГОРИЧЕСКИ НЕ ГРЕТЬ ЩЕКУ И ДЕСНУ!</b> Тепло (грелки, шарфы, горячие компрессы) ускоряет нагноение и может вызвать флегмону.",
		"2. 💊 <b>Обезболивающее:</b> примите обезболивающий препарат по назначению врача, если нет аллергии и противопоказаний.",
		"3. ❄️ <b>Холодный компресс:</b> Приложите лёд через полотенце к щеке снаружи на 10-15 минут.",
		"4. 🚫 Не кладите таблетки на десну рядом с зубом — это вызывает химический ожог слизистой.",
		"",
		"Принимаем экстренных пациентов без очереди. Нажмите кнопку записи или срочного звонка:",
	].join("\n");

	return {
		text,
		replyMarkup: buildEmergencyKeyboard(),
	};
}

/**
 * Экстренная запись CITO на сегодня.
 */
export function presentCitoBookScreen(): TriageScreenResult {
	const text = [
		"<b>Ближайшие экстренные слоты CITO</b>",
		"",
		"Дежурный врач готов принять вас по острой боли сегодня.",
		"Нажмите кнопку ниже, чтобы занять время, или позвоните нам:",
	].join("\n");

	return {
		text,
		replyMarkup: buildCitoBookKeyboard(),
	};
}

/**
 * Ветка: Откололся зуб / выпала пломба.
 */
export function presentBrokenToothScreen(subStep?: string): TriageScreenResult {
	if (subStep === "sharp") {
		return {
			text: [
				"🦷 <b>Острый край травмирует слизистую</b>",
				"",
				"<b>Временная рекомендация:</b>",
				"• Можно временно закрыть острый край кусочком ортодонтического воска или чистой жевательной резинкой без сахара, чтобы не травмировать язык и щёку.",
				"• Постарайтесь не жевать на эту сторону твердую пищу.",
				"",
				"📸 Вы можете <b>отправить фотографию зуба прямо в этот чат</b> — врач предварительно оценит объем скола перед консультацией.",
			].join("\n"),
			replyMarkup: buildBrokenToothSharpKeyboard(),
		};
	}

	if (subStep === "pain") {
		return {
			text: [
				"⚠️ <b>Боль при накусывании или от холодного/горячего</b>",
				"",
				"Это признак того, что скол оголил дентин или сосудисто-нервный пучок (пульпу зуба).",
				"",
				"<b>Клинический маршрут:</b>",
				"• Нужен осмотр терапевта с прицельным визиографическим снимком.",
				"• При сохранении жизнеспособности пульпы — восстановление анатомической формы зуба.",
				"• Если поврежден нерв — бережное лечение корневых каналов под операционным микроскопом.",
			].join("\n"),
			replyMarkup: buildBrokenToothPainKeyboard(),
		};
	}

	const text = [
		"🦷 <b>Откололся зуб или выпала пломба</b>",
		"",
		"Уточните характер ощущений, чтобы мы направили вас к нужному специалисту:",
	].join("\n");

	return {
		text,
		replyMarkup: buildBrokenToothKeyboard(),
	};
}

/**
 * Инструкция по фотофиксации скола зуба.
 */
export function presentBrokenToothPhotoHintScreen(): TriageScreenResult {
	const text = [
		"📸 <b>Как правильно сделать снимок зуба:</b>",
		"",
		"1. Включите фонарик на телефоне или подойдите к яркому свету.",
		"2. Слегка отодвиньте щёку или губу пальцем, чтобы зуб был в фокусе.",
		"3. Сделайте 1-2 чётких снимка и просто <b>отправьте их в этот чат как фото</b>.",
		"",
		"Бот прикрепит фото к вашей карте, а врач посмотрит его до приёма.",
	].join("\n");

	return {
		text,
		replyMarkup: buildBrokenToothPhotoHintKeyboard(),
	};
}

/**
 * Ветка: Кровоточат десны / запах.
 */
export function presentGumsScreen(): TriageScreenResult {
	const text = [
		"🩸 <b>Здоровье десен и пародонта</b>",
		"",
		"<b>Клинические признаки воспаления:</b>",
		"• <b>Кровь при чистке зубов или еде:</b> признак гингивита из-за наддесневого зубного камня и биопленки.",
		"• <b>Подвижность зубов / оголение шеек:</b> признак пародонтита и убыли костной ткани.",
		"• <b>Неприятный запах:</b> следствие активности анаэробных бактерий в пародонтальных карманах.",
		"",
		"<b>Рекомендованный план:</b>",
		"1. Профессиональная гигиена полости рта (ультразвуковой скейлинг и бережная воздушно-абразивная чистка с порошком на основе глицина/эритритола).",
		"2. При необходимости — диагностика глубины карманов и составление пародонтограммы (перио-карты).",
	].join("\n");

	return {
		text,
		replyMarkup: buildGumsKeyboard(),
	};
}

/**
 * Ветка: Эстетика улыбки (виниры, элайнеры, отбеливание).
 */
export function presentAestheticScreen(
	subStep?: string,
	clinicName?: string | null,
): TriageScreenResult {
	if (subStep === "color") {
		return {
			text: [
				"✨ <b>Осветление оттенка зубов</b>",
				"",
				"<b>Методы безопасного клинического отбеливания:</b>",
				"• <b>Холодное светодиодное отбеливание:</b> без перегрева пульпы, минимальная чувствительность.",
				"• <b>Аппаратное фотоотбеливание:</b> осветление до 8 тонов за 1 визит.",
				"• <b>Домашнее отбеливание:</b> индивидуальные капы с мягким гелем карбамида.",
				"",
				"<i>Перед отбеливанием всегда нужна профессиональная гигиена.</i>",
			].join("\n"),
			replyMarkup: buildAestheticColorKeyboard(),
		};
	}

	if (subStep === "veneers") {
		return {
			text: [
				"💎 <b>Керамические виниры (дисиликат лития)</b>",
				"",
				"Идеальное решение для коррекции:",
				"• Формы и длины зубов",
				"• Сколов, старых потемневших пломб",
				"• Диастемических щелей между зубами",
				"• Стойкого дисколорита, не поддающегося отбеливанию",
				"",
				"Толщина винира всего 0.3-0.5 мм с микропрепарированием в пределах эмали.",
			].join("\n"),
			replyMarkup: buildAestheticVeneersKeyboard(),
		};
	}

	if (subStep === "ortho") {
		return {
			text: [
				"📐 <b>Исправление прикуса и скученности</b>",
				"",
				"<b>Современные технологии:</b>",
				"• <b>Элайнеры:</b> прозрачные съемные каппы. Незаметны для окружающих, не мешают гигиене и привычному питанию.",
				"• <b>Брекет-системы:</b> металлические и керамические самолигирующие системы.",
				"",
				"3D-моделирование результата лечения до начала установки!",
			].join("\n"),
			replyMarkup: buildAestheticOrthoKeyboard(),
		};
	}

	const text = [
		`✨ <b>Эстетическая стоматология${formatClinicNameSuffix(clinicName)}</b>`,
		"",
		"Что вы хотите улучшить в своей улыбке?",
	].join("\n");

	return {
		text,
		replyMarkup: buildAestheticKeyboard(),
	};
}

/**
 * Ветка: Подготовка ребенка к приёму.
 */
export function presentKidsScreen(clinicName?: string | null): TriageScreenResult {
	const text = [
		"👶 <b>Бесконфликтная подготовка ребенка к визиту</b>",
		"",
		`<b>Рекомендации детских стоматологов${formatClinicNameSuffix(clinicName)}:</b>`,
		"1. 🚫 <b>Запретные фразы:</b> Не говорите ребенку «Не бойся!», «Там не больно», «Укола не будет». Детский мозг фокусируется именно на слове «БОЛЬ» и начинает тревожиться.",
		"2. 🎮 <b>Игровая подача:</b> Скажите: «Мы идем познакомиться с доктором, он покажет волшебное кресло-космолет и посчитает твои зубки».",
		"3. ⏰ <b>Время визита:</b> Записывайтесь на утренние часы, когда ребенок выспался и не утомлен после детского сада/школы.",
		"4. 🤝 <b>Первый визит — адаптационный:</b> Никаких сверлений и боли! Ребенок знакомится с врачом, катается на кресле и получает подарок за смелость.",
	].join("\n");

	return {
		text,
		replyMarkup: buildKidsKeyboard(),
	};
}

/**
 * Главный экран калькулятора.
 */
export function presentCalculatorRootScreen(clinicName?: string | null): TriageScreenResult {
	const text = [
		`🧮 <b>Калькулятор стоимости лечения${formatClinicNameSuffix(clinicName)}</b>`,
		"",
		"Посмотрите ориентировочную стоимость лечения без скрытых доплат:",
		"Выберите интересующее направление:",
	].join("\n");

	return {
		text,
		replyMarkup: buildCalculatorRootKeyboard(),
	};
}

/**
 * Шаг 1 Имплантации: Выбор системы импланта.
 */
export function presentImplantSystemSelectionScreen(
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const text = [
		"🔩 <b>Калькулятор имплантации (Шаг 1 из 2)</b>",
		"",
		"Выберите систему имплантата:",
	].join("\n");

	return {
		text,
		replyMarkup: buildImplantSelectionKeyboard(overrides),
	};
}

/**
 * Шаг 2 Имплантации: Выбор коронки.
 */
export function presentImplantCrownSelectionScreen(
	implantCode: string,
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const imp =
		overrides !== undefined
			? calculateResolvedImplantBudget(implantCode, "zirconia", overrides).implant
			: findImplantPreset(implantCode);
	const impCountrySuffix = imp.country?.trim()
		? ` (${escapeHtml(imp.country.trim())})`
		: "";
	const safeImpBrand = escapeHtml(imp.brand);
	const safeImpPrice =
		overrides !== undefined
			? formatNullableRubles(imp.priceRub)
			: formatRubles(imp.priceRub ?? 0);

	const text = [
		"🔩 <b>Калькулятор имплантации (Шаг 2 из 2)</b>",
		"",
		`Выбран имплантат: <b>${safeImpBrand}${impCountrySuffix}</b> — ${safeImpPrice}`,
		"",
		"Теперь выберите тип постоянной коронки на имплант:",
	].join("\n");

	return {
		text,
		replyMarkup: buildImplantCrownSelectionKeyboard(implantCode, overrides),
	};
}

/**
 * Итоговый расчет имплантации «под ключ».
 */
export function presentImplantResultScreen(
	implantCode: string,
	crownCode: string,
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const budget =
		overrides !== undefined
			? calculateResolvedImplantBudget(implantCode, crownCode, overrides)
			: calculateImplantBudget(implantCode, crownCode);
	const impCountrySuffix = budget.implant.country?.trim()
		? ` (${escapeHtml(budget.implant.country.trim())})`
		: "";
	const safeImpBrand = escapeHtml(budget.implant.brand);
	const safeCrownName = escapeHtml(budget.crown.name);
	const safeWarranty = escapeHtml(String(budget.warrantyYears));
	const surgicalLabel =
		overrides !== undefined
			? formatNullableRubles(budget.surgicalRub)
			: formatRubles(budget.surgicalRub ?? 0);
	const orthopedicLabel =
		overrides !== undefined
			? formatNullableRubles(budget.orthopedicRub)
			: formatRubles(budget.orthopedicRub ?? 0);
	const totalLabel =
		overrides !== undefined
			? formatNullableRubles(budget.totalRub)
			: formatRubles(budget.totalRub ?? 0);

	const text = [
		"📋 <b>Итоговая смета имплантации «ПОД КЛЮЧ»</b>",
		"",
		`1. <b>Хирургический этап:</b>`,
		`   • Имплантат ${safeImpBrand}${impCountrySuffix}`,
		`   • Установка имплантата и анестезия`,
		`   • Формирователь десны и снятие швов`,
		`   • <i>Стоимость: ${surgicalLabel}</i>`,
		"",
		`2. <b>Ортопедический этап:</b>`,
		`   • Индивидуальный титановый абатмент`,
		`   • Коронка: ${safeCrownName}`,
		`   • Винтовая фиксация в прикусе`,
		`   • <i>Стоимость: ${orthopedicLabel}</i>`,
		"",
		`━━━━━━━━━━━━━━━━━━━━`,
		`💰 <b>Итоговый бюджет: ${totalLabel}</b>`,
		`🛡️ <b>Гарантия: ${safeWarranty}</b>`,
		"",
		"💡 <i>Вы можете передать этот расчёт администратору и выбрать время консультации хирурга-имплантолога:</i>",
	].join("\n");

	return {
		text,
		replyMarkup: buildImplantResultKeyboard(implantCode, crownCode),
	};
}

/**
 * Экран результата выбора имплантации (честный статус без ложного обещания сохранения).
 */
export function presentImplantLockSuccessScreen(options?: {
	persisted?: boolean | undefined;
}): TriageScreenResult {
	const persisted = options?.persisted === true;
	const text = persisted
		? [
				"✅ <b>Заявка с расчётом имплантации передана</b>",
				"",
				"Администратор клиники увидит выбранный вариант и уточнит итоговую стоимость на очном осмотре.",
				"",
				"Выберите удобный день для диагностического осмотра:",
			].join("\n")
		: [
				"📋 <b>Расчёт имплантации готов</b>",
				"",
				"Покажите это сообщение администратору на приёме или запишитесь на осмотр — точную стоимость врач уточнит после снимка.",
				"",
				"Выберите удобный день для диагностического осмотра:",
			].join("\n");

	return {
		text,
		replyMarkup: buildImplantLockSuccessKeyboard(),
	};
}

/**
 * Калькулятор коронок на зубы.
 */
export function presentCrownCalculatorScreen(
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const text = [
		"👑 <b>Коронки на зубы (протезирование)</b>",
		"",
		"Ориентировочная стоимость изготовления и установки анатомической коронки:",
	].join("\n");

	return {
		text,
		replyMarkup: buildCrownCalculatorKeyboard(overrides),
	};
}

/**
 * Калькулятор лечения кариеса.
 */
export function presentCariesCalculatorScreen(
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const text = [
		"🦷 <b>Лечение кариеса и реставрация зубов</b>",
		"",
		"В стоимость входит: анестезия, коффердам (изоляция), бережное препарирование, светоотверждаемый наногибридный композит и шлифовка:",
	].join("\n");

	return {
		text,
		replyMarkup: buildCariesCalculatorKeyboard(overrides),
	};
}

/**
 * Калькулятор отбеливания.
 */
export function presentWhiteningCalculatorScreen(
	overrides?: TriageLivePriceOverrides,
): TriageScreenResult {
	const text = [
		"✨ <b>Профессиональное отбеливание зубов</b>",
		"",
		"Выберите технологию:",
	].join("\n");

	return {
		text,
		replyMarkup: buildWhiteningCalculatorKeyboard(overrides),
	};
}

/**
 * Экран результата выбора услуги в калькуляторе (честный статус без ложного обещания сохранения).
 */
export function presentGeneralLockSuccessScreen(options?: {
	persisted?: boolean | undefined;
}): TriageScreenResult {
	const persisted = options?.persisted === true;
	const text = persisted
		? [
				"✅ <b>Предварительный расчёт передан администратору</b>",
				"",
				"Запишитесь на осмотр — врач уточнит итоговую стоимость после диагностики и снимка:",
			].join("\n")
		: [
				"📋 <b>Предварительный расчёт готов</b>",
				"",
				"Покажите это сообщение администратору на приёме или запишитесь на осмотр — врач уточнит стоимость после снимка:",
			].join("\n");

	return {
		text,
		replyMarkup: buildGeneralLockSuccessKeyboard(),
	};
}

/**
 * Экран перевода на живого администратора.
 */
export function presentHumanTakeoverScreen(): TriageScreenResult {
	const text = [
		"👨‍💼 <b>Чат переведён на администратора клиники</b>",
		"",
		"Бот пока не будет отвечать. Администратор уже видит сообщение и напишет вам сюда через несколько минут.",
		"",
		"Напишите ваш вопрос или оставьте контактный номер телефона. Если захотите вернуться к меню бота, нажмите кнопку ниже:",
	].join("\n");

	return {
		text,
		replyMarkup: buildHumanTakeoverKeyboard(),
	};
}

/**
 * Экран подтверждения приёма фотографии.
 */
export function presentPhotoIntakeSuccessScreen(clinicName?: string | null): TriageScreenResult {
	const safeClinic = escapeHtml(typeof clinicName === "string" ? clinicName.trim() : "");
	const clinicLabel = safeClinic ? `клиники «${safeClinic}»` : "клиники";
	const text = [
		"📸 <b>Фотография получена</b>",
		"",
		`Снимок сохранён в защищённой базе ${clinicLabel} (по 152-ФЗ / 323-ФЗ, без общего доступа).`,
		"Врач посмотрит его перед приёмом.",
		"",
		"Хотите записаться на консультацию или рассчитать предварительный бюджет лечения?",
	].join("\n");

	return {
		text,
		replyMarkup: buildPhotoIntakeSuccessKeyboard(),
	};
}

/**
 * Экран ошибки загрузки фото из Telegram.
 */
export function presentPhotoIntakeErrorScreen(): TriageScreenResult {
	const text =
		"Не удалось загрузить снимок из Telegram. Попробуйте отправить фото ещё раз или покажите снимок администратору при визите.";

	return {
		text,
		replyMarkup: buildPhotoIntakeFailedKeyboard(),
	};
}
