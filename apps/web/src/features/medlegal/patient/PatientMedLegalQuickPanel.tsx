import React, { useCallback, useEffect, useState } from "react";
import {
	calculateOrthoHandoverFinancials,
	type GeneratedDocument,
	kopecksToRubles,
	type Patient,
} from "@dental/shared";
import {
	Archive,
	CopyCheck,
	Download,
	FileLock2,
	Printer,
	ReceiptText,
	ShieldCheck,
} from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteSegmented,
	DenteTextarea,
} from "../../../components/ui";
import { showToast } from "../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../components/ui/CopyableValue";
import {
	buildJudicialDossier,
	createEmkCopyRequest,
	createOrGetPepAgreement,
	createOrthoHandoverAct,
	createSigningPacket,
	downloadJudicialDossierZip,
	fetchEmkCopyRequests,
	fetchJudicialDossiers,
	fetchOrthoHandoverActs,
	fetchPatientOrthoCourses,
	issueEmkCopyRequest,
} from "../medlegalApi";
import {
	buildOrthoHandoverPrintHtml,
	formatRuDate,
	formatRuDateTime,
	isUuidString,
} from "../medlegalCopyHelpers";
import type {
	EmkCopyRequestRecord,
	JudicialDossierRecord,
	OrthoCourseRow,
	OrthoHandoverAct,
} from "../medlegalSchemas";
import { validateOrthoHandoverAmounts } from "../medlegalW40bHelpers";

type QuickSection = "signing" | "copies" | "vault" | "ortho";

export interface PatientMedLegalQuickPanelProps {
	readonly patient: Patient;
	readonly patientDocs: readonly GeneratedDocument[];
	readonly onOpenTaxCert?: ((tab?: "form" | "checks" | "family" | "xml" | "registry") => void) | undefined;
}

