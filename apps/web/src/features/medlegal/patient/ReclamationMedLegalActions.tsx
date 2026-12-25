import React, { useCallback, useEffect, useState } from "react";
import {
	computeReclamationDeadlines,
	DISPUTE_DOMAIN_PROFILES,
	escapeHtml,
	type DisputeDomainId,
} from "@dental/shared";
import { CalendarClock, ClipboardList, FileCheck2, FileOutput, Printer } from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
} from "../../../components/ui";
import { sendReclamationVkkInvitation } from "../medlegalApi";
import { computeZoZppTimer, formatRuDate, formatRuDateTime, isUuidString } from "../medlegalCopyHelpers";
import {
	formatClinicDateTimeLocalInput,
	parseClinicDateTimeLocalToIso,
} from "../medlegalW40bHelpers";
import { ReclamationMedicalExtractForm } from "./ReclamationMedicalExtractForm";
import { ReclamationResponseForm } from "./ReclamationResponseForm";
import { ReclamationVkkProtocolForm } from "./ReclamationVkkProtocolForm";

export interface ReclamationMedLegalActionsProps {
	readonly reclamationId: string;
	readonly patientName?: string | undefined;
	readonly receivedAt?: string | null | undefined;
	readonly zozppDeadlineAt?: string | null | undefined;
	readonly vkkScheduledAt?: string | null | undefined;
	readonly formalResponseSentAt?: string | null | undefined;
	readonly formalResponseDecision?: string | null | undefined;
	readonly createdAt: string;
	readonly toothNumber?: number | null | undefined;
	readonly status?: string | undefined;
	readonly domainId?: DisputeDomainId | undefined;
	readonly claimedAmountKopecks?: number | undefined;
	readonly requestedEmkExtract?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onMutated: () => void | Promise<void>;
}

type ActiveForm = "none" | "vkk" | "vkk_protocol" | "emk_extract" | "response";

const DEFAULT_VKK_LOCATION = "Кабинет главного врача";

function buildDefaultVkkScheduledInput(clinicTimezone?: string | null | undefined): string {
	return formatClinicDateTimeLocalInput(
		Date.now() + 48 * 60 * 60 * 1000,
		clinicTimezone,
	);
}

