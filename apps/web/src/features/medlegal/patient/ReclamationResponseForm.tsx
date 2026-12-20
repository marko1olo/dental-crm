import React, { useCallback, useState } from "react";
import {
	buildSafePublicReviewReplyDraft,
	DISPUTE_DOMAIN_PROFILES,
	PUBLIC_REVIEW_PLATFORM_LABELS_RU,
	PUBLIC_REVIEW_PLATFORMS,
	scrubPublicReviewResponse,
	type DisputeDomainId,
	type PublicReviewPlatform,
} from "@dental/shared";
import { Printer, ShieldCheck } from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
	DenteTextarea,
} from "../../../components/ui";
import {
	issueReclamationFormalResponse,
	prepareReclamationPublicReviewReply,
} from "../medlegalApi";
import {
	buildFormalResponsePrintHtml,
	validateFormalResponseSubmission,
	type FormalResponseDecision,
	type FormalResponseOutcomeStatus,
} from "../medlegalCopyHelpers";

const DEFAULT_RESPONSE_SUMMARY =
	"Комиссией клиники проведена проверка медицинской документации и осмотр. Подготовлен мотивированный ответ по итогам разбора.";

export interface ReclamationResponseFormProps {
	readonly reclamationId: string;
	readonly patientName?: string | undefined;
	readonly domainId: DisputeDomainId;
	readonly onClose: () => void;
	readonly onMutated: () => void | Promise<void>;
}

