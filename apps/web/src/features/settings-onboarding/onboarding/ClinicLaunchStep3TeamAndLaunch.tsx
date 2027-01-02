import { useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, Cpu, Plus, Sparkles, Trash2, UserPlus } from "lucide-react";
import type { StaffRole } from "@dental/shared";
import { staffRoleLabels } from "../../../workspaceUiLabels";
import { DenteBadge, DenteButton, DenteCard, DenteInput, DenteSelect, DenteStatusBanner, copyToClinicClipboard } from "../../../components/ui";
import { showToast } from "../../../components/GlobalToast";
import type {
	LaunchScaleMode,
	OnboardingV2CompleteResponse,
	WizardChairDraft,
	WizardProfileDraft,
	WizardStaffInviteDraft,
} from "./onboardingV2Types";
import { StarterDocumentsPackageCard } from "./StarterDocumentsPackageCard";
import { ClinicMaterialStackFields } from "../sections/clinical/ClinicMaterialStackFields.js";
import React from "react";
import {
	hasAnyMaterialStackDraftValue,
	type ClinicMaterialStackDraft,
	type ClinicMaterialStackFieldKey,
} from "../sections/clinical/clinicMaterialStackForm.js";

export interface DetectedHardwareSummary {
	readonly presetId: string;
	readonly name: string;
	readonly vendor: string;
}

export interface ClinicLaunchStep3TeamAndLaunchProps {
	readonly scaleMode: LaunchScaleMode;
	readonly chairs: readonly WizardChairDraft[];
	readonly onAddChair: (name: string) => void;
	readonly onRenameChair: (id: string, name: string) => void;
	readonly onRemoveChair: (id: string) => void;
	readonly staff: readonly WizardStaffInviteDraft[];
	readonly onAddStaffMember: (member: Omit<WizardStaffInviteDraft, "id">) => void;
	readonly onRemoveStaffMember: (id: string) => void;
	readonly detectedHardware: readonly DetectedHardwareSummary[];
	readonly submitError: string | null;
	readonly onRetrySubmit: () => void;
	readonly setupInitEmail?: string | undefined;
	readonly onChangeSetupInitEmail?: ((val: string) => void) | undefined;
	readonly setupInitPassword?: string | undefined;
	readonly onChangeSetupInitPassword?: ((val: string) => void) | undefined;
	readonly setupInitOwnerName?: string | undefined;
	readonly onChangeSetupInitOwnerName?: ((val: string) => void) | undefined;
	readonly setupInitOwnerPin?: string | undefined;
	readonly onChangeSetupInitOwnerPin?: ((val: string) => void) | undefined;
	readonly isRunningSetupInit?: boolean | undefined;
	readonly setupInitError?: string | null | undefined;
	readonly setupInitCompleted?: boolean | undefined;
	readonly defaultShowSetupInit?: boolean | undefined;
	readonly onRunInitialClinicSetup?: (() => void) | undefined;
	readonly materialStackDraft?: ClinicMaterialStackDraft | undefined;
	readonly onChangeMaterialStackField?:
		| ((key: ClinicMaterialStackFieldKey, value: string) => void)
		| undefined;
	readonly onResetMaterialStackDraft?: (() => void) | undefined;
}

const INVITE_ROLE_OPTIONS: ReadonlyArray<{ readonly value: StaffRole; readonly label: string }> = [
	{ value: "doctor", label: staffRoleLabels.doctor },
	{ value: "assistant", label: staffRoleLabels.assistant },
	{ value: "administrator", label: staffRoleLabels.administrator },
	{ value: "registrar", label: staffRoleLabels.registrar },
	{ value: "senior_admin", label: staffRoleLabels.senior_admin },
	{ value: "head_doctor", label: staffRoleLabels.head_doctor },
	{ value: "senior_nurse", label: staffRoleLabels.senior_nurse },
	{ value: "accountant", label: staffRoleLabels.accountant },
	{ value: "curator", label: staffRoleLabels.curator },
];

