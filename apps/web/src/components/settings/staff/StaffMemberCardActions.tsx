import { KeyRound, MoreVertical, Phone, ShieldCheck, Trash2, User } from "lucide-react";
import type React from "react";
import { useMemo } from "react";
import type { StaffListMember } from "../SettingsStaffTab";
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from "../../ui";

export interface StaffMemberCardActionsProps {
	member: StaffListMember;
	onOpenProfile: (member: StaffListMember) => void;
	onStartEdit: (mode: "phone" | "pin" | "password", initial?: string) => void;
	onRequestDelete?: (() => void) | undefined;
}

export const StaffMemberCardActions: React.FC<StaffMemberCardActionsProps> = ({
	member,
	onOpenProfile,
	onStartEdit,
	onRequestDelete,
}) => {
	const menuItems = useMemo<readonly DenteDropdownMenuItem[]>(() => {
		const items: DenteDropdownMenuItem[] = [
			{
				id: "pin",
				label: "PIN-код",
				icon: <KeyRound size={13} className="shrink-0 text-current" />,
				onSelect: () => onStartEdit("pin", ""),
			},
			{
				id: "password",
				label: "Пароль",
				icon: <ShieldCheck size={13} className="shrink-0 text-current" />,
				onSelect: () => onStartEdit("password", ""),
			},
		];
		if (onRequestDelete && member.role !== "owner") {
			items.push({
				id: "delete",
				label: "Удалить",
				icon: <Trash2 size={13} className="shrink-0 text-current" />,
				destructive: true,
				dividerBefore: true,
				testId: `btn-staff-menu-delete-${member.id}`,
				onSelect: () => onRequestDelete(),
			});
		}
		return items;
	}, [member.id, member.role, onRequestDelete, onStartEdit]);

	return (
		<div className="flex items-center gap-2">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="flex-1 min-w-0"
				onClick={() => onOpenProfile(member)}
				leftIcon={<User size={14} />}
			>
				<span>Карточка</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="flex-1 min-w-0"
				title={member.phone ? "Изменить телефон" : "Указать телефон"}
				aria-label={member.phone ? "Изменить телефон" : "Указать телефон"}
				onClick={() => onStartEdit("phone", member.phone || "")}
				leftIcon={<Phone size={14} />}
			>
				<span>Телефон</span>
			</DenteButton>
			<DenteDropdownMenu
				title="Доступы сотрудника"
				align="end"
				testId={`staff-member-actions-menu-${member.id}`}
				items={menuItems}
				trigger={
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="max-md:min-h-[44px] max-md:min-w-[44px]"
						aria-label="Меню доступов"
						leftIcon={<MoreVertical size={14} />}
					/>
				}
			/>
		</div>
	);
};
