import {
	type IntercomAck,
	intercomAckSchema,
	type IntercomPresetKey,
	intercomPresetKeySchema,
	type PatientCardAttachment,
	patientCardAttachmentSchema,
	type StaffChatChannel,
	staffChatChannelTypeSchema,
	type StaffChatMessage,
	staffChatMessageTypeSchema,
	type StaffChatUrgency,
	staffChatUrgencySchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { toPlainRecordOrNull } from "../../lib/safeHttpJson.js";
import type { TenantDb } from "../rls.js";
import { staffChatChannels, type staffChatMessages } from "../schema.js";

const intercomAcksArraySchema = z.array(intercomAckSchema);

export class StaffChatChannelNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "ChannelNotFound";
	constructor(message = "Канал или личный диалог не найден.") {
		super(message);
		this.name = "StaffChatChannelNotFoundError";
	}
}

export class StaffChatAccessDeniedError extends Error {
	readonly statusCode = 403;
	readonly code = "Forbidden";
	constructor(message = "Доступ к личному диалогу других сотрудников запрещён.") {
		super(message);
		this.name = "StaffChatAccessDeniedError";
	}
}

export class StaffChatValidationError extends Error {
	readonly statusCode = 400;
	readonly code = "ValidationError";
	constructor(message: string) {
		super(message);
		this.name = "StaffChatValidationError";
	}
}

export class StaffChatEntityNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "NotFound";
	constructor(message: string) {
		super(message);
		this.name = "StaffChatEntityNotFoundError";
	}
}

export async function assertChannelAccessInDb(
	executor: TenantDb,
	organizationId: string,
	channelId: string,
	currentUserId?: string | null,
): Promise<typeof staffChatChannels.$inferSelect> {
	const [channel] = await executor
		.select()
		.from(staffChatChannels)
		.where(
			and(
				eq(staffChatChannels.organizationId, organizationId),
				eq(staffChatChannels.id, channelId),
			),
		)
		.limit(1);

	if (!channel) {
		throw new StaffChatChannelNotFoundError();
	}

	if (channel.type === "direct") {
		if (
			!currentUserId ||
			(channel.directUser1Id !== currentUserId &&
				channel.directUser2Id !== currentUserId)
		) {
			throw new StaffChatAccessDeniedError();
		}
	}

	return channel;
}

export function mapStaffChatMessageRow(
	m: typeof staffChatMessages.$inferSelect,
): StaffChatMessage {
	const parsedMessageType = staffChatMessageTypeSchema.safeParse(m.messageType);
	const parsedUrgency = staffChatUrgencySchema.safeParse(m.urgency);
	const parsedAttachment = m.patientAttachment
		? patientCardAttachmentSchema.safeParse(m.patientAttachment)
		: null;
	const parsedPreset = m.intercomPreset
		? intercomPresetKeySchema.safeParse(m.intercomPreset)
		: null;
	const parsedAcks = Array.isArray(m.intercomAcks)
		? intercomAcksArraySchema.safeParse(m.intercomAcks)
		: null;
	const readByStaffIds = Array.isArray(m.readByStaffIds)
		? m.readByStaffIds.filter((id): id is string => typeof id === "string")
		: [];

	return {
		id: m.id,
		organizationId: m.organizationId,
		channelId: m.channelId,
		senderUserId: m.senderUserId,
		senderName: m.senderName,
		senderRole: m.senderRole,
		messageType: parsedMessageType.success ? parsedMessageType.data : "text",
		content: m.content,
		urgency: parsedUrgency.success ? parsedUrgency.data : "normal",
		pinned: m.pinned,
		patientAttachment: parsedAttachment?.success ? parsedAttachment.data : null,
		intercomPreset: parsedPreset?.success ? parsedPreset.data : null,
		targetAudience: m.targetAudience ?? null,
		intercomAcks: parsedAcks?.success ? parsedAcks.data : [],
		metadata: toPlainRecordOrNull(m.metadata),
		readByStaffIds,
		createdAt: m.createdAt.toISOString(),
	};
}

export function mapStaffChatChannelRow(
	ch: typeof staffChatChannels.$inferSelect,
	overrides?: {
		name?: string;
		description?: string | null;
		unreadCount?: number;
		lastMessage?: StaffChatMessage | null;
	},
): StaffChatChannel {
	const parsedChannelType = staffChatChannelTypeSchema.safeParse(ch.type);
	return {
		id: ch.id,
		organizationId: ch.organizationId,
		type: parsedChannelType.success ? parsedChannelType.data : "channel",
		slug: ch.slug,
		name: overrides?.name ?? ch.name,
		description:
			overrides?.description !== undefined ? overrides.description : ch.description,
		icon: ch.icon,
		isDefault: ch.isDefault,
		directUser1Id: ch.directUser1Id,
		directUser2Id: ch.directUser2Id,
		unreadCount: overrides?.unreadCount ?? 0,
		lastMessage: overrides?.lastMessage ?? null,
		createdAt: ch.createdAt.toISOString(),
		updatedAt: ch.updatedAt ? ch.updatedAt.toISOString() : undefined,
	};
}