export const ReclamationMedLegalActions: React.FC<ReclamationMedLegalActionsProps> = ({
	reclamationId,
	patientName,
	receivedAt,
	zozppDeadlineAt,
	vkkScheduledAt,
	formalResponseSentAt,
	formalResponseDecision,
	createdAt,
	toothNumber,
	status,
	domainId: initialDomainId,
	claimedAmountKopecks,
	requestedEmkExtract: initialRequestedEmkExtract,
	clinicTimezone,
	onMutated,
}) => {
	const [activeForm, setActiveForm] = useState<ActiveForm>("none");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [domainId, setDomainId] = useState<DisputeDomainId>(
		initialDomainId ?? "therapy_endo",
	);
	const domainProfile = DISPUTE_DOMAIN_PROFILES[domainId];

	const [requestedEmkExtract, setRequestedEmkExtract] = useState(
		Boolean(initialRequestedEmkExtract) || domainProfile.requiresEmk30dTimerByDefault,
	);
	const [emkExtractIssuedAt, setEmkExtractIssuedAt] = useState<string | null>(null);

	const [scheduledAtLocal, setScheduledAtLocal] = useState(() =>
		buildDefaultVkkScheduledInput(clinicTimezone),
	);
	const [location, setLocation] = useState(DEFAULT_VKK_LOCATION);
	const [channel, setChannel] = useState<"sms" | "paper_print" | "email">("sms");

	const resetInvitationDraft = useCallback(() => {
		setError(null);
		setScheduledAtLocal(buildDefaultVkkScheduledInput(clinicTimezone));
		setLocation(DEFAULT_VKK_LOCATION);
		setChannel("sms");
	}, [clinicTimezone]);

	const closeActiveForm = useCallback(() => {
		setActiveForm("none");
		resetInvitationDraft();
	}, [resetInvitationDraft]);

	useEffect(() => {
		setActiveForm("none");
		resetInvitationDraft();
		const nextDomain = initialDomainId ?? "therapy_endo";
		setDomainId(nextDomain);
		setRequestedEmkExtract(
			Boolean(initialRequestedEmkExtract) ||
				DISPUTE_DOMAIN_PROFILES[nextDomain].requiresEmk30dTimerByDefault,
		);
		setEmkExtractIssuedAt(null);
	}, [reclamationId, initialDomainId, initialRequestedEmkExtract, resetInvitationDraft]);

	if (!isUuidString(reclamationId)) {
		return null;
	}

	const timer = computeZoZppTimer(
		receivedAt ?? createdAt,
		zozppDeadlineAt ?? null,
		formalResponseSentAt ?? null,
		clinicTimezone,
	);

	const tripleDeadlines = computeReclamationDeadlines({
		receivedAt: receivedAt ?? createdAt,
		vkkScheduledAt: vkkScheduledAt ?? null,
		formalResponseSentAt: formalResponseSentAt ?? null,
		emkExtractRequested: requestedEmkExtract,
		emkExtractIssuedAt,
		hasMonetaryOrWarrantyClaim: domainProfile.requiresZozpp10dTimer,
	});

	const emkDeadlineLabel = formatRuDate(tripleDeadlines.emkExtract30d.deadlineAtIso, clinicTimezone);
	const emkShortDate = emkDeadlineLabel.slice(0, 5);
	const emkBadgeText = emkExtractIssuedAt
		? `Выписка карты выдана ${formatRuDate(emkExtractIssuedAt, clinicTimezone)}`
		: tripleDeadlines.emkExtract30d.isOverdue
			? `Выписка карты (30 дн., до ${emkShortDate}): просрочено ${Math.abs(tripleDeadlines.emkExtract30d.daysRemaining)} дн.`
			: `Выписка карты (30 дн., до ${emkShortDate}): осталось ${tripleDeadlines.emkExtract30d.daysRemaining} дн.`;

	const handleInviteVkk = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const commissionDateIso = parseClinicDateTimeLocalToIso(
				scheduledAtLocal,
				clinicTimezone,
			);
			if (!commissionDateIso) {
				throw new Error("Укажите корректную дату и время комиссии.");
			}
			const res = await sendReclamationVkkInvitation(reclamationId, {
				commissionDateIso,
				locationText: location.trim() || undefined,
				sendChannel: channel,
			});
			showToast("Приглашение на комиссионный осмотр оформлено", "success", 3500);
			closeActiveForm();
			if (res.document) {
				const patientLabel = patientName?.trim() || "—";
				DentePrintEngine.printHtml(
					`<h1>Приглашение на комиссионный осмотр</h1><p>Пациент: ${escapeHtml(patientLabel)}</p><p>Дата и время: ${escapeHtml(formatRuDateTime(commissionDateIso, clinicTimezone))}</p><p>Место проведения: ${escapeHtml(location.trim() || DEFAULT_VKK_LOCATION)}</p>`,
					{ title: res.document.title },
				);
			}
			await onMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить приглашение.");
		} finally {
			setBusy(false);
		}
	};

	const showEmkBadge =
		requestedEmkExtract ||
		domainProfile.requiresEmk30dTimerByDefault ||
		Boolean(emkExtractIssuedAt) ||
		activeForm === "emk_extract";

	const decisionStatusBadge =
		status === "escalated_court"
			? { label: "Судебный спор", tone: "danger" as const }
			: status === "escalated_regulator"
				? { label: "Обращение в надзорный орган", tone: "warning" as const }
				: status === "denied_awaiting_reaction" || formalResponseDecision === "denied"
					? { label: "Отказ направлен, ждём реакцию", tone: "warning" as const }
					: formalResponseDecision
						? { label: "Ответ оформлен", tone: "success" as const }
						: null;

	const zozppPillToneClass = timer.isOverdue
		? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/20"
		: timer.isUrgent
			? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/20"
			: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/20";
	const zozppDotToneClass = timer.isOverdue
		? "bg-[var(--bad-fg)]"
		: timer.isUrgent
			? "bg-[var(--warn-fg)]"
			: "bg-[var(--info-fg)]";

	const emkPillToneClass = emkExtractIssuedAt
		? "bg-[var(--success-soft)] text-[var(--ok-fg)] border-[var(--ok-fg)]/20"
		: tripleDeadlines.emkExtract30d.isOverdue
			? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/20"
			: tripleDeadlines.emkExtract30d.isUrgent
				? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/20"
				: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/20";
	const emkDotToneClass = emkExtractIssuedAt
		? "bg-[var(--ok-fg)]"
		: tripleDeadlines.emkExtract30d.isOverdue
			? "bg-[var(--bad-fg)]"
			: tripleDeadlines.emkExtract30d.isUrgent
				? "bg-[var(--warn-fg)]"
				: "bg-[var(--info-fg)]";

	const activeTabButtonClass =
		"!border-[var(--primary)] !bg-[var(--teal-surface)] !text-[var(--accent-text)] dark:!text-[var(--teal-2)]";

	const toggleForm = (target: Exclude<ActiveForm, "none">) => {
		setActiveForm((prev) => {
			if (prev === target) {
				resetInvitationDraft();
				return "none";
			}
			resetInvitationDraft();
			return target;
		});
	};

	return (
		<div className="mt-2.5 border-t border-[var(--line)] pt-2.5 space-y-2.5 min-w-0">
			<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
				<div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
					<DenteBadge tone="neutral">{domainProfile.shortLabelRu}</DenteBadge>
					{domainProfile.requiresZozpp10dTimer ? (
						<span
							className={`inline-flex items-start gap-1.5 min-h-[24px] max-w-full px-2.5 py-0.5 text-xs leading-4 font-medium rounded-xl border whitespace-normal text-left ${zozppPillToneClass}`}
						>
							<span
								aria-hidden="true"
								className={`w-1.5 h-1.5 mt-1.5 rounded-full shrink-0 ${zozppDotToneClass}`}
							/>
							<span className="min-w-0">
								10-дневный срок ответа (до {timer.deadlineLabel.slice(0, 5)}): {timer.statusLabel}
							</span>
						</span>
					) : null}
					{showEmkBadge ? (
						<span
							className={`inline-flex items-start gap-1.5 min-h-[24px] max-w-full px-2.5 py-0.5 text-xs leading-4 font-medium rounded-xl border whitespace-normal text-left ${emkPillToneClass}`}
						>
							<span
								aria-hidden="true"
								className={`w-1.5 h-1.5 mt-1.5 rounded-full shrink-0 ${emkDotToneClass}`}
							/>
							<span className="min-w-0">{emkBadgeText}</span>
						</span>
					) : null}
					{vkkScheduledAt ? (
						<DenteBadge tone="neutral">
							Комиссия: {formatRuDate(vkkScheduledAt, clinicTimezone)}
						</DenteBadge>
					) : null}
					{decisionStatusBadge ? (
						<DenteBadge tone={decisionStatusBadge.tone}>
							{decisionStatusBadge.label}
						</DenteBadge>
					) : null}
				</div>

				<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-1.5 w-full sm:w-auto">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline
						aria-pressed={activeForm === "vkk"}
						className={`justify-start sm:justify-center text-left sm:text-center ${activeForm === "vkk" ? activeTabButtonClass : ""}`}
						leftIcon={<CalendarClock className="w-3.5 h-3.5" />}
						onClick={() => toggleForm("vkk")}
					>
						Пригласить на ВК
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline
						aria-pressed={activeForm === "vkk_protocol"}
						className={`justify-start sm:justify-center text-left sm:text-center ${activeForm === "vkk_protocol" ? activeTabButtonClass : ""}`}
						leftIcon={<ClipboardList className="w-3.5 h-3.5" />}
						onClick={() => toggleForm("vkk_protocol")}
					>
						Собрать протокол ВК
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline
						aria-pressed={activeForm === "emk_extract"}
						className={`justify-start sm:justify-center text-left sm:text-center ${activeForm === "emk_extract" ? activeTabButtonClass : ""}`}
						leftIcon={<FileOutput className="w-3.5 h-3.5" />}
						onClick={() => {
							setRequestedEmkExtract(true);
							toggleForm("emk_extract");
						}}
					>
						Выдать выписку
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline
						aria-pressed={activeForm === "response"}
						className={`justify-start sm:justify-center text-left sm:text-center ${activeForm === "response" ? activeTabButtonClass : ""}`}
						leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
						onClick={() => toggleForm("response")}
					>
						Оформить ответ
					</DenteButton>
				</div>
			</div>

			{error ? <p className="m-0 text-xs text-[var(--bad-fg)]">{error}</p> : null}

			{activeForm === "vkk" ? (
				<form
					onSubmit={(e) => void handleInviteVkk(e)}
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 space-y-2.5"
				>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						<DenteInput
							label="Дата и время комиссии"
							type="datetime-local"
							value={scheduledAtLocal}
							onChange={(e) => setScheduledAtLocal(e.target.value)}
						/>
						<DenteInput
							label="Место осмотра"
							value={location}
							onChange={(e) => setLocation(e.target.value)}
						/>
						<DenteSelect
							label="Канал уведомления"
							value={channel}
							onChange={(v) => {
								if (v === "sms" || v === "paper_print" || v === "email") {
									setChannel(v);
								}
							}}
							options={[
								{ value: "sms", label: "СМС + печатная форма" },
								{ value: "paper_print", label: "Бумажное вручение" },
								{ value: "email", label: "Электронная почта" },
							]}
						/>
					</div>
					<div className="flex justify-end gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={closeActiveForm}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							loading={busy}
							leftIcon={<Printer className="w-4 h-4" />}
						>
							Сохранить и распечатать
						</DenteButton>
					</div>
				</form>
			) : null}

			{activeForm === "vkk_protocol" ? (
				<ReclamationVkkProtocolForm
					key={reclamationId}
					reclamationId={reclamationId}
					patientName={patientName}
					domainId={domainId}
					onDomainIdChange={setDomainId}
					defaultToothNumber={toothNumber}
					defaultClaimedAmountKopecks={claimedAmountKopecks}
					requestedEmkExtract={requestedEmkExtract}
					onRequestedEmkExtractChange={setRequestedEmkExtract}
					onClose={closeActiveForm}
					onMutated={onMutated}
				/>
			) : null}

			{activeForm === "emk_extract" ? (
				<ReclamationMedicalExtractForm
					key={reclamationId}
					reclamationId={reclamationId}
					patientName={patientName}
					onIssued={(issuedAtIso) => {
						setRequestedEmkExtract(true);
						setEmkExtractIssuedAt(issuedAtIso);
					}}
					onClose={closeActiveForm}
					onMutated={onMutated}
				/>
			) : null}

			{activeForm === "response" ? (
				<ReclamationResponseForm
					key={reclamationId}
					reclamationId={reclamationId}
					patientName={patientName}
					domainId={domainId}
					onClose={closeActiveForm}
					onMutated={onMutated}
				/>
			) : null}
		</div>
	);
};
