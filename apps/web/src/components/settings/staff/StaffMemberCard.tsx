import type React from "react";
import { useState } from "react";
import { sanitizeTelHref } from "@dental/shared";
import type { StaffListMember } from "../SettingsStaffTab";
import { DenteButton } from "../../ui";
import { staffRoleTitle } from "../settingsInviteRoles";
import type { StaffCredentialKind } from "../staffMutationRequest";
import { StaffMemberCardActions } from "./StaffMemberCardActions";
import { StaffMemberCredentialsForm } from "./StaffMemberCredentialsForm";

interface StaffMemberCardProps {
	member: StaffListMember;
	onOpenProfile: (member: StaffListMember) => void;
	onUpdatePhone: (staffId: string, phone: string) => Promise<void>;
	onUpdateCredential: (staffId: string, kind: StaffCredentialKind, value: string) => Promise<void>;
	onDeleteStaff?: ((staffId: string, fullName?: string) => Promise<void>) | undefined;
	loading: boolean;
}

export const StaffMemberCard: React.FC<StaffMemberCardProps> = ({
	member,
	onOpenProfile,
	onUpdatePhone,
	onUpdateCredential,
	onDeleteStaff,
	loading,
}) => {
	const [editMode, setEditMode] = useState<"phone" | "pin" | "password" | null>(null);
	const [draft, setDraft] = useState("");
	const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
	const memberTelHref = sanitizeTelHref(member.phone);

	const handleStartEdit = (mode: "phone" | "pin" | "password", initial = "") => {
		setEditMode(mode);
		setDraft(initial);
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!editMode) return;
		if (editMode === "phone") {
			await onUpdatePhone(member.id, draft);
		} else {
			await onUpdateCredential(member.id, editMode, draft);
		}
		setEditMode(null);
		setDraft("");
	};

	const memberInitial =
		member.fullName?.trim().match(/[\p{L}]/u)?.[0]?.toUpperCase() ?? "—";

	return (
		<div className="border border-[var(--line)] bg-[var(--paper-card)] rounded-xl p-3.5 flex flex-col gap-3 shadow-xs">
			<div className="flex items-center gap-3">
				<div
					className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg text-[var(--primary-fg)] shrink-0"
					style={{ backgroundColor: member.color || "var(--primary)" }}
				>
					{memberInitial}
				</div>
				<div className="min-w-0 flex-1">
					<h5 className="m-0 text-sm font-semibold text-[var(--ink)] break-words leading-snug">
						{member.fullName}
					</h5>
					<span className="text-xs text-[var(--muted)] block">
						{staffRoleTitle(
							member.rawRole !== undefined ? member.rawRole : String(member.role ?? ""),
						)}
					</span>
					{memberTelHref ? (
						<a className="block text-xs text-[var(--ink)] hover:text-[var(--teal-text)]" href={memberTelHref}>
							{member.phone}
						</a>
					) : member.phone ? (
						<span className="block text-xs text-[var(--ink)]">{member.phone}</span>
					) : (
						<span className="block text-xs text-[var(--muted)]">телефон не указан</span>
					)}
				</div>
			</div>
			<div className="pt-2.5 border-t border-[var(--line-subtle)]">
				{confirmDeleteOpen && onDeleteStaff ? (
					<div
						className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] p-2.5 space-y-2"
						data-testid={`staff-delete-confirm-${member.id}`}
					>
						<p className="m-0 text-xs text-[var(--ink)]">
							Удалить сотрудника «{member.fullName}»? Доступ в систему для него закроется.
						</p>
						<div className="flex items-center justify-end gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setConfirmDeleteOpen(false)}
								disabled={loading}
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="button"
								variant="destructive"
								size="sm"
								clinicalAutonomy={false}
								disabled={loading}
								data-testid={`btn-confirm-delete-staff-${member.id}`}
								onClick={() => {
									void onDeleteStaff(member.id, member.fullName).then(() => {
										setConfirmDeleteOpen(false);
									});
								}}
							>
								Удалить сотрудника
							</DenteButton>
						</div>
					</div>
				) : editMode ? (
					<StaffMemberCredentialsForm
						mode={editMode}
						draftValue={draft}
						onChangeDraft={setDraft}
						onSubmit={handleSubmit}
						onCancel={() => setEditMode(null)}
						loading={loading}
						fullName={member.fullName}
					/>
				) : (
					<StaffMemberCardActions
						member={member}
						onOpenProfile={onOpenProfile}
						onStartEdit={handleStartEdit}
						onRequestDelete={onDeleteStaff ? () => setConfirmDeleteOpen(true) : undefined}
					/>
				)}
			</div>
		</div>
	);
};

export default StaffMemberCard;