export const PatientMedLegalQuickPanel: React.FC<PatientMedLegalQuickPanelProps> = ({
	patient,
	patientDocs,
	onOpenTaxCert,
}) => {
	const [section, setSection] = useState<QuickSection>("signing");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Signing packet & PEP state
	const [phoneInput, setPhoneInput] = useState(patient.phone ?? "");
	const [channel, setChannel] = useState<"sms_link" | "in_clinic_kiosk" | "patient_portal">("sms_link");
	const [lastPacketToken, setLastPacketToken] = useState<string | null>(null);
	const [lastPacketSummary, setLastPacketSummary] = useState<string | null>(null);

	// EMK Copy Requests state
	const [copyRequests, setCopyRequests] = useState<EmkCopyRequestRecord[]>([]);
	const [requesterName, setRequesterName] = useState(patient.fullName);
	const [deliveryFormat, setDeliveryFormat] = useState<
		"pdf_bundle" | "dicom_plus_pdf" | "paper_certified" | "portal_download"
	>("pdf_bundle");
	const [urgencyMode, setUrgencyMode] = useState<"standard_30d" | "urgent_1bd">("standard_30d");

	// Judicial Vault state
	const [dossiers, setDossiers] = useState<JudicialDossierRecord[]>([]);
	const [vaultPurpose, setVaultPurpose] = useState<
		"court_defense" | "rospotrebnadzor_claim" | "roszdravnadzor_audit" | "patient_ombudsman"
	>("patient_ombudsman");
	const [lastAuditNote, setLastAuditNote] = useState<string | null>(null);

	// Ortho Handover state
	const [orthoCourses, setOrthoCourses] = useState<OrthoCourseRow[]>([]);
	const [orthoActs, setOrthoActs] = useState<OrthoHandoverAct[]>([]);
	const [orthoCourseId, setOrthoCourseId] = useState<string>("");
	const [handoverReason, setHandoverReason] = useState("Переезд пациента в другой город");
	const [contractRub, setContractRub] = useState("180000");
	const [paidRub, setPaidRub] = useState("120000");
	const [incurredRub, setIncurredRub] = useState("85000");
	const [doctorEarnedRub, setDoctorEarnedRub] = useState("35000");
	const [orthoNotes, setOrthoNotes] = useState("");

	const validPatientUuid = isUuidString(patient.id);

	const loadSectionData = useCallback(
		async (target: QuickSection) => {
			if (!validPatientUuid) return;
			setError(null);
			try {
				if (target === "copies") {
					setCopyRequests(await fetchEmkCopyRequests(patient.id));
				} else if (target === "vault") {
					setDossiers(await fetchJudicialDossiers(patient.id));
				} else if (target === "ortho") {
					const [acts, courses] = await Promise.all([
						fetchOrthoHandoverActs(patient.id),
						fetchPatientOrthoCourses(patient.id),
					]);
					setOrthoActs(acts);
					setOrthoCourses(courses);
					if (courses[0]) {
						setOrthoCourseId(courses[0].id);
						if (courses[0].totalCoursePriceKopecks) {
							setContractRub(
								String(Math.round(kopecksToRubles(courses[0].totalCoursePriceKopecks))),
							);
						}
						if (courses[0].totalPaidKopecks !== undefined) {
							setPaidRub(String(Math.round(kopecksToRubles(courses[0].totalPaidKopecks))));
						}
					}
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Не удалось загрузить данные раздела.");
			}
		},
		[patient.id, validPatientUuid],
	);

	useEffect(() => {
		setPhoneInput(patient.phone ?? "");
		setRequesterName(patient.fullName);
		setLastPacketToken(null);
		setLastPacketSummary(null);
		setLastAuditNote(null);
		setError(null);
		setHandoverReason("Переезд пациента в другой город");
		setContractRub("180000");
		setPaidRub("120000");
		setIncurredRub("85000");
		setDoctorEarnedRub("35000");
		setOrthoNotes("");
	}, [patient.id, patient.fullName, patient.phone]);

	useEffect(() => {
		void loadSectionData(section);
	}, [section, loadSectionData]);

	if (!validPatientUuid) {
		return null;
	}

	const handleCreatePepAndPacket = async () => {
		if (!phoneInput.trim()) {
			setError("Укажите телефон пациента или представителя для простой электронной подписи.");
			return;
		}
		const docIds = patientDocs
			.filter((d) => d.status !== "voided" && isUuidString(d.id))
			.slice(0, 10)
			.map((d) => d.id);
		if (docIds.length === 0) {
			setError("Сначала сформируйте хотя бы один документ пациента, чтобы включить его в пакет подписи.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await createOrGetPepAgreement({
				patientId: patient.id,
				signerRole: "patient",
				trustedPhoneE164: phoneInput.trim(),
				establishedVia: "in_clinic_passport",
			});
			const packetRes = await createSigningPacket({
				patientId: patient.id,
				documentIds: docIds,
				channel,
			});
			setLastPacketToken(packetRes.publicToken);
			setLastPacketSummary(
				`Пакет на ${docIds.length} док. действует до ${formatRuDateTime(packetRes.packet.expiresAt)}`,
			);
			showToast("Пакет документов для подписи сформирован", "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось создать пакет подписания.");
		} finally {
			setBusy(false);
		}
	};

	const handleCreateCopyRequest = async () => {
		if (!requesterName.trim()) {
			setError("Укажите ФИО получателя копии.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await createEmkCopyRequest({
				patientId: patient.id,
				requesterFullName: requesterName.trim(),
				requesterKind: "patient",
				deliveryFormat,
				urgency: urgencyMode,
				scopeDescription:
					deliveryFormat === "dicom_plus_pdf"
						? "Выписка из медицинской карты и архив 3D-исследований"
						: "Заверенная копия медицинской карты и согласий",
				includeDicom: deliveryFormat === "dicom_plus_pdf",
			});
			await loadSectionData("copies");
			showToast("Запрос копии карты зарегистрирован", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось создать запрос копии.");
		} finally {
			setBusy(false);
		}
	};

	const handleIssueCopyRequest = async (reqId: string) => {
		setBusy(true);
		setError(null);
		try {
			await issueEmkCopyRequest(reqId, { issuedChannel: "in_clinic_paper" });
			await loadSectionData("copies");
			showToast("Комплект копий сформирован и отмечен как выданный", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось выдать копию.");
		} finally {
			setBusy(false);
		}
	};

	const handleBuildVault = async () => {
		setBusy(true);
		setError(null);
		try {
			const res = await buildJudicialDossier({
				patientId: patient.id,
				purpose: vaultPurpose,
				includeAuditChain: true,
				includeMediaManifest: true,
			});
			setLastAuditNote(
				res.auditChainCheck.valid
					? `Целостность журнала событий подтверждена (проверено записей: ${res.auditChainCheck.checkedCount})`
					: `Обнаружено расхождение цепочки журнала: ${res.auditChainCheck.reason ?? "требуется проверка"}`,
			);
			await loadSectionData("vault");
			showToast("Архив доказательной документации собран", "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось собрать архив.");
		} finally {
			setBusy(false);
		}
	};

	const orthoAmountsValidation = validateOrthoHandoverAmounts({
		contractRub,
		paidRub,
		incurredRub,
		doctorEarnedRub,
	});
	const orthoPreview = orthoAmountsValidation.ok
		? calculateOrthoHandoverFinancials({
				totalCoursePriceKopecks: orthoAmountsValidation.totalCoursePriceKopecks,
				totalPaidKopecks: orthoAmountsValidation.totalPaidKopecks,
				incurredActualCostKopecks: orthoAmountsValidation.incurredActualCostKopecks,
				doctorEarnedKopecks: orthoAmountsValidation.doctorEarnedKopecks,
			})
		: null;

	const handleCreateOrthoAct = async () => {
		if (!isUuidString(orthoCourseId)) {
			setError("Для оформления акта передачи сначала откройте ортодонтический курс пациента.");
			return;
		}
		if (!handoverReason.trim()) {
			setError("Укажите основание передачи лечения.");
			return;
		}
		if (!orthoAmountsValidation.ok) {
			setError(orthoAmountsValidation.error);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await createOrthoHandoverAct({
				courseId: orthoCourseId,
				reason: handoverReason.trim(),
				handoverType: "clinic_transfer_art32_zozpp",
				clinicalSnapshot: {
					activatedMilestonesCount: 1,
					remainingMilestonesCount: 0,
					notes: orthoNotes.trim() || null,
				},
				totalCoursePriceKopecks: orthoAmountsValidation.totalCoursePriceKopecks,
				totalPaidKopecks: orthoAmountsValidation.totalPaidKopecks,
				incurredActualCostKopecks: orthoAmountsValidation.incurredActualCostKopecks,
				doctorEarnedKopecks: orthoAmountsValidation.doctorEarnedKopecks,
			});
			await loadSectionData("ortho");
			showToast("Акт передачи ортодонтического лечения сохранён", "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить акт передачи.");
		} finally {
			setBusy(false);
		}
	};

	const packetUrl =
		lastPacketToken && typeof window !== "undefined"
			? `${window.location.origin}/sign-packet/${encodeURIComponent(lastPacketToken)}`
			: null;

	return (
		<DenteCard
			title="Юридическое сопровождение карты"
			headerActions={
				onOpenTaxCert ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<ReceiptText className="w-3.5 h-3.5" />}
						onClick={() => onOpenTaxCert("form")}
						title="Справка для налогового вычета"
					>
						<span className="sm:hidden">Вычет</span>
						<span className="hidden sm:inline">Справка для вычета</span>
					</DenteButton>
				) : undefined
			}
		>
			<div className="space-y-2">
				<DenteSegmented<QuickSection>
					value={section}
					onChange={setSection}
					fullWidth
					options={[
						{ value: "signing", label: "Пакет подписи", shortLabel: "Пакет" },
						{ value: "copies", label: "Копии карты", shortLabel: "Копии" },
						{ value: "vault", label: "Архив проверки", shortLabel: "Сейф" },
						{ value: "ortho", label: "Орто-передача", shortLabel: "Акт" },
					]}
				/>

				{error ? (
					<div className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2">
						<span>{error}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadSectionData(section)}
						>
							Повторить
						</DenteButton>
					</div>
				) : null}

				{section === "signing" ? (
					<div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-2">
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteInput
								label="Телефон СМС"
								value={phoneInput}
								onChange={(e) => setPhoneInput(e.target.value)}
								placeholder="+79001234567"
							/>
							<DenteSelect
								label="Способ подписания"
								value={channel}
								onChange={(v) => {
									if (v === "sms_link" || v === "in_clinic_kiosk" || v === "patient_portal") {
										setChannel(v);
									}
								}}
								options={[
									{ value: "sms_link", label: "Ссылка по СМС" },
									{ value: "in_clinic_kiosk", label: "Планшет в клинике" },
									{ value: "patient_portal", label: "Личный кабинет пациента" },
								]}
							/>
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs text-[var(--ink-muted)]">
								Активных документов в карте: {patientDocs.filter((d) => d.status !== "voided").length}
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busy}
								leftIcon={<FileLock2 className="w-3.5 h-3.5" />}
								onClick={() => void handleCreatePepAndPacket()}
							>
								Сформировать пакет на подпись
							</DenteButton>
						</div>
						{lastPacketSummary ? (
							<div className="rounded-lg border border-[var(--ok-fg)]/30 bg-[var(--success-soft)] p-2.5 text-xs space-y-1.5">
								<div className="font-medium text-[var(--ok-fg)]">{lastPacketSummary}</div>
								{packetUrl ? (
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-mono text-[var(--ink-2)] truncate max-w-full">
											{packetUrl}
										</span>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												void copyToClinicClipboard(packetUrl).then((copied) => {
													showToast(
														copied
															? "Ссылка скопирована"
															: "Не удалось скопировать автоматически — выделите ссылку вручную",
														copied ? "success" : "warning",
														2500,
													);
												});
											}}
										>
											Скопировать ссылку
										</DenteButton>
									</div>
								) : null}
							</div>
						) : null}
					</div>
				) : null}

				{section === "copies" ? (
					<div className="space-y-3">
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
							<DenteInput
								label="Получатель копии"
								value={requesterName}
								onChange={(e) => setRequesterName(e.target.value)}
							/>
							<DenteSelect
								label="Формат выдачи"
								value={deliveryFormat}
								onChange={(v) => {
									if (
										v === "pdf_bundle" ||
										v === "dicom_plus_pdf" ||
										v === "paper_certified" ||
										v === "portal_download"
									) {
										setDeliveryFormat(v);
									}
								}}
								options={[
									{ value: "pdf_bundle", label: "Электронный документ" },
									{ value: "dicom_plus_pdf", label: "Архив 3D-снимков и карта" },
									{ value: "paper_certified", label: "Бумажная заверенная копия" },
									{ value: "portal_download", label: "Выдача в личный кабинет" },
								]}
							/>
							<DenteSelect
								label="Срок выдачи"
								value={urgencyMode}
								onChange={(v) => {
									if (v === "standard_30d" || v === "urgent_1bd") {
										setUrgencyMode(v);
									}
								}}
								options={[
									{ value: "standard_30d", label: "Стандартный (до 30 дней)" },
									{ value: "urgent_1bd", label: "Срочный (1 рабочий день)" },
								]}
							/>
						</div>
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busy}
								leftIcon={<CopyCheck className="w-3.5 h-3.5" />}
								onClick={() => void handleCreateCopyRequest()}
							>
								Зарегистрировать запрос копии
							</DenteButton>
						</div>
						{copyRequests.length > 0 ? (
							<ul className="m-0 p-0 list-none space-y-1.5">
								{copyRequests.map((req) => (
									<li
										key={req.id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs"
									>
										<div className="min-w-0">
											<span className="font-semibold text-[var(--ink)]">
												{req.requesterFullName} · {req.scopeDescription}
											</span>
											<div className="text-[var(--ink-muted)] mt-0.5">
												Срок до {formatRuDate(req.statutoryDeadlineAt)} ·{" "}
												{req.status === "issued" ? "Выдано" : "В работе"}
											</div>
										</div>
										{req.status !== "issued" ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={busy}
												onClick={() => void handleIssueCopyRequest(req.id)}
											>
												Выдать комплект
											</DenteButton>
										) : (
											<DenteBadge tone="success">Выдано</DenteBadge>
										)}
									</li>
								))}
							</ul>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Запросов копий по этой карте пока нет.
							</p>
						)}
					</div>
				) : null}

				{section === "vault" ? (
					<div className="space-y-3">
						<div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
							<div className="flex-1">
								<DenteSelect
									label="Назначение доказательного архива"
									value={vaultPurpose}
									onChange={(v) => {
										if (
											v === "court_defense" ||
											v === "rospotrebnadzor_claim" ||
											v === "roszdravnadzor_audit" ||
											v === "patient_ombudsman"
										) {
											setVaultPurpose(v);
										}
									}}
									options={[
										{ value: "patient_ombudsman", label: "Запрос пациента или представителя" },
										{ value: "rospotrebnadzor_claim", label: "Проверка прав потребителей" },
										{ value: "roszdravnadzor_audit", label: "Проверка качества медпомощи" },
										{ value: "court_defense", label: "Судебное разбирательство" },
									]}
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busy}
								leftIcon={<Archive className="w-3.5 h-3.5" />}
								onClick={() => void handleBuildVault()}
							>
								Собрать архив
							</DenteButton>
						</div>
						{lastAuditNote ? (
							<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs flex items-center gap-2">
								<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
								<span>{lastAuditNote}</span>
							</div>
						) : null}
						{dossiers.length > 0 ? (
							<ul className="m-0 p-0 list-none space-y-1.5">
								{dossiers.map((d) => (
									<li
										key={d.id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs"
									>
										<div>
											<div className="font-medium text-[var(--ink)]">
												Архив от {formatRuDateTime(d.createdAt)}
											</div>
											<div className="text-[var(--ink-muted)] mt-0.5">
												Цепочка аудита:{" "}
												{d.auditChainVerified ? "подтверждена" : "требует внимания"} · контрольная сумма{" "}
												{d.zipSha256.slice(0, 10)}
											</div>
										</div>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											leftIcon={<Download className="w-3.5 h-3.5" />}
											onClick={() => void downloadJudicialDossierZip(d.id)}
										>
											Скачать архив
										</DenteButton>
									</li>
								))}
							</ul>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Сформированных архивов проверки по пациенту ещё нет.
							</p>
						)}
					</div>
				) : null}

				{section === "ortho" ? (
					<div className="space-y-3">
						{orthoCourses.length > 0 ? (
							<DenteSelect
								label="Ортодонтический курс"
								value={orthoCourseId}
								onChange={setOrthoCourseId}
								options={orthoCourses.map((c) => ({
									value: c.id,
									label: `Курс (${c.status ?? "активен"})`,
								}))}
							/>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								У пациента пока нет активного ортодонтического курса — расчёт можно предварительно промоделировать ниже.
							</p>
						)}
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
							<DenteInput
								label="Причина передачи лечения"
								value={handoverReason}
								onChange={(e) => setHandoverReason(e.target.value)}
							/>
							<DenteInput
								label="Стоимость курса по договору, ₽"
								value={contractRub}
								onChange={(e) => setContractRub(e.target.value)}
							/>
							<DenteInput
								label="Внесено пациентом, ₽"
								value={paidRub}
								onChange={(e) => setPaidRub(e.target.value)}
							/>
							<DenteInput
								label="Фактические расходы клиники, ₽"
								value={incurredRub}
								onChange={(e) => setIncurredRub(e.target.value)}
							/>
							<DenteInput
								label="Выполнено врачом, ₽"
								value={doctorEarnedRub}
								onChange={(e) => setDoctorEarnedRub(e.target.value)}
							/>
						</div>
						<DenteTextarea
							label="Клинические заметки для принимающего ортодонта"
							rows={2}
							value={orthoNotes}
							onChange={(e) => setOrthoNotes(e.target.value)}
						/>
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs">
							{orthoPreview ? (
								<div className="flex flex-wrap items-center gap-3">
									<span>
										Расходы: <DenteMoney kopecks={orthoPreview.incurredActualCostKopecks} size="sm" />
									</span>
									<span>
										К возврату: <DenteMoney kopecks={orthoPreview.refundDueToPatientKopecks} size="sm" />
									</span>
									<span>
										К доплате: <DenteMoney kopecks={orthoPreview.patientAdditionalDueKopecks} size="sm" />
									</span>
								</div>
							) : (
								<span className="text-[var(--bad-fg)] font-medium">
									{orthoAmountsValidation.ok ? "" : orthoAmountsValidation.error}
								</span>
							)}
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busy}
								onClick={() => void handleCreateOrthoAct()}
							>
								Оформить акт передачи
							</DenteButton>
						</div>
						{orthoActs.length > 0 ? (
							<ul className="m-0 p-0 list-none space-y-1.5">
								{orthoActs.map((act) => (
									<li
										key={act.id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] px-3 py-2 text-xs"
									>
										<div>
											<div className="font-medium text-[var(--ink)]">
												{formatRuDateTime(act.createdAt)}
											</div>
											<div className="text-[var(--ink-muted)]">{act.reason}</div>
										</div>
										<div className="flex items-center gap-2">
											<DenteMoney kopecks={act.refundDueToPatientKopecks} size="sm" />
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												leftIcon={<Printer className="w-3.5 h-3.5" />}
												onClick={() =>
													DentePrintEngine.printHtml(
														buildOrthoHandoverPrintHtml(act, patient.fullName),
														{ title: `Акт передачи лечения — ${patient.fullName}` },
													)
												}
											>
												Печать
											</DenteButton>
										</div>
									</li>
								))}
							</ul>
						) : null}
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
