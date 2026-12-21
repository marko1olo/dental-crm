import { Camera, ChevronDown, Clock, Radio, ShieldAlert, Sparkles, Stethoscope, User, UserPlus } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";
import { ChairsideAssistantReasonsDropdown } from "./ChairsideAssistantReasonsDropdown";
import { useChairsideIntercomPing } from "./useChairsideIntercomPing";

export interface ChairsideIntercomBarProps {
	cabinetNumber?: string | undefined;
	patientId?: string | undefined;
	patientName?: string | undefined;
	onOpenMessenger?: (() => void) | undefined;
	className?: string | undefined;
}

export const ChairsideIntercomBar: React.FC<ChairsideIntercomBarProps> = ({
	cabinetNumber = "1", patientId, patientName, onOpenMessenger, className = "",
}) => {
	const pingState = useChairsideIntercomPing(cabinetNumber, patientId, patientName);

	return (
		<div
			className={`chairside-intercom-hud flex items-center flex-wrap gap-2 p-2 bg-[var(--paper-soft)]/95 backdrop-blur-md border border-[var(--line)] rounded-2xl shadow-sm relative z-20 text-xs w-full max-w-full overflow-x-auto no-scrollbar scrollbar-none select-none ${className}`}
			data-testid="chairside-intercom-bar" role="toolbar" aria-label="Интерком у кресла врача"
		>
			<div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text,var(--primary))] font-bold shrink-0">
				<Radio className="w-4 h-4 animate-pulse shrink-0" />
				<span className="text-xs whitespace-nowrap">Каб. {cabinetNumber}</span>
			</div>

			<div className="relative shrink-0">
				<div className="inline-flex rounded-xl shadow-xs overflow-hidden border border-[var(--teal)]/40 bg-[var(--paper)]">
					<DenteButton
						type="button"
						variant={pingState.activePingKey === "call_assistant" ? "primary" : "secondary"}
						disabled={pingState.isSending}
						onClick={() => pingState.handlePing("call_assistant", "помощь на приёме")}
						className="!rounded-r-none !border-0"
						title="Срочно вызвать ассистента к установке"
						data-testid="chairside-call-assistant-btn"
						leftIcon={<User className="w-4 h-4 shrink-0" />}
					>
						<span>Нужен ассистент</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => pingState.setShowReasonsDropdown((v) => !v)}
						className="!rounded-l-none !border-0 !border-l !border-[var(--teal)]/30 !px-2.5"
						title="Выбрать повод вызова ассистента по клинической специальности"
						aria-label="Выбрать повод вызова ассистента"
						leftIcon={<ChevronDown className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>
				<ChairsideAssistantReasonsDropdown
					isOpen={pingState.showReasonsDropdown} onSelectReason={pingState.handlePing}
				/>
			</div>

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
				title="Запрос в ЦСО / стерилизационную на подготовку стерильного набора"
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
		</div>
	);
};

export default ChairsideIntercomBar;
