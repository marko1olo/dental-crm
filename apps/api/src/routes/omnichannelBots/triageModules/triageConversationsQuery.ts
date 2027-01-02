import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { normalizePhoneToE164 } from "@dental/shared";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import {
	communicationEvents,
	crmLeads,
	messengerInboundEvents,
	patients,
} from "../../../db/schema.js";
import { denteTelegramChatLinks } from "../../../db/schema/communications/channelsSchema.js";
import { formatBotChannelPlaceholderName } from "../../../services/bots/channelLabels.js";
import { omnichannelBotEngine } from "../../../services/bots/OmnichannelBotEngine.js";
import type { BotChannel } from "../../../services/bots/types.js";
import { hashTelegramChatFingerprint } from "../../../utils/telegramChatHash.js";
import type { InboxConversation } from "../types.js";

interface InboundRawPayload {
	sourceType?: string;
	sourceKind?: string;
	provider?: string;
	isPersonal?: boolean;
	user_name?: string;
	from?: {
		first_name?: string;
		last_name?: string;
	};
	senderData?: {
		senderName?: string;
	};
	[key: string]: unknown;
}

function parseBotChannel(raw: string | null | undefined): BotChannel {
	if (raw === "vk" || raw === "whatsapp" || raw === "max" || raw === "telegram") {
		return raw;
	}
	return "telegram";
}

function toInboundRawPayload(raw: unknown): InboundRawPayload {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {};
	}
	const out: InboundRawPayload = {};
	for (const [key, value] of Object.entries(raw)) {
		out[key] = value;
	}
	return out;
}

const MAX_CHAT_LINKS_LOOKUP = 500;
const MAX_PATIENTS_LOOKUP = 500;
const MAX_LEADS_LOOKUP = 500;

function normalizeWhatsappE164(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	const digits = trimmed.replace(/\D/g, "");
	if (digits.length < 10) return null;
	const normalized = normalizePhoneToE164(trimmed);
	return normalized && /^\+\d{10,15}$/.test(normalized) ? normalized : null;
}

function buildUniqueE164Map<T extends { phone: string | null }>(
	rows: readonly T[],
): Map<string, T> {
	const counts = new Map<string, number>();
	const firstByE164 = new Map<string, T>();
	for (const row of rows) {
		const e164 = normalizeWhatsappE164(row.phone);
		if (!e164) continue;
		counts.set(e164, (counts.get(e164) ?? 0) + 1);
		if (!firstByE164.has(e164)) {
			firstByE164.set(e164, row);
		}
	}
	const unique = new Map<string, T>();
	for (const [e164, row] of firstByE164.entries()) {
		if (counts.get(e164) === 1) {
			unique.set(e164, row);
		}
	}
	return unique;
}

type ClinicPatientRecord = {
	id: string;
	fullName: string;
	phone: string | null;
};

