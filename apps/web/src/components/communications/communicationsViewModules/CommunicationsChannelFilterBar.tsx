import { Bell, MessageSquare, MoreHorizontal, Radio, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import { CommunicationsMoreMenu } from "./CommunicationsMoreMenu";
import type { CommunicationActiveSection, CommunicationsChannelFilterBarProps } from "./types";

const SECTIONS: { id: CommunicationActiveSection; label: string; icon: LucideIcon; testId?: string; title?: string }[] = [
	{ id: "tasks", label: "Очередь и рассылки", icon: MessageSquare },
	{ id: "omnichannel", label: "Чаты и мессенджеры", icon: MessageSquare, testId: "communications-tab-omnichannel", title: "Чаты и мессенджеры" },
	{ id: "autopilot", label: "Автопилот", icon: Zap, testId: "communications-tab-autopilot", title: "Автопилот выручки и возврата пациентов" },
	{ id: "notifications", label: "Уведомления", icon: Bell },
	{ id: "staff_chat", label: "Интерком", icon: Radio, testId: "communications-tab-staff-chat", title: "Внутренний чат клиники и интерком" },
];

export function CommunicationsChannelFilterBar({
	activeSection, onSelectSection, onOpenRecallsHub, onOpenOmnichannelHub,
	onGoToSchedule, isMoreMenuOpen, onToggleMoreMenu, onCloseMoreMenu,
}: CommunicationsChannelFilterBarProps) {
	return (
		<div className="flex items-center justify-between gap-3 min-h-[48px] max-h-[52px] pb-2.5 mb-3 border-b border-[var(--line)] w-full select-none">
			<h2 className="text-base font-bold text-[var(--ink)] m-0 shrink-0 whitespace-nowrap" title="Центр коммуникаций с пациентами: подтверждения визитов, рассылки, чаты и звонки">
				Связь с пациентами
			</h2>

			<DenteSegmented<CommunicationActiveSection>
				size="sm"
				value={activeSection}
				onChange={onSelectSection}
				ariaLabel="Каналы связи"
				className="flex-1 min-w-0 max-w-[760px] overflow-x-auto no-scrollbar"
				options={SECTIONS.map((sec) => {
					const Icon = sec.icon;
					return {
						value: sec.id,
						label: sec.label,
						icon: <Icon className="w-4 h-4 shrink-0" />,
						testId: sec.testId,
					};
				})}
			/>

			<div className="flex items-center gap-1.5 shrink-0 relative">
				{activeSection !== "omnichannel" && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenOmnichannelHub}
						data-testid="communications-omnichannel-hub-btn"
						title="Диалог с пациентом"
						leftIcon={<MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Диалог с пациентом</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleMoreMenu}
					className="!px-2"
					data-testid="communications-more-menu-btn"
					aria-label="Дополнительные действия связи"
					title="Дополнительные действия: Профосмотры и реколлы, Расписание"
				>
					<MoreHorizontal className="w-4 h-4 shrink-0" />
				</DenteButton>
				<CommunicationsMoreMenu
					isOpen={isMoreMenuOpen} onClose={onCloseMoreMenu}
					onOpenRecallsHub={onOpenRecallsHub} onGoToSchedule={onGoToSchedule}
				/>
			</div>
		</div>
	);
}
