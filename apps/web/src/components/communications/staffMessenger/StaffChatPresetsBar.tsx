import type React from "react";
import { AlertTriangle, Bell, Camera, Clock, DoorOpen, MoreHorizontal, Sparkles, Stethoscope, User } from "lucide-react";
import { DenteButton, DentePopover } from "../../ui";
import type { StaffChatPresetsBarProps } from "./types";

export interface StaffChatPresetsMoreMenuProps {
	readonly onIntercomPing: StaffChatPresetsBarProps["onIntercomPing"];
	readonly onClose: () => void;
}

export const StaffChatPresetsMoreMenu: React.FC<StaffChatPresetsMoreMenuProps> = ({
	onIntercomPing,
	onClose,
}) => (
	<div className="flex flex-col gap-1" role="menu">
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onIntercomPing("patient_arrived");
			}}
			className="md:hidden w-full justify-start max-md:min-h-[44px]"
			data-testid="intercom-btn-patient-arrived-mobile"
			title="Пациент подошёл и ожидает в холле"
			leftIcon={<Bell className="w-4 h-4 shrink-0" />}
		>
			<span>В холле</span>
		</DenteButton>
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onIntercomPing("xray_ready");
			}}
			className="w-full justify-start max-md:min-h-[44px]"
			data-testid="intercom-btn-xray-ready-mobile"
			title="Снимок КТ загружен в систему"
			leftIcon={<Camera className="w-4 h-4 shrink-0" />}
		>
			<span>Снимок КТ</span>
		</DenteButton>
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			onClick={() => {
				onClose();
				onIntercomPing("lab_work_ready");
			}}
			className="w-full justify-start max-md:min-h-[44px]"
			data-testid="intercom-btn-lab-ready-mobile"
			title="Ортопедическая работа поступила из лаборатории"
			leftIcon={<Stethoscope className="w-4 h-4 shrink-0" />}
		>
			<span>ЗТЛ</span>
		</DenteButton>
	</div>
);

export const StaffChatPresetsBar: React.FC<StaffChatPresetsBarProps> = ({ onIntercomPing }) => {
	return (
		<div
			className="px-2 sm:px-4 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center gap-1.5 sm:gap-2 select-none"
			data-testid="chairside-intercom-pings-bar"
			role="toolbar"
			aria-label="Быстрые сигналы интеркома"
		>
			<div className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2 overflow-x-auto whitespace-nowrap no-scrollbar scrollbar-none">
			<span className="text-[11px] font-bold text-[var(--muted)] tracking-wide mr-1 shrink-0 hidden sm:inline">
				Сигналы:
			</span>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("call_assistant")}
				data-testid="intercom-btn-call-assistant"
				title="Срочно вызвать ассистента в кабинет"
				leftIcon={<User className="w-4 h-4 text-[var(--teal-text)] shrink-0" />}
			>
				<span>Нужен ассистент</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("invite_next_patient")}
				data-testid="intercom-btn-invite-next"
				title="Приём завершён: пригласите следующего пациента"
				leftIcon={<DoorOpen className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
			>
				<span>Пригласите следующего</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("doctor_delay_10m")}
				data-testid="intercom-btn-delay-10m"
				title="Предупредить о задержке приёма на 10 минут"
				leftIcon={<Clock className="w-4 h-4 text-amber-500 shrink-0" />}
			>
				<span>Задержка 10 мин</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("prepare_sterilization")}
				data-testid="intercom-btn-sterilization"
				title="Запрос в стерилизационную на подготовку набора"
				leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
			>
				<span>Стерилизация</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("patient_arrived")}
				className="hidden md:inline-flex"
				data-testid="intercom-btn-patient-arrived"
				title="Пациент подошёл и ожидает в холле"
				leftIcon={<Bell className="w-4 h-4 shrink-0" />}
			>
				<span>В холле</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("xray_ready")}
				className="hidden lg:inline-flex"
				data-testid="intercom-btn-xray-ready"
				title="Снимок КТ загружен в систему"
				leftIcon={<Camera className="w-4 h-4 shrink-0" />}
			>
				<span>Снимок КТ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onIntercomPing("lab_work_ready")}
				className="hidden lg:inline-flex"
				data-testid="intercom-btn-lab-ready"
				title="Ортопедическая работа поступила из лаборатории"
				leftIcon={<Stethoscope className="w-4 h-4 shrink-0" />}
			>
				<span>ЗТЛ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="destructive"
				size="sm"
				onClick={() => onIntercomPing("urgent_doctor_call")}
				data-testid="intercom-btn-urgent-doctor"
				title="Срочный вызов дежурного врача в кабинет!"
				leftIcon={<AlertTriangle className="w-4 h-4 shrink-0" />}
			>
				<span>SOS</span>
			</DenteButton>
			</div>

			<div className="lg:hidden shrink-0">
				<DentePopover
					align="end"
					side="bottom"
					widthPx={208}
					ariaLabel="Другие сигналы интеркома"
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px] max-md:min-w-[44px]"
							title="Другие сигналы"
							aria-label="Другие сигналы"
							data-testid="intercom-presets-more-btn"
							leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
						/>
					}
				>
					{(close) => (
						<StaffChatPresetsMoreMenu onIntercomPing={onIntercomPing} onClose={close} />
					)}
				</DentePopover>
			</div>
		</div>
	);
};