async function loadInboxDataFromTx(tx: TenantDb, orgId: string) {
	// 1. Получаем входящие события мессенджеров за последнее время
	const inboundEvents = await tx
		.select()
		.from(messengerInboundEvents)
		.where(eq(messengerInboundEvents.organizationId, orgId))
		.orderBy(desc(messengerInboundEvents.createdAt))
		.limit(200);

	// 2. Получаем исходящие события коммуникаций
	const outboundEvents = await tx
		.select()
		.from(communicationEvents)
		.where(
			and(
				eq(communicationEvents.organizationId, orgId),
				inArray(communicationEvents.channel, ["telegram", "vk", "whatsapp", "max"]),
			),
		)
		.orderBy(desc(communicationEvents.createdAt))
		.limit(200);

	// 3. Собираем известные идентификаторы пациентов и телефоны из активных диалогов (DEF-17-08)
	const patientIds = new Set<string>();
	for (const e of inboundEvents) {
		if (e.patientId) patientIds.add(e.patientId);
	}
	for (const e of outboundEvents) {
		if (e.patientId) patientIds.add(e.patientId);
	}

	// Загружаем только релевантные активные связки Telegram-чатов по senderId / chatFingerprint / patientId
	// (без слепого .limit(500) на всей таблице клиники).
	const tgSenderIds = new Set<string>();
	const tgFingerprints = new Set<string>();
	for (const evt of inboundEvents) {
		if (parseBotChannel(evt.channel) !== "telegram" || !evt.externalChatId) continue;
		tgSenderIds.add(evt.externalChatId);
		tgFingerprints.add(hashTelegramChatFingerprint(evt.externalChatId));
	}
	const tgPatientIds = new Set<string>();
	for (const evt of outboundEvents) {
		if (parseBotChannel(evt.channel) === "telegram" && evt.patientId) {
			tgPatientIds.add(evt.patientId);
		}
	}

	const tgLinkConds: SQL[] = [];
	if (tgSenderIds.size > 0) {
		tgLinkConds.push(inArray(denteTelegramChatLinks.chatTransportRef, Array.from(tgSenderIds)));
	}
	if (tgFingerprints.size > 0) {
		tgLinkConds.push(inArray(denteTelegramChatLinks.chatFingerprint, Array.from(tgFingerprints)));
	}
	if (tgPatientIds.size > 0) {
		tgLinkConds.push(inArray(denteTelegramChatLinks.subjectId, Array.from(tgPatientIds)));
	}

	const chatLinks =
		tgLinkConds.length > 0
			? await tx
					.select({
						subjectId: denteTelegramChatLinks.subjectId,
						chatTransportRef: denteTelegramChatLinks.chatTransportRef,
						chatFingerprint: denteTelegramChatLinks.chatFingerprint,
					})
					.from(denteTelegramChatLinks)
					.where(
						and(
							eq(denteTelegramChatLinks.organizationId, orgId),
							eq(denteTelegramChatLinks.subjectType, "patient"),
							eq(denteTelegramChatLinks.status, "active"),
							or(...tgLinkConds),
						),
					)
					.orderBy(desc(denteTelegramChatLinks.lastUpdateAt), desc(denteTelegramChatLinks.id))
					.limit(MAX_CHAT_LINKS_LOOKUP)
			: [];

	const chatRefToPatientId = new Map<string, string>();
	const chatFingerprintToPatientId = new Map<string, string>();
	const patientIdToChatRef = new Map<string, string>();
	for (const cl of chatLinks) {
		if (!cl.subjectId) continue;
		if (cl.chatFingerprint && !chatFingerprintToPatientId.has(cl.chatFingerprint)) {
			chatFingerprintToPatientId.set(cl.chatFingerprint, cl.subjectId);
		}
		if (cl.chatTransportRef) {
			if (!chatRefToPatientId.has(cl.chatTransportRef)) {
				chatRefToPatientId.set(cl.chatTransportRef, cl.subjectId);
			}
			// Keep the newest active Telegram chat link per patient (rows are ordered DESC by lastUpdateAt, id).
			if (!patientIdToChatRef.has(cl.subjectId)) {
				patientIdToChatRef.set(cl.subjectId, cl.chatTransportRef);
			}
		}
		patientIds.add(cl.subjectId);
	}

	// Телефонный матч разрешён ТОЛЬКО для телефонных каналов (whatsapp) и ТОЛЬКО по полному E.164
	// (Telegram/VK/MAX senderId — это идентификаторы мессенджера, а не телефоны; slice(-10) запрещён).
	const searchPhonesE164 = new Set<string>();
	for (const evt of inboundEvents) {
		if (parseBotChannel(evt.channel) !== "whatsapp") continue;
		const e164 = normalizeWhatsappE164(evt.externalChatId);
		if (e164) {
			searchPhonesE164.add(e164);
		}
	}

	const patientIdList = Array.from(patientIds);
	const phoneE164List = Array.from(searchPhonesE164);
	let clinicPatients: ClinicPatientRecord[] = [];

	if (patientIdList.length > 0) {
		const byIds = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					inArray(patients.id, patientIdList),
				),
			)
			.limit(MAX_PATIENTS_LOOKUP);
		clinicPatients = byIds;
	}

	const phoneCandidates: ClinicPatientRecord[] = [];
	const e164DigitsList = phoneE164List.map((e164) => e164.slice(1));
	if (phoneE164List.length > 0) {
		const rawPhoneVariants = new Set<string>();
		for (const e164 of phoneE164List) {
			rawPhoneVariants.add(e164);
			rawPhoneVariants.add(e164.slice(1));
		}
		const byPhones = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					or(
						inArray(patients.phone, Array.from(rawPhoneVariants)),
						inArray(sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g')`, e164DigitsList),
					),
				),
			)
			.limit(MAX_PATIENTS_LOOKUP);
		for (const p of byPhones) {
			if (normalizeWhatsappE164(p.phone)) {
				phoneCandidates.push(p);
				if (!clinicPatients.some((cp) => cp.id === p.id)) {
					clinicPatients.push(p);
				}
			}
		}
	}

	const patientMap = new Map<string, ClinicPatientRecord>();
	for (const p of clinicPatients) {
		patientMap.set(p.id, p);
	}
	const patientPhoneMap = buildUniqueE164Map(phoneCandidates);

	// 4. Получаем список лидов клиники только по точному E.164 для whatsapp-диалогов
	let leads: {
		id: string;
		name: string | null;
		patientName: string | null;
		phone: string | null;
		source: string | null;
		status: string;
	}[] = [];

	if (phoneE164List.length > 0) {
		const rawPhoneVariants = new Set<string>();
		for (const e164 of phoneE164List) {
			rawPhoneVariants.add(e164);
			rawPhoneVariants.add(e164.slice(1));
		}
		leads = await tx
			.select({
				id: crmLeads.id,
				name: crmLeads.name,
				patientName: crmLeads.patientName,
				phone: crmLeads.phone,
				source: crmLeads.source,
				status: crmLeads.status,
			})
			.from(crmLeads)
			.where(
				and(
					eq(crmLeads.organizationId, orgId),
					or(
						inArray(crmLeads.phone, Array.from(rawPhoneVariants)),
						inArray(sql`regexp_replace(coalesce(${crmLeads.phone}, ''), '[^0-9]', '', 'g')`, e164DigitsList),
					),
				),
			)
			.limit(MAX_LEADS_LOOKUP);
	}

	return {
		inboundEvents,
		outboundEvents,
		chatRefToPatientId,
		chatFingerprintToPatientId,
		patientIdToChatRef,
		patientMap,
		patientPhoneMap,
		leads,
	};
}

