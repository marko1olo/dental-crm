import { Camera, ChevronDown, Clock, Radio, ShieldAlert, Sparkles, Stethoscope, User, UserPlus } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";
import { ChairsideAssistantReasonsDropdown } from "./ChairsideAssistantReasonsDropdown";
import { useChairsideIntercomPing } from "./useChairsideIntercomPing";

export interface ChairsideIntercomBarProps {
	cabinetNumber?: string | undefined;
	patientId?: string | undefined;
	patientName?: string | undefined;
	defaultCollapsed?: boolean | undefined;
	onOpenMessenger?: (() => void) | undefined;
	className?: string | undefined;
}

export const ChairsideIntercomBar: React.FC<ChairsideIntercomBarProps> = ({
	cabinetNumber = "1", patientId, patientName, defaultCollapsed = false, onOpenMessenger, className = "",
}) => {
	const pingState = useChairsideIntercomPing(cabinetNumber, patientId, patientName);
	const [isExpanded, setIsExpanded] = React.useState(!defaultCollapsed);

	return (
		<div
			className={`chairside-intercom-hud shrink-0 flex items-center ${defaultCollapsed && !isExpanded ? "flex-nowrap justify-between py-1 px-1.5" : "flex-wrap p-1.5"} gap-1.5 bg-[var(--paper-soft)]/95 backdrop-blur-md border border-[var(--line)] rounded-xl shadow-xs relative z-20 text-xs w-full max-w-full overflow-visible select-none ${className}`}
			data-testid="chairside-intercom-bar" role="toolbar" aria-label="Интерком у кресла врача"
		>
			<div className="flex items-center gap-1.5 px-2 py-1 max-md:h-11 max-md:py-0 rounded-lg bg-[var(--paper)] border border-[var(--line)] font-medium shrink-0">
				<Radio className="w-3.5 h-3.5 animate-pulse shrink-0 text-[var(--primary-text,var(--primary))]" />
				<span className="text-xs whitespace-nowrap text-[var(--primary-text,var(--primary))]">Каб. {cabinetNumber}</span>
			</div>

			<div className="relative shrink-0">
				<div className="inline-flex items-stretch rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--paper)]">
					<DenteButton
						type="button"
						size="sm"
						variant={pingState.activePingKey === "call_assistant" ? "primary" : "secondary"}
						disabled={pingState.isSending}
						onClick={() => pingState.handlePing("call_assistant", "помощь на приёме")}
						style={{ borderWidth: 0, borderRadius: 0 }}
						className="shadow-none max-md:px-3 max-md:h-11 max-md:min-h-[44px]"
						title="Срочно вызвать ассистента к установке"
						data-testid="chairside-call-assistant-btn"
						leftIcon={<User className="w-4 h-4 shrink-0" />}
					>
						<span className="hidden sm:inline">Позвать ассистента</span>
						{/* MOBILE ALTERNATIVE: компактная подпись той же кнопки на <=640px */}
						<span className="sm:hidden">Позвать</span>
					</DenteButton>
					<DenteButton
						type="button"
						size="sm"
						variant="secondary"
						onClick={() => pingState.setShowReasonsDropdown((v) => !v)}
						style={{ borderWidth: "0 0 0 1px", borderRadius: 0 }}
						className="border-[var(--line)] shadow-none px-2 max-md:min-w-[44px] max-md:px-0 max-md:h-11 max-md:min-h-[44px]"
						title="Выбрать повод вызова ассистента по клинической специальности"
						aria-label="Выбрать повод вызова ассистента"
						leftIcon={<ChevronDown className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>
				<ChairsideAssistantReasonsDropdown
					isOpen={pingState.showReasonsDropdown} onSelectReason={pingState.handlePing}
				/>
			</div>

			{defaultCollapsed && (
				<DenteButton
					type="button"
					size="sm"
					variant="ghost"
					aria-expanded={isExpanded}
					onClick={() => setIsExpanded((prev) => !prev)}
					className="ml-auto shrink-0 max-md:px-2"
					data-testid="chairside-intercom-toggle-btn"
					rightIcon={<ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-180" : ""}`} />}
				>
					<span>{isExpanded ? "Скрыть" : "Ещё"}</span>
				</DenteButton>
			)}

			{isExpanded && (
				<>
			<DenteButton
				type="button"
				variant="secondary"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("invite_next_patient")}
				title="Оповестить ресепшен: приём завершён, пригласите следующего пациента"
				data-testid="chairside-invite-next-btn"
				leftIcon={<UserPlus className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
			>
				<span>Пригласите следующего</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("doctor_delay_10m")}
				title="Предупредить ресепшен о задержке текущего приёма на 10 минут"
				data-testid="chairside-delay-btn"
				leftIcon={<Clock className="w-4 h-4 shrink-0 text-amber-500" />}
			>
				<span>Задержка 10 мин</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("prepare_sterilization")}
				title="Запрос в стерилизационную на подготовку стерильного набора"
				data-testid="chairside-sterilization-btn"
				leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
			>
				<span>Стерилизация</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("xray_ready")}
				className="hidden md:inline-flex"
				title="Запросить готовность снимка КТ / ОПТГ"
				leftIcon={<Camera className="w-4 h-4 shrink-0" />}
			>
				<span>Снимок КТ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("lab_work_ready")}
				className="hidden lg:inline-flex"
				title="Уточнить поступление конструкции из зуботехнической лаборатории"
				leftIcon={<Stethoscope className="w-4 h-4 shrink-0" />}
			>
				<span>ЗТЛ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="destructive"
				disabled={pingState.isSending}
				onClick={() => pingState.handlePing("urgent_doctor_call")}
				title="Экстренный вызов дежурного врача в кабинет!"
				data-testid="chairside-sos-btn"
				leftIcon={<ShieldAlert className="w-4 h-4 shrink-0" />}
			>
				<span>SOS</span>
			</DenteButton>

			{onOpenMessenger && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onOpenMessenger}
					className="ml-auto"
					title="Перейти в общий мессенджер клиники"
				>
					Открыть чат
				</DenteButton>
			)}
				</>
			)}
		</div>
	);
};

export default ChairsideIntercomBar;
