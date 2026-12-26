export type BotChannel = "telegram" | "vk" | "whatsapp" | "max";

export type InboxStatusFilter = "all" | "intercepted" | "bot" | "unlinked";

export interface InboxConversation {
	key: string;
	channel: BotChannel;
	senderId: string;
	senderName: string;
	patientId: string | null;
	patientName: string;
	phone: string | null;
	lastMessage: string;
	lastMessageAt: string;
	lastMessageDirection: "inbound" | "outbound";
	unreadCount: number;
	isIntercepted: boolean;
	interceptedBy: string | null;
	leadId: string | null;
	leadStatus: string | null;
	sourceBadge?: string;
	sourceType?: string;
	needsPatientLink?: boolean | undefined;
}

export function isConversationUnlinked(
	conv: Pick<InboxConversation, "patientId" | "needsPatientLink">,
): boolean {
	return Boolean(conv.needsPatientLink) || !conv.patientId;
}

export function filterInboxConversations(
	conversations: readonly InboxConversation[],
	filters: {
		readonly channelFilter: "all" | BotChannel;
		readonly statusFilter: InboxStatusFilter;
		readonly searchQuery: string;
	},
): InboxConversation[] {
	const q = filters.searchQuery.toLowerCase().trim();
	return conversations.filter((c) => {
		if (filters.channelFilter !== "all" && c.channel !== filters.channelFilter) return false;
		if (filters.statusFilter === "intercepted" && !c.isIntercepted) return false;
		if (filters.statusFilter === "bot" && c.isIntercepted) return false;
		if (filters.statusFilter === "unlinked" && !isConversationUnlinked(c)) return false;
		if (q) {
			const matchName =
				c.patientName.toLowerCase().includes(q) ||
				c.senderName.toLowerCase().includes(q);
			const matchPhone = c.phone ? c.phone.includes(q) : false;
			const matchSender = c.senderId.toLowerCase().includes(q);
			const matchMsg = c.lastMessage.toLowerCase().includes(q);
			if (!matchName && !matchPhone && !matchSender && !matchMsg) return false;
		}
		return true;
	});
}

export interface ChatMessageItem {
	id: string;
	channel: string;
	senderId: string;
	direction: "inbound" | "outbound";
	sender: "patient" | "bot" | "operator";
	senderName: string;
	text: string;
	actionExecuted?: string;
	createdAt: string;
}

export interface SourceBadgeInfo {
	name: string;
	badge: string;
	color: string;
	bgColor: string;
	borderColor: string;
}

export interface OmnichannelOperatorDeskProps {
	className?: string;
	onOpenPatientCard?: (patientId: string) => void;
	onBookAppointment?: (patient: {
		patientId: string | null;
		patientName: string;
		phone: string | null;
	}) => void;
}

export interface DoctorOption {
	id: string;
	fullName: string;
}

export interface QuickReplyTemplate {
	label: string;
	text: string;
}
