import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { fetchWarrantyClaims } from "../medlegalApi";
import { formatRuDateTime, isUuidString } from "../medlegalCopyHelpers";
import type { WarrantyClaimRecord } from "../medlegalSchemas";
import {
	WarrantyDualContourPanel,
	type HistoricalCertOption,
} from "../warranty/WarrantyDualContourPanel";
import type { StudioPatientOption } from "./MedLegalClaimsAndVaultTab";

export interface MedLegalWarrantiesTabProps {
	readonly patients: readonly StudioPatientOption[];
	readonly initialPatientId?: string | undefined;
}

export const MedLegalWarrantiesTab: React.FC<MedLegalWarrantiesTabProps> = ({
	patients,
	initialPatientId,
}) => {
	const [selectedPatientId, setSelectedPatientId] = useState(
		initialPatientId && isUuidString(initialPatientId)
			? initialPatientId
			: (patients[0]?.id ?? ""),
	);
	const [certificates, setCertificates] = useState<HistoricalCertOption[]>([]);
	const [claims, setClaims] = useState<WarrantyClaimRecord[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadData = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const claimsList = await fetchWarrantyClaims(
				isUuidString(selectedPatientId) ? selectedPatientId : undefined,
			);
			setClaims(claimsList);

			if (isUuidString(selectedPatientId)) {
				const res = await fetch(
					`/api/warranty/certificates/${encodeURIComponent(selectedPatientId)}`,
					{ headers: denteClinicalReadHeaders() },
				);
				if (!res.ok) {
					throw new Error(`Не удалось загрузить паспорта гарантии (${res.status}).`);
				}
				const raw: unknown = await res.json();
				const obj = isPlainRecord(raw) ? raw : null;
				const dataObj = obj && isPlainRecord(obj.data) ? obj.data : null;
				const rawList = Array.isArray(obj?.data)
					? obj.data
					: Array.isArray(dataObj?.certificates)
						? dataObj.certificates
						: Array.isArray(obj?.certificates)
							? obj.certificates
							: [];
				const parsedCerts: HistoricalCertOption[] = rawList
					.filter(
						(item): item is { id: string; certificateNumber: string; issuedAt?: string } =>
							isPlainRecord(item) &&
							typeof item.id === "string" &&
							typeof item.certificateNumber === "string",
					)
					.map((item) => ({
						id: item.id,
						certificateNumber: item.certificateNumber,
						issuedAt: typeof item.issuedAt === "string" ? item.issuedAt : undefined,
					}));
				setCertificates(parsedCerts);
			} else {
				setCertificates([]);
			}
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить гарантийные паспорта и обращения.",
			);
		} finally {
			setLoading(false);
		}
	}, [selectedPatientId]);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	const columns: DenteVirtualColumn<WarrantyClaimRecord>[] = [
		{
			key: "date",
			header: "Обращение",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">
						{formatRuDateTime(row.createdAt)}
						{row.toothNumberFdi ? ` · Зуб ${row.toothNumberFdi}` : ""}
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate max-w-md">
						{row.defectDescription}
					</div>
				</div>
			),
		},
		{
			key: "status",
			header: "Решение",
			render: (row) => (
				<DenteBadge tone={row.status === "rejected_patient_fault" ? "warning" : "success"}>
					{row.status === "resolved_reworked"
						? "Переделано по гарантии"
						: row.status === "resolved_refunded"
							? "Возврат оплаты"
							: row.status === "rejected_patient_fault"
								? "Отклонено"
								: "На рассмотрении"}
				</DenteBadge>
			),
		},
		{
			key: "cost",
			header: "Затраты",
			align: "right",
			render: (row) => (
				<DenteMoney
					kopecks={row.materialLossKopecks + row.labRemakeCostKopecks}
					size="sm"
				/>
			),
		},
		{
			key: "clawback",
			header: "Коррекция",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.clawbackAmountKopecks} size="sm" />,
		},
	];

	return (
		<div className="space-y-4">
			<DenteCard
				title="Контроль двухконтурных гарантий"
				subtitle="Профосмотры без потери базовой гарантии"
				headerActions={
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						loading={loading}
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={() => void loadData()}
					>
						Обновить гарантии
					</DenteButton>
				}
			>
				{patients.length > 0 ? (
					<div className="max-w-md mb-4">
						<DenteSelect
							label="Пациент для проверки циклов осмотра"
							value={selectedPatientId}
							onChange={setSelectedPatientId}
							options={patients.map((p) => ({
								value: p.id,
								label: p.fullName,
							}))}
						/>
					</div>
				) : null}

				{error ? (
					<div className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
						<span>{error}</span>
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => void loadData()}>
							Повторить
						</DenteButton>
					</div>
				) : (
					<WarrantyDualContourPanel
						certificateId={certificates[0]?.id}
						historicalCertificates={certificates}
					/>
				)}
			</DenteCard>

			<DenteCard
				title="Журнал гарантийных обращений"
				subtitle="Перелечивания и пересчёт гарантий"
			>
				<DenteVirtualTable<WarrantyClaimRecord>
					rows={claims}
					columns={columns}
					getRowKey={(row) => row.id}
					containerHeightPx={280}
					ariaLabel="Журнал гарантийных обращений"
					emptyState={
						<DenteEmptyState
							icon={<ShieldCheck className="w-8 h-8" />}
							title="Гарантийных обращений не зафиксировано"
							description="При регистрации гарантийного случая в карте пациента он появится в этом журнале."
						/>
					}
				/>
			</DenteCard>
		</div>
	);
};
