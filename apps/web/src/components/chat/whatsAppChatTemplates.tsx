import React from "react";
import {
	Calendar,
	CalendarCheck,
	CheckCheck,
	CreditCard,
	FileCheck,
	FileText,
	Gift,
	MapPin,
	Shield,
	Sparkles,
	Stethoscope,
} from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { formatMajorDisplayMoney, formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { generateAppointmentWhatsAppMessage } from "../schedule/generateAppointmentWhatsAppMessage";

export interface QuickTemplateItem {
	id: string;
	icon: React.ReactNode;
	label: string;
	category: string;
	intent?: string;
	buildText: () => string;
}

export interface BuildQuickTemplatesParams {
	clinicName: string;
	clinicAddress: string;
	clinicPhone?: string | undefined;
	clinicTimezone?: string | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	effectiveName: string;
	upcomingAppointment: {
		formattedDate: string;
		formattedTime: string;
		doctorName?: string | null | undefined;
		startsAt: string;
		reason?: string | null | undefined;
	} | null;
	financialSummary: {
		formattedDebt: string;
		debtKopecks?: bigint | number | null | undefined;
		debtRub?: number | null | undefined;
	};
	activeTreatmentPlan?: {
		title: string;
		totalRub?: number | string | undefined;
		totalKopecks?: bigint | number | null | undefined;
		stagesCount?: number | undefined;
	} | null | undefined;
	sbpPaymentLink?: string | null | undefined;
	birthdayBonusKopecks?: bigint | number | null | undefined;
	birthdayBonusValidDays?: number | null | undefined;
	mapsUrlBase?: string | null | undefined;
}

function resolveHasPositiveDebt(financialSummary: BuildQuickTemplatesParams["financialSummary"]): boolean {
	if (financialSummary.debtKopecks !== undefined && financialSummary.debtKopecks !== null) {
		return typeof financialSummary.debtKopecks === "bigint"
			? financialSummary.debtKopecks > 0n
			: Number.isFinite(financialSummary.debtKopecks) && financialSummary.debtKopecks > 0;
	}
	if (financialSummary.debtRub !== undefined && financialSummary.debtRub !== null) {
		return Number.isFinite(financialSummary.debtRub) && financialSummary.debtRub > 0;
	}
	const debt = financialSummary.formattedDebt?.trim() ?? "";
	if (!debt) return false;
	const normalizedDigits = debt.replace(/[^\d.,-]/g, "").replace(",", ".");
	const parsed = Number(normalizedDigits);
	return Number.isFinite(parsed) && parsed > 0;
}

function formatTemplatePlanTotal(
	plan: NonNullable<BuildQuickTemplatesParams["activeTreatmentPlan"]>,
	currencyCode?: WorldCurrencyCode,
): string {
	if (plan.totalKopecks !== undefined && plan.totalKopecks !== null) {
		return formatMinorDisplayMoney(plan.totalKopecks, {
			...(currencyCode ? { currencyCode } : {}),
			trimWholeFraction: true,
		});
	}
	if (typeof plan.totalRub === "number" && Number.isFinite(plan.totalRub) && plan.totalRub > 0) {
		return formatMajorDisplayMoney(plan.totalRub, {
			...(currencyCode ? { currencyCode } : {}),
			trimWholeFraction: true,
		});
	}
	if (typeof plan.totalRub === "string") {
		const trimmed = plan.totalRub.trim();
		const parsed = Number(trimmed.replace(/\s+/g, "").replace(",", "."));
		if (trimmed && Number.isFinite(parsed) && parsed > 0) {
			return formatMajorDisplayMoney(parsed, {
				...(currencyCode ? { currencyCode } : {}),
				trimWholeFraction: true,
			});
		}
	}
	return "уточняется";
}

function formatBirthdayBonusSentence(
	cleanClinic: string,
	bonusKopecks: bigint | number | null | undefined,
	validDays: number | null | undefined,
	currencyCode?: WorldCurrencyCode,
): string {
	if (bonusKopecks === undefined || bonusKopecks === null) return "";
	const isPositive = typeof bonusKopecks === "bigint"
		? bonusKopecks > 0n
		: Number.isFinite(bonusKopecks) && bonusKopecks > 0;
	if (!isPositive) return "";
	const formattedBonus = formatMinorDisplayMoney(bonusKopecks, {
		...(currencyCode ? { currencyCode } : {}),
		trimWholeFraction: true,
	});
	const clinicLead = cleanClinic ? `Клиника ${cleanClinic}` : "Наша клиника";
	const daysSuffix =
		typeof validDays === "number" && Number.isInteger(validDays) && validDays > 0
			? ` в течение ${validDays} дн.`
			: "";
	return ` ${clinicLead} дарит бонус ${formattedBonus} на процедуры или профгигиену${daysSuffix}.`;
}

/**
 * Builds quick clinical and administrative WhatsApp templates with vector Lucide icons.
 * Strict Mandate 8d (Zero emojis in clinical memos).
 * Strict Mandate 8e (Doctor & staff autonomy).
 */
export function buildQuickTemplates({
	clinicName,
	clinicAddress,
	clinicPhone,
	clinicTimezone,
	currencyCode,
	effectiveName,
	upcomingAppointment,
	financialSummary,
	activeTreatmentPlan,
	sbpPaymentLink,
	birthdayBonusKopecks,
	birthdayBonusValidDays,
	mapsUrlBase,
}: BuildQuickTemplatesParams): QuickTemplateItem[] {
	const greeting = effectiveName.trim() ? `Здравствуйте, ${effectiveName.trim()}!` : "Здравствуйте!";
	const cleanClinic = clinicName.trim();
	const cleanAddress = clinicAddress.trim();
	const cleanPhone = clinicPhone?.trim() || "";
	const cleanSbpLink = sbpPaymentLink?.trim() || "";
	const inClinic = cleanClinic ? ` в клинике ${cleanClinic}` : " в нашей клинике";
	const toClinic = cleanClinic ? ` в стоматологию ${cleanClinic}` : " в нашу клинику";
	const clinicAddrSuffix = cleanAddress ? ` (${cleanAddress})` : "";
	return [
		{
			id: "appt_reminder",
			icon: <Calendar size={14} className="text-current shrink-0" />,
			label: "Напоминание о приёме",
			category: "appointment",
			intent: "appointment_reminder",
			buildText: () =>
				upcomingAppointment
					? `${greeting} Напоминаем о вашей записи на приём${toClinic}: ${upcomingAppointment.formattedDate} в ${upcomingAppointment.formattedTime}${upcomingAppointment.doctorName ? ` к врачу ${upcomingAppointment.doctorName}` : ""}. Ждём вас!`
					: `${greeting} Напоминаем о запланированном визите${toClinic}. Пожалуйста, сообщите, если потребуется перенести время приёма.`,
		},
		{
			id: "treatment_plan",
			icon: <FileText size={14} className="text-current shrink-0" />,
			label: "План лечения",
			category: "clinical",
			intent: "treatment_plan",
			buildText: () =>
				activeTreatmentPlan
					? `${greeting} Ваш план лечения «${activeTreatmentPlan.title}»${inClinic} подготовлен доктором. Предварительная стоимость: ${formatTemplatePlanTotal(activeTreatmentPlan, currencyCode)}. Если есть вопросы по этапам или срокам — напишите, ответим.`
					: `${greeting} Доктор${inClinic} подготовил ваш индивидуальный план лечения. Готовы подробно обсудить этапы и согласовать удобный график визитов.`,
		},
		{
			id: "sbp_payment",
			icon: <CreditCard size={14} className="text-current shrink-0" />,
			label: "Чек / СБП",
			category: "financial",
			intent: "payment_reminder",
			buildText: () => {
				const debt = financialSummary?.formattedDebt?.trim();
				const hasDebt = resolveHasPositiveDebt(financialSummary);
				if (hasDebt && debt) {
					return cleanSbpLink
						? `${greeting} Счёт на оплату услуг${inClinic} на сумму ${debt}. Оплата через СБП без комиссии: ${cleanSbpLink}. Электронный чек придёт сразу после оплаты.`
						: `${greeting} Счёт на оплату услуг${inClinic} на сумму ${debt}. Оплатить можно на ресепшене; ссылку СБП пришлём отдельным сообщением по запросу.`;
				}
				return cleanSbpLink
					? `${greeting} Ссылка для оплаты услуг через СБП${inClinic}: ${cleanSbpLink}. Электронный чек придёт после оплаты.`
					: `${greeting} Для оплаты услуг${inClinic} через СБП запросите ссылку в ответном сообщении — администратор отправит её сразу.`;
			},
		},
		{
			id: "surgery_memo",
			icon: <FileText size={14} className="text-current shrink-0" />,
			label: "Рекомендации после удаления",
			category: "clinical",
			intent: "post_visit_instruction",
			buildText: () =>
				`${greeting} Рекомендации после удаления зуба${inClinic}:\n1. Не ешьте 2 часа, пока не отойдёт анестезия.\n2. Не полощите рот активно в первые сутки — так сохранится кровяной сгусток.\n3. Избегайте горячей пищи, бани, сауны и тяжёлых нагрузок 3–5 дней.${cleanPhone ? `\n4. Если появятся вопросы, позвоните в клинику: ${cleanPhone}.` : ""}`,
		},
		{
			id: "appt_confirm",
			icon: <CalendarCheck size={14} className="text-current shrink-0" />,
			label: "Подтверждение визита",
			category: "appointment",
			intent: "appointment_confirmation",
			buildText: () =>
				upcomingAppointment
					? generateAppointmentWhatsAppMessage({
							patientName: effectiveName,
							doctorName: upcomingAppointment.doctorName,
							appointmentStartsAt: upcomingAppointment.startsAt,
							clinicName: cleanClinic || "нашу клинику",
							clinicAddress: cleanAddress || undefined,
							treatmentReason: upcomingAppointment.reason,
							...(clinicTimezone ? { timezone: clinicTimezone } : {}),
						})
					: `${greeting} Напоминаем о вашей записи${toClinic}. Пожалуйста, подтвердите визит ответным сообщением ДА.`,
		},
		{
			id: "appt_confirmed",
			icon: <CheckCheck size={14} className="text-current shrink-0" />,
			label: "Запись подтверждена",
			category: "appointment",
			intent: "appointment_confirmation",
			buildText: () =>
				upcomingAppointment
					? `${greeting} Ваша запись на приём подтверждена: ${upcomingAppointment.formattedDate} в ${upcomingAppointment.formattedTime}${upcomingAppointment.doctorName ? ` к врачу ${upcomingAppointment.doctorName}` : ""}.${cleanClinic ? ` Клиника ${cleanClinic}` : ""}${clinicAddrSuffix}. Ждём вас!`
					: `${greeting} Ваша запись${toClinic} подтверждена.${cleanAddress ? ` Ждём вас по адресу: ${cleanAddress}.` : " Ждём вас на приём!"}`,
		},
		{
			id: "hygiene_memo",
			icon: <Sparkles size={14} className="text-current shrink-0" />,
			label: "Памятка: Профгигиена",
			category: "clinical",
			buildText: () =>
				`${greeting} Памятка к профессиональной гигиене${inClinic}:\nВоздержитесь от кофе, крепкого чая, ягод и красящих продуктов за 2 часа до и после чистки. Ждём вас!`,
		},
		{
			id: "ortho_memo",
			icon: <Stethoscope size={14} className="text-current shrink-0" />,
			label: "Памятка: Ортодонтия / Каппы",
			category: "clinical",
			buildText: () =>
				`${greeting} Напоминание перед визитом к ортодонту${inClinic}:\nВозьмите с собой текущие каппы или элайнеры с кейсом и почистите зубы перед приёмом.`,
		},
		{
			id: "therapy_memo",
			icon: <Shield size={14} className="text-current shrink-0" />,
			label: "Памятка: Лечение кариеса",
			category: "clinical",
			buildText: () =>
				`${greeting} Рекомендуем легко перекусить за 1 час до лечения кариеса: после местной анестезии есть нельзя ещё 2 часа. До встречи${inClinic}!`,
		},
		{
			id: "debt_reminder",
			icon: <CreditCard size={14} className="text-current shrink-0" />,
			label: "Оплата / Баланс",
			category: "financial",
			buildText: () => {
				const debt = financialSummary.formattedDebt?.trim() ?? "";
				const hasDebt = resolveHasPositiveDebt(financialSummary);
				if (hasDebt && debt) {
					return `${greeting} По вашей карте${inClinic} остался остаток к оплате ${debt}. Оплатить можно на ресепшене или по безналичному расчёту. Если сумма кажется неверной — напишите, проверим вместе.`;
				}
				const isUnknownBalance =
					(financialSummary.debtKopecks === undefined || financialSummary.debtKopecks === null) &&
					(financialSummary.debtRub === undefined || financialSummary.debtRub === null) &&
					!debt;
				if (isUnknownBalance) {
					return `${greeting} Уточняем баланс по вашей карте${inClinic}. Если нужна выписка или ссылка на оплату — напишите, администратор проверит и ответит.`;
				}
				return `${greeting} По вашей карте${inClinic} задолженности сейчас нет. Если потребуется чек или выписка по оплатам — напишите, пришлём.`;
			},
		},
		{
			id: "docs_ready",
			icon: <FileCheck size={14} className="text-current shrink-0" />,
			label: "Справка для налоговой",
			category: "administrative",
			buildText: () =>
				`${greeting} Ваша справка для налогового вычета${cleanClinic ? ` (клиника ${cleanClinic})` : ""} готова. Забрать её можно на ресепшене или запросить скан в ответном сообщении.`,
		},
		{
			id: "birthday_congrats",
			icon: <Gift size={14} className="text-current shrink-0" />,
			label: "Поздравление с днём рождения",
			category: "marketing",
			buildText: () =>
				`${greeting} Поздравляем вас с днём рождения! Желаем здоровья и отличного настроения.${formatBirthdayBonusSentence(cleanClinic, birthdayBonusKopecks, birthdayBonusValidDays, currencyCode)}`,
		},
		{
			id: "hygiene_recall_6m",
			icon: <Sparkles size={14} className="text-current shrink-0" />,
			label: "Профгигиена / Осмотр (6 мес)",
			category: "clinical",
			buildText: () =>
				`${greeting} Прошло полгода с прошлого визита${inClinic}. Короткий осмотр и профгигиена помогают заметить мелкий кариес, пока он лечится за один визит. Подобрать удобное время?`,
		},
		{
			id: "anesthesia_memo",
			icon: <Shield size={14} className="text-current shrink-0" />,
			label: "Памятка после анестезии",
			category: "clinical",
			buildText: () =>
				`${greeting} Памятка после местной анестезии${inClinic}:\nНе ешьте горячее и твёрдое, пока полностью не вернётся чувствительность (1,5–2 часа), чтобы не прикусить губу, щеку или язык.`,
		},
		{
			id: "crown_ztl_ready",
			icon: <Sparkles size={14} className="text-current shrink-0" />,
			label: "Готовность коронки",
			category: "orthopedic",
			buildText: () =>
				`${greeting} Ваша ортопедическая работа (коронка или протез) готова и поступила${inClinic}. Подберём удобное время для примерки и фиксации?`,
		},
		{
			id: "address_parking",
			icon: <MapPin size={14} className="text-current shrink-0" />,
			label: "Схема проезда",
			category: "navigation",
			buildText: () => {
				if (!cleanAddress) {
					return `${greeting} Адрес и схему проезда${cleanClinic ? ` до клиники ${cleanClinic}` : " до нашей клиники"} уточните, пожалуйста, в ответном сообщении — администратор сразу подскажет, как добраться.`;
				}
				const mapsQuery = cleanClinic ? `${cleanClinic} ${cleanAddress}` : cleanAddress;
				const cleanMapsBase = mapsUrlBase?.trim() || "";
				const navigatorLine = cleanMapsBase
					? `\nНавигатор: ${cleanMapsBase}${encodeURIComponent(mapsQuery)}`
					: "";
				return `${greeting} Как добраться${cleanClinic ? ` до клиники ${cleanClinic}` : " до нашей клиники"}:\nАдрес: ${cleanAddress}.${cleanPhone ? `\nТелефон ресепшена: ${cleanPhone}.` : ""}${navigatorLine}`;
			},
		},
	];
}
