import React, { useState } from "react";
import {
	DISPUTE_BASIS_LABELS_RU,
	DISPUTE_DOMAIN_IDS,
	DISPUTE_DOMAIN_PROFILES,
	formatFdiToothDisplay,
	kopecksToRubles,
	normalizeFdiToothCode,
	parseStrictNonNegativeRublesToKopecks,
	type DisputeBasisCode,
	type DisputeDomainId,
} from "@dental/shared";
import { AlertTriangle, Plus, Printer, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteMoney,
	DenteSelect,
} from "../../../components/ui";
import { generateReclamationVkkProtocol } from "../medlegalApi";
import { buildVkkProtocolPrintHtml } from "../medlegalCopyHelpers";
import type { VkkProtocolGenerateResponse } from "../medlegalSchemas";

type CommissionRole = "chair" | "deputy" | "member" | "secretary";

interface MemberDraft {
	readonly id: string;
	readonly name: string;
	readonly roleInCommission: CommissionRole;
}

export interface ReclamationVkkProtocolFormProps {
	readonly reclamationId: string;
	readonly patientName?: string | undefined;
	readonly domainId: DisputeDomainId;
	readonly onDomainIdChange: (next: DisputeDomainId) => void;
	readonly defaultToothNumber?: number | null | undefined;
	readonly defaultClaimedAmountKopecks?: number | undefined;
	readonly requestedEmkExtract: boolean;
	readonly onRequestedEmkExtractChange: (next: boolean) => void;
	readonly onClose: () => void;
	readonly onMutated: () => void | Promise<void>;
}

function parseTeethInput(raw: string): string[] {
	return raw
		.split(/[\s,;]+/)
		.map((part) => normalizeFdiToothCode(part))
		.filter((code): code is string => code !== null);
}

function parseIcd10Input(raw: string): string[] {
	return raw
		.split(/[\s,;]+/)
		.map((s) => s.trim().toUpperCase())
		.filter(Boolean);
}

