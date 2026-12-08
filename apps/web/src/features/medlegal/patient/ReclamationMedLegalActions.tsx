import React, { useState } from "react";
import { rublesToKopecks } from "@dental/shared";
import { CalendarClock, FileCheck2, Printer } from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
	DenteTextarea,
} from "../../../components/ui";
import {
	issueReclamationFormalResponse,
	sendReclamationVkkInvitation,
} from "../medlegalApi";
import { computeZoZppTimer, isUuidString } from "../medlegalCopyHelpers";

export interface ReclamationMedLegalActionsProps {
	readonly reclamationId: string;
	readonly patientName?: string | undefined;
	readonly receivedAt?: string | null | undefined;
	readonly zozppDeadlineAt?: string | null | undefined;
	readonly vkkScheduledAt?: string | null | undefined;
	readonly formalResponseSentAt?: string | null | undefined;
	readonly formalResponseDecision?: string | null | undefined;
	readonly createdAt: string;
	readonly onMutated: () => void | Promise<void>;
}

type ActiveForm = "none" | "vkk" | "response";

export const ReclamationMedLegalActions: React.FC<ReclamationMedLegalActionsProps> = ({
	reclamationId,
	patientName,
	receivedAt,
	zozppDeadlineAt,
	vkkScheduledAt,
	formalResponseSentAt,
	formalResponseDecision,
	createdAt,
	onMutated,
}) => {
	const [activeForm, setActiveForm] = useState<ActiveForm>("none");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const defaultScheduled = new Date(Date.now() + 48 * 60 * 60 * 1000)
		.toISOString()
		.slice(0, 16);
	const [scheduledAtLocal, setScheduledAtLocal] = useState(defaultScheduled);
	const [location, setLocation] = useState("Кабинет главного врача");
	const [channel, setChannel] = useState<"sms" | "paper_print" | "email">("sms");

	const [decision, setDecision] = useState<
		"satisfied" | "partially_satisfied" | "denied" | "mediation_proposed"
	>("satisfied");
	const [responseSummary, setResponseSummary] = useState(
		"Комиссией клиники проведена проверка медицинской документации и осмотр. Назначено безвозмездное устранение недостатков.",
	);
	const [refundRub, setRefundRub] = useState("0");

	if (!isUuidString(reclamationId)) {
		return null;
	}

	const timer = computeZoZppTimer(
		receivedAt ?? createdAt,
		zozppDeadlineAt ?? null,
		formalResponseSentAt ?? null,
	);

	const handleInviteVkk = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const parsedDate = new Date(scheduledAtLocal);
			if (Number.isNaN(parsedDate.getTime())) {
				throw new Error("Укажите корректную дату и время комиссии.");
			}
			const res = await sendReclamationVkkInvitation(reclamationId, {
				commissionDateIso: parsedDate.toISOString(),
				locationText: location.trim() || undefined,
				sendChannel: channel,
			});
			showToast("Приглашение на комиссионный осмотр оформлено", "success", 3500);
			setActiveForm("none");
			if (res.document) {
				DentePrintEngine.printHtml(
					`<h1>Приглашение на комиссионный осмотр</h1><p>Пациент: ${patientName ?? ""}</p><p>Дата и время: ${parsedDate.toLocaleString("ru-RU")}</p><p>Место проведения: ${location}</p>`,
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

	const handleFormalResponse = async (e: React.FormEvent) => {
		e.preventDefault();
		if (responseSummary.trim().length < 10) {
			setError("Укажите мотивированный текст ответа (не менее 10 символов).");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await issueReclamationFormalResponse(reclamationId, {
				decision,
				responseText: responseSummary.trim(),
				refundApprovedKopecks: rublesToKopecks(Number(refundRub.replace(",", ".")) || 0),
				reworkOffered: decision === "satisfied" || decision === "partially_satisfied",
				sendChannel: "paper_print",
			});
			showToast("Ответ по обращению сохранён в карте", "success", 3500);
			setActiveForm("none");
			if (res.document) {
				DentePrintEngine.printHtml(
					`<h1>Ответ клиники на обращение пациента</h1><p>Пациент: ${patientName ?? ""}</p><p>${responseSummary}</p>`,
					{ title: res.document.title },
				);
			}
			await onMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить ответ.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="mt-2.5 border-t border-[var(--line)] pt-2.5 space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-1.5">
					<DenteBadge
						tone={timer.isOverdue ? "danger" : timer.isUrgent ? "warning" : "info"}
						dot
					>
						10-дневный срок (до {timer.deadlineLabel}): {timer.statusLabel}
					</DenteBadge>
					{vkkScheduledAt ? (
						<DenteBadge tone="neutral">
							Комиссия: {new Date(vkkScheduledAt).toLocaleDateString("ru-RU")}
						</DenteBadge>
					) : null}
					{formalResponseDecision ? (
						<DenteBadge tone="success">Ответ оформлен</DenteBadge>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<CalendarClock className="w-3.5 h-3.5" />}
						onClick={() => setActiveForm((prev) => (prev === "vkk" ? "none" : "vkk"))}
					>
						Пригласить на осмотр
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
						onClick={() =>
							setActiveForm((prev) => (prev === "response" ? "none" : "response"))
						}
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
							onClick={() => setActiveForm("none")}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={busy}
							leftIcon={<Printer className="w-3.5 h-3.5" />}
						>
							Сохранить и распечатать
						</DenteButton>
					</div>
				</form>
			) : null}

			{activeForm === "response" ? (
				<form
					onSubmit={(e) => void handleFormalResponse(e)}
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 space-y-2.5"
				>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<DenteSelect
							label="Решение комиссии"
							value={decision}
							onChange={(v) => {
								if (
									v === "satisfied" ||
									v === "partially_satisfied" ||
									v === "denied" ||
									v === "mediation_proposed"
								) {
									setDecision(v);
								}
							}}
							options={[
								{ value: "satisfied", label: "Удовлетворено" },
								{ value: "partially_satisfied", label: "Удовлетворено частично" },
								{ value: "mediation_proposed", label: "Предложено мировое решение" },
								{ value: "denied", label: "Отказано — дефект не подтверждён" },
							]}
						/>
						<DenteInput
							label="Сумма одобренного возврата, ₽"
							value={refundRub}
							onChange={(e) => setRefundRub(e.target.value)}
						/>
					</div>
					<DenteTextarea
						label="Мотивированный ответ пациенту"
						rows={2}
						value={responseSummary}
						onChange={(e) => setResponseSummary(e.target.value)}
					/>
					<div className="flex justify-end gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setActiveForm("none")}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={busy}
							leftIcon={<Printer className="w-3.5 h-3.5" />}
						>
							Зафиксировать ответ
						</DenteButton>
					</div>
				</form>
			) : null}
		</div>
	);
};