export const ClinicLaunchStep3TeamAndLaunch: React.FC<ClinicLaunchStep3TeamAndLaunchProps> = ({
	scaleMode,
	chairs,
	onAddChair,
	onRenameChair,
	onRemoveChair,
	staff,
	onAddStaffMember,
	onRemoveStaffMember,
	detectedHardware,
	submitError,
	onRetrySubmit,
	setupInitEmail = "",
	onChangeSetupInitEmail,
	setupInitPassword = "",
	onChangeSetupInitPassword,
	setupInitOwnerName = "",
	onChangeSetupInitOwnerName,
	setupInitOwnerPin = "",
	onChangeSetupInitOwnerPin,
	isRunningSetupInit = false,
	setupInitError = null,
	setupInitCompleted = false,
	defaultShowSetupInit = false,
	onRunInitialClinicSetup,
	materialStackDraft,
	onChangeMaterialStackField,
	onResetMaterialStackDraft,
}) => {
	const [newChairName, setNewChairName] = useState("");
	const [newStaffName, setNewStaffName] = useState("");
	const [newStaffRole, setNewStaffRole] = useState<StaffRole>("doctor");
	const [newStaffEmail, setNewStaffEmail] = useState("");
	const [showSoloStaffForm, setShowSoloStaffForm] = useState(staff.length > 0);
	const [showMaterialStack, setShowMaterialStack] = useState(() =>
		materialStackDraft ? hasAnyMaterialStackDraftValue(materialStackDraft) : false,
	);
	const [showSetupInitCard, setShowSetupInitCard] = useState(defaultShowSetupInit);

	const handleCreateChair = () => {
		const trimmed = newChairName.trim() || `Кресло ${chairs.length + 1}`;
		onAddChair(trimmed);
		setNewChairName("");
	};

	const handleCreateStaff = () => {
		const trimmed = newStaffName.trim();
		if (!trimmed) return;
		onAddStaffMember({
			fullName: trimmed,
			role: newStaffRole,
			specialty: "therapist",
			phone: "",
			email: newStaffEmail.trim(),
		});
		setNewStaffName("");
		setNewStaffEmail("");
	};

	return (
		<div className="space-y-4 min-w-0" data-testid="clinic-launch-step-3">
			<DenteStatusBanner
				tone="warning"
				message={submitError}
				actionLabel={submitError ? "Повторить запуск" : undefined}
				onAction={submitError ? onRetrySubmit : undefined}
			/>

			<DenteCard
				padding="md"
				title={scaleMode === "solo_doctor" ? "Кабинет и расписание" : "Кабинеты и кресла"}
				subtitle="Названия кабинетов отображаются колонками в расписании"
				headerActions={<DenteBadge tone="neutral">Всего: {chairs.length}</DenteBadge>}
			>
				<div className="space-y-2.5">
					{chairs.map((chair, idx) => (
						<div key={chair.id} className="flex items-center gap-2">
							<span className="w-7 h-7 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-semibold flex items-center justify-center shrink-0">
								{idx + 1}
							</span>
							<DenteInput
								aria-label={`Название кабинета ${idx + 1}`}
								value={chair.name}
								onChange={(e) => onRenameChair(chair.id, e.target.value)}
							/>
							{chairs.length > 1 ? (
								<DenteButton
									variant="destructive-ghost"
									size="sm"
									onClick={() => onRemoveChair(chair.id)}
									aria-label={`Удалить ${chair.name}`}
									leftIcon={<Trash2 className="w-4 h-4 shrink-0 text-current" />}
								/>
							) : null}
						</div>
					))}

					{scaleMode !== "solo_doctor" ? (
						<div className="flex flex-col sm:flex-row gap-2 pt-1">
							<DenteInput
								placeholder="Добавить кабинет (например: Кабинет 3 — Ортопедия)"
								value={newChairName}
								onChange={(e) => setNewChairName(e.target.value)}
							/>
							<DenteButton
								variant="secondary"
								size="md"
								onClick={handleCreateChair}
								leftIcon={<Plus className="w-4 h-4 shrink-0" />}
								className="shrink-0 max-md:w-full"
							>
								Добавить кресло
							</DenteButton>
						</div>
					) : null}
				</div>
			</DenteCard>

			<DenteCard
				padding="md"
				title="Команда клиники"
				subtitle={
					scaleMode === "solo_doctor"
						? "Сотрудники не обязательны — можно работать в одиночку."
						: "Добавьте врачей или администратора; для них автоматически создадутся приглашения и временный PIN"
				}
				headerActions={
					scaleMode === "solo_doctor" ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setShowSoloStaffForm((prev) => !prev)}
							leftIcon={<UserPlus className="w-3.5 h-3.5 shrink-0" />}
						>
							{showSoloStaffForm ? "Скрыть" : "Добавить коллегу"}
						</DenteButton>
					) : (
						<DenteBadge tone="neutral">Приглашений: {staff.length}</DenteBadge>
					)
				}
			>
				{showSoloStaffForm || scaleMode !== "solo_doctor" ? (
					<div className="space-y-3">
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
							<DenteInput
								label="ФИО сотрудника"
								placeholder="Например: Петрова Анна"
								value={newStaffName}
								onChange={(e) => setNewStaffName(e.target.value)}
								data-testid="clinic-launch-staff-name-input"
							/>
							<DenteSelect
								label="Роль"
								options={INVITE_ROLE_OPTIONS}
								value={newStaffRole}
								onChange={(val) => setNewStaffRole(val as StaffRole)}
								testId="clinic-launch-staff-role-select"
							/>
							<DenteInput
								label="Почта для приглашения (по желанию)"
								placeholder="doctor@clinic.ru"
								type="email"
								value={newStaffEmail}
								onChange={(e) => setNewStaffEmail(e.target.value)}
							/>
						</div>
						<div className="flex justify-end">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={handleCreateStaff}
								leftIcon={<UserPlus className="w-4 h-4 shrink-0" />}
								data-testid="clinic-launch-add-staff-btn"
							>
								Добавить в команду
							</DenteButton>
						</div>

						{staff.length > 0 ? (
							<div className="space-y-1.5">
								{staff.map((member) => (
									<div
										key={member.id}
										className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs"
									>
										<div className="min-w-0">
											<span className="font-semibold text-[var(--ink)]">{member.fullName}</span>
											<span className="text-[var(--ink-muted)]">
												{" · "}
												{staffRoleLabels[member.role] || member.role}
												{member.email ? ` · ${member.email}` : ""}
											</span>
										</div>
										<DenteButton
											variant="destructive-ghost"
											size="sm"
											onClick={() => onRemoveStaffMember(member.id)}
											aria-label={`Удалить сотрудника ${member.fullName}`}
											leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
										/>
									</div>
								))}
							</div>
						) : null}
					</div>
				) : (
					<div className="text-xs text-[var(--ink-muted)]">
						Включён режим для одного врача: ассистенты и администраторы не нужны.
					</div>
				)}
			</DenteCard>

			{materialStackDraft && onChangeMaterialStackField ? (
				<DenteCard
					padding="md"
					data-testid="clinic-launch-material-stack-card"
				>
					<div className="flex items-start justify-between gap-2 min-w-0">
						<div className="min-w-0 flex-1 text-start">
							<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] break-words">
								Материалы клиники
							</h2>
							<p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)] break-words">
								Все поля необязательные: к ним легко вернуться в разделе «Настройки → Медкарта и прайс-лист».
							</p>
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								if (showMaterialStack) {
									onResetMaterialStackDraft?.();
									setShowMaterialStack(false);
									return;
								}
								setShowMaterialStack(true);
							}}
							aria-expanded={showMaterialStack}
							className="shrink-0 self-start"
							data-testid="clinic-launch-toggle-material-stack-btn"
						>
							{showMaterialStack ? "Заполнить позже" : "Настроить"}
						</DenteButton>
					</div>
					{showMaterialStack ? (
						<div className="mt-4" data-testid="clinic-launch-material-stack-form">
							<ClinicMaterialStackFields
								draft={materialStackDraft}
								onChangeField={onChangeMaterialStackField}
								testIdPrefix="wizard-material-stack"
							/>
						</div>
					) : null}
				</DenteCard>
			) : null}

			{detectedHardware.length > 0 ? (
				<DenteCard
					padding="sm"
					title="Оборудование на этом рабочем месте"
					subtitle="Обнаруженные устройства будут привязаны только к текущему компьютеру"
				>
					<div className="flex flex-wrap gap-2">
						{detectedHardware.map((dev) => (
							<DenteBadge key={dev.presetId} tone="info" icon={<Cpu className="w-3 h-3" />}>
								{dev.vendor}: {dev.name}
							</DenteBadge>
						))}
					</div>
				</DenteCard>
			) : null}

			{onRunInitialClinicSetup ? (
				<DenteCard
					padding="sm"
					title="Первый вход и пароль администратора"
					subtitle="Нужен только при первом запуске пустой клиники."
					className={showSetupInitCard && !setupInitCompleted ? "" : "[&>div:first-child]:mb-0"}
					headerActions={
						setupInitCompleted ? (
							<DenteBadge tone="success">Создано</DenteBadge>
						) : (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowSetupInitCard((prev) => !prev)}
								data-testid="clinic-launch-toggle-setup-init-btn"
							>
								{showSetupInitCard ? "Скрыть" : "Настроить доступ"}
							</DenteButton>
						)
					}
				>
					{showSetupInitCard && !setupInitCompleted ? (
						<div className="space-y-3" data-testid="clinic-launch-setup-init-form">
							<DenteStatusBanner tone="warning" message={setupInitError} />
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<DenteInput
									label="Почта владельца (логин)"
									type="email"
									placeholder="owner@clinic.ru"
									value={setupInitEmail}
									onChange={(e) => onChangeSetupInitEmail?.(e.target.value)}
									data-testid="clinic-launch-setup-init-email"
								/>
								<DenteInput
									label="Пароль (от 8 символов)"
									type="password"
									placeholder="Минимум 8 символов"
									value={setupInitPassword}
									onChange={(e) => onChangeSetupInitPassword?.(e.target.value)}
									data-testid="clinic-launch-setup-init-password"
								/>
								<DenteInput
									label="Имя владельца (по желанию)"
									type="text"
									placeholder="Иванов Сергей"
									value={setupInitOwnerName}
									onChange={(e) => onChangeSetupInitOwnerName?.(e.target.value)}
								/>
								<DenteInput
									label="PIN для быстрого входа (4–12 цифр)"
									type="password"
									inputMode="numeric"
									placeholder="Например: 2580"
									value={setupInitOwnerPin}
									onChange={(e) => onChangeSetupInitOwnerPin?.(e.target.value.replace(/[^\d]/g, ""))}
								/>
							</div>
							<div className="flex justify-end">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isRunningSetupInit}
									onClick={onRunInitialClinicSetup}
									data-testid="clinic-launch-run-setup-init-btn"
								>
									Создать учётную запись клиники
								</DenteButton>
							</div>
						</div>
					) : null}
				</DenteCard>
			) : null}
		</div>
	);
};

