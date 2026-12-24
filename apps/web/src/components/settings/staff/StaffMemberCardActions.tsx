import { KeyRound, MoreVertical, Phone, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import type React from "react";
import { useState } from "react";
import type { StaffProfileExtended } from "@dental/shared";
import { DenteButton } from "../../ui";

export interface StaffMemberCardActionsProps {
	member: StaffProfileExtended;
	onOpenProfile: (member: StaffProfileExtended) => void;
	onStartEdit: (mode: "phone" | "pin" | "password", initial?: string) => void;
	onRequestDelete?: (() => void) | undefined;
}

export const StaffMemberCardActions: React.FC<StaffMemberCardActionsProps> = ({
	member,
	onOpenProfile,
	onStartEdit,
	onRequestDelete,
}) => {
	const [menuOpen, setMenuOpen] = useState(false);

	const handleEdit = (mode: "phone" | "pin" | "password", initial = "") => {
		setMenuOpen(false);
		onStartEdit(mode, initial);
	};

	return (
		<div className="flex items-center gap-2">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="flex-1 border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
				onClick={() => onOpenProfile(member)}
				leftIcon={<UserPlus size={14} />}
			>
				<span>Карточка</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="flex-1"
				onClick={() => handleEdit("phone", member.phone || "")}
				leftIcon={<Phone size={14} />}
			>
				<span>Телефон</span>
			</DenteButton>
			<div className="relative">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setMenuOpen(!menuOpen)}
					aria-label="Меню доступов"
				>
					<MoreVertical size={14} />
				</DenteButton>
				{menuOpen && (
					<div className="absolute right-0 bottom-full mb-1 w-32 py-1 bg-[var(--paper-card)] rounded-xl shadow-lg border border-[var(--line)] z-40 flex flex-col text-xs">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="w-full justify-start"
							onClick={() => handleEdit("pin")}
							leftIcon={<KeyRound size={13} />}
						>
							<span>PIN-код</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="w-full justify-start"
							onClick={() => handleEdit("password")}
							leftIcon={<ShieldCheck size={13} />}
						>
							<span>Пароль</span>
						</DenteButton>
						{onRequestDelete && member.role !== "owner" && (
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								className="w-full justify-start"
								data-testid={`btn-staff-menu-delete-${member.id}`}
								onClick={() => {
									setMenuOpen(false);
									onRequestDelete();
								}}
								leftIcon={<Trash2 size={13} />}
							>
								<span>Удалить</span>
							</DenteButton>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
