import React, { useCallback, useEffect, useState } from "react";
import {
	AlertTriangle,
	ClipboardCheck,
	FileCheck2,
	Printer,
	ShieldAlert,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteSegmented,
	DenteTextarea,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";
import {
	createPdnDestructionAct,
	createPdnIncident,
	fetchDmsRegistries,
	fetchPdnComplianceOverview,
	fetchVkkQualityAudits,
	generatePdnLnaBundle,
	generateVkkQualityAudit,
	preflightDmsRegistryLegal,
	updatePdnIncidentStatus,
} from "../medlegalApi";
import {
	buildLnaBundlePrintHtml,
	buildPdnDestructionActPrintHtml,
	buildVkkAuditPrintHtml,
	computeCountdownHoursLabel,
	formatLegalFormLabel,
	formatRuDate,
	formatRuDateTime,
	formatShortLegalFormLabel,
} from "../medlegalCopyHelpers";
import { resolveClinicQuarterKey } from "../medlegalW40bHelpers";
import { useAppStore } from "../../../store/appStore";
import type {
	DmsPreflightResponse,
	DmsRegistrySummary,
	GeneratedLnaDoc,
	PdnComplianceOverview,
	VkkQualityAuditRecord,
} from "../medlegalSchemas";

type SubMode = "privacy" | "quality" | "dms";

export interface MedLegalComplianceAndVkkTabProps {
	readonly clinicTimezone?: string | null | undefined;
}

export const MedLegalComplianceAndVkkTab: React.FC<MedLegalComplianceAndVkkTabProps> = ({
	clinicTimezone: explicitClinicTimezone,
}) => {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const clinicTimezone = explicitClinicTimezone ?? storeClinicTimezone;
	const [subMode, setSubMode] = useState<SubMode>("privacy");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Privacy & LNA state
	const [overview, setOverview] = useState<PdnComplianceOverview | null>(null);
	const [legalForm, setLegalForm] = useState<"ip_solo" | "ip_with_staff" | "ooo">("ooo");
	const [dpoName, setDpoName] = useState("");
	const [rknRegNum, setRknRegNum] = useState("");
	const [lnaDocs, setLnaDocs] = useState<GeneratedLnaDoc[]>([]);
	const [lnaVersion, setLnaVersion] = useState<string>("1");

	// Incident form
	const [incTitle, setIncTitle] = useState("");
	const [incDesc, setIncDesc] = useState("");
	const [incSeverity, setIncSeverity] = useState<
		"suspected" | "confirmed_non_special" | "confirmed_medical_special"
	>("suspected");

	// Destruction act form
	const [subjectMasked, setSubjectMasked] = useState("");
	const [legalBasis, setLegalBasis] = useState("Отзыв согласия на маркетинговые рассылки");
	const [categoryText, setCategoryText] = useState("Маркетинговые контакты и рассылки");
	const [destructionMethod, setDestructionMethod] = useState("Удаление из списков рассылок с ведением журнала");

	// Quality audit state
	const [audits, setAudits] = useState<VkkQualityAuditRecord[]>([]);
	const [quarterKey, setQuarterKey] = useState(() =>
		resolveClinicQuarterKey(new Date(), clinicTimezone),
	);
	const [sampleSize, setSampleSize] = useState("15");

	// DMS preflight state
	const [registries, setRegistries] = useState<DmsRegistrySummary[]>([]);
	const [selectedRegistryId, setSelectedRegistryId] = useState("");
	const [preflightResult, setPreflightResult] = useState<DmsPreflightResponse | null>(null);

	const loadSubMode = useCallback(
		async (target: SubMode) => {
			setError(null);
			try {
				if (target === "privacy") {
					const ov = await fetchPdnComplianceOverview();
					setOverview(ov);
					setLegalForm(ov.inferredLegalForm);
					if (ov.profile?.dpoFullName) setDpoName(ov.profile.dpoFullName);
					if (ov.profile?.rknRegistryNumber) setRknRegNum(ov.profile.rknRegistryNumber);
				} else if (target === "quality") {
					setAudits(await fetchVkkQualityAudits());
				} else if (target === "dms") {
					const list = await fetchDmsRegistries();
					setRegistries(list);
					if (list[0] && !selectedRegistryId) {
						setSelectedRegistryId(list[0].id);
					}
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Не удалось загрузить раздел контроля.");
			}
		},
		[selectedRegistryId],
	);

	useEffect(() => {
		void loadSubMode(subMode);
	}, [subMode, loadSubMode]);

	const handleGenerateLna = async () => {
		setBusy(true);
		setError(null);
		try {
			const trimmedDpo = dpoName.trim();
			const trimmedRkn = rknRegNum.trim();
			const res = await generatePdnLnaBundle({
				entityLegalForm: legalForm,
				...(trimmedDpo ? { dpoFullName: trimmedDpo } : {}),
				...(trimmedRkn ? { rknRegistryNumber: trimmedRkn } : {}),
			});
			setLnaDocs(res.documents);
			setLnaVersion(String(res.profile.lnaBundleVersion ?? 1));
			await loadSubMode("privacy");
			showToast(
				`Комплект локальных актов сформирован (${res.documents.length} док.)`,
				"success",
				3500,
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось сформировать комплект актов.");
		} finally {
			setBusy(false);
		}
	};

	const handleCreateIncident = async (e: React.FormEvent) => {
		e.preventDefault();
		if (incTitle.trim().length < 3 || incDesc.trim().length < 5) {
			setError("Укажите тему и подробное описание инцидента.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await createPdnIncident({
				title: incTitle.trim(),
				description: incDesc.trim(),
				severity: incSeverity,
				affectedPatientsCount: 1,
			});
			setIncTitle("");
			setIncDesc("");
			await loadSubMode("privacy");
			showToast("Инцидент зарегистрирован, запущены таймеры 24ч и 72ч", "warning", 4000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось зарегистрировать инцидент.");
		} finally {
			setBusy(false);
		}
	};

	const handleIncidentStatus = async (id: string, nextStatus: "primary_sent" | "closed") => {
		setBusy(true);
		setError(null);
		try {
			await updatePdnIncidentStatus(id, { status: nextStatus });
			await loadSubMode("privacy");
			showToast("Статус уведомления по инциденту обновлён", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось обновить инцидент.");
		} finally {
			setBusy(false);
		}
	};

	const handleCreateDestructionAct = async (e: React.FormEvent) => {
		e.preventDefault();
		const categories = categoryText
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		if (!subjectMasked.trim() || categories.length === 0) {
			setError("Укажите субъекта и перечень удаляемых категорий сведений.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const act = await createPdnDestructionAct({
				subjectDisplayMasked: subjectMasked.trim(),
				legalBasis: legalBasis.trim(),
				destroyedCategories: categories,
				destructionMethod: destructionMethod.trim(),
				revokeMarketingConsents: true,
			});
			await loadSubMode("privacy");
			showToast(`Акт № ${act.actNumber} оформлен`, "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить акт удаления.");
		} finally {
			setBusy(false);
		}
	};

	const handleGenerateAudit = async () => {
		setBusy(true);
		setError(null);
		try {
			const parsedSize = Number.parseInt(sampleSize, 10);
			const effectiveQuarter =
				quarterKey.trim() || resolveClinicQuarterKey(new Date(), clinicTimezone);
			await generateVkkQualityAudit({
				quarterKey: effectiveQuarter,
				sampleSize: Number.isFinite(parsedSize) ? parsedSize : 15,
				signImmediately: false,
			});
			await loadSubMode("quality");
			showToast("Протокол внутреннего контроля качества сформирован", "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось сформировать аудит качества.");
		} finally {
			setBusy(false);
		}
	};

	const handlePreflightDms = async () => {
		if (!selectedRegistryId) {
			setError("Выберите реестр счетов для проверки.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			setPreflightResult(await preflightDmsRegistryLegal(selectedRegistryId));
			showToast("Проверка реестра ДМС завершена", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось проверить реестр ДМС.");
		} finally {
			setBusy(false);
		}
	};

	const auditColumns: DenteVirtualColumn<VkkQualityAuditRecord>[] = [
		{
			key: "quarter",
			header: "Квартал и выборка",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">
						{row.quarterKey} · {row.auditMode === "solo_ip" ? "Единолично (ИП)" : "Комиссия"}
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Приёмов в выборке: {row.sampledVisitsCount} · Средняя полнота: {row.meanEvidenceScore}%
					</div>
				</div>
			),
		},
		{
			key: "status",
			header: "Статус",
			render: (row) => (
				<DenteBadge tone={row.status === "signed" ? "success" : "info"}>
					{row.status === "signed" ? "Подписан" : "Черновик"}
				</DenteBadge>
			),
		},
		{
			key: "print",
			header: "Протокол",
			align: "right",
			render: (row) => (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<Printer className="w-3.5 h-3.5" />}
					onClick={() =>
						DentePrintEngine.printHtml(buildVkkAuditPrintHtml(row), {
							title: `Контроль качества — ${row.quarterKey}`,
						})
					}
				>
					Печать
				</DenteButton>
			),
		},
	];

	return (
		<div className="space-y-3 sm:space-y-4">
			<DenteSegmented<SubMode>
				value={subMode}
				onChange={setSubMode}
				fullWidth
				options={[
					{ value: "privacy", label: "Защита данных и акты", shortLabel: "Данные" },
					{ value: "quality", label: "Контроль качества", shortLabel: "Качество" },
					{ value: "dms", label: "Проверка счетов ДМС", shortLabel: "ДМС" },
				]}
			/>

			{error ? (
				<div className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
					<span>{error}</span>
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => void loadSubMode(subMode)}>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{subMode === "privacy" ? (
				<div className="space-y-3 sm:space-y-4">
					<DenteCard
						className="max-sm:p-3"
						title="Комплект локальных актов по защите персональных данных"
						subtitle="Подготовка документов для ИП и ООО"
						headerActions={
							<div className="flex flex-wrap items-center gap-2">
								{lnaDocs.length > 0 ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										leftIcon={<Printer className="w-3.5 h-3.5" />}
										onClick={() =>
											DentePrintEngine.printHtml(
												buildLnaBundlePrintHtml(legalForm, lnaVersion, lnaDocs),
												{ title: "Комплект локальных актов по защите данных" },
											)
										}
									>
										Печать пакета
									</DenteButton>
								) : null}
								<DenteButton
									type="button"
									variant="primary"
									size="sm"
									loading={busy}
									leftIcon={<FileCheck2 className="w-4 h-4" />}
									onClick={() => void handleGenerateLna()}
								>
									Сформировать акты
								</DenteButton>
							</div>
						}
					>
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 mb-2 sm:mb-3">
							<DenteSelect
								label="Организационная форма"
								value={legalForm}
								onChange={(v) => {
									if (v === "ip_solo" || v === "ip_with_staff" || v === "ooo") {
										setLegalForm(v);
									}
								}}
								options={[
									{ value: "ip_solo", label: "ИП без наёмного персонала" },
									{ value: "ip_with_staff", label: "ИП со штатом сотрудников" },
									{ value: "ooo", label: "Общество с ограниченной ответственностью" },
								]}
							/>
							<DenteInput
								label="Ответственный за обработку данных"
								value={dpoName}
								onChange={(e) => setDpoName(e.target.value)}
								placeholder="ФИО руководителя или ответственного"
							/>
							<DenteInput
								label="Регистрационный номер оператора"
								value={rknRegNum}
								onChange={(e) => setRknRegNum(e.target.value)}
								placeholder="Например, 77-24-000001"
							/>
						</div>

						{overview ? (
							<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
								<DenteBadge tone="info">
									Форма: {formatShortLegalFormLabel(overview.inferredLegalForm)}
								</DenteBadge>
								<span>Карт пациентов в базе: {overview.patientsCount}</span>
							</div>
						) : null}

						{lnaDocs.length > 0 ? (
							<ul className="mt-3 m-0 p-0 list-none space-y-1.5">
								{lnaDocs.map((doc) => (
									<li
										key={doc.code}
										className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs"
									>
										<div className="font-semibold text-[var(--ink)]">{doc.title}</div>
										<div className="text-[var(--ink-muted)] mt-0.5">{doc.statutoryBasis}</div>
									</li>
								))}
							</ul>
						) : null}
					</DenteCard>

					<DenteCard
						title="Учёт инцидентов информационной безопасности (24ч / 72ч)"
						subtitle="Уведомление за 24 часа и расследование за 72 часа"
					>
						<form
							onSubmit={(e) => void handleCreateIncident(e)}
							className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4"
						>
							<DenteInput
								label="Суть инцидента"
								value={incTitle}
								onChange={(e) => setIncTitle(e.target.value)}
								placeholder="Например, утерян служебный планшет"
							/>
							<DenteSelect
								label="Характер инцидента"
								value={incSeverity}
								onChange={(v) => {
									if (
										v === "suspected" ||
										v === "confirmed_non_special" ||
										v === "confirmed_medical_special"
									) {
										setIncSeverity(v);
									}
								}}
								options={[
									{ value: "suspected", label: "Подозрение на утечку" },
									{ value: "confirmed_non_special", label: "Подтверждено — контакты и анкеты" },
									{ value: "confirmed_medical_special", label: "Подтверждено — медицинские данные" },
								]}
							/>
							<div className="flex items-end justify-end">
								<DenteButton
									type="submit"
									variant="secondary"
									size="sm"
									loading={busy}
									leftIcon={<ShieldAlert className="w-3.5 h-3.5" />}
								>
									Зарегистрировать инцидент
								</DenteButton>
							</div>
							<div className="sm:col-span-3">
								<DenteTextarea
									label="Описание обстоятельств и принятых мер"
									rows={2}
									value={incDesc}
									onChange={(e) => setIncDesc(e.target.value)}
								/>
							</div>
						</form>

						{(overview?.incidents ?? []).length > 0 ? (
							<ul className="m-0 p-0 list-none space-y-2">
								{(overview?.incidents ?? []).map((inc) => {
									const t24 = computeCountdownHoursLabel(
										inc.primaryRknDeadlineAt,
										inc.rknPrimaryNotifiedAt,
										clinicTimezone,
									);
									const t72 = computeCountdownHoursLabel(
										inc.investigationRknDeadlineAt,
										inc.rknFinalNotifiedAt,
										clinicTimezone,
									);
									return (
										<li
											key={inc.id}
											className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 text-xs space-y-2"
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<span className="font-semibold text-[var(--ink)]">{inc.title}</span>
												<div className="flex flex-wrap items-center gap-1.5">
													<DenteBadge tone={t24.isOverdue ? "danger" : "warning"}>
														24ч: {t24.label}
													</DenteBadge>
													<DenteBadge tone={t72.isOverdue ? "danger" : "info"}>
														72ч: {t72.label}
													</DenteBadge>
												</div>
											</div>
											<p className="m-0 text-[var(--ink-2)]">{inc.description}</p>
											{inc.status !== "closed" ? (
												<div className="flex flex-wrap justify-end gap-1.5">
													{inc.status === "open" ? (
														<DenteButton
															type="button"
															variant="secondary"
															size="sm"
															loading={busy}
															onClick={() => void handleIncidentStatus(inc.id, "primary_sent")}
														>
															Первичное уведомление отправлено
														</DenteButton>
													) : null}
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														loading={busy}
														onClick={() => void handleIncidentStatus(inc.id, "closed")}
													>
														Закрыть расследование
													</DenteButton>
												</div>
											) : null}
										</li>
									);
								})}
							</ul>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Зарегистрированных инцидентов информационной безопасности нет.
							</p>
						)}
					</DenteCard>

					<DenteCard
						title="Акты прекращения обработки и удаления избыточных данных"
						subtitle="Медицинская карта, снимки и протоколы приёмов хранятся 25 лет и защищены от удаления"
					>
						<div className="mb-3 rounded-xl border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--ink)] flex items-start gap-2">
							<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" />
							<span>
								Медицинская карта пациента, рентген-снимки и протоколы лечения сохраняются в клинике 25 лет по закону об охране здоровья. Удалению подлежат только маркетинговые контакты и лишние копии анкет.
							</span>
						</div>

						<form
							onSubmit={(e) => void handleCreateDestructionAct(e)}
							className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-3"
						>
							<DenteInput
								label="Субъект данных (маскированное ФИО)"
								placeholder="Например, И. И. И."
								value={subjectMasked}
								onChange={(e) => setSubjectMasked(e.target.value)}
							/>
							<DenteInput
								label="Правовое основание"
								value={legalBasis}
								onChange={(e) => setLegalBasis(e.target.value)}
							/>
							<DenteInput
								label="Удаляемые категории сведений"
								value={categoryText}
								onChange={(e) => setCategoryText(e.target.value)}
							/>
							<DenteInput
								label="Способ удаления"
								value={destructionMethod}
								onChange={(e) => setDestructionMethod(e.target.value)}
							/>
							<div className="sm:col-span-2 flex justify-end">
								<DenteButton
									type="submit"
									variant="secondary"
									size="sm"
									loading={busy}
									leftIcon={<Trash2 className="w-3.5 h-3.5" />}
								>
									Оформить акт удаления
								</DenteButton>
							</div>
						</form>

						{(overview?.destructionActs ?? []).length > 0 ? (
							<ul className="m-0 p-0 list-none space-y-1.5">
								{(overview?.destructionActs ?? []).map((act) => (
									<li
										key={act.id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] px-3 py-2 text-xs"
									>
										<div>
											<div className="font-medium text-[var(--ink)]">
												Акт № {act.actNumber} · {act.subjectDisplayMasked}
											</div>
											<div className="text-[var(--ink-muted)]">
												{formatRuDateTime(act.destroyedAt, clinicTimezone)} · хранить акт до {formatRuDate(act.retainUntil, clinicTimezone)}
											</div>
										</div>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											leftIcon={<Printer className="w-3.5 h-3.5" />}
											onClick={() =>
												DentePrintEngine.printHtml(buildPdnDestructionActPrintHtml(act, clinicTimezone), {
													title: `Акт удаления ${act.actNumber}`,
												})
											}
										>
											Печать
										</DenteButton>
									</li>
								))}
							</ul>
						) : null}
					</DenteCard>
				</div>
			) : null}

			{subMode === "quality" ? (
				<DenteCard
					title="Квартальный аудит внутреннего контроля качества"
					subtitle="Автоматическая выборка приёмов, оценка полноты документации и план корректирующих мер"
					headerActions={
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={busy}
							leftIcon={<ClipboardCheck className="w-4 h-4" />}
							onClick={() => void handleGenerateAudit()}
						>
							Сформировать аудит
						</DenteButton>
					}
				>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 max-w-lg">
						<DenteInput
							label="Отчётный квартал"
							value={quarterKey}
							onChange={(e) => setQuarterKey(e.target.value)}
							placeholder={resolveClinicQuarterKey(new Date(), clinicTimezone)}
						/>
						<DenteInput
							label="Размер выборки приёмов"
							type="number"
							min={1}
							max={50}
							value={sampleSize}
							onChange={(e) => setSampleSize(e.target.value)}
						/>
					</div>

					<DenteVirtualTable<VkkQualityAuditRecord>
						rows={audits}
						columns={auditColumns}
						getRowKey={(row) => row.id}
						containerHeightPx={320}
						ariaLabel="Протоколы контроля качества"
						emptyState={
							<DenteEmptyState
								icon={<ClipboardCheck className="w-8 h-8" />}
								title="Протоколы контроля качества ещё не формировались"
								description="Укажите квартал и нажмите «Сформировать аудит», чтобы оценить выборку приёмов."
							/>
						}
					/>
				</DenteCard>
			) : null}

			{subMode === "dms" ? (
				<DenteCard
					title="Юридическая проверка реестров ДМС перед отправкой"
					subtitle="Выявление недостающих гарантийных писем, согласий и обязательных снимков до выставления счёта страховой"
					headerActions={
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={busy}
							leftIcon={<ShieldCheck className="w-4 h-4" />}
							onClick={() => void handlePreflightDms()}
						>
							Проверить реестр
						</DenteButton>
					}
				>
					<div className="max-w-md mb-4">
						{registries.length > 0 ? (
							<DenteSelect
								label="Реестр счетов ДМС"
								value={selectedRegistryId}
								onChange={setSelectedRegistryId}
								options={registries.map((r) => ({
									value: r.id,
									label: `Реестр № ${r.registryNumber}${r.insurerName ? ` (${r.insurerName})` : ""}`,
								}))}
							/>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Активных реестров ДМС для проверки пока нет.
							</p>
						)}
					</div>

					{preflightResult ? (
						<div className="space-y-3">
							<div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2.5 text-xs">
								<DenteBadge tone={preflightResult.readyForSubmission ? "success" : "danger"} dot>
									{preflightResult.readyForSubmission
										? "Готово к отправке в страховую"
										: "Обнаружены блокирующие замечания"}
								</DenteBadge>
								<span>Проверено позиций: {preflightResult.itemsChecked}</span>
								<span>
									Сумма реестра: <DenteMoney kopecks={preflightResult.totalClaimedKopecks} size="sm" />
								</span>
								<span>
									Риск удержания: <DenteMoney kopecks={preflightResult.totalMeeRiskKopecks} size="sm" />
								</span>
							</div>

							{preflightResult.defects.length > 0 ? (
								<ul className="m-0 p-0 list-none space-y-2">
									{preflightResult.defects.map((d, idx) => (
										<li
											key={`${d.itemId}-${d.code}-${idx}`}
											className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-xs"
										>
											<div>
												<div className="font-semibold text-[var(--ink)]">
													{d.patientFullName} · {d.serviceName}
												</div>
												<div className="text-[var(--ink-muted)] mt-0.5">{d.message}</div>
											</div>
											<div className="flex items-center gap-2 shrink-0">
												<DenteMoney kopecks={d.estimatedMeeRiskKopecks} size="sm" />
												<DenteBadge tone={d.severity === "blocker" ? "danger" : "warning"}>
													{d.severity === "blocker" ? "Блокер" : "Замечание"}
												</DenteBadge>
											</div>
										</li>
									))}
								</ul>
							) : null}
						</div>
					) : null}
				</DenteCard>
			) : null}
		</div>
	);
};
