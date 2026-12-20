import {
	AlertCircle,
	ArrowLeft,
	MessageSquare,
	Phone,
	RefreshCw,
	Search,
	User,
	UserCheck,
	X,
} from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { WhatsAppPatientSummaryStrip } from "./WhatsAppPatientSummaryStrip";

export interface WhatsAppChatHeaderProps {
	effectiveName: string;
	formattedPhone: string;
	effectivePhone: string;
	initials: string;
	avatarColors: { bg: string; text: string; border: string };
	isPatient: boolean;
	selectedChannel: "whatsapp" | "telegram" | "max" | "sms";
	isLoading: boolean;
	isSearchOpen: boolean;
	searchQuery: string;
	onToggleSearch: () => void;
	onSearchChange: (q: string) => void;
	onClearSearch: () => void;
	onRefresh: () => void;
	onCallPatient: () => void;
	onLaunchWhatsAppNative: () => void;
	onClose?: (() => void) | undefined;
	upcomingAppointment?: {
		formattedDate: string;
		formattedTime: string;
		doctorName?: string | null | undefined;
	} | null | undefined;
	financialSummary: {
		hasDebt?: boolean;
		formattedDebt?: string;
		hasInsurance?: boolean;
	};
}

/**
 * WhatsApp & Omnichannel Chat Header
 * Includes patient avatar, channel indicator, quick contact actions, and clinical visit banner.
 * Strict Mandates 8e, 8d (touch targets >= 44x44px), and WCAG AAA contrast compliance.
 */
export function WhatsAppChatHeader({
	effectiveName,
	formattedPhone,
	effectivePhone,
	initials,
	avatarColors,
	isPatient,
	selectedChannel,
	isLoading,
	isSearchOpen,
	searchQuery,
	onToggleSearch,
	onSearchChange,
	onClearSearch,
	onRefresh,
	onCallPatient,
	onLaunchWhatsAppNative,
	onClose,
	upcomingAppointment,
	financialSummary,
}: WhatsAppChatHeaderProps) {
	return (
		<>
			{/* Apple Mobile HIG Drag Handle for 390px Viewports */}
			<div className="sm:hidden w-10 h-1.5 rounded-full bg-[var(--line-strong)] mx-auto mt-2 mb-1 shrink-0" />

			{/* Top Bar: Patient Profile Info & Actions (Single row 36px/44px, Hick's law) */}
			<div className="flex items-center justify-between px-4 py-3 bg-[var(--paper-soft)] border-b border-[var(--line)] backdrop-blur-md">
				<div className="flex items-center gap-3 min-w-0">
					{onClose && (
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={onClose}
							className="min-h-[44px] min-w-[44px] text-[var(--ink-muted)]"
							aria-label="Назад / Закрыть чат"
							leftIcon={<ArrowLeft className="w-4 h-4 shrink-0 text-current" />}
						/>
					)}

					{/* Patient Avatar */}
					<div
						className="w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm flex-shrink-0 border shadow-inner"
						style={{
							backgroundColor: avatarColors.bg,
							color: avatarColors.text,
							borderColor: avatarColors.border,
						}}
					>
						{isPatient ? initials : <User size={20} />}
					</div>

					<div className="min-w-0">
						<div className="flex items-center gap-2 flex-wrap">
							<h3 className="text-sm sm:text-base font-bold text-[var(--ink)] leading-tight truncate">
								{effectiveName}
							</h3>
							{isPatient ? (
								<span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--primary)] bg-[var(--primary-soft)] border border-[var(--primary)]/30 px-1.5 py-0.5 rounded-md">
									<UserCheck size={11} /> Пациент
								</span>
							) : (
								<span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--warn)] bg-[var(--warn-soft,rgba(245,158,11,0.12))] border border-[var(--warn)]/30 px-1.5 py-0.5 rounded-md">
									<AlertCircle size={11} /> Лид
								</span>
							)}
						</div>

						<div className="flex items-center gap-2 text-xs text-[var(--muted)] font-mono mt-0.5">
							<span>{formattedPhone}</span>
							<span
								className={`w-1.5 h-1.5 rounded-full ${
									selectedChannel === "whatsapp"
										? "bg-emerald-400"
										: selectedChannel === "telegram"
											? "bg-sky-400"
											: selectedChannel === "max"
												? "bg-amber-400"
												: "bg-violet-400"
								}`}
							/>
							<span
								className={`text-[10px] font-sans font-semibold ${
									selectedChannel === "whatsapp"
										? "text-emerald-400"
										: selectedChannel === "telegram"
											? "text-sky-400"
											: selectedChannel === "max"
												? "text-amber-400"
												: "text-violet-400"
								}`}
							>
								{selectedChannel === "whatsapp"
									? "WhatsApp Онлайн"
									: selectedChannel === "telegram"
										? "Telegram Бот"
										: selectedChannel === "max"
											? "MAX (VK Max)"
											: "SMS Шлюз"}
							</span>
						</div>
					</div>
				</div>

				{/* Header Actions */}
				<div className="flex items-center gap-1">
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onRefresh}
						disabled={isLoading}
						className="min-h-[44px] min-w-[44px] text-[var(--ink-muted)]"
						title="Обновить переписку"
						aria-label="Обновить переписку"
						leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 text-current ${isLoading ? "animate-spin" : ""}`} />}
					/>

					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onToggleSearch}
						className="min-h-[44px] min-w-[44px] text-[var(--ink-muted)]"
						title="Поиск по сообщениям"
						aria-label="Поиск по сообщениям"
						leftIcon={<Search className="w-4 h-4 shrink-0 text-current" />}
					/>

					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onCallPatient}
						className="min-h-[44px] min-w-[44px] text-[var(--primary)] hover:bg-[var(--primary-soft)]"
						title={`Позвонить пациенту ${formattedPhone}`}
						aria-label={`Позвонить пациенту ${formattedPhone}`}
						leftIcon={<Phone className="w-4 h-4 shrink-0 text-current" />}
					/>

					<DenteButton
						variant="primary"
						size="md"
						type="button"
						onClick={onLaunchWhatsAppNative}
						className="min-h-[44px]"
						title="Открыть чат в приложении WhatsApp"
						aria-label="Открыть в WhatsApp"
					>
						<MessageSquare size={15} />
						<span className="hidden sm:inline">Открыть WhatsApp</span>
					</DenteButton>
				</div>
			</div>

			{/* Search Input Bar (if toggled) */}
			{isSearchOpen && (
				<div className="p-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center gap-2 animate-fade-in">
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						placeholder="Поиск по тексту диалога..."
						containerClassName="w-full"
						className="dente-search-input"
						leftIcon={<Search className="w-4 h-4 shrink-0" />}
						rightSlot={
							searchQuery ? (
								<DenteButton
									variant="ghost"
									size="sm"
									type="button"
									onClick={onClearSearch}
									className="dente-search-clear h-6 min-h-0 px-1"
									aria-label="Очистить поиск"
									leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
								/>
							) : undefined
						}
					/>
				</div>
			)}

			<WhatsAppPatientSummaryStrip
				upcomingAppointment={upcomingAppointment}
				financialSummary={financialSummary}
			/>
		</>
	);
}
