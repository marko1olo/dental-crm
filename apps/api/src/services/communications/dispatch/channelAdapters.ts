/**
 * @file channelAdapters.ts
 * @description Layer 1: Channel adapters and recipient address resolvers
 * for SMS, Telegram, WhatsApp, MAX and Email.
 */

import { and, desc, eq, isNotNull } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { messengerInboundEvents, patients } from "../../../db/schema.js";
import { isValidEmailAddress } from "../../../emailTransport.js";
import { normalizeRussianMsisdn } from "../../../smsTransport.js";
import { normalizeWhatsappRecipient } from "../../../whatsappTransport.js";
import {
	normalizeDigitsPhone,
	normalizeE164Phone,
	resolveActiveWhatsappBridgeInTx,
	type ResolvedClinicMessengerBridgeContext,
} from "../bridges/index.js";
import {
	type CommunicationChannelCode,
	resolveTelegramChatId,
} from "../channelRouter.js";

export { normalizeE164Phone, normalizeDigitsPhone };

/**
 * Определяет активный RF-мост клиники для канала (Wazzup24 / Green-API / Pact / Radist).
 */
export async function resolveMessengerBridgeForChannel(
	organizationId: string,
	channel: CommunicationChannelCode,
	externalTx?: TenantDb | undefined,
): Promise<ResolvedClinicMessengerBridgeContext | null> {
	if (channel !== "whatsapp") {
		return null;
	}
	return externalTx
		? resolveActiveWhatsappBridgeInTx(externalTx, organizationId)
		: withTenantReadCtx(organizationId, (tx) =>
				resolveActiveWhatsappBridgeInTx(tx, organizationId),
			);
}

/** Адрес получателя по правилам канала. Пустой результат — отправлять некуда. */
export async function resolveRecipientAddress(
	organizationId: string,
	channel: CommunicationChannelCode,
	patientId: string,
	externalTx?: TenantDb | undefined,
): Promise<{ address: string | null; reason: string | null }> {
	// Контекст ставится здесь по той же причине, что и в
	// resolveCommunicationSettings: функцию зовут и маршруты, и фоновый
	// цикл, а арендатор — обязательный аргумент. Без контекста и привязка к
	// Telegram, и карточка пациента читались как отсутствующие, и напоминание
	// молча отменялось с причиной «у пациента нет телефона».
	const run = async (tx: TenantDb) => {
		if (channel === "telegram") {
			const chatId = await resolveTelegramChatId(organizationId, patientId, tx);
			return chatId
				? { address: chatId, reason: null }
				: {
						address: null,
						reason: "У пациента нет активной привязки к Telegram-боту клиники.",
					};
		}

		const [patient] = await tx
			.select({
				phone: patients.phone,
				email: patients.email,
				notes: patients.notes,
			})
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!patient)
			return { address: null, reason: "Пациент не найден в этой организации." };

		if (channel === "max") {
			/*
			 * В MAX бот не пишет первым: диалог начинает пациент.
			 * Идентификатор чата берётся напрямую из реляционных записей входящих сообщений
			 * (messengerInboundEvents), а при их отсутствии — из метки в заметках (legacy fallback).
			 */
			const [latestInbound] = await tx
				.select({ externalChatId: messengerInboundEvents.externalChatId })
				.from(messengerInboundEvents)
				.where(
					and(
						eq(messengerInboundEvents.organizationId, organizationId),
						eq(messengerInboundEvents.patientId, patientId),
						eq(messengerInboundEvents.channel, "max"),
						isNotNull(messengerInboundEvents.externalChatId),
					),
				)
				.orderBy(desc(messengerInboundEvents.createdAt))
				.limit(1);

			if (latestInbound?.externalChatId && latestInbound.externalChatId.trim()) {
				return { address: latestInbound.externalChatId.trim(), reason: null };
			}

			const mark = /MAX:(-?\d{1,19})/.exec(patient.notes ?? "");
			return mark?.[1]
				? { address: mark[1], reason: null }
				: {
						address: null,
						reason:
							"У пациента нет переписки в MAX: бот не может написать первым, диалог начинает пациент.",
					};
		}

		if (channel === "vk") {
			const [latestInbound] = await tx
				.select({ externalChatId: messengerInboundEvents.externalChatId })
				.from(messengerInboundEvents)
				.where(
					and(
						eq(messengerInboundEvents.organizationId, organizationId),
						eq(messengerInboundEvents.patientId, patientId),
						eq(messengerInboundEvents.channel, "vk"),
						isNotNull(messengerInboundEvents.externalChatId),
					),
				)
				.orderBy(desc(messengerInboundEvents.createdAt))
				.limit(1);

			if (latestInbound?.externalChatId && latestInbound.externalChatId.trim()) {
				return { address: latestInbound.externalChatId.trim(), reason: null };
			}

			const mark = /VK:(\d{1,19})/i.exec(patient.notes ?? "");
			return mark?.[1]
				? { address: mark[1], reason: null }
				: {
						address: null,
						reason: "У пациента не найден диалог во ВКонтакте.",
					};
		}

		if (channel === "email") {
			const email = patient.email?.trim() ?? "";
			return isValidEmailAddress(email)
				? { address: email, reason: null }
				: {
						address: null,
						reason: "У пациента не указан корректный адрес электронной почты.",
					};
		}

		const msisdn =
			channel === "whatsapp"
				? normalizeDigitsPhone(patient.phone) ??
					normalizeWhatsappRecipient(patient.phone)
				: normalizeDigitsPhone(patient.phone) ??
					normalizeRussianMsisdn(patient.phone);
		return msisdn
			? { address: msisdn, reason: null }
			: {
					address: null,
					reason: "У пациента не указан корректный номер телефона.",
				};
	};
	return externalTx ? run(externalTx) : withTenantReadCtx(organizationId, run);
}
