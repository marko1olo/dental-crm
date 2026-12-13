/**
 * smartChannelResolver.ts — Каскадный выбор оптимального канала связи для пациента (`channel: "auto"`).
 * Порядок каскада: push (если поддерживается) -> telegram -> max -> whatsapp -> vk -> sms (и email при явном запросе).
 */

import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { patientCommunicationConsents } from "../../../db/schema.js";
import {
	type ChannelCredentialSet,
	type CommunicationChannelCode,
	type CommunicationConsentScope,
} from "../../communications/channelRouter.js";
import { resolveRecipientAddress } from "../../communications/dispatch/channelAdapters.js";

export type RequestedDispatchChannel = CommunicationChannelCode | "auto" | "push";

export const DEFAULT_AUTO_CHANNEL_ORDER: readonly RequestedDispatchChannel[] = [
	"push",
	"telegram",
	"max",
	"whatsapp",
	"vk",
	"sms",
];

function isChannelCredsAvailable(
	channel: CommunicationChannelCode,
	credentials: ChannelCredentialSet,
): boolean {
	switch (channel) {
		case "telegram":
			return Boolean(credentials.telegramBotToken);
		case "max":
			return Boolean(credentials.maxBotToken);
		case "whatsapp":
			return Boolean(credentials.whatsapp || credentials.whatsappBridge);
		case "vk":
			return Boolean(credentials.vkGroupToken);
		case "sms":
			return Boolean(credentials.sms);
		case "email":
			return Boolean(credentials.smtp);
		default:
			return false;
	}
}

export function buildCompactSmsFallback(
	body: string,
	maxLength = 134,
): string {
	const singleLine = body.replace(/\s+/g, " ").trim();
	if (singleLine.length <= maxLength) {
		return singleLine;
	}
	const slice = singleLine.slice(0, maxLength - 1);
	const lastSpace = slice.lastIndexOf(" ");
	const trimmed =
		lastSpace >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
	return `${trimmed}…`;
}

export interface ResolvedPatientChannel {
	readonly ok: true;
	readonly channel: CommunicationChannelCode;
	readonly recipientAddress: string;
}

export interface UnresolvedPatientChannel {
	readonly ok: false;
	readonly reason: string;
}

export async function resolveBestChannelForPatient(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly patientId: string;
		readonly requestedChannel: RequestedDispatchChannel;
		readonly scope: CommunicationConsentScope;
		readonly credentials: ChannelCredentialSet;
		readonly allowUnconfiguredFallback?: boolean | undefined;
		readonly rfMessengersOnly?: boolean | undefined;
	},
): Promise<ResolvedPatientChannel | UnresolvedPatientChannel> {
	const rfOnly =
		params.rfMessengersOnly ?? params.credentials.rfMessengersOnly === true;
	const isBlockedByRfOnly = (ch: RequestedDispatchChannel): boolean =>
		rfOnly && (ch === "whatsapp" || ch === "telegram");

	if (
		params.requestedChannel !== "auto" &&
		params.requestedChannel !== "push" &&
		isBlockedByRfOnly(params.requestedChannel)
	) {
		return {
			ok: false,
			reason:
				"Режим «Только отечественные каналы» (rfMessengersOnly): отправка через WhatsApp и Telegram отключена. Используйте MAX, VK или SMS.",
		};
	}
	const consentRows = await tx
		.select({
			channel: patientCommunicationConsents.channel,
			scope: patientCommunicationConsents.scope,
			state: patientCommunicationConsents.state,
		})
		.from(patientCommunicationConsents)
		.where(
			and(
				eq(patientCommunicationConsents.organizationId, params.organizationId),
				eq(patientCommunicationConsents.patientId, params.patientId),
			),
		);

	const candidates: readonly RequestedDispatchChannel[] =
		params.requestedChannel === "auto"
			? DEFAULT_AUTO_CHANNEL_ORDER
			: params.requestedChannel === "push"
				? ["push", "telegram", "max", "whatsapp", "vk", "sms"]
				: [params.requestedChannel];

	const reasons: string[] = [];

	for (const candidate of candidates) {
		// В текущей схеме PG18 enum communication_channel нет push-канала — каскад честно идёт в мессенджеры/SMS
		if (candidate === "push" || candidate === "auto") {
			continue;
		}
		if (isBlockedByRfOnly(candidate)) {
			reasons.push(`${candidate}: отключено режимом только отечественных каналов`);
			continue;
		}
		const concreteChannel: CommunicationChannelCode = candidate;
		const consentState = consentRows.find(
			(c) => c.channel === concreteChannel && c.scope === params.scope,
		)?.state;

		if (consentState === "revoked") {
			reasons.push(`${concreteChannel}: согласие отозвано`);
			continue;
		}
		if (params.scope === "marketing" && consentState !== "granted") {
			reasons.push(`${concreteChannel}: нет явного согласия на маркетинг`);
			continue;
		}

		// Проверка наличия учётных данных канала на клинике (для auto-каскада пропускаем ненастроенные,
		// если не разрешён fallback без проверки провайдера)
		if (
			params.requestedChannel === "auto" &&
			!params.allowUnconfiguredFallback &&
			!isChannelCredsAvailable(concreteChannel, params.credentials)
		) {
			reasons.push(`${concreteChannel}: канал не настроен`);
			continue;
		}

		const resolved = await resolveRecipientAddress(
			params.organizationId,
			concreteChannel,
			params.patientId,
			tx,
		);
		if (!resolved.address) {
			reasons.push(`${concreteChannel}: ${resolved.reason ?? "нет адреса"}`);
			continue;
		}

		return {
			ok: true,
			channel: concreteChannel,
			recipientAddress: resolved.address,
		};
	}

	return {
		ok: false,
		reason:
			reasons.length > 0
				? `Не найден доступный канал доставки: ${reasons.join("; ")}`
				: "Не найден доступный канал доставки пациенту.",
	};
}
