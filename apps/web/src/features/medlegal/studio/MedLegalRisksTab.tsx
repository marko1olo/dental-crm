import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { formatRussianDateGost } from "../../../utils/dateUtils";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteDateInput,
	DenteEmptyState,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";
import { fetchDailyEvidenceDigest } from "../medlegalApi";
import { sanitizeClinicalEvidenceItemTitle } from "../medlegalCopyHelpers";
import type {
	DailyDigestIncompleteVisit,
	DailyEvidenceDigest,
} from "../medlegalSchemas";
import type { StudioPatientOption } from "./MedLegalClaimsAndVaultTab";
import { useAppStore } from "../../../store/appStore";
import { resolveClinicTodayDateKey } from "../medlegalW40bHelpers";

function formatProfileLabelRu(profile: string): string {
	switch (profile) {
		case "surgery_implant":
			return "Хирургия и имплантация";
		case "endo_therapy":
			return "Терапия и эндодонтия";
		case "ortho_prosthetics":
			return "Ортопедия";
		case "orthodontics":
			return "Ортодонтия";
		case "hygiene_perio":
			return "Гигиена и пародонтология";
		default:
			return "Стоматологический приём";
	}
}

export interface MedLegalRisksTabProps {
	readonly patients?: readonly StudioPatientOption[] | undefined;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const MedLegalRisksTab: React.FC<MedLegalRisksTabProps> = ({
	patients = [],
	onOpenPatientCard,
	clinicTimezone: explicitClinicTimezone,
}) => {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const clinicTimezone = explicitClinicTimezone ?? storeClinicTimezone;
	const patientNameById = useMemo(
		() => new Map(patients.map((p) => [p.id, p.fullName])),
		[patients],
	);
	const [dateYmd, setDateYmd] = useState(() => resolveClinicTodayDateKey(clinicTimezone));
	const [threshold, setThreshold] = useState("100");
	const [digest, setDigest] = useState<DailyEvidenceDigest | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadDigest = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const parsedThreshold = Number.parseInt(threshold, 10);
			const trimmedDate = dateYmd.trim();
			const res = await fetchDailyEvidenceDigest({
				...(trimmedDate ? { date: trimmedDate } : {}),
				thresholdPercent: Number.isFinite(parsedThreshold) ? parsedThreshold : 100,
			});
			setDigest(res);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить сводку полноты медкарт за смену.",
			);
		} finally {
			setLoading(false);
		}
	}, [dateYmd, threshold]);

	useEffect(() => {
		void loadDigest();
	}, [loadDigest]);

	const columns: DenteVirtualColumn<DailyDigestIncompleteVisit>[] = [
		{
			key: "patient",
			header: "Пациент",
			render: (row) => (
				<div className="min-w-0">
					<div className="font-medium text-[var(--ink)] truncate">
						{row.patientName ?? patientNameById.get(row.patientId) ?? "—"}
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate">
						{row.doctorName
							? `Врач: ${row.doctorName}`
							: formatProfileLabelRu(row.profile)}
					</div>
				</div>
			),
		},
		{
			key: "score",
			header: "Полнота",
			render: (row) => (
				<div className="flex flex-wrap items-center gap-1.5">
					<DenteBadge
						tone={row.scorePercent < 60 ? "danger" : "warning"}
						dot
					>
						{row.scorePercent}%
					</DenteBadge>
					{row.refusalOverrideApplied ? (
						<DenteBadge tone="success">Отказ оформлен</DenteBadge>
					) : null}
				</div>
			),
		},
		{
			key: "missing",
			header: "Чего не хватает",
			render: (row) => {
				const cleanTitles = row.missingRequiredTitlesRu.map(sanitizeClinicalEvidenceItemTitle);
				if (cleanTitles.length === 0) {
					return (
						<span className="text-xs text-[var(--ink-2)]">
							Все обязательные поля заполнены
						</span>
					);
				}
				const preview =
					cleanTitles.length > 2
						? `${cleanTitles.slice(0, 2).join(", ")} (+${cleanTitles.length - 2})`
						: cleanTitles.join(", ");
				return (
					<span
						className="text-xs text-[var(--ink-2)]"
						title={cleanTitles.join(", ")}
					>
						{preview}
					</span>
				);
			},
		},
		{
			key: "action",
			header: "Карта",
			align: "right",
			render: (row) =>
				onOpenPatientCard ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenPatientCard(row.patientId)}
					>
						Открыть карту
					</DenteButton>
				) : (
					<span className="text-xs text-[var(--ink-muted)]">Приём зафиксирован</span>
				),
		},
	];

	const incompleteVisits = digest?.incompleteVisits ?? [];
	const tableHeightPx =
		incompleteVisits.length > 0 && incompleteVisits.length <= 8
			? Math.max(460, incompleteVisits.length * 168)
			: 460;

	return (
		<div className="space-y-2 sm:space-y-3">
			<DenteCard
				padding="sm"
				title="Проверка документов за смену"
				headerActions={
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={loading}
						className="max-md:min-h-[44px] max-md:h-11"
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={() => void loadDigest()}
					>
						Проверить смену
					</DenteButton>
				}
			>
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
					<DenteDateInput
						label="Дата приёмов"
						value={dateYmd}
						clinicTimezone={clinicTimezone ?? undefined}
						onChange={setDateYmd}
					/>
					<DenteSelect
						label="Полнота карты"
						value={threshold}
						onChange={setThreshold}
						options={[
							{ value: "100", label: "< 100% (все)" },
							{ value: "80", label: "< 80% (важные)" },
							{ value: "60", label: "< 60% (критично)" },
						]}
					/>
					{digest ? (
						<div className="col-span-2 sm:col-span-1 rounded-xl bg-[var(--paper-soft)]/70 px-3 py-2 flex flex-col justify-center text-xs">
							<span className="text-[var(--ink-muted)]">
								Проверено приёмов за {formatRussianDateGost(digest.dateYmd)}:{" "}
								<strong className="text-[var(--ink)]">
									{digest.totalVisitsEvaluated}
								</strong>
							</span>
							<span className="text-[var(--ink-muted)] mt-0.5">
								Нужно заполнить:{" "}
								<strong className="text-[var(--warn-fg)]">
									{digest.incompleteCount}
								</strong>
							</span>
						</div>
					) : null}
				</div>
			</DenteCard>

			{error ? (
				<div className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
					<span>{error}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadDigest()}
					>
						Повторить
					</DenteButton>
				</div>
			) : (
				<DenteVirtualTable<DailyDigestIncompleteVisit>
					rows={incompleteVisits}
					columns={columns}
					getRowKey={(row) => row.visitId}
					containerHeightPx={tableHeightPx}
					ariaLabel="Список приёмов с незавершённым оформлением"
					renderMobileCard={(row) => {
						const cleanTitles = row.missingRequiredTitlesRu.map(sanitizeClinicalEvidenceItemTitle);
						const missingPreview =
							cleanTitles.length === 0
								? "Все обязательные поля заполнены"
								: cleanTitles.length > 2
									? `${cleanTitles.slice(0, 2).join(", ")} (+${cleanTitles.length - 2})`
									: cleanTitles.join(", ");
						return (
							<div className="flex flex-col gap-1.5 min-w-0">
								<div className="flex items-start justify-between gap-2 min-w-0">
									<div className="min-w-0 flex-1">
										<div className="text-sm font-semibold text-[var(--ink)] truncate">
											{row.patientName ?? patientNameById.get(row.patientId) ?? "—"}
										</div>
										<div className="text-xs text-[var(--ink-muted)] truncate">
											{row.doctorName
												? `Врач: ${row.doctorName}`
												: formatProfileLabelRu(row.profile)}
										</div>
									</div>
									<div className="flex items-center gap-1 shrink-0">
										<DenteBadge tone={row.scorePercent < 60 ? "danger" : "warning"} dot>
											{row.scorePercent}%
										</DenteBadge>
										{row.refusalOverrideApplied ? (
											<DenteBadge tone="success">Отказ</DenteBadge>
										) : null}
									</div>
								</div>
								<div className="text-xs text-[var(--ink-2)] leading-snug break-words">
									{missingPreview}
								</div>
								{onOpenPatientCard ? (
									<div className="flex justify-end pt-0.5">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onOpenPatientCard(row.patientId)}
										>
											Открыть карту
										</DenteButton>
									</div>
								) : null}
							</div>
						);
					}}
					emptyState={
						<DenteEmptyState
							icon={<ShieldAlert className="w-8 h-8" />}
							title="Замечаний по оформлению приёмов не найдено"
							description="Все карты за выбранную дату полностью оформлены."
						/>
					}
				/>
			)}
		</div>
	);
};
