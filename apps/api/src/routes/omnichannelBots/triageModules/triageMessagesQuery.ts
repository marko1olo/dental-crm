import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { normalizePhoneToE164 } from "@dental/shared";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import {
	communicationEvents,
	denteTelegramChatLinks,
	messengerInboundEvents,
	patients,
} from "../../../db/schema.js";
import { omnichannelBotEngine } from "../../../services/bots/OmnichannelBotEngine.js";
import type { BotChannel } from "../../../services/bots/types.js";
import { hashTelegramChatFingerprint } from "../../../utils/telegramChatHash.js";
import type { ChatMessageItem } from "../types.js";

interface InboundMessageRawPayload {
	user_name?: string;
	from?: {
		first_name?: string;
		last_name?: string;
	};
	[key: string]: unknown;
}

function readInboundSenderName(rawPayload: unknown, fallbackName: string): string {
	if (typeof rawPayload === "object" && rawPayload !== null && !Array.isArray(rawPayload)) {
		if ("user_name" in rawPayload && typeof rawPayload.user_name === "string" && rawPayload.user_name) {
			return rawPayload.user_name;
		}
		if ("from" in rawPayload && typeof rawPayload.from === "object" && rawPayload.from !== null) {
			const first = "first_name" in rawPayload.from && typeof rawPayload.from.first_name === "string"
				? rawPayload.from.first_name
				: "";
			const last = "last_name" in rawPayload.from && typeof rawPayload.from.last_name === "string"
				? rawPayload.from.last_name
				: "";
			const joined = [first, last].filter(Boolean).join(" ");
			if (joined) return joined;
		}
	}
	return fallbackName;
}

/**
 * Хронологическая история сообщений для выбранного контакта.
 */
export async function fetchInboxMessages(
	orgId: string,
	senderId: string,
	channel: BotChannel = "telegram",
	existingTx?: TenantDb,
): Promise<{
	messages: ChatMessageItem[];
	patient: { id: string; fullName: string; phone: string | null } | null;
	intercept: { isIntercepted: boolean; interceptedBy: string | null; interceptedAt: string | null };
}> {
	const loadMessages = async (tx: TenantDb) => {
		// 1. Входящие сообщения (строго в рамках выбранного канала, чтобы TG и VK senderId не смешивались)
		const inboundRows = await tx
			.select()
			.from(messengerInboundEvents)
			.where(
				and(
					eq(messengerInboundEvents.organizationId, orgId),
					eq(messengerInboundEvents.channel, channel),
					eq(messengerInboundEvents.externalChatId, senderId),
				),
			)
			.orderBy(desc(messengerInboundEvents.createdAt))
			.limit(100);

		// 2. Ищем пациента для получения исходящих ответов.
		// Связывание выполняется строго через messenger_inbound_events или dente_telegram_chat_links,
		// без поиска по техническим маркерам в клинических заметках patients.notes (Мандат 8ap).
		const inboundsWithPatient = inboundRows.filter((ib) => ib.patientId);
		let resolvedPatientId = inboundsWithPatient[0]?.patientId ?? null;

		if (!resolvedPatientId && channel === "telegram") {
			const chatFingerprint = hashTelegramChatFingerprint(senderId);
			const [link] = await tx
				.select({ subjectId: denteTelegramChatLinks.subjectId })
				.from(denteTelegramChatLinks)
				.where(
					and(
						eq(denteTelegramChatLinks.organizationId, orgId),
						or(
							eq(denteTelegramChatLinks.chatFingerprint, chatFingerprint),
							eq(denteTelegramChatLinks.chatTransportRef, senderId),
						),
						eq(denteTelegramChatLinks.status, "active"),
					),
				)
				.limit(1);
			if (link) {
				resolvedPatientId = link.subjectId;
			}
		}

		// Телефонный матч разрешён ТОЛЬКО для whatsapp по полному E.164 при единственном совпадении (count === 1).
		const normalizedWhatsappE164 =
			channel === "whatsapp" ? normalizePhoneToE164(senderId.trim()) : null;
		const validWhatsappE164 =
			normalizedWhatsappE164 && /^\+\d{10,15}$/.test(normalizedWhatsappE164)
				? normalizedWhatsappE164
				: null;

		let resolvedPatient: (typeof patients.$inferSelect) | null = null;
		if (resolvedPatientId) {
			const [matched] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, resolvedPatientId)))
				.limit(1);
			resolvedPatient = matched || null;
		} else if (validWhatsappE164) {
			const waDigits = validWhatsappE164.slice(1);
			const candidates = await tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						or(
							inArray(patients.phone, [validWhatsappE164, waDigits]),
							sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g') = ${waDigits}`,
						),
					),
				)
				.limit(2);
			const exactE164Matches = candidates.filter((candidate) => {
				const candE164 = normalizePhoneToE164(candidate.phone?.trim());
				return candE164 === validWhatsappE164;
			});
			resolvedPatient = exactE164Matches.length === 1 ? (exactE164Matches[0] ?? null) : null;
		}

		let outboundRows: (typeof communicationEvents.$inferSelect)[] = [];
		if (resolvedPatient) {
			outboundRows = await tx
				.select()
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, orgId),
						eq(communicationEvents.patientId, resolvedPatient.id),
						// В тред конкретного мессенджера попадают только его же каналы,
						// иначе SMS-уведомления загрязняют переписку в Telegram/WhatsApp.
						eq(communicationEvents.channel, channel),
					),
				)
				.orderBy(desc(communicationEvents.createdAt))
				.limit(100);
		}

		return {
			inbounds: inboundRows,
			patient: resolvedPatient,
			outbounds: outboundRows,
		};
	};

	const { inbounds, patient, outbounds } = existingTx
		? await loadMessages(existingTx)
		: await withTenantReadCtx(orgId, loadMessages);

	// 3. Формируем единый упорядоченный таймлайн
	const messages: ChatMessageItem[] = [];

	for (const ib of inbounds) {
		const name = readInboundSenderName(ib.rawPayload, patient?.fullName?.trim() || "");

		messages.push({
			id: ib.id,
			channel: ib.channel,
			senderId: ib.externalChatId,
			direction: "inbound",
			sender: "patient",
			senderName: name,
			text: ib.messageText || "",
			createdAt: (ib.createdAt || new Date()).toISOString(),
		});
	}

	for (const ob of outbounds) {
		const isOperator = Boolean(ob.actorUserId);
		messages.push({
			id: ob.id,
			channel: ob.channel,
			senderId,
			direction: "outbound",
			sender: isOperator ? "operator" : "bot",
			senderName: isOperator ? "Оператор клиники" : "Ассистент DENTE",
			text: ob.message,
			createdAt: (ob.createdAt || new Date()).toISOString(),
		});
	}

	messages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

	const raw = omnichannelBotEngine.getChatInterceptInfo(channel, orgId, senderId);
	const intercept = { isIntercepted: raw.isIntercepted, interceptedBy: raw.interceptedBy ?? null, interceptedAt: ("interceptedAt" in raw && typeof raw.interceptedAt === "string") ? raw.interceptedAt : null };

	return {
		messages,
		patient: patient
			? {
					id: patient.id,
					fullName: patient.fullName,
					phone: patient.phone,
				}
			: null,
		intercept,
	};
}
