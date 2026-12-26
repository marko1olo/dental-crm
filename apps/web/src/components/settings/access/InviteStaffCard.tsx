import { Check, Clock, Link as LinkIcon, Mail, RefreshCw, Trash2 } from "lucide-react";
import type React from "react";
import type { PendingInviteDto } from "../../../services/invitationsApi";
import {
	INVITABLE_STAFF_ROLES,
	inviteRoleTitle,
	staffRoleTitle,
} from "../settingsInviteRoles";
import { DenteBadge, DenteButton, DenteInput, DenteSelect } from "../../ui";
import {
	formatInviteExpiryInClinicTz,
	useInviteStaffForm,
} from "./useInviteStaffForm";

export interface InviteStaffCardProps {
	readonly initialPendingInvites?: readonly PendingInviteDto[] | undefined;
	readonly clinicTimezone?: string | undefined;
}

export const InviteStaffCard: React.FC<InviteStaffCardProps> = ({
	initialPendingInvites,
	clinicTimezone,
}) => {
	const {
		inviteEmail,
		setInviteEmail,
		inviteRole,
		setInviteRole,
		inviteLink,
		loading,
		copied,
		pendingInvites,
		pendingLoading,
		pendingError,
		busyInviteId,
		resolvedClinicTz,
		handleGenerateInvite,
		handleCopy,
		handleReissueAndCopy,
		handleRevokeInvite,
		reloadPendingInvites,
	} = useInviteStaffForm({
		...(initialPendingInvites ? { initialPendingInvites } : {}),
		...(clinicTimezone ? { clinicTimezone } : {}),
	});

	return (
		<article className="p-4 sm:p-6 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] shadow-sm space-y-5">
			<div>
				<h3 className="text-base font-semibold text-[var(--ink)] flex items-center gap-2 m-0">
					<Mail size={18} className="text-[var(--primary)] shrink-0" /> Пригласить сотрудника
				</h3>
				<p className="text-xs text-[var(--ink-muted)] mt-1 m-0">
					Создайте одноразовую ссылку на 7 дней для нового врача, ассистента или администратора.
				</p>
			</div>

			<form
				onSubmit={handleGenerateInvite}
				className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2.5 items-center"
			>
				<DenteInput
					type="email"
					aria-label="Рабочая почта сотрудника"
					placeholder="doctor@clinic.ru"
					value={inviteEmail}
					onChange={(e) => setInviteEmail(e.target.value)}
				/>
				<DenteSelect
					id="invite-role"
					ariaLabel="Роль нового сотрудника"
					value={inviteRole}
					onChange={(val) => {
						const matched = INVITABLE_STAFF_ROLES.find((role) => role === val);
						if (matched) setInviteRole(matched);
					}}
					options={INVITABLE_STAFF_ROLES.map((role) => ({
						value: role,
						label: inviteRoleTitle(role),
					}))}
					className="sm:min-w-[180px]"
				/>
				<DenteButton
					type="submit"
					variant="primary"
					loading={loading}
					className="w-full sm:w-auto px-4 min-h-[44px] sm:min-h-0 font-semibold gap-1.5 touch-manipulation shadow-xs"
				>
					Создать ссылку
				</DenteButton>
			</form>

			{inviteLink && (
				<div
					data-testid="invite-generated-link-box"
					className="p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
					style={{
						borderColor: "var(--teal-ring, var(--line-strong))",
						background: "var(--teal-surface, var(--paper-soft))",
						color: "var(--ink)",
					}}
				>
					<span
						className="font-mono text-xs break-all"
						style={{ color: "var(--primary-text, var(--teal))" }}
					>
						{inviteLink}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleCopy}
						className="shrink-0 gap-1.5 min-h-[44px] sm:min-h-0"
						leftIcon={
							copied ? (
								<Check size={14} className="text-emerald-500 shrink-0" />
							) : (
								<LinkIcon size={14} className="shrink-0" />
							)
						}
					>
						{copied ? "Скопировано" : "Скопировать ссылку"}
					</DenteButton>
				</div>
			)}

			<div
				className="pt-4 border-t border-[var(--line)] space-y-3"
				data-testid="pending-invites-section"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Ожидают принятия
						</h4>
						{pendingInvites.length > 0 && (
							<DenteBadge tone="neutral">{pendingInvites.length}</DenteBadge>
						)}
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={reloadPendingInvites}
						loading={pendingLoading}
						leftIcon={!pendingLoading ? <RefreshCw size={14} /> : undefined}
					>
						Обновить
					</DenteButton>
				</div>

				{pendingError ? (
					<div
						role="alert"
						data-testid="pending-invites-error"
						className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger)]"
					>
						<span>{pendingError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={reloadPendingInvites}
						>
							Повторить
						</DenteButton>
					</div>
				) : pendingLoading && pendingInvites.length === 0 ? (
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Загружаем активные приглашения…
					</p>
				) : pendingInvites.length === 0 ? (
					<p
						className="text-xs text-[var(--ink-muted)] m-0"
						data-testid="pending-invites-empty"
					>
						Ожидающих приглашений нет. Создайте ссылку выше и передайте её сотруднику.
					</p>
				) : (
					<ul className="space-y-2 list-none p-0 m-0" data-testid="pending-invites-list">
						{pendingInvites.map((invite) => {
							const isExpired = invite.status === "expired";
							const isBusy = busyInviteId === invite.id;
							const formattedExpiry = formatInviteExpiryInClinicTz(
								invite.expiresAt,
								resolvedClinicTz,
							);
							return (
								<li
									key={invite.id}
									data-testid={`pending-invite-row-${invite.id}`}
									className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3.5 py-2.5"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-sm font-medium text-[var(--ink)] break-all">
												{invite.email}
											</span>
											<DenteBadge tone="accent">
												{staffRoleTitle(invite.role)}
											</DenteBadge>
											{isExpired && (
												<DenteBadge tone="warning">Истекло</DenteBadge>
											)}
										</div>
										<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
											<Clock size={12} className="shrink-0" />
											<span>
												{isExpired ? "Истекло:" : "Действует до:"}{" "}
												<time dateTime={invite.expiresAt}>{formattedExpiry}</time>
											</span>
										</div>
									</div>

									<div className="flex flex-wrap items-center gap-2 shrink-0">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isBusy}
											onClick={() => void handleReissueAndCopy(invite.id)}
											className="min-h-[44px] sm:min-h-0"
											leftIcon={!isBusy ? <LinkIcon size={14} /> : undefined}
										>
											Скопировать ссылку
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											loading={isBusy}
											onClick={() => void handleRevokeInvite(invite.id)}
											className="min-h-[44px] sm:min-h-0 text-[var(--danger)]"
											leftIcon={!isBusy ? <Trash2 size={14} /> : undefined}
										>
											Отозвать
										</DenteButton>
									</div>
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</article>
	);
};