export function buildAbsoluteInviteLink(rawLink: string | null | undefined, origin?: string): string {
	const trimmed = (rawLink ?? "").trim();
	if (!trimmed) return "";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	const resolvedOrigin =
		origin?.trim() ||
		(typeof window !== "undefined" && window.location?.origin ? window.location.origin : "");
	if (!resolvedOrigin) return trimmed;
	return `${resolvedOrigin.replace(/\/+$/, "")}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
}

export function formatAllOnboardingCredentialsText(
	result: Pick<OnboardingV2CompleteResponse, "pendingCredentials" | "pendingInvites">,
	origin?: string,
): string {
	const lines: string[] = [];
	const visibleCredentials = (result.pendingCredentials ?? []).filter(
		(cred) => !cred.redacted && Boolean(cred.tempPin?.trim()),
	);
	if (visibleCredentials.length > 0) {
		lines.push("Временные PIN-коды сотрудников:");
		for (const cred of visibleCredentials) {
			const roleLabel = staffRoleLabels[cred.role as StaffRole] || cred.role;
			lines.push(`- ${cred.fullName} (${roleLabel}): PIN ${cred.tempPin}`);
		}
	}
	const visibleInvites = (result.pendingInvites ?? []).filter(
		(invite) => !invite.redacted && Boolean(invite.inviteLink?.trim()),
	);
	if (visibleInvites.length > 0) {
		if (lines.length > 0) lines.push("");
		lines.push("Ссылки-приглашения сотрудников:");
		for (const invite of visibleInvites) {
			const roleLabel = staffRoleLabels[invite.role as StaffRole] || invite.role;
			const fullUrl = buildAbsoluteInviteLink(invite.inviteLink, origin);
			lines.push(`- ${invite.email} (${roleLabel}): ${fullUrl}`);
		}
	}
	return lines.join("\n");
}

export interface ClinicLaunchSuccessScreenProps {
	readonly result: OnboardingV2CompleteResponse;
	readonly clinicProfile?: Partial<WizardProfileDraft> | null | undefined;
	readonly doctorFullName?: string | null | undefined;
	readonly onOpenDocumentsSection?: (() => void) | undefined;
	readonly onStartTrainingSandbox: () => void;
	readonly isStartingSandbox: boolean;
	readonly sandboxError: string | null;
	readonly onCredentialsCopiedChange?: ((copied: boolean) => void) | undefined;
}

export const ClinicLaunchSuccessScreen: React.FC<ClinicLaunchSuccessScreenProps> = ({
	result,
	clinicProfile,
	doctorFullName,
	onOpenDocumentsSection,
	onStartTrainingSandbox,
	isStartingSandbox,
	sandboxError,
	onCredentialsCopiedChange,
}) => {
	const [allCopied, setAllCopied] = useState(false);
	const hasPendingCredentials = Boolean(result.pendingCredentials && result.pendingCredentials.length > 0);
	const hasPendingInvites = Boolean(result.pendingInvites && result.pendingInvites.length > 0);
	const hasUnredactedCredentials = Boolean(
		result.pendingCredentials?.some((cred) => !cred.redacted && Boolean(cred.tempPin?.trim())),
	);
	const hasUnredactedInvites = Boolean(
		result.pendingInvites?.some((invite) => !invite.redacted && Boolean(invite.inviteLink?.trim())),
	);
	const hasSecretsToCopy = hasUnredactedCredentials || hasUnredactedInvites;

	useEffect(() => {
		if (!hasUnredactedCredentials || allCopied || typeof window === "undefined") return;
		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => window.removeEventListener("beforeunload", handleBeforeUnload);
	}, [hasUnredactedCredentials, allCopied]);

	const handleCopyAll = async () => {
		const text = formatAllOnboardingCredentialsText(result);
		if (!text) return;
		const ok = await copyToClinicClipboard(text);
		if (ok) {
			setAllCopied(true);
			onCredentialsCopiedChange?.(true);
			showToast("PIN-коды и ссылки скопированы в буфер обмена", "success");
		} else {
			showToast("Не удалось скопировать PIN-коды. Выделите и сохраните их вручную.", "warning");
		}
	};

	return (
		<div className="space-y-4 py-2 min-w-0" data-testid="clinic-launch-success-screen">
			<div className="flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4">
				<CheckCircle2 className="w-6 h-6 text-[var(--ok-fg)] shrink-0 mt-0.5" />
				<div className="space-y-1 min-w-0">
					<div className="text-base font-semibold text-[var(--ink)]">
						Рабочее пространство готово к приёму
					</div>
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
						Создано кабинетов: {result.chairsCount} · Услуг в прейскуранте: {result.servicesCreatedCount} ·
						Часовой пояс: {result.timezone}.
					</p>
				</div>
			</div>

			<DenteStatusBanner tone="warning" message={sandboxError} />

			{hasSecretsToCopy ? (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--warn-fg)]">
					<span>
						{allCopied
							? "Временные PIN-коды и ссылки скопированы — передайте их сотрудникам."
							: "Сохраните временные PIN-коды до закрытия окна: повторно они не показываются."}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void handleCopyAll()}
						leftIcon={allCopied ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
						data-testid="clinic-launch-copy-all-credentials-btn"
					>
						{allCopied ? "Скопировано" : "Скопировать все PIN и ссылки"}
					</DenteButton>
				</div>
			) : null}

			{hasPendingCredentials && result.pendingCredentials ? (
				<DenteCard
					padding="md"
					title="Временные PIN-коды для сотрудников"
					subtitle={
						hasUnredactedCredentials
							? "Показываются один раз — передайте их лично и попросите сменить после первого входа."
							: "Временные PIN-коды показывались один раз при первом ответе и скрыты."
					}
					data-testid="clinic-launch-pending-credentials-card"
				>
					<div className="space-y-2">
						{result.pendingCredentials.map((cred) => {
							const isRedacted = Boolean(cred.redacted || !cred.tempPin?.trim());
							return (
								<div
									key={`${cred.fullName}-${cred.role}`}
									className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs"
								>
									<span className="font-medium text-[var(--ink)]">
										{cred.fullName} · {staffRoleLabels[cred.role as StaffRole] || cred.role}
									</span>
									{isRedacted ? (
										<span
											className="text-[var(--ink-muted)]"
											data-testid="clinic-launch-pin-redacted"
										>
											PIN был показан ранее и скрыт
										</span>
									) : (
										<span className="dente-money font-semibold text-[var(--ink)] select-all">
											PIN: {cred.tempPin}
										</span>
									)}
								</div>
							);
						})}
					</div>
				</DenteCard>
			) : null}

			{hasPendingInvites && result.pendingInvites ? (
				<DenteCard
					padding="md"
					title="Приглашения для сотрудников по почте"
					subtitle={
						hasUnredactedInvites
							? "Ссылки действуют 7 дней — их можно скопировать и отправить коллегам."
							: "Ссылки-приглашения показывались один раз при первом ответе и скрыты."
					}
					data-testid="clinic-launch-pending-invites-card"
				>
					<div className="space-y-2">
						{result.pendingInvites.map((invite) => {
							const isRedacted = Boolean(invite.redacted || !invite.inviteLink?.trim());
							const absoluteInviteUrl = isRedacted ? "" : buildAbsoluteInviteLink(invite.inviteLink);
							return (
								<div
									key={invite.email}
									className="flex flex-col gap-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs"
								>
									<span className="font-medium text-[var(--ink)]">
										{invite.email} · {staffRoleLabels[invite.role as StaffRole] || invite.role}
									</span>
									{isRedacted ? (
										<span
											className="text-[var(--ink-muted)]"
											data-testid="clinic-launch-invite-redacted"
										>
											Ссылка была показана ранее и скрыта
										</span>
									) : (
										<span className="break-all text-[var(--ink-muted)] select-all">
											{absoluteInviteUrl}
										</span>
									)}
								</div>
							);
						})}
					</div>
				</DenteCard>
			) : null}

			<StarterDocumentsPackageCard
				result={result}
				clinicProfile={clinicProfile}
				doctorFullName={doctorFullName}
				onOpenDocumentsSection={onOpenDocumentsSection}
			/>

			<DenteCard
				padding="md"
				title="Попробовать на учебной карточке"
				subtitle="Откроет пробного пациента, осмотр и черновик счёта. Учебные записи не попадут в кассу и отчёты."
			>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onStartTrainingSandbox}
					loading={isStartingSandbox}
					leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
					className="max-md:w-full"
					data-testid="clinic-launch-start-sandbox-btn"
				>
					Открыть учебную карточку и тур
				</DenteButton>
			</DenteCard>
		</div>
	);
};
