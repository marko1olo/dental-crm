import type { StaffProfileExtended } from "@dental/shared";
import { User, X } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../../ui";

interface HeaderProps {
	staffMember: StaffProfileExtended;
	fullName: string;
	color: string;
	setColor: (c: string) => void;
	onClose: () => void;
	activeTabMobile: "requisites" | "payroll" | "security";
	setActiveTabMobile: (t: "requisites" | "payroll" | "security") => void;
}

const PRESET_COLORS = ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#ef4444", "#06b6d4"];

export const StaffProfileHeaderActions: React.FC<{
	color: string;
	setColor: (c: string) => void;
}> = ({ color, setColor }) => (
	<div className="hidden md:flex items-center gap-1 shrink-0">
		{PRESET_COLORS.map((c) => (
			<DenteButton
				key={c}
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setColor(c)}
				className={`!w-5 !h-5 !min-h-0 !min-w-0 !p-0 rounded-full border ${color === c ? "ring-2 ring-offset-1 ring-[var(--teal)]" : "opacity-80"}`}
				style={{ backgroundColor: c }}
				title="Цвет маркера в расписании"
				aria-label={`Выбрать цвет маркера ${c}`}
			/>
		))}
	</div>
);

export const StaffProfileHeader: React.FC<HeaderProps> = ({
	fullName,
	color,
	setColor,
	onClose,
	activeTabMobile,
	setActiveTabMobile,
}) => {
	return (
		<header className="staff-profile-modal-header p-4 border-b border-[var(--line)] flex flex-col gap-3">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-3">
					<div
						className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-white text-lg shrink-0"
						style={{ backgroundColor: color }}
					>
						{fullName ? fullName.charAt(0) : <User size={20} />}
					</div>
					<div>
						<h3 className="m-0 text-base font-bold text-[var(--ink)] truncate">{fullName || "Сотрудник"}</h3>
						<span className="text-xs text-[var(--muted)]">Расширенная карточка сотрудника</span>
					</div>
				</div>
				<div className="flex items-center gap-2">
					<div className="flex items-center gap-1">
						{PRESET_COLORS.map((c) => (
							<DenteButton
								key={c}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setColor(c)}
								className={`!w-5 !h-5 !min-h-0 !p-0 rounded-full border ${color === c ? "ring-2 ring-offset-1 ring-[var(--teal)]" : "opacity-80"}`}
								style={{ backgroundColor: c }}
								title="Цвет маркера в расписании"
								aria-label={`Выбрать цвет маркера ${c}`}
							/>
						))}
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть карточку"
					>
						<X size={18} />
					</DenteButton>
				</div>
			</div>

			<div className="flex md:hidden border-t border-[var(--line)] pt-2 gap-1">
				<DenteButton
					type="button"
					variant={activeTabMobile === "requisites" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("requisites")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "requisites" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Данные
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeTabMobile === "payroll" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("payroll")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "payroll" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Оплата
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeTabMobile === "security" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("security")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "security" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Доступ
				</DenteButton>
			</div>
		</header>
	);
};