export const ReclamationVkkProtocolForm: React.FC<ReclamationVkkProtocolFormProps> = ({
	reclamationId,
	patientName,
	domainId,
	onDomainIdChange,
	defaultToothNumber,
	defaultClaimedAmountKopecks,
	requestedEmkExtract,
	onRequestedEmkExtractChange,
	onClose,
	onMutated,
}) => {
	const profile = DISPUTE_DOMAIN_PROFILES[domainId];
	const [disputeBasis, setDisputeBasis] = useState<DisputeBasisCode>(profile.defaultBasis);
	const [teethText, setTeethText] = useState(
		defaultToothNumber ? formatFdiToothDisplay(String(defaultToothNumber)) : "",
	);
	const [icd10Text, setIcd10Text] = useState(profile.defaultIcd10Codes.join(", "));
	const [claimedRub, setClaimedRub] = useState(
		defaultClaimedAmountKopecks !== undefined && defaultClaimedAmountKopecks > 0
			? String(Math.round(kopecksToRubles(defaultClaimedAmountKopecks)))
			: "0",
	);
	const [speakerDoctorName, setSpeakerDoctorName] = useState("");
	const [labFaultSuspected, setLabFaultSuspected] = useState(false);
	const [patientNoShowAct, setPatientNoShowAct] = useState(false);
	const [members, setMembers] = useState<readonly MemberDraft[]>([]);
	const [busy, setBusy] = useState(false);
	const [showMembersEditor, setShowMembersEditor] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [result, setResult] = useState<VkkProtocolGenerateResponse | null>(null);

	const handleDomainChange = (nextDomain: DisputeDomainId) => {
		const nextProfile = DISPUTE_DOMAIN_PROFILES[nextDomain];
		onDomainIdChange(nextDomain);
		setDisputeBasis(nextProfile.defaultBasis);
		setIcd10Text(nextProfile.defaultIcd10Codes.join(", "));
		if (nextProfile.requiresEmk30dTimerByDefault) {
			onRequestedEmkExtractChange(true);
		}
	};

	const handleAddMember = () => {
		setMembers((prev) => [
			...prev,
			{
				id: `m-${prev.length + 1}-${Date.now()}`,
				name: "",
				roleInCommission: "member",
			},
		]);
	};

	const handleRemoveMember = (id: string) => {
		setMembers((prev) => prev.filter((m) => m.id !== id));
	};

	const handleMemberChange = (
		id: string,
		patch: Partial<{ name: string; roleInCommission: CommissionRole }>,
	) => {
		setMembers((prev) =>
			prev.map((m) => (m.id === id ? { ...m, ...patch } : m)),
		);
	};

	const runProtocolGeneration = async (issueImmediately: boolean) => {
		const targetTeeth = parseTeethInput(teethText);
		if (profile.requiresTargetTeeth && targetTeeth.length === 0) {
			setError("Для этого клинического профиля укажите хотя бы один зуб (например: 1.6).");
			return;
		}
		const icd10Codes = parseIcd10Input(icd10Text);
		const validMembers = members
			.map((m) => ({
				name: m.name.trim(),
				roleInCommission: m.roleInCommission,
			}))
			.filter((m) => m.name.length >= 2);
		if (validMembers.length < 3) {
			setError("Для кворума комиссии укажите минимум 3 голосующих специалистов.");
			return;
		}

		const parsedClaimedKopecks =
			domainId === "emk_extract_only"
				? 0
				: parseStrictNonNegativeRublesToKopecks(claimedRub);
		if (parsedClaimedKopecks === null) {
			setError(
				"Укажите корректную сумму требования в рублях без букв и минуса (например, 15 000 или 1500.50).",
			);
			return;
		}

		setBusy(true);
		setError(null);
		try {
			const response = await generateReclamationVkkProtocol(reclamationId, {
				domainId,
				disputeBasis,
				targetTeeth,
				claimedAmountKopecks: parsedClaimedKopecks,
				requestedEmkExtract,
				commissionMembers: validMembers,
				speakerDoctorName: speakerDoctorName.trim() || undefined,
				icd10Codes,
				patientNoShowAct,
				labFaultSuspected: domainId === "orthopedics_lab" ? labFaultSuspected : false,
				issueImmediately,
			});
			setResult(response);

			if (issueImmediately) {
				showToast(
					`Протокол врачебной комиссии № ${response.protocolNumber ?? ""} сохранён`,
					"success",
					3500,
				);
				DentePrintEngine.printHtml(
					buildVkkProtocolPrintHtml(response, patientName),
					{ title: response.document?.title ?? "Протокол врачебной комиссии" },
				);
				await onMutated();
			} else {
				showToast("Проверка доказательной базы и оплат выполнена", "info", 3000);
			}
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось сформировать протокол врачебной комиссии.",
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				void runProtocolGeneration(true);
			}}
			className="border-t border-[var(--line)] pt-2 space-y-1.5 sm:rounded-xl sm:border sm:bg-[var(--paper-soft)]/70 sm:p-3.5 sm:space-y-3"
		>
			<div className="space-y-1.5 sm:space-y-2">
				<h4 className="m-0 text-sm font-semibold leading-tight text-[var(--ink)]">
					Протокол ВК · 1. Параметры случая
				</h4>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
					<DenteSelect
						label="Клинический профиль случая"
						value={domainId}
						onChange={(v) => {
							const matched = DISPUTE_DOMAIN_IDS.find((id) => id === v);
							if (matched) {
								handleDomainChange(matched);
							}
						}}
						options={DISPUTE_DOMAIN_IDS.map((id) => ({
							value: id,
							label: DISPUTE_DOMAIN_PROFILES[id].labelRu,
						}))}
					/>
					<DenteSelect
						label="Основание обращения"
						value={disputeBasis}
						onChange={(v) => {
							const matched = profile.supportedBases.find((code) => code === v);
							if (matched) {
								setDisputeBasis(matched);
							}
						}}
						options={profile.supportedBases.map((code) => ({
							value: code,
							label: DISPUTE_BASIS_LABELS_RU[code],
						}))}
					/>
				</div>

				{domainId !== "emk_extract_only" ? (
					<div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.45fr)] sm:grid-cols-3 gap-1.5 sm:gap-2">
						<DenteInput
							label="Номера зубов"
							placeholder="1.6, 1.7"
							value={teethText}
							onChange={(e) => setTeethText(e.target.value)}
						/>
						<DenteInput
							label="Коды МКБ-10"
							placeholder="K02.1"
							value={icd10Text}
							onChange={(e) => setIcd10Text(e.target.value)}
						/>
						<div className="col-span-2 sm:col-span-1">
							<DenteInput
								label="Требование возврата, ₽"
								placeholder="0"
								className="font-mono tabular-nums text-right"
								value={claimedRub}
								onChange={(e) => setClaimedRub(e.target.value)}
							/>
						</div>
					</div>
				) : null}

				{domainId === "orthopedics_lab" ? (
					<DenteCheckbox
						label="Предполагается производственный брак зуботехнической лаборатории"
						checked={labFaultSuspected}
						onCheckedChange={setLabFaultSuspected}
					/>
				) : null}

				{domainId === "patient_refusal_noshow" ? (
					<DenteCheckbox
						label="Зафиксирован акт неявки или отказа от рекомендованного лечения"
						checked={patientNoShowAct}
						onCheckedChange={setPatientNoShowAct}
					/>
				) : null}

				<DenteCheckbox
					label="Запрошена выписка из карты (до 30 дней)"
					checked={requestedEmkExtract}
					onCheckedChange={onRequestedEmkExtractChange}
				/>
			</div>

			<div className="border-t border-[var(--line)] pt-1.5 space-y-1">
				<div className="flex items-start justify-between gap-2">
					<div className="min-w-0 flex-1">
						<div className="text-xs font-semibold text-[var(--ink)]">
							2. Врачебная комиссия (<span className="whitespace-nowrap">кворум: {members.filter((m) => m.name.trim().length >= 2).length} из 3</span>)
						</div>
						{!showMembersEditor ? (
							<div className="text-xs leading-snug text-[var(--ink-muted)] mt-0.5">
								{members.length === 0
									? "Добавьте участников комиссии (не менее 3)"
									: [
											speakerDoctorName.trim() ? `Докладчик: ${speakerDoctorName.trim()}` : "",
											members
												.map((m) => m.name.trim())
												.filter(Boolean)
												.join(", "),
										]
											.filter(Boolean)
											.join(" · ")}
							</div>
						) : null}
					</div>
					<div className="flex items-center gap-1.5 shrink-0">
						{showMembersEditor ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								leftIcon={<Plus className="w-3.5 h-3.5" />}
								onClick={handleAddMember}
							>
								Добавить члена
							</DenteButton>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setShowMembersEditor((prev) => !prev)}
						>
							{showMembersEditor ? "Свернуть" : "Изменить"}
						</DenteButton>
					</div>
				</div>

				{showMembersEditor ? (
					<div className="space-y-2">
						<DenteInput
							label="Лечащий врач-докладчик (без права голоса)"
							value={speakerDoctorName}
							onChange={(e) => setSpeakerDoctorName(e.target.value)}
						/>
						{members.length === 0 ? (
							<p className="m-0 rounded-lg border border-dashed border-[var(--line)] px-3 py-2 text-xs text-[var(--ink-muted)]">
								Добавьте участников комиссии (не менее 3), чтобы зафиксировать кворум голосования.
							</p>
						) : (
							<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 items-end">
								{members.map((member, index) => (
									<div
										key={member.id}
										className="grid grid-cols-1 sm:grid-cols-[1fr_176px_auto] gap-1.5 items-end"
									>
										<DenteInput
											label={`Голосующий член ${index + 1}`}
											placeholder="ФИО специалиста"
											value={member.name}
											onChange={(e) =>
												handleMemberChange(member.id, { name: e.target.value })
											}
										/>
										<DenteSelect
											label="Роль"
											value={member.roleInCommission}
											onChange={(v) => {
												if (
													v === "chair" ||
													v === "deputy" ||
													v === "member" ||
													v === "secretary"
												) {
													handleMemberChange(member.id, { roleInCommission: v });
												}
											}}
											options={[
												{ value: "chair", label: "Председатель" },
												{ value: "deputy", label: "Заместитель" },
												{ value: "member", label: "Член комиссии" },
												{ value: "secretary", label: "Секретарь" },
											]}
										/>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											aria-label="Удалить члена комиссии"
											leftIcon={<Trash2 className="w-3.5 h-3.5" />}
											onClick={() => handleRemoveMember(member.id)}
										/>
									</div>
								))}
							</div>
						)}
					</div>
				) : null}
			</div>

			{error ? <p className="m-0 text-xs text-[var(--bad-fg)]">{error}</p> : null}

			{result ? (
				<div className="border-t border-[var(--line)] pt-3 space-y-2.5">
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Сверка оплат и оценка доказательной базы
							</span>
							<DenteBadge
								tone={
									result.riskPreflight.vulnerableDefects.length === 0
										? "success"
										: "warning"
								}
								icon={
									result.riskPreflight.vulnerableDefects.length === 0 ? (
										<ShieldCheck className="w-3 h-3" />
									) : (
										<ShieldAlert className="w-3 h-3" />
									)
								}
							>
								{result.riskPreflight.vulnerableDefects.length === 0
									? "Доказательная база полная"
									: `Замечаний в карте: ${result.riskPreflight.vulnerableDefects.length}`}
							</DenteBadge>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
							<div className="rounded-md bg-[var(--paper-soft)] px-2.5 py-2">
								<div className="text-[var(--ink-muted)]">Заявлено</div>
								<div className="font-semibold text-[var(--ink)] mt-0.5">
									<DenteMoney kopecks={result.financialComparison.claimedAmountKopecks} />
								</div>
							</div>
							<div className="rounded-md bg-[var(--paper-soft)] px-2.5 py-2">
								<div className="text-[var(--ink-muted)]">По спорным позициям</div>
								<div className="font-semibold text-[var(--ink)] mt-0.5">
									<DenteMoney kopecks={result.financialComparison.paidForTargetTeethKopecks} />
								</div>
							</div>
							<div className="rounded-md bg-[var(--paper-soft)] px-2.5 py-2">
								<div className="text-[var(--ink-muted)]">Оплата ДМС</div>
								<div className="font-semibold text-[var(--ink)] mt-0.5">
									<DenteMoney kopecks={result.financialComparison.dmsPaidKopecks ?? 0} />
								</div>
							</div>
							<div className="rounded-md bg-[var(--paper-soft)] px-2.5 py-2">
								<div className="text-[var(--ink-muted)]">Превышение</div>
								<div
									className={`font-semibold mt-0.5 ${
										result.financialComparison.hasOverclaim
											? "text-[var(--warn-fg)]"
											: "text-[var(--ink)]"
									}`}
								>
									<DenteMoney kopecks={result.financialComparison.overclaimKopecks} />
								</div>
							</div>
						</div>

						{(result.financialComparison.warningsRu ?? []).map((warn) => (
							<p key={warn} className="m-0 text-xs text-[var(--warn-fg)]">
								{warn}
							</p>
						))}

						<p className="m-0 text-xs text-[var(--ink)]">
							{result.riskPreflight.summaryRu}
						</p>

						<p className="m-0 text-xs font-medium text-[var(--ink)]">
							Следующий шаг:{" "}
							{result.riskPreflight.vulnerableDefects.length > 0
								? "закройте пробелы в карте или рассмотрите долечивание / мировое соглашение до отказа."
								: "данные в карте подтверждены — можно оформлять и печатать протокол ВК."}
						</p>

						{result.riskPreflight.vulnerableDefects.length > 0 ? (
							<ul className="m-0 pl-4 space-y-1 text-xs text-[var(--warn-fg)]">
								{result.riskPreflight.vulnerableDefects.map((def) => (
									<li key={def.code}>
										<span className="font-medium">{def.titleRu}:</span>{" "}
										<span className="text-[var(--ink-muted)]">
											{def.recommendationRu}
										</span>
									</li>
								))}
							</ul>
						) : null}

						{result.guidelines.length > 0 ? (
							<div className="text-[11px] text-[var(--ink-muted)] flex items-start gap-1.5">
								<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--primary-text)]" />
								<span>
									Клинические рекомендации:{" "}
									{result.guidelines
										.map((g) => `${g.titleRu} (${g.rubricatorId}, ${g.approvedDateRu})`)
										.join("; ")}
								</span>
							</div>
						) : null}

						{result.mode === "issued" ? (
							<div className="flex justify-end pt-1">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									leftIcon={<Printer className="w-3.5 h-3.5" />}
									onClick={() =>
										DentePrintEngine.printHtml(
											buildVkkProtocolPrintHtml(result, patientName),
											{
												title:
													result.document?.title ??
													"Протокол врачебной комиссии",
											},
										)
									}
								>
									Распечатать протокол
								</DenteButton>
							</div>
						) : null}
					</div>
				</div>
			) : null}

			<div className="flex flex-wrap justify-end gap-2 pt-1">
				<DenteButton type="button" variant="ghost" size="sm" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={busy}
					onClick={() => void runProtocolGeneration(false)}
				>
					Проверить риски и суммы
				</DenteButton>
				<DenteButton
					type="submit"
					variant="primary"
					size="md"
					loading={busy}
					leftIcon={<Printer className="w-4 h-4" />}
				>
					Оформить протокол ВК
				</DenteButton>
			</div>
		</form>
	);
};
