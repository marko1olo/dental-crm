import { KeyRound, MoreVertical, Phone, ShieldCheck, UserPlus } from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import type { StaffProfileExtended } from "@dental/shared";
import { DenteButton } from "../../ui";

export interface StaffMemberCardActionsProps {
	member: StaffProfileExtended;
	onOpenProfile: (member: StaffProfileExtended) => void;
	onStartEdit: (mode: "phone" | "pin" | "password", initial?: string) => void;
}

export const StaffMemberCardActions: React.FC<StaffMemberCardActionsProps> = ({
	member,
	onOpenProfile,
	onStartEdit,
}) => {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement | null>(null);

	/* F-12: меню доступов закрывается кликом вне и Escape, а не только действием. */
	useEffect(() => {
		if (!menuOpen) return;
		const handlePointerDown = (event: PointerEvent) => {
			if (
				menuRef.current &&
				event.target instanceof Node &&
				!menuRef.current.contains(event.target)
			) {
				setMenuOpen(false);
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setMenuOpen(false);
		};
		document.addEventListener("pointerdown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [menuOpen]);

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
			<div className="relative" ref={menuRef}>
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
					</div>
				)}
			</div>
		</div>
	);
};
