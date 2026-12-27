import React, { useMemo, useState } from "react";
import {
	ArrowRightLeft,
	CheckCircle2,
	PauseCircle,
	PhoneMissed,
	Plus,
	Radio,
	Send,
	ShieldAlert,
	TimerReset,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../components/ui";
import { CallRescueModal, CreateHandoffModal, NpsResolveModal } from "./AutopilotFeedModals";
import {
	formatCallIntentRu,
	formatCallOutcomeRu,
	formatChannelRu,
	formatDateTimeRu,
	formatHandoffStatusRu,
	formatHandoffUrgencyRu,
	formatOfferStatusRu,
	formatPhoneRu,
	formatPlatformRu,
	formatRescueStatusRu,
	formatSequenceKindRu,
	formatSequenceStatusRu,
	formatShieldOutcomeRu,
	formatTimeSlotRangeRu,
	normalizeMessengerOverviewChannel,
	type AutopilotSequenceDto,
	type CallIntelligenceItemDto,
	type ClinicalHandoffDto,
	type MessengerOverviewChannelDto,
	type NpsFeedbackItemDto,
	type WaitlistSlotOfferDto,
} from "./revenueAutopilotContracts";

export type ActionFeedTab = "shield" | "calls" | "gaps" | "handoffs" | "channels";

export interface AutopilotActionFeedProps {
	readonly isSoloDoctor: boolean;
	readonly initialTab?: ActionFeedTab | undefined;
	readonly npsItems: readonly NpsFeedbackItemDto[];
	readonly calls: readonly CallIntelligenceItemDto[];
	readonly offers: readonly WaitlistSlotOfferDto[];
	readonly sequences: readonly AutopilotSequenceDto[];
	readonly handoffs?: readonly ClinicalHandoffDto[] | undefined;
	readonly channels: readonly MessengerOverviewChannelDto[];
	readonly outboxByStatus: readonly { readonly status?: string | null | undefined; readonly count: number }[];
	readonly busyItemId: string | null;
	readonly isCreatingHandoff?: boolean | undefined;
	readonly onResolveNps: (params: {
		readonly npsId: string;
		readonly resolutionNote: string;
		readonly acknowledgeOnly: boolean;
	}) => Promise<void>;
	readonly onSendCallRescue: (params: {
		readonly analysisId: string;
		readonly channel: "auto" | "whatsapp" | "telegram" | "sms";
		readonly messageText: string;
	}) => Promise<void>;
	readonly onDismissCall: (analysisId: string) => Promise<void>;
	readonly onLaunchGapOffer: (offerId: string) => Promise<void>;
	readonly onStopSequence: (sequenceId: string) => Promise<void>;
	readonly onCreateHandoff?: ((params: {
		readonly patientId: string;
		readonly fromDoctorId: string;
		readonly toDoctorId?: string | undefined;
		readonly targetSpecialty: string;
		readonly urgency: "urgent" | "routine" | "planned";
		readonly reason: string;
	}) => Promise<void>) | undefined;
}

export const AutopilotActionFeed: React.FC<AutopilotActionFeedProps> = ({
	isSoloDoctor,
	initialTab = "shield",
	npsItems,
	calls,
	offers,
	sequences,
	handoffs = [],
	channels,
	outboxByStatus,
	busyItemId,
	isCreatingHandoff = false,
	onResolveNps,
	onSendCallRescue,
	onDismissCall,
	onLaunchGapOffer,
	onStopSequence,
	onCreateHandoff,
}) => {
	const [activeTab, setActiveTab] = useState<ActionFeedTab>(initialTab);
	const [resolvingNps, setResolvingNps] = useState<NpsFeedbackItemDto | null>(null);
	const [rescuingCall, setRescuingCall] = useState<CallIntelligenceItemDto | null>(null);
	const [isCreateHandoffOpen, setIsCreateHandoffOpen] = useState(false);

	const openHandoffsCount = useMemo(
		() => handoffs.filter((h) => h.status === "pending" || h.status === "lost").length,
		[handoffs],
	);

	const pendingShieldCount = useMemo(
		() =>
			npsItems.filter(
				(n) => (n.rating <= 3 || n.shieldOutcome === "escalated_private") && !n.resolvedAt,
			).length,
		[npsItems],
	);

	const openCallsCount = useMemo(
		() => calls.filter((c) => c.rescueStatus !== "booked" && c.rescueStatus !== "dismissed").length,
		[calls],
	);

	const openGapsCount = useMemo(
		() =>
			offers.filter(
				(o) =>
					o.status === "open" ||
					o.status === "awaiting_approval" ||
					o.status === "pending_match",
			).length,
		[offers],
	);

	const activeSequences = useMemo(
		() => sequences.filter((s) => s.status === "active" || s.status === "snoozed" || s.status === "waiting_human"),
		[sequences],
	);

	const npsColumns = useMemo<readonly DenteVirtualColumn<NpsFeedbackItemDto>[]>(
		() => [
			{
				key: "rating",
				header: "Оценка и канал",
				render: (row) => (
					<div className="space-y-0.5">
						<DenteBadge tone={row.rating <= 3 ? "danger" : "success"}>
							{row.rating}★ · {formatChannelRu(row.channel)}
						</DenteBadge>
						<div className="text-xs text-[var(--ink-muted)]">
							{formatDateTimeRu(row.createdAt)}
						</div>
					</div>
				),
			},
			{
				key: "comment",
				header: "Комментарий и маршрут",
				render: (row) => (
					<div className="min-w-0 max-w-[360px] space-y-0.5">
						<div className="text-sm text-[var(--ink)] break-words">
							{row.comment || formatShieldOutcomeRu(row.shieldOutcome)}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{row.routedPlatform
								? formatPlatformRu(row.routedPlatform)
								: isSoloDoctor
									? "Передано лично врачу"
									: "Приватный разбор в клинике"}
						</div>
					</div>
				),
			},
			{
				key: "sla",
				header: "Контроль ответа",
				render: (row) => {
					if (row.resolvedAt) {
						return (
							<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />}>
								Решено
							</DenteBadge>
						);
					}
					if (row.rating <= 3 && row.escalationSlaDueAt) {
						return (
							<DenteBadge tone="warning">
								До {formatDateTimeRu(row.escalationSlaDueAt)}
							</DenteBadge>
						);
					}
					return <span className="text-xs text-[var(--ink-muted)]">—</span>;
				},
			},
			{
				key: "action",
				header: "Действие",
				align: "right",
				render: (row) =>
					!row.resolvedAt && row.rating <= 3 ? (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							onClick={() => setResolvingNps(row)}
							data-testid={`nps-resolve-btn-${row.id}`}
						>
							Решить
						</DenteButton>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">Обработано</span>
					),
			},
		],
		[isSoloDoctor],
	);

	const callColumns = useMemo<readonly DenteVirtualColumn<CallIntelligenceItemDto>[]>(() => {
		const cols: DenteVirtualColumn<CallIntelligenceItemDto>[] = [
			{
				key: "phone",
				header: "Пациент и звонок",
				render: (row) => (
					<div className="space-y-0.5">
						<div className="text-sm font-medium text-[var(--ink)] font-mono tabular-nums">
							{formatPhoneRu(row.phoneE164)}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{formatDateTimeRu(row.createdAt)} · {row.durationSeconds} сек
						</div>
					</div>
				),
			},
			{
				key: "outcome",
				header: "Итог и запрос",
				render: (row) => (
					<div className="space-y-0.5 max-w-[320px]">
						<div className="flex items-center gap-1.5 flex-wrap">
							<DenteBadge
								tone={
									row.outcome === "booked"
										? "success"
										: row.outcome === "missed_no_callback" || row.outcome === "lost_price"
											? "warning"
											: "neutral"
								}
							>
								{formatCallOutcomeRu(row.outcome)}
							</DenteBadge>
							<span className="text-xs text-[var(--ink-muted)]">
								{formatCallIntentRu(row.callIntent)}
							</span>
						</div>
						{row.lossReasonSummary ? (
							<div className="text-xs text-[var(--ink-muted)] truncate" title={row.lossReasonSummary}>
								{row.lossReasonSummary}
							</div>
						) : null}
					</div>
				),
			},
			{
				key: "lost",
				header: "Оценка потенциала",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.estimatedLostKopecks}
						size="sm"
						emphasize={row.estimatedLostKopecks > 0 ? "default" : "muted"}
					/>
				),
			},
		];

		if (!isSoloDoctor) {
			cols.push({
				key: "coaching",
				header: "Качество ответа",
				align: "center",
				render: (row) =>
					row.coachingScoreTotal !== null && row.coachingScoreTotal !== undefined ? (
						<DenteBadge tone={row.coachingScoreTotal >= 75 ? "success" : "warning"}>
							{row.coachingScoreTotal}%
						</DenteBadge>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">—</span>
					),
			});
		}

		cols.push({
			key: "action",
			header: "Действие",
			align: "right",
			render: (row) =>
				row.rescueStatus === "booked" || row.rescueStatus === "dismissed" ? (
					<DenteBadge tone={row.rescueStatus === "booked" ? "success" : "neutral"}>
						{formatRescueStatusRu(row.rescueStatus)}
					</DenteBadge>
				) : (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={() => setRescuingCall(row)}
						data-testid={`call-rescue-btn-${row.id}`}
						leftIcon={<Send className="w-3.5 h-3.5" aria-hidden="true" />}
					>
						Отправить слоты
					</DenteButton>
				),
		});

		return cols;
	}, [isSoloDoctor]);

	const gapColumns = useMemo<readonly DenteVirtualColumn<WaitlistSlotOfferDto>[]>(
		() => [
			{
				key: "slot",
				header: "Освободившееся окно",
				render: (row) => (
					<div className="space-y-0.5">
						<div className="text-sm font-semibold text-[var(--ink)]">
							{formatTimeSlotRangeRu(row.slotStartsAt, row.slotEndsAt)}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Волна {row.currentWave} из {row.maxWaves}
						</div>
					</div>
				),
			},
			{
				key: "status",
				header: "Состояние",
				render: (row) => (
					<DenteBadge
						tone={
							row.status === "claimed"
								? "success"
								: row.status === "awaiting_approval" || row.status === "open"
									? "warning"
									: "neutral"
						}
					>
						{formatOfferStatusRu(row.status)}
					</DenteBadge>
				),
			},
			{
				key: "expires",
				header: "Актуально до",
				render: (row) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{formatDateTimeRu(row.expiresAt)}
					</span>
				),
			},
			{
				key: "action",
				header: "Действие",
				align: "right",
				render: (row) =>
					row.status === "awaiting_approval" || row.status === "pending_match" || row.status === "open" ? (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							loading={busyItemId === row.id}
							onClick={() => void onLaunchGapOffer(row.id)}
							data-testid={`launch-gap-wave-btn-${row.id}`}
						>
							Запустить волну
						</DenteButton>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">Завершено</span>
					),
			},
		],
		[busyItemId, onLaunchGapOffer],
	);

	const sequenceColumns = useMemo<readonly DenteVirtualColumn<AutopilotSequenceDto>[]>(
		() => [
			{
				key: "patient",
				header: "Пациент и сценарий",
				render: (row) => (
					<div className="space-y-0.5">
						<div className="text-sm font-medium text-[var(--ink)]">
							{row.patientName || "Пациент клиники"}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{formatSequenceKindRu(row.sequenceKind)} · Шаг {row.currentStep + 1}
						</div>
					</div>
				),
			},
			{
				key: "status",
				header: "Статус",
				render: (row) => (
					<DenteBadge tone={row.status === "active" ? "info" : "warning"}>
						{formatSequenceStatusRu(row.status)}
					</DenteBadge>
				),
			},
			{
				key: "next",
				header: "Следующее касание",
				render: (row) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{formatDateTimeRu(row.nextStepAt)}
					</span>
				),
			},
			{
				key: "action",
				header: "Управление",
				align: "right",
				render: (row) => (
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						loading={busyItemId === row.id}
						onClick={() => void onStopSequence(row.id)}
						data-testid={`stop-sequence-btn-${row.id}`}
						leftIcon={<PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />}
					>
						Остановить
					</DenteButton>
				),
			},
		],
		[busyItemId, onStopSequence],
	);

	const handoffColumns = useMemo<readonly DenteVirtualColumn<ClinicalHandoffDto>[]>(
		() => [
			{
				key: "specialty",
				header: "Специализация и срочность",
				render: (row) => (
					<div className="space-y-0.5">
						<div className="flex items-center gap-1.5 flex-wrap">
							<span className="text-sm font-semibold text-[var(--ink)]">
								{row.targetSpecialty}
							</span>
							<DenteBadge tone={row.urgency === "urgent" ? "danger" : "neutral"}>
								{formatHandoffUrgencyRu(row.urgency)}
							</DenteBadge>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Создано: {formatDateTimeRu(row.createdAt)}
						</div>
					</div>
				),
			},
			{
				key: "reason",
				header: "Причина передачи",
				render: (row) => (
					<div className="min-w-0 max-w-[380px] text-sm text-[var(--ink)] break-words">
						{row.reason}
					</div>
				),
			},
			{
				key: "sla",
				header: "Срок записи",
				render: (row) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{row.slaDueAt ? `До ${formatDateTimeRu(row.slaDueAt)}` : "—"}
					</span>
				),
			},
			{
				key: "status",
				header: "Статус",
				align: "right",
				render: (row) => (
					<DenteBadge
						tone={
							row.status === "completed" || row.status === "scheduled"
								? "success"
								: row.status === "lost"
									? "danger"
									: "warning"
						}
					>
						{formatHandoffStatusRu(row.status)}
					</DenteBadge>
				),
			},
		],
		[],
	);

	return (
		<section
			aria-label="Оперативная лента действий автопилота"
			className="space-y-3"
			data-testid="autopilot-action-feed"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<DenteSegmented<ActionFeedTab>
					size="sm"
					mobileLayout="grid2"
					ariaLabel="Лента действий автопилота"
					value={activeTab}
					onChange={setActiveTab}
					options={[
						{
							value: "shield",
							label: "Требуют реакции",
							shortLabel: "Оценки 1–3★",
							count: pendingShieldCount,
							icon: <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />,
							testId: "autopilot-feed-tab-shield",
						},
						{
							value: "calls",
							label: "Упущенные звонки",
							shortLabel: "Звонки",
							count: openCallsCount,
							icon: <PhoneMissed className="w-3.5 h-3.5" aria-hidden="true" />,
							testId: "autopilot-feed-tab-calls",
						},
						{
							value: "gaps",
							label: "Горящие окна",
							shortLabel: "Окна отмен",
							count: openGapsCount,
							icon: <TimerReset className="w-3.5 h-3.5" aria-hidden="true" />,
							testId: "autopilot-feed-tab-gaps",
						},
						...(!isSoloDoctor
							? [
									{
										value: "handoffs" as const,
										label: "Передачи",
										shortLabel: "Передачи",
										count: openHandoffsCount,
										icon: <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />,
										testId: "autopilot-feed-tab-handoffs",
									},
								]
							: []),
						{
							value: "channels",
							label: "Каналы и очередь",
							shortLabel: "Каналы",
							count: activeSequences.length,
							icon: <Radio className="w-3.5 h-3.5" aria-hidden="true" />,
							testId: "autopilot-feed-tab-channels",
						},
					]}
				/>

				{!isSoloDoctor && activeTab === "handoffs" && onCreateHandoff ? (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
						onClick={() => setIsCreateHandoffOpen(true)}
						data-testid="autopilot-create-handoff-btn"
					>
						Передать пациента
					</DenteButton>
				) : null}
			</div>

			{activeTab === "shield" && (
				<DenteVirtualTable<NpsFeedbackItemDto>
					rows={npsItems}
					columns={npsColumns}
					getRowKey={(row) => row.id}
					rowHeightPx={64}
					containerHeightPx={380}
					ariaLabel="Оценки качества приёма и перехват негатива"
					emptyState={
						<DenteEmptyState
							compact
							icon={<ShieldAlert className="w-8 h-8" />}
							title="Негативных оценок в очереди нет"
							description="Все отзывы пациентов обработаны. Новые оценки 1–3★ появятся здесь для быстрого звонка."
						/>
					}
					renderMobileCard={(row) => (
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<DenteBadge tone={row.rating <= 3 ? "danger" : "success"}>
									{row.rating}★ · {formatChannelRu(row.channel)}
								</DenteBadge>
								<span className="text-xs text-[var(--ink-muted)]">
									{formatDateTimeRu(row.createdAt)}
								</span>
							</div>
							<p className="m-0 text-sm text-[var(--ink)] break-words">
								{row.comment || formatShieldOutcomeRu(row.shieldOutcome)}
							</p>
							{!row.resolvedAt && row.rating <= 3 ? (
								<div className="pt-1 flex justify-end">
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										onClick={() => setResolvingNps(row)}
									>
										Решить
									</DenteButton>
								</div>
							) : null}
						</div>
					)}
				/>
			)}

			{activeTab === "calls" && (
				<DenteVirtualTable<CallIntelligenceItemDto>
					rows={calls}
					columns={callColumns}
					getRowKey={(row) => row.id}
					rowHeightPx={68}
					containerHeightPx={380}
					ariaLabel="Упущенные и разобранные звонки клиники"
					emptyState={
						<DenteEmptyState
							compact
							icon={<PhoneMissed className="w-8 h-8" />}
							title="Упущенных звонков для возврата нет"
							description="Пропущенные вызовы и звонки без записи появятся здесь с готовым текстом ответа."
						/>
					}
					renderMobileCard={(row) => (
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold font-mono tabular-nums text-[var(--ink)]">
									{formatPhoneRu(row.phoneE164)}
								</span>
								<DenteMoney kopecks={row.estimatedLostKopecks} size="sm" />
							</div>
							<div className="flex items-center gap-2 flex-wrap">
								<DenteBadge tone="warning">{formatCallOutcomeRu(row.outcome)}</DenteBadge>
								<span className="text-xs text-[var(--ink-muted)]">
									{formatCallIntentRu(row.callIntent)}
								</span>
							</div>
							{row.lossReasonSummary ? (
								<p className="m-0 text-xs text-[var(--ink-muted)]">
									{row.lossReasonSummary}
								</p>
							) : null}
							{row.rescueStatus !== "booked" && row.rescueStatus !== "dismissed" ? (
								<div className="pt-1 flex justify-end">
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										onClick={() => setRescuingCall(row)}
										leftIcon={<Send className="w-3.5 h-3.5" aria-hidden="true" />}
									>
										Отправить слоты
									</DenteButton>
								</div>
							) : null}
						</div>
					)}
				/>
			)}

			{activeTab === "gaps" && (
				<DenteVirtualTable<WaitlistSlotOfferDto>
					rows={offers}
					columns={gapColumns}
					getRowKey={(row) => row.id}
					rowHeightPx={64}
					containerHeightPx={380}
					ariaLabel="Освободившиеся окна расписания и волны приглашений"
					emptyState={
						<DenteEmptyState
							compact
							icon={<TimerReset className="w-8 h-8" />}
							title="Свободных окон после отмен сейчас нет"
							description="При отмене приёма система подберёт пациентов из листа ожидания и покажет ход приглашений."
						/>
					}
					renderMobileCard={(row) => (
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold text-[var(--ink)]">
									{formatTimeSlotRangeRu(row.slotStartsAt, row.slotEndsAt)}
								</span>
								<DenteBadge
									tone={row.status === "claimed" ? "success" : "warning"}
								>
									{formatOfferStatusRu(row.status)}
								</DenteBadge>
							</div>
							<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
								<span>Волна {row.currentWave} из {row.maxWaves}</span>
								<span>До {formatDateTimeRu(row.expiresAt)}</span>
							</div>
							{row.status === "awaiting_approval" || row.status === "pending_match" || row.status === "open" ? (
								<div className="pt-1 flex justify-end">
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										loading={busyItemId === row.id}
										onClick={() => void onLaunchGapOffer(row.id)}
									>
										Запустить волну
									</DenteButton>
								</div>
							) : null}
						</div>
					)}
				/>
			)}

			{!isSoloDoctor && activeTab === "handoffs" && (
				<DenteVirtualTable<ClinicalHandoffDto>
					rows={handoffs}
					columns={handoffColumns}
					getRowKey={(row) => row.id}
					rowHeightPx={64}
					containerHeightPx={380}
					ariaLabel="Межврачебные передачи пациентов"
					emptyState={
						<DenteEmptyState
							compact
							icon={<ArrowRightLeft className="w-8 h-8" />}
							title="Передач пациентов пока нет"
							description="Создайте передачу, чтобы записать пациента от терапевта к хирургу, ортопеду или ортодонту."
							actionLabel={onCreateHandoff ? "Передать пациента" : undefined}
							actionIcon={
								onCreateHandoff ? (
									<Plus className="w-3.5 h-3.5" aria-hidden="true" />
								) : undefined
							}
							onAction={
								onCreateHandoff ? () => setIsCreateHandoffOpen(true) : undefined
							}
						/>
					}
					renderMobileCard={(row) => (
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold text-[var(--ink)]">
									{row.targetSpecialty}
								</span>
								<DenteBadge
									tone={
										row.status === "completed" || row.status === "scheduled"
											? "success"
											: row.status === "lost"
												? "danger"
												: "warning"
									}
								>
									{formatHandoffStatusRu(row.status)}
								</DenteBadge>
							</div>
							<p className="m-0 text-sm text-[var(--ink)] break-words">{row.reason}</p>
							<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
								<span>{formatHandoffUrgencyRu(row.urgency)}</span>
								<span>{row.slaDueAt ? `До ${formatDateTimeRu(row.slaDueAt)}` : formatDateTimeRu(row.createdAt)}</span>
							</div>
						</div>
					)}
				/>
			)}

			{activeTab === "channels" && (
				<div className="space-y-4" data-testid="autopilot-channels-health-panel">
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
						{channels.map((ch) => {
							const normalized = normalizeMessengerOverviewChannel(ch);
							return (
								<div
									key={ch.id}
									data-testid={`autopilot-channel-card-${ch.id}`}
									data-channel-status={normalized.state}
									className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2"
								>
									<div className="min-w-0">
										<div className="text-sm font-semibold text-[var(--ink)] truncate">
											{normalized.title}
										</div>
										<div className="text-xs text-[var(--ink-muted)] truncate">
											{normalized.subtitle}
										</div>
									</div>
									<DenteBadge tone={normalized.badgeTone}>
										{normalized.badgeLabel}
									</DenteBadge>
								</div>
							);
						})}
					</div>

					{outboxByStatus.length > 0 && (
						<div className="flex flex-wrap items-center gap-2">
							{outboxByStatus.map((item) => (
								<DenteBadge key={item.status ?? "unknown"} tone="info">
									Очередь ({item.status ?? "в работе"}): {item.count}
								</DenteBadge>
							))}
						</div>
					)}

					<DenteVirtualTable<AutopilotSequenceDto>
						rows={activeSequences}
						columns={sequenceColumns}
						getRowKey={(row) => row.id}
						rowHeightPx={60}
						containerHeightPx={320}
						ariaLabel="Активные автоцепочки сообщений пациентам"
						emptyState={
							<DenteEmptyState
								compact
								icon={<Radio className="w-8 h-8" />}
								title="Активных автоцепочек сейчас нет"
								description="Когда появятся незавершённые сметы или плановые осмотры, цепочки отобразятся в этом списке."
							/>
						}
						renderMobileCard={(row) => (
							<div className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<span className="text-sm font-semibold text-[var(--ink)]">
										{row.patientName || "Пациент клиники"}
									</span>
									<DenteBadge tone="info">
										{formatSequenceStatusRu(row.status)}
									</DenteBadge>
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{formatSequenceKindRu(row.sequenceKind)} · Шаг {row.currentStep + 1}
								</div>
								<div className="flex items-center justify-between gap-2 pt-1">
									<span className="text-xs text-[var(--ink-muted)]">
										Следующее: {formatDateTimeRu(row.nextStepAt)}
									</span>
									<DenteButton
										variant="ghost"
										size="sm"
										type="button"
										loading={busyItemId === row.id}
										onClick={() => void onStopSequence(row.id)}
									>
										Остановить
									</DenteButton>
								</div>
							</div>
						)}
					/>
				</div>
			)}

			<NpsResolveModal
				key={resolvingNps?.id ?? "nps-closed"}
				item={resolvingNps}
				isSubmitting={Boolean(resolvingNps && busyItemId === resolvingNps.id)}
				onClose={() => setResolvingNps(null)}
				onSubmit={(payload) => {
					void onResolveNps(payload).then(() => setResolvingNps(null));
				}}
			/>

			<CallRescueModal
				key={rescuingCall?.id ?? "call-closed"}
				item={rescuingCall}
				isSubmitting={Boolean(rescuingCall && busyItemId === rescuingCall.id)}
				onClose={() => setRescuingCall(null)}
				onSend={(payload) => {
					void onSendCallRescue(payload).then(() => setRescuingCall(null));
				}}
				onDismiss={(analysisId) => {
					void onDismissCall(analysisId).then(() => setRescuingCall(null));
				}}
			/>

			{!isSoloDoctor && onCreateHandoff ? (
				<CreateHandoffModal
					key={isCreateHandoffOpen ? "handoff-open" : "handoff-closed"}
					open={isCreateHandoffOpen}
					isSubmitting={isCreatingHandoff}
					onClose={() => setIsCreateHandoffOpen(false)}
					onSubmit={onCreateHandoff}
				/>
			) : null}
		</section>
	);
};