export const ReclamationResponseForm: React.FC<ReclamationResponseFormProps> = ({
	reclamationId,
	patientName,
	domainId,
	onClose,
	onMutated,
}) => {
	const domainProfile = DISPUTE_DOMAIN_PROFILES[domainId];
	const [responseMode, setResponseMode] = useState<"formal" | "public_review">("formal");
	const [decision, setDecision] = useState<FormalResponseDecision>("satisfied");
	const [outcomeStatus, setOutcomeStatus] = useState<FormalResponseOutcomeStatus>(
		"denied_awaiting_reaction",
	);
	const [reworkDoctorHandover, setReworkDoctorHandover] = useState(false);
	const [patientNoShowAct, setPatientNoShowAct] = useState(false);
	const [rpoTrackingNumber, setRpoTrackingNumber] = useState("");
	const [responseSummary, setResponseSummary] = useState(DEFAULT_RESPONSE_SUMMARY);
	const [refundRub, setRefundRub] = useState("0");

	const [reviewPlatform, setReviewPlatform] = useState<PublicReviewPlatform>("prodoctorov");
	const [reviewContactChannel, setReviewContactChannel] = useState("");
	const [reviewDraftText, setReviewDraftText] = useState(() =>
		buildSafePublicReviewReplyDraft({ platform: "prodoctorov" }),
	);
	const [reviewSavedCompliant, setReviewSavedCompliant] = useState<boolean | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const resetDraftAndClose = useCallback(() => {
		setResponseMode("formal");
		setDecision("satisfied");
		setOutcomeStatus("denied_awaiting_reaction");
		setReworkDoctorHandover(false);
		setPatientNoShowAct(false);
		setRpoTrackingNumber("");
		setResponseSummary(DEFAULT_RESPONSE_SUMMARY);
		setRefundRub("0");
		setReviewPlatform("prodoctorov");
		setReviewContactChannel("");
		setReviewDraftText(buildSafePublicReviewReplyDraft({ platform: "prodoctorov" }));
		setReviewSavedCompliant(null);
		setError(null);
		onClose();
	}, [onClose]);

	const handleFormalResponse = async (e: React.FormEvent) => {
		e.preventDefault();
		const validated = validateFormalResponseSubmission({
			domainId,
			disputeBasis: domainProfile.defaultBasis,
			decision,
			outcomeStatus,
			refundRub,
			responseText: responseSummary,
			reworkDoctorHandover,
			patientNoShowAct,
			rpoTrackingNumber,
		});
		if (!validated.ok) {
			setError(validated.error);
			return;
		}

		setBusy(true);
		setError(null);
		try {
			const res = await issueReclamationFormalResponse(reclamationId, validated.payload);
			showToast("Ответ по обращению сохранён в карте", "success", 3500);
			resetDraftAndClose();
			if (res.document) {
				DentePrintEngine.printHtml(
					buildFormalResponsePrintHtml({
						patientName,
						responseText: validated.payload.responseText,
						decision: validated.payload.decision,
						refundApprovedKopecks: validated.payload.refundApprovedKopecks,
						reworkDoctorHandover: validated.payload.reworkDoctorHandover,
						patientNoShowAct: validated.payload.patientNoShowAct,
						rpoTrackingNumber: validated.payload.rpoTrackingNumber,
					}),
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

	const reviewPreview = scrubPublicReviewResponse(reviewDraftText, {
		knownNames: patientName ? [patientName] : [],
		platform: reviewPlatform,
		clinicContactChannel: reviewContactChannel || undefined,
	});

	const handlePublicReviewSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (reviewDraftText.trim().length < 10) {
			setError("Введите текст ответа на отзыв (не менее 10 символов).");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await prepareReclamationPublicReviewReply(reclamationId, {
				platform: reviewPlatform,
				draftText: reviewDraftText.trim(),
				clinicContactChannel: reviewContactChannel.trim() || undefined,
				rejectOnViolation: false,
			});
			setReviewDraftText(res.scrubbedText);
			setReviewSavedCompliant(res.isCompliant);
			showToast(
				res.isCompliant
					? "Ответ на отзыв проверен и сохранён"
					: "Персональные данные и медицинские детали автоматически скрыты",
				"success",
				3500,
			);
			await onMutated();
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось проверить и сохранить ответ на отзыв.",
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 space-y-3">
			<div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-1">
				<DenteButton
					type="button"
					variant={responseMode === "formal" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => {
						setError(null);
						setResponseMode("formal");
					}}
				>
					Официальный ответ пациенту
				</DenteButton>
				<DenteButton
					type="button"
					variant={responseMode === "public_review" ? "secondary" : "ghost"}
					size="sm"
					leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
					onClick={() => {
						setError(null);
						setResponseMode("public_review");
					}}
				>
					Ответ на публичный отзыв
				</DenteButton>
			</div>

			{error ? <p className="m-0 text-xs text-[var(--bad-fg)]">{error}</p> : null}

			{responseMode === "formal" ? (
				<form onSubmit={(e) => void handleFormalResponse(e)} className="space-y-2.5">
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
						{domainId !== "emk_extract_only" ? (
							<DenteInput
								label="Сумма одобренного возврата, ₽"
								placeholder="Например, 15 000"
								className="font-mono tabular-nums text-right"
								value={refundRub}
								onChange={(e) => setRefundRub(e.target.value)}
							/>
						) : null}
					</div>

					{decision === "denied" ? (
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteSelect
								label="Этап после отказа"
								value={outcomeStatus}
								onChange={(v) => {
									if (
										v === "denied_awaiting_reaction" ||
										v === "escalated_regulator" ||
										v === "escalated_court" ||
										v === "resolved"
									) {
										setOutcomeStatus(v);
									}
								}}
								options={[
									{
										value: "denied_awaiting_reaction",
										label: "Отказ направлен, ожидание реакции",
									},
									{
										value: "escalated_regulator",
										label: "Жалоба в надзорный орган",
									},
									{
										value: "escalated_court",
										label: "Судебное разбирательство",
									},
									{
										value: "resolved",
										label: "Спор урегулирован",
									},
								]}
							/>
							<DenteInput
								label="Трек-код Почты России"
								placeholder="14 цифр трек-номера"
								value={rpoTrackingNumber}
								onChange={(e) => setRpoTrackingNumber(e.target.value)}
							/>
						</div>
					) : (
						<DenteInput
							label="Трек-код Почты России (если направлено почтой)"
							placeholder="14 цифр трек-номера"
							value={rpoTrackingNumber}
							onChange={(e) => setRpoTrackingNumber(e.target.value)}
						/>
					)}

					<div className="flex flex-wrap gap-4">
						<DenteCheckbox
							label="Долечивание у другого врача клиники"
							checked={reworkDoctorHandover}
							onCheckedChange={setReworkDoctorHandover}
						/>
						<DenteCheckbox
							label="Акт неявки пациента на очный осмотр комиссии"
							checked={patientNoShowAct}
							onCheckedChange={setPatientNoShowAct}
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
							onClick={resetDraftAndClose}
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
							Зафиксировать ответ
						</DenteButton>
					</div>
				</form>
			) : (
				<form onSubmit={(e) => void handlePublicReviewSubmit(e)} className="space-y-2.5">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<DenteSelect
							label="Площадка отзыва"
							value={reviewPlatform}
							onChange={(v) => {
								if (
									v === "prodoctorov" ||
									v === "yandex_maps" ||
									v === "2gis" ||
									v === "other"
								) {
									setReviewPlatform(v);
								}
							}}
							options={PUBLIC_REVIEW_PLATFORMS.map((p) => ({
								value: p,
								label: PUBLIC_REVIEW_PLATFORM_LABELS_RU[p],
							}))}
						/>
						<DenteInput
							label="Контакт для связи с главным врачом"
							placeholder="Служба контроля качества клиники"
							value={reviewContactChannel}
							onChange={(e) => setReviewContactChannel(e.target.value)}
						/>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<DenteBadge tone={reviewPreview.isCompliant ? "success" : "warning"} dot>
								{reviewPreview.isCompliant
									? "Медицинская тайна и личные данные не раскрыты"
									: `Обнаружены риски раскрытия (${reviewPreview.violations.length}): при сохранении будут скрыты`}
							</DenteBadge>
							{reviewSavedCompliant === true ? (
								<span className="text-xs text-[var(--ok-fg)]">
									Сохранено в журнал
								</span>
							) : null}
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setReviewDraftText(
									buildSafePublicReviewReplyDraft({
										platform: reviewPlatform,
										clinicContactChannel: reviewContactChannel || undefined,
									}),
								);
								setReviewSavedCompliant(null);
							}}
						>
							Безопасный шаблон
						</DenteButton>
					</div>

					<DenteTextarea
						label="Текст публичного ответа"
						rows={3}
						value={reviewDraftText}
						onChange={(e) => {
							setReviewDraftText(e.target.value);
							setReviewSavedCompliant(null);
						}}
					/>

					{!reviewPreview.isCompliant ? (
						<div className="rounded-lg border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 px-3 py-2 text-xs text-[var(--ink)] space-y-1">
							<p className="m-0 font-medium">
								Автоматически очищенный вариант для публикации:
							</p>
							<p className="m-0 text-[var(--ink-muted)]">
								{reviewPreview.scrubbedText}
							</p>
						</div>
					) : null}

					<div className="flex justify-end gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={resetDraftAndClose}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							loading={busy}
							leftIcon={<ShieldCheck className="w-4 h-4" />}
						>
							Проверить и сохранить ответ
						</DenteButton>
					</div>
				</form>
			)}
		</div>
	);
};
