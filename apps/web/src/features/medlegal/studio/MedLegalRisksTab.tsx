import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { formatRussianDateGost } from "../../../utils/dateUtils";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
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

	return (
		<div className="space-y-2.5 sm:space-y-4">
			<DenteCard
				title="Ежедневный контроль полноты документации"
				subtitle="Незаполненные согласия и диагнозы по приёмам"
				headerActions={
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						loading={loading}
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={() => void loadDigest()}
					>
						Проверить смену
					</DenteButton>
				}
			>
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
					<DenteInput
						label="Дата приёмов"
						type="date"
						value={dateYmd}
						onChange={(e) => setDateYmd(e.target.value)}
					/>
					<DenteSelect
						label="Порог полноты"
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
								Требуют дооформления:{" "}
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
					rows={digest?.incompleteVisits ?? []}
					columns={columns}
					getRowKey={(row) => row.visitId}
					containerHeightPx={115}
					ariaLabel="Список приёмов с незавершённым оформлением"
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
