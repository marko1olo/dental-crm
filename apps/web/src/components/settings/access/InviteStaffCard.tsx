import type { StaffRole } from "@dental/shared";
import { Check, Link as LinkIcon, Mail } from "lucide-react";
import type React from "react";
import {
	INVITABLE_STAFF_ROLES,
	inviteRoleTitle,
} from "../settingsInviteRoles";
import { useInviteStaffForm } from "./useInviteStaffForm";
import { DenteButton } from "../../ui";

export const InviteStaffCard: React.FC = () => {
	const {
		inviteEmail,
		setInviteEmail,
		inviteRole,
		setInviteRole,
		inviteLink,
		loading,
		copied,
		handleGenerateInvite,
		handleCopy,
	} = useInviteStaffForm();

	return (
		<article className="p-4 sm:p-6 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] shadow-sm">
			<div className="mb-4">
				<h3 className="text-base font-semibold text-[var(--ink)] flex items-center gap-2 m-0">
					<Mail size={18} className="text-[var(--primary)]" /> Пригласить сотрудника
				</h3>
				<p className="text-xs text-[var(--ink-muted)] mt-1 m-0">
					Сгенерируйте ссылку для регистрации нового врача, ассистента или администратора.
				</p>
			</div>
			<form onSubmit={handleGenerateInvite} className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2.5 items-center">
				<input
					type="email"
					placeholder="email@example.com"
					value={inviteEmail}
					onChange={(e) => setInviteEmail(e.target.value)}
					className="w-full px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
				/>
				<select
					id="invite-role"
					aria-label="Роль нового сотрудника"
					value={inviteRole}
					onChange={(e) => setInviteRole(e.target.value as StaffRole)}
					className="w-full sm:w-auto px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] min-w-[160px] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
				>
					{INVITABLE_STAFF_ROLES.map((role) => (
						<option key={role} value={role}>{inviteRoleTitle(role)}</option>
					))}
				</select>
				<DenteButton
					type="submit"
					variant="primary"
					className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 font-semibold gap-1.5 touch-manipulation shadow-xs"
				>
					{loading ? "Создание..." : "Сгенерировать"}
				</DenteButton>
			</form>

			{inviteLink && (
				<div
					className="mt-4 p-3 rounded-lg border flex items-center justify-between"
					style={{
						borderColor: "var(--teal-ring, var(--line-strong))",
						background: "var(--teal-surface, var(--paper-soft))",
						color: "var(--ink)",
					}}
				>
					<span className="font-mono text-xs break-all" style={{ color: "var(--teal-dark, var(--teal))" }}>
						{inviteLink}
					</span>
					<DenteButton
						variant="secondary"
						onClick={handleCopy}
						className="secondary-button ml-3 shrink-0 gap-1 text-xs"
					>
						{copied ? (
							<span className="flex items-center gap-1">
								<Check size={14} className="text-emerald-500 shrink-0" /> Скопировано
							</span>
						) : (
							<span className="flex items-center gap-1">
								<LinkIcon size={14} className="shrink-0" /> Копировать
							</span>
						)}
					</DenteButton>
				</div>
			)}
		</article>
	);
};
