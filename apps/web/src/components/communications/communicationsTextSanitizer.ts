/**
 * communicationsTextSanitizer.ts
 *
 * Pure clinical-Russian display sanitizer for communications tasks, events, missed calls,
 * and mobile messenger feeds (Mandates 8x, 8zg).
 * - Removes alert-siren emoji (U+1F6A8, replaced with Lucide PhoneMissed icon in UI)
 * - Replaces raw telephony timeout and IP-PBX lead tags with clean clinical Russian
 * - Formats raw E.164 Russian phones (`+79996439665`) into readable `+7 (999) 643-96-65`
 */

import { formatPhoneNumber } from "../../utils/inputSanitation";

const RAW_RU_PHONE_RE = /(?:\+7|8)\d{10}(?!\d)/g;
const ALERT_SIREN_RE = /\u{1F6A8}\s*/gu;
const MISSED_CALL_SIGNAL_RE = /пропущ|таймаут\s+звонка|не\s+принят|без\s+ответа|\u{1F6A8}/iu;
const CALL_EVENT_SUMMARY_RE = /^(?:входящий|исходящий|пропущенный)\s+звонок|звонок\s+не\s+принят|без\s+ответа/i;

export function formatInlinePhones(text: string): string {
	return text.replace(RAW_RU_PHONE_RE, (match) => formatPhoneNumber(match));
}

export function sanitizeCommunicationDisplayText(raw: string | null | undefined): string {
	if (!raw) return "";
	const cleaned = raw
		.replace(ALERT_SIREN_RE, "")
		.replace(/\[Авто-?завершение:\s*таймаут\s+звонка\s*>\s*\d+\s*с\]/gi, "Звонок не принят")
		.replace(/Зависший\s+исходящий\s+звонок(?:\s+Звонок\s+не\s+принят)?/gi, "Исходящий звонок без ответа")
		.replace(/Зависший\s+входящий\s+звонок(?:\s+Звонок\s+не\s+принят)?/gi, "Входящий звонок без ответа")
		.replace(/Локальный\s+(?:входящий\s+)?звонок(?:\s+(?:Asterisk|телефонии))?\s+заверш[её]н\s*\(первичный\s+абонент\)/gi, "Входящий звонок · новый номер")
		.replace(/Локальный\s+(?:входящий\s+)?звонок(?:\s+(?:Asterisk|телефонии))?\s+заверш[её]н/gi, "Входящий звонок")
		.replace(/Лид\s+Asterisk/gi, "Входящий звонок")
		.replace(/Лид\s+IP-телефонии/gi, "Входящий звонок")
		.replace(/звонок\s+Asterisk/gi, "входящий звонок")
		.replace(/через\s+Asterisk/gi, "по телефону")
		.replace(/\bAsterisk\b/gi, "телефонии")
		.replace(/\s*\(первичный\s+абонент\)/gi, " · новый номер")
		.replace(/(у\s+(?:ортодонта|терапевта|хирурга|ортопеда|пародонтолога|гигиениста|имплантолога|врача))\s+Д-ра\s+/gi, "$1 ")
		.replace(/(к\s+(?:ортодонту|терапевту|хирургу|ортопеду|пародонтологу|гигиенисту|имплантологу|врачу))\s+Д-ру\s+/gi, "$1 ")
		.replace(/^Д-ра\s+/g, "Врач ")
		.replace(/(?<=[\s(«])Д-ра\s+/g, "врача ")
		.replace(/^Д-ру\s+/g, "Врачу ")
		.replace(/(?<=[\s(«])Д-ру\s+/g, "врачу ")
		.replace(/(?:^|(?<=[\s(«]))Д-р\s+/g, "Врач ")
		.replace(/(Звонок\s+не\s+принят)(?:\s+\1)+/gi, "$1")
		.replace(/(без\s+ответа)(?:\s+\1)+/gi, "$1")
		.replace(/\s{2,}/g, " ")
		.trim();
	return formatInlinePhones(cleaned);
}

export function isCallEventSummaryText(raw: string | null | undefined): boolean {
	if (!raw) return false;
	return CALL_EVENT_SUMMARY_RE.test(sanitizeCommunicationDisplayText(raw));
}

export function isMissedCallTaskText(raw: string | null | undefined): boolean {
	if (!raw) return false;
	return MISSED_CALL_SIGNAL_RE.test(raw);
}
