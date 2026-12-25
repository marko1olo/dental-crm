import React, { useCallback, useEffect, useState } from "react";
import { Archive, CopyCheck, Download, RefreshCw, ShieldCheck } from "lucide-react";
import { showToast } from "../../../components/GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";
import {
	buildJudicialDossier,
	createEmkCopyRequest,
	downloadJudicialDossierZip,
	fetchEmkCopyRequests,
	fetchJudicialDossiers,
	fetchOrthoHandoverActs,
	issueEmkCopyRequest,
} from "../medlegalApi";
import {
	formatRuDate,
	formatRuDateTime,
	isUuidString,
} from "../medlegalCopyHelpers";
import type {
	EmkCopyRequestRecord,
	JudicialDossierRecord,
	OrthoHandoverAct,
} from "../medlegalSchemas";

export interface StudioPatientOption {
	readonly id: string;
	readonly fullName: string;
}

export interface MedLegalClaimsAndVaultTabProps {
	readonly patients: readonly StudioPatientOption[];
	readonly initialPatientId?: string | undefined;
}

export const MedLegalClaimsAndVaultTab: React.FC<MedLegalClaimsAndVaultTabProps> = ({
	patients,
	initialPatientId,
}) => {
	const [selectedPatientId, setSelectedPatientId] = useState(
		initialPatientId && isUuidString(initialPatientId)
			? initialPatientId
			: (patients[0]?.id ?? ""),
	);
	const [purpose, setPurpose] = useState<
		"court_defense" | "rospotrebnadzor_claim" | "roszdravnadzor_audit" | "patient_ombudsman"
	>("rospotrebnadzor_claim");

	const [dossiers, setDossiers] = useState<JudicialDossierRecord[]>([]);
	const [copyRequests, setCopyRequests] = useState<EmkCopyRequestRecord[]>([]);
	const [orthoActs, setOrthoActs] = useState<OrthoHandoverAct[]>([]);
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [chainNote, setChainNote] = useState<string | null>(null);

	const [requesterName, setRequesterName] = useState("");
	const [deliveryFormat, setDeliveryFormat] = useState<
		"pdf_bundle" | "dicom_plus_pdf" | "paper_certified" | "portal_download"
	>("pdf_bundle");
	const [urgencyMode, setUrgencyMode] = useState<"standard_30d" | "urgent_1bd">(
		"standard_30d",
	);

	const loadAll = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const filterId = isUuidString(selectedPatientId) ? selectedPatientId : undefined;
			const [dList, cList, oList] = await Promise.all([
				fetchJudicialDossiers(filterId),
				fetchEmkCopyRequests(filterId),
				fetchOrthoHandoverActs(filterId),
			]);
			setDossiers(dList);
			setCopyRequests(cList);
			setOrthoActs(oList);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить реестры проверок и выдачи копий.",
			);
		} finally {
			setLoading(false);
		}
	}, [selectedPatientId]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	const prevSelectedPatientIdRef = React.useRef(selectedPatientId);
	const requesterTouchedRef = React.useRef(false);

	useEffect(() => {
		if (prevSelectedPatientIdRef.current !== selectedPatientId) {
			prevSelectedPatientIdRef.current = selectedPatientId;
			requesterTouchedRef.current = false;
			const nextFound = patients.find((p) => p.id === selectedPatientId);
			setRequesterName(nextFound?.fullName ?? "");
			return;
		}
		if (requesterTouchedRef.current) {
			return;
		}
		const found = patients.find((p) => p.id === selectedPatientId);
		if (found && !requesterName) {
			setRequesterName(found.fullName);
		}
	}, [patients, selectedPatientId, requesterName]);

	const handleBuildVault = async () => {
		if (!isUuidString(selectedPatientId)) {
			setError("Выберите пациента для сборки архива проверки.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await buildJudicialDossier({
				patientId: selectedPatientId,
				purpose,
				includeAuditChain: true,
				includeMediaManifest: true,
			});
			setChainNote(
				res.auditChainCheck.valid
					? `Целостность журнала событий подтверждена (записей: ${res.auditChainCheck.checkedCount})`
					: `Обнаружено расхождение цепочки журнала: ${res.auditChainCheck.reason ?? "проверьте журнал"}`,
			);
			await loadAll();
			showToast("Доказательный архив собран и готов к выгрузке", "success", 3500);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось собрать архив проверки.");
		} finally {
			setBusy(false);
		}
	};

	const handleRegisterCopy = async () => {
		if (!isUuidString(selectedPatientId)) {
			setError("Выберите пациента для регистрации запроса копии.");
			return;
		}
		const targetName =
			requesterName.trim() ||
			patients.find((p) => p.id === selectedPatientId)?.fullName?.trim() ||
			"";
		if (!targetName) {
			setError("Укажите ФИО получателя копии.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await createEmkCopyRequest({
				patientId: selectedPatientId,
				requesterFullName: targetName,
				requesterKind: "patient",
				deliveryFormat,
				urgency: urgencyMode,
				scopeDescription:
					deliveryFormat === "dicom_plus_pdf"
						? "Выписка из карты и архив 3D-снимков"
						: "Заверенная копия медицинской карты",
				includeDicom: deliveryFormat === "dicom_plus_pdf",
			});
			await loadAll();
			showToast("Запрос на выдачу копий зарегистрирован", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось зарегистрировать запрос.");
		} finally {
			setBusy(false);
		}
	};

	const handleIssueCopy = async (requestId: string) => {
		setBusy(true);
		setError(null);
		try {
			await issueEmkCopyRequest(requestId, { issuedChannel: "in_clinic_paper" });
			await loadAll();
			showToast("Копии медицинской карты выданы", "success", 3000);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить выдачу копии.");
		} finally {
			setBusy(false);
		}
	};

	const handleDownloadDossier = async (dossierId: string) => {
		try {
			await downloadJudicialDossierZip(dossierId);
		} catch (err) {
			clientLogger.warn(
				"[MedLegalClaimsAndVaultTab] Ошибка скачивания архива судебного сейфа",
				err,
				{ module: "MedLegal" },
			);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось скачать архив проверки. Попробуйте повторить.";
			setError(msg);
			showToast(msg, "error", 4000);
		}
	};

	const dossierColumns: DenteVirtualColumn<JudicialDossierRecord>[] = [
		{
			key: "date",
			header: "Сформирован",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">{formatRuDateTime(row.createdAt)}</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Проверено записей журнала: {row.auditChainCheckedRows ?? 0}
					</div>
				</div>
			),
		},
		{
			key: "integrity",
			header: "Целостность журнала",
			render: (row) => (
				<DenteBadge
					tone={row.auditChainVerified ? "success" : "warning"}
					icon={<ShieldCheck className="w-3 h-3" />}
				>
					{row.auditChainVerified ? "Подтверждена" : "Требует проверки"}
				</DenteBadge>
			),
		},
		{
			key: "actions",
			header: "Архив",
			align: "right",
			render: (row) => (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<Download className="w-3.5 h-3.5" />}
					onClick={() => void handleDownloadDossier(row.id)}
				>
					Скачать
				</DenteButton>
			),
		},
	];

	const copyColumns: DenteVirtualColumn<EmkCopyRequestRecord>[] = [
		{
			key: "num",
			header: "Заявитель и состав",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">
						{row.requesterFullName} · {row.scopeDescription}
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Срок выдачи: до {formatRuDate(row.statutoryDeadlineAt)}
					</div>
				</div>
			),
		},
		{
			key: "status",
			header: "Статус",
			render: (row) => (
				<DenteBadge tone={row.status === "issued" ? "success" : "info"} dot>
					{row.status === "issued" ? "Выдано" : "В работе"}
				</DenteBadge>
			),
		},
		{
			key: "action",
			header: "Действие",
			align: "right",
			render: (row) =>
				row.status !== "issued" ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={busy}
						onClick={() => void handleIssueCopy(row.id)}
					>
						Отметить выдачу
					</DenteButton>
				) : (
					<span className="text-xs text-[var(--ink-muted)]">
						{formatRuDate(row.issuedAt)}
					</span>
				),
		},
	];

	const orthoColumns: DenteVirtualColumn<OrthoHandoverAct>[] = [
		{
			key: "reason",
			header: "Основание передачи",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">{row.reason}</div>
					<div className="text-xs text-[var(--ink-muted)]">
						{formatRuDate(row.createdAt)}
					</div>
				</div>
			),
		},
		{
			key: "earned",
			header: "Расходы и объём",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.incurredActualCostKopecks} size="sm" />,
		},
		{
			key: "refund",
			header: "К возврату",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.refundDueToPatientKopecks} size="sm" />,
		},
	];

	return (
		<div className="space-y-4">
			<DenteCard
				title="Судебный сейф и доказательный архив"
				subtitle="Сбор карты, подписанных согласий, снимков и выписки журнала событий с проверкой целостности"
				headerActions={
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							loading={loading}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={() => void loadAll()}
						>
							Обновить
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={busy}
							leftIcon={<Archive className="w-4 h-4" />}
							onClick={() => void handleBuildVault()}
						>
							Собрать архив проверки
						</DenteButton>
					</div>
				}
			>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
					{patients.length > 0 ? (
						<DenteSelect
							label="Пациент"
							value={selectedPatientId}
							onChange={setSelectedPatientId}
							options={patients.map((p) => ({
								value: p.id,
								label: p.fullName,
							}))}
						/>
					) : (
						<DenteEmptyState
							title="Пациенты ещё не загружены"
							description="Откройте раздел после загрузки картотеки или выберите пациента из списка в шапке карты."
						/>
					)}
					<DenteSelect
						label="Основание сборки архива"
						value={purpose}
						onChange={(v) => {
							if (
								v === "court_defense" ||
								v === "rospotrebnadzor_claim" ||
								v === "roszdravnadzor_audit" ||
								v === "patient_ombudsman"
							) {
								setPurpose(v);
							}
						}}
						options={[
							{ value: "rospotrebnadzor_claim", label: "Проверка прав потребителей" },
							{ value: "roszdravnadzor_audit", label: "Проверка качества медпомощи" },
							{ value: "court_defense", label: "Судебный спор" },
							{ value: "patient_ombudsman", label: "Запрос пациента или представителя" },
						]}
					/>
				</div>

				{error ? (
					<div className="mb-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
						<span>{error}</span>
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => void loadAll()}>
							Повторить
						</DenteButton>
					</div>
				) : null}

				{chainNote ? (
					<div className="mb-3 rounded-xl border border-[var(--ok-fg)]/30 bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--ok-fg)]">
						{chainNote}
					</div>
				) : null}

				<DenteVirtualTable<JudicialDossierRecord>
					rows={dossiers}
					columns={dossierColumns}
					getRowKey={(row) => row.id}
					containerHeightPx={260}
					ariaLabel="Архивы доказательной документации"
					emptyState={
						<DenteEmptyState
							icon={<Archive className="w-8 h-8" />}
							title="Собранных архивов ещё нет"
							description="Выберите пациента и нажмите кнопку сборки, чтобы сформировать комплект документации."
						/>
					}
				/>
			</DenteCard>

			<DenteCard
				title="Запросы копий медкарты и снимков"
				subtitle="Контроль 30-дневного и срочного сроков выдачи заверенных выписок и 3D-исследований"
			>
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-3">
					<DenteInput
						label="Получатель"
						value={requesterName}
						onChange={(e) => {
							requesterTouchedRef.current = true;
							setRequesterName(e.target.value);
						}}
						placeholder="ФИО пациента или представителя"
					/>
					<DenteSelect
						label="Формат"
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
							{ value: "standard_30d", label: "До 30 календарных дней" },
							{ value: "urgent_1bd", label: "Срочный — 1 рабочий день" },
						]}
					/>
				</div>
				<div className="flex justify-end mb-3">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={busy}
						leftIcon={<CopyCheck className="w-3.5 h-3.5" />}
						onClick={() => void handleRegisterCopy()}
					>
						Зарегистрировать запрос
					</DenteButton>
				</div>
				<DenteVirtualTable<EmkCopyRequestRecord>
					rows={copyRequests}
					columns={copyColumns}
					getRowKey={(row) => row.id}
					containerHeightPx={240}
					ariaLabel="Запросы копий медицинских документов"
					emptyState={
						<DenteEmptyState
							icon={<CopyCheck className="w-8 h-8" />}
							title="Активных запросов копий нет"
							description="Новые обращения пациентов на получение копии карты или снимков появятся здесь."
						/>
					}
				/>
			</DenteCard>

			<DenteCard
				title="Акты передачи ортодонтического лечения"
				subtitle="Прозрачный расчёт выполненного объёма и взаиморасчётов при смене клиники"
			>
				<DenteVirtualTable<OrthoHandoverAct>
					rows={orthoActs}
					columns={orthoColumns}
					getRowKey={(row) => row.id}
					containerHeightPx={220}
					ariaLabel="Акты передачи ортодонтических пациентов"
					emptyState={
						<DenteEmptyState
							title="Актов передачи пока не оформлялось"
							description="Оформить акт передачи с расчётом можно прямо из вкладки документов пациента."
						/>
					}
				/>
			</DenteCard>
		</div>
	);
};
