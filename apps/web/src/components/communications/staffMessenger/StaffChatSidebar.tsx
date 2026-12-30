import {
	Bell, Headphones, Hospital, MessageSquare, Radio, User, Users, Volume2,
} from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import { StaffChatMembersList } from "./StaffChatMembersList";
import type { StaffChatSidebarProps } from "./types";

export const StaffChatSidebar: React.FC<StaffChatSidebarProps> = ({
	channels, activeChannelId, members, mobileView,
	onSelectChannel, onOpenDirectChat, onPlayChimeTest,
}) => {
	const clinicChannels = channels.filter((c) => c.type === "channel");
	const directChannels = channels.filter((c) => c.type === "direct");

	return (
		<div
			className={`w-full md:w-80 border-b md:border-b-0 md:border-r border-[var(--line)] bg-[var(--paper-soft)]/60 flex flex-col ${
				mobileView === "chat" ? "hidden md:flex" : "flex"
			}`}
		>
			<div className="p-4 border-b border-[var(--line)] flex items-center justify-between">
				<div className="flex items-center gap-2">
					<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] border border-[var(--line)] flex items-center justify-center text-[var(--teal-text)]">
						<Radio size={16} />
					</div>
					<div>
						<h3 className="text-sm font-bold text-[var(--ink)]">Персонал и интерком</h3>
						<div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)] font-medium">
							<span>Каналы клиники</span>
						</div>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onPlayChimeTest}
					title="Тест звукового оповещения интеркома"
					aria-label="Тест звука интеркома"
					className="!px-2"
					leftIcon={<Volume2 className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>

			<div className="flex-1 overflow-y-auto p-3 space-y-4">
				<div>
					<div className="text-[11px] font-semibold text-[var(--muted)] px-2 mb-1.5 flex items-center justify-between">
						<span>Каналы клиники</span>
						<span className="text-[10px] bg-[var(--paper-soft)] border border-[var(--line)] px-1.5 py-0.5 rounded text-[var(--ink)] font-bold">
							{clinicChannels.length}
						</span>
					</div>
					<div className="space-y-1">
						{clinicChannels.map((ch) => {
							const isActive = ch.id === activeChannelId;
							return (
								<DenteButton
									key={ch.id}
									type="button"
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => onSelectChannel(ch.id)}
									className={`staff-chat-channel-btn !w-full !justify-between ${isActive ? "active !border-[var(--primary)]/30 !bg-[var(--primary)] !text-[var(--primary-fg)]" : ""}`}
									data-testid={`staff-chat-channel-${ch.slug || ch.id}`}
								>
									<div className="flex items-center gap-2.5 truncate">
										<span className={isActive ? "text-[var(--primary-fg)]" : "text-[var(--teal-text)]"}>
											{ch.slug === "general" ? <Hospital className="w-4 h-4 shrink-0" /> : ch.slug === "reception" ? <Bell className="w-4 h-4 shrink-0" /> : ch.slug === "intercom_assistants" ? <Headphones className="w-4 h-4 shrink-0" /> : <MessageSquare className="w-4 h-4 shrink-0" />}
										</span>
										<span className="truncate">#{ch.name}</span>
									</div>
									{ch.unreadCount > 0 && <span className="staff-chat-badge">{ch.unreadCount}</span>}
								</DenteButton>
							);
						})}
					</div>
				</div>

				<div>
					<div className="text-[11px] font-semibold text-[var(--muted)] px-2 mb-1.5 flex items-center justify-between">
						<span>Личные диалоги</span>
						<Users size={12} className="text-[var(--muted)]" />
					</div>
					<div className="space-y-1">
						{directChannels.map((ch) => {
							const isActive = ch.id === activeChannelId;
							return (
								<DenteButton
									key={ch.id}
									type="button"
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => onSelectChannel(ch.id)}
									className={`staff-chat-channel-btn !w-full !justify-between ${isActive ? "active !border-[var(--primary)]/30 !bg-[var(--primary)] !text-[var(--primary-fg)]" : ""}`}
								>
									<div className="flex items-center gap-2 truncate">
										<User className={`w-4 h-4 shrink-0 ${isActive ? "text-[var(--primary-fg)]" : "text-slate-400"}`} />
										<span className="truncate">{ch.name}</span>
									</div>
									{ch.unreadCount > 0 && <span className="staff-chat-badge">{ch.unreadCount}</span>}
								</DenteButton>
							);
						})}
					</div>
				</div>

				<StaffChatMembersList members={members} onOpenDirectChat={onOpenDirectChat} />
			</div>
		</div>
	);
};
