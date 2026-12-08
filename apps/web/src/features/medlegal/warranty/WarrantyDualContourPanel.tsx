import React, { useCallback, useEffect, useState } from "react";
import { CalendarCheck2, CheckCircle2, MailCheck, RefreshCw, ShieldAlert } from "lucide-react";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSelect,
} from "../../../components/ui";
import {
	completeWarrantyCycle,
	evaluateWarrantyCycleMiss,
	fetchWarrantyCertificateCycles,
	sendWarrantyCycleNotice,
} from "../medlegalApi";
import {
	formatRuDate,
	formatWarrantyCycleStatusLabel,
	isUuidString,
} from "../medlegalCopyHelpers";
import type { WarrantyCyclesListResponse } from "../medlegalSchemas";

export interface HistoricalCertOption {
	readonly id: string;
	readonly certificateNumber: string;
	readonly issuedAt?: string | undefined;
}

export interface WarrantyDualContourPanelProps {
	readonly certificateId?: string | null | undefined;
	readonly historicalCertificates?: readonly HistoricalCertOption[] | undefined;
}

export const WarrantyDualContourPanel: React.FC<WarrantyDualContourPanelProps> = ({
	certificateId,
	historicalCertificates = [],
}) => {
	const [selectedCertId, setSelectedCertId] = useState<string>(
		isUuidString(certificateId)
			? certificateId
			: (historicalCertificates[0]?.id ?? ""),
	);
	const [data, setData] = useState<WarrantyCyclesListResponse | null>(null);
	const [loading, setLoading] = useState(false);
	const [busyCycleId, setBusyCycleId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (isUuidString(certificateId)) {
			setSelectedCertId(certificateId);
		} else if (!selectedCertId && historicalCertificates[0]?.id) {
			setSelectedCertId(historicalCertificates[0].id);
		}
	}, [certificateId, historicalCertificates, selectedCertId]);

	const loadCycles = useCallback(async () => {
		if (!isUuidString(selectedCertId)) {
			setData(null);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await fetchWarrantyCertificateCycles(selectedCertId);
			setData(res);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить циклы профилактических осмотров.",
			);
		} finally {
			setLoading(false);
		}
	}, [selectedCertId]);

	useEffect(() => {
		void loadCycles();
	}, [loadCycles]);

	const handleNotice = async (cycleId: string, notice1SentAt: string | null | undefined) => {
		setBusyCycleId(cycleId);
		try {
			await sendWarrantyCycleNotice(cycleId, {
				noticeStage: notice1SentAt ? "notice_2_t7d" : "notice_1_t14d",
				channel: "sms",
			});
			showToast("Уведомление пациенту о профосмотре отправлено", "success", 3000);
			await loadCycles();
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось отправить уведомление.",
				"error",
				4000,
			);
		} finally {
			setBusyCycleId(null);
		}
	};

	const handleComplete = async (cycleId: string) => {
		setBusyCycleId(cycleId);
		try {
			await completeWarrantyCycle(cycleId, "Профилактический осмотр выполнен");
			showToast("Профилактический осмотр отмечен выполненным", "success", 3000);
			await loadCycles();
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось зафиксировать прохождение осмотра.",
				"error",
				4000,
			);
		} finally {
			setBusyCycleId(null);
		}
	};

	const handleEvaluateMiss = async (cycleId: string) => {
		setBusyCycleId(cycleId);
		try {
			const res = await evaluateWarrantyCycleMiss(cycleId);
			showToast(
				res.decisionReason ?? "Статус цикла профосмотра пересчитан",
				res.extendedStatus === "extended_suspended_checkup_missed" ? "warning" : "info",
				4000,
			);
			await loadCycles();
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось оценить пропуск осмотра.",
				"error",
				4000,
			);
		} finally {
			setBusyCycleId(null);
		}
	};

	if (!isUuidString(selectedCertId)) {
		return (
			<DenteCard
				title="Двухконтурная гарантия и циклы профосмотров"
				subtitle="После сохранения гарантийного паспорта здесь появится подтверждённый график профилактических осмотров"
			>
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Сохраните паспорт в карту пациента, чтобы активировать двухконтурный контроль: законную базовую гарантию и расширенную гарантию клиники при прохождении осмотров.
				</p>
			</DenteCard>
		);
	}

	const isExtendedSuspended =
		data?.certificate.extendedStatus === "extended_suspended_checkup_missed";

	return (
		<DenteCard
			title="Двухконтурная гарантия и циклы профосмотров"
			subtitle="Базовый срок сохраняется в любом случае; расширенная гарантия клиники продлевается после профосмотра"
			headerActions={
				<div className="flex flex-wrap items-center gap-2">
					{historicalCertificates.length > 1 ? (
						<DenteSelect
							value={selectedCertId}
							onChange={setSelectedCertId}
							options={historicalCertificates.map((c) => ({
								value: c.id,
								label: `Паспорт № ${c.certificateNumber}`,
							}))}
						/>
					) : null}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={loading}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						onClick={() => void loadCycles()}
					>
						Обновить
					</DenteButton>
				</div>
			}
		>
			{error ? (
				<div className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
					<span>{error}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadCycles()}
					>
						Повторить
					</DenteButton>
				</div>
			) : data ? (
				<div className="space-y-3">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 text-xs space-y-1">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">
									Контур 1 · Базовая гарантия
								</span>
								<DenteBadge tone="success">Защита по закону</DenteBadge>
							</div>
							<div className="text-[var(--ink-muted)]">
								Срок базового контура: {data.certificate.baseWarrantyMonths ?? 12} мес.
							</div>
						</div>

						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 text-xs space-y-1">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">
									Контур 2 · Расширенная гарантия
								</span>
								{isExtendedSuspended ? (
									<DenteBadge tone="warning" icon={<ShieldAlert className="w-3 h-3" />}>
										Приостановлена
									</DenteBadge>
								) : (
									<DenteBadge tone="accent">Активна</DenteBadge>
								)}
							</div>
							<div className="text-[var(--ink-muted)]">
								Дополнительный срок: {data.certificate.extendedWarrantyMonths ?? 0} мес.
								{data.certificate.expiresAt
									? ` · до ${formatRuDate(data.certificate.expiresAt)}`
									: ""}
							</div>
						</div>
					</div>

					{data.cycles.length === 0 ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Плановые циклы осмотра для данного сертификата пока не сформированы.
						</p>
					) : (
						<ul className="m-0 p-0 list-none space-y-2">
							{data.cycles.map((cycle) => {
								const isDone = cycle.status === "completed_on_time";
								const isMissed = cycle.status === "missed_confirmed";
								return (
									<li
										key={cycle.id}
										className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2.5 text-xs"
									>
										<div className="space-y-0.5">
											<div className="flex flex-wrap items-center gap-2">
												<span className="font-semibold text-[var(--ink)]">
													Цикл #{cycle.cycleNumber} · до {formatRuDate(cycle.windowEndDate)}
												</span>
												<DenteBadge
													tone={isDone ? "success" : isMissed ? "warning" : "info"}
													dot
												>
													{formatWarrantyCycleStatusLabel(cycle.status)}
												</DenteBadge>
											</div>
											<div className="text-[var(--ink-muted)]">
												Окно осмотра: {formatRuDate(cycle.windowStartDate)} — {formatRuDate(cycle.windowEndDate)}
												{cycle.notice1SentAt
													? ` · Уведомлений: ${cycle.deliveredNoticesCount ?? 1}`
													: ""}
											</div>
										</div>

										{!isDone ? (
											<div className="flex flex-wrap items-center gap-1.5 shrink-0">
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={busyCycleId === cycle.id}
													leftIcon={<MailCheck className="w-3.5 h-3.5" />}
													onClick={() => void handleNotice(cycle.id, cycle.notice1SentAt)}
												>
													Напомнить
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={busyCycleId === cycle.id}
													leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
													onClick={() => void handleComplete(cycle.id)}
												>
													Пройден
												</DenteButton>
												{!isMissed ? (
													<DenteButton
														type="button"
														variant="ghost"
														size="sm"
														loading={busyCycleId === cycle.id}
														leftIcon={<CalendarCheck2 className="w-3.5 h-3.5" />}
														onClick={() => void handleEvaluateMiss(cycle.id)}
													>
														Оценить пропуск
													</DenteButton>
												) : null}
											</div>
										) : null}
									</li>
								);
							})}
						</ul>
					)}
				</div>
			) : (
				<p className="m-0 text-xs text-[var(--ink-muted)]">Загрузка графика осмотров…</p>
			)}
		</DenteCard>
	);
};