/**
 * Получение списка активных диалогов во всех мессенджерах (Telegram, VK, WhatsApp, MAX).
 */
export async function fetchInboxConversations(
	orgId: string,
	existingTx?: TenantDb,
): Promise<{ conversations: InboxConversation[] }> {
	const {
		inboundEvents,
		outboundEvents,
		chatRefToPatientId,
		chatFingerprintToPatientId,
		patientIdToChatRef,
		patientMap,
		patientPhoneMap,
		leads,
	} = existingTx
		? await loadInboxDataFromTx(existingTx, orgId)
		: await withTenantReadCtx(orgId, (tx) => loadInboxDataFromTx(tx, orgId));

	const leadPhoneMap = buildUniqueE164Map(leads);

	// Агрегируем диалоги по ключу: `${channel}:${senderId}`
	const convMap = new Map<string, InboxConversation>();
	const patientChannelToExternalChatId = new Map<string, string>();

	for (const evt of inboundEvents) {
		const channel = parseBotChannel(evt.channel);
		const senderId = evt.externalChatId;
		const key = `${channel}:${senderId}`;

		// Ищем пациента
		const rawPayload = toInboundRawPayload(evt.rawPayload);
		const rawSourceType = rawPayload.sourceType || rawPayload.sourceKind || rawPayload.provider;
		let sourceBadge = "TG Бот";
		let sourceType = "tg_bot";

		if (channel === "telegram") {
			if (rawSourceType === "account" || rawSourceType === "tg_account" || rawPayload.isPersonal) {
				sourceBadge = "TG Аккаунт";
				sourceType = "tg_account";
			} else {
				sourceBadge = "TG Бот";
				sourceType = "tg_bot";
			}
		} else if (channel === "vk") {
			if (rawSourceType === "account" || rawSourceType === "vk_account" || rawPayload.isPersonal) {
				sourceBadge = "VK Аккаунт";
				sourceType = "vk_account";
			} else {
				sourceBadge = "VK Группа";
				sourceType = "vk_group";
			}
		} else if (channel === "whatsapp") {
			if (rawSourceType === "cloud_api" || rawSourceType === "waba" || rawSourceType === "wa_waba") {
				sourceBadge = "WA WABA";
				sourceType = "wa_waba";
			} else {
				sourceBadge = "WA Телефон";
				sourceType = "wa_phone";
			}
		} else if (channel === "max") {
			sourceBadge = "MAX";
			sourceType = "max_bot";
		}

		const senderName =
			rawPayload.user_name ||
			[rawPayload.from?.first_name, rawPayload.from?.last_name].filter(Boolean).join(" ") ||
			rawPayload.senderData?.senderName ||
			null;

		const phoneKey = channel === "whatsapp" ? normalizeWhatsappE164(senderId) : null;

		let matchedPatient = evt.patientId ? patientMap.get(evt.patientId) : undefined;
		const linkedPatientId =
			channel === "telegram"
				? (chatRefToPatientId.get(senderId) ??
					chatFingerprintToPatientId.get(hashTelegramChatFingerprint(senderId)))
				: undefined;
		if (!matchedPatient && linkedPatientId) {
			matchedPatient = patientMap.get(linkedPatientId);
		}
		if (!matchedPatient && phoneKey) {
			matchedPatient = patientPhoneMap.get(phoneKey);
		}

		// Запоминаем externalChatId для сопоставления исходящих тредов (DEF-101: VK, MAX, Telegram)
		const resolvedPatId = matchedPatient?.id || evt.patientId;
		if (resolvedPatId && senderId) {
			patientChannelToExternalChatId.set(`${channel}:${resolvedPatId}`, senderId);
		}

		// Ищем лид
		const matchedLead = phoneKey ? leadPhoneMap.get(phoneKey) : undefined;

		const interceptInfo = omnichannelBotEngine.getChatInterceptInfo(channel, orgId, senderId);

		if (!convMap.has(key)) {
			convMap.set(key, {
				key,
				channel,
				senderId,
				senderName: senderName || matchedPatient?.fullName || formatBotChannelPlaceholderName(channel),
				patientId: matchedPatient?.id || null,
				patientName: matchedPatient?.fullName || senderName || formatBotChannelPlaceholderName(channel),
				phone: matchedPatient?.phone || matchedLead?.phone || null,
				lastMessage: evt.messageText || "[Сообщение]",
				lastMessageAt: (evt.createdAt || new Date()).toISOString(),
				lastMessageDirection: "inbound",
				unreadCount: 1,
				isIntercepted: interceptInfo.isIntercepted,
				interceptedBy: interceptInfo.interceptedBy,
				leadId: matchedLead?.id || null,
				leadStatus: matchedLead?.status || null,
				sourceBadge,
				sourceType,
				needsPatientLink: !matchedPatient,
			});
		} else {
			const current = convMap.get(key);
			if (current) {
				current.unreadCount++;
				if (new Date(evt.createdAt).getTime() > new Date(current.lastMessageAt).getTime()) {
					current.lastMessage = evt.messageText || "[Сообщение]";
					current.lastMessageAt = evt.createdAt.toISOString();
					current.lastMessageDirection = "inbound";
				}
			}
		}
	}

	// Учитываем также исходящие сообщения в последнем сообщении
	for (const out of outboundEvents) {
		if (!out.patientId) continue;
		const channel = parseBotChannel(out.channel);
		const p = patientMap.get(out.patientId);
		if (!p) continue;

		let senderId: string | null = null;
		const linkedChatRef = patientIdToChatRef.get(p.id);
		const knownExternalId = patientChannelToExternalChatId.get(`${channel}:${p.id}`);
		if (channel === "telegram" && linkedChatRef) {
			senderId = linkedChatRef;
		} else if (knownExternalId) {
			senderId = knownExternalId;
		} else if (channel === "whatsapp" && p.phone) {
			const waE164 = normalizeWhatsappE164(p.phone);
			senderId = waE164 ? waE164.slice(1) : p.phone.replace(/\D/g, "") || null;
		}
		if (!senderId) continue;

		const key = `${channel}:${senderId}`;
		const interceptInfo = omnichannelBotEngine.getChatInterceptInfo(channel, orgId, senderId);

		let sourceBadge = "TG Бот";
		let sourceType = "tg_bot";
		if (channel === "telegram") {
			sourceBadge = "TG Бот";
			sourceType = "tg_bot";
		} else if (channel === "vk") {
			sourceBadge = "VK Группа";
			sourceType = "vk_group";
		} else if (channel === "whatsapp") {
			const outProvider = (out.providerName ?? "").trim().toLowerCase();
			if (outProvider === "cloud_api" || outProvider === "waba" || outProvider === "wa_waba") {
				sourceBadge = "WA WABA";
				sourceType = "wa_waba";
			} else {
				sourceBadge = "WA Телефон";
				sourceType = "wa_phone";
			}
		} else if (channel === "max") {
			sourceBadge = "MAX";
			sourceType = "max_bot";
		}

		if (!convMap.has(key)) {
			convMap.set(key, {
				key,
				channel,
				senderId,
				senderName: p.fullName,
				patientId: p.id,
				patientName: p.fullName,
				phone: p.phone,
				lastMessage: out.message,
				lastMessageAt: (out.createdAt || new Date()).toISOString(),
				lastMessageDirection: "outbound",
				unreadCount: 0,
				isIntercepted: interceptInfo.isIntercepted,
				interceptedBy: interceptInfo.interceptedBy,
				leadId: null,
				leadStatus: null,
				sourceBadge,
				sourceType,
				needsPatientLink: false,
			});
		} else {
			const current = convMap.get(key);
			if (current) {
				if (new Date(out.createdAt).getTime() > new Date(current.lastMessageAt).getTime()) {
					current.lastMessage = out.message;
					current.lastMessageAt = out.createdAt.toISOString();
					current.lastMessageDirection = "outbound";
				}
			}
		}
	}

	// Сортируем диалоги по времени последнего сообщения
	const conversations = Array.from(convMap.values()).sort(
		(a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
	);

	return { conversations };
}
