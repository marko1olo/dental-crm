import * as React from "react";
import { ArrowLeft, ChevronRight, Layers, Plus } from "lucide-react";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteKanbanBoard, type DenteKanbanColumnDef } from "../../../components/ui/DenteKanbanBoard";
import { DenteMoney } from "../../../components/ui/DenteMoney";
import type {
	PipelineCard,
	PipelineResponse,
	PipelineStage,
	PipelineStageFilter,
	PipelineViewMode,
} from "./types";
import {
	PIPELINE_STAGES,
	resolvePipelineCardNetKopecks,
	STAGE_CONFIG,
} from "./types";
import { PipelineCardItem } from "./PipelineCardItem";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface PipelineBoardProps {
	data: PipelineResponse;
	selectedStage: PipelineStageFilter;
	onSelectStage: (stage: PipelineStageFilter) => void;
	viewMode: PipelineViewMode;
	activeMobileStage: PipelineStage;
	copiedToken: string | null;
	isGeneratingLink: string | null;
	onCopyOrGenerateLink: (card: PipelineCard) => void;
	onOpenPlan?: ((card: PipelineCard) => void) | undefined;
	onTransitionStage?: ((card: PipelineCard, targetStage: PipelineStage) => Promise<void>) | undefined;
	onCreateRecallTask?: ((card: PipelineCard) => Promise<void>) | undefined;
	onCreateNewPlan?: (() => void) | undefined;
}

export const PipelineBoard: React.FC<PipelineBoardProps> = ({
	data,
	selectedStage,
	onSelectStage,
	viewMode,
	activeMobileStage,
	copiedToken,
	isGeneratingLink,
	onCopyOrGenerateLink,
	onOpenPlan,
	onTransitionStage,
	onCreateRecallTask,
	onCreateNewPlan,
}) => {
	const mobileCfg = STAGE_CONFIG[activeMobileStage];
	const mobileCards = data.pipeline[activeMobileStage] || [];
	const mobileStageCount = mobileCards.length;
	const mobileStageTotalKopecks = mobileCards.reduce(
		(acc, c) => acc + resolvePipelineCardNetKopecks(c),
		0,
	);

	const kanbanColumns: DenteKanbanColumnDef<PipelineStage>[] = React.useMemo(
		() =>
			PIPELINE_STAGES.map((stageKey) => ({
				id: stageKey,
				title: STAGE_CONFIG[stageKey].title,
				shortTitle: STAGE_CONFIG[stageKey].shortTitle,
				hint: STAGE_CONFIG[stageKey].hint,
				accentColor: STAGE_CONFIG[stageKey].accentColor,
			})),
		[],
	);

	const isTotalEmpty = (data.summary?.counts?.total ?? 0) === 0;

	const handleDrop = async (e: React.DragEvent, targetStage: PipelineStage) => {
		e.preventDefault();
		try {
			const raw = e.dataTransfer.getData("text/plain");
			if (!raw) return;
			const payload = JSON.parse(raw);
			if (payload.planId && payload.currentStage !== targetStage) {
				const allCards = Object.values(data.pipeline).flat();
				const card = allCards.find((c) => c.id === payload.planId);
				if (card && onTransitionStage) {
					await onTransitionStage(card, targetStage);
				}
			}
		} catch (dragErr: unknown) {
			clientLogger.warn("[PipelineBoard] Failed to parse drag payload", dragErr);
		}
	};

	if (isTotalEmpty) {
		return (
			<div
				className="w-full p-5 sm:p-12 text-center bg-[var(--paper)] border border-dashed border-[var(--line)] rounded-2xl flex flex-col items-center justify-center gap-2.5 sm:gap-3 mt-2 sm:mt-4 mb-32 md:mb-4 shadow-xs"
				data-testid="pipeline-global-empty-state"
			>
				<div className="w-12 h-12 rounded-2xl bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center">
					<Layers className="w-6 h-6" />
				</div>
				<div className="space-y-1 max-w-md">
					<h3 className="text-sm sm:text-base font-bold text-[var(--ink)]">
						В воронке пока нет планов лечения
					</h3>
					<p className="text-xs text-[var(--ink-muted)]">
						Составьте первый комплексный план лечения для любого пациента клиники или откройте студию презентации сметы.
					</p>
				</div>
				<div className="flex items-center gap-2 pt-2">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							onCreateNewPlan?.();
						}}
						data-testid="pipeline-create-first-plan-btn"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						Создать первый план лечения
					</DenteButton>
				</div>
			</div>
		);
	}

	return (
		<>
			{/* MOBILE VIEW (Single Stage Grouped View according to Apple HIG) */}
			<div className="md:hidden flex-1 space-y-3 pb-32">
				<div className="bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm overflow-hidden">
					{/* Mobile Stage Header */}
					<div
						className="p-3.5 border-b border-[var(--line)] flex items-center justify-between"
						style={{ borderTop: `3px solid ${mobileCfg.accentColor}` }}
					>
						<div>
							<h3 className="text-xs font-bold text-[var(--ink)]">
								{mobileCfg.title}
							</h3>
							<p className="text-[11px] text-[var(--ink-muted)]">{mobileCfg.hint}</p>
						</div>
						<div className="text-right">
							<span
								className="px-2 py-0.5 rounded-full text-xs font-mono font-bold inline-block"
								style={{
									backgroundColor: mobileCfg.badgeBg,
									borderColor: mobileCfg.badgeBorder,
									color: mobileCfg.badgeText,
								}}
							>
								{mobileStageCount}
							</span>
							<span className="block mt-0.5">
								<DenteMoney kopecks={mobileStageTotalKopecks} size="xs" />
							</span>
						</div>
					</div>

					{/* Mobile Cards Container */}
					<div className="p-2.5 space-y-2.5">
						{mobileCards.length === 0 ? (
							<div className="p-8 text-center text-xs text-[var(--ink-muted)] border border-dashed border-[var(--line)] rounded-xl">
								Нет планов в этом статусе
							</div>
						) : (
							mobileCards.map((card) => (
								<PipelineCardItem
									key={card.id}
									card={card}
									stageKey={activeMobileStage}
									viewMode="horizontal"
									copiedToken={copiedToken}
									isGeneratingLink={isGeneratingLink}
									onCopyOrGenerateLink={onCopyOrGenerateLink}
									onOpenPlan={onOpenPlan}
									onTransitionStage={onTransitionStage}
									onCreateRecallTask={onCreateRecallTask}
								/>
							))
						)}
					</div>
				</div>
			</div>

			{/* DESKTOP VIEW */}
			<div className="hidden md:block flex-1 pb-6">
				{viewMode === "horizontal" ? (
					/* HORIZONTAL MODE (Swimlanes or Focused Stage) */
					selectedStage !== "all" ? (
						/* FOCUSED SINGLE STAGE VIEW */
						(() => {
							const cfg = STAGE_CONFIG[selectedStage];
							const cards = data.pipeline[selectedStage] || [];
							const stageCount = cards.length;
							const stageTotalKopecks = cards.reduce(
								(acc, c) => acc + resolvePipelineCardNetKopecks(c),
								0,
							);

							return (
								<div
									className="bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm overflow-hidden space-y-4"
									onDragOver={(e) => {
										e.preventDefault();
										e.dataTransfer.dropEffect = "move";
									}}
									onDrop={(e) => handleDrop(e, selectedStage)}
								>
									{/* Focused Header */}
									<div
										className="p-4 border-b border-[var(--line)] flex items-center justify-between gap-4"
										style={{ borderTop: `4px solid ${cfg.accentColor}` }}
									>
										<div className="flex items-center gap-3">
											<DenteButton
												variant="secondary"
												size="sm"
												onClick={() => onSelectStage("all")}
												title="Вернуться ко всем этапам"
												leftIcon={<ArrowLeft className="w-3.5 h-3.5 shrink-0" />}
											>
												Все этапы
											</DenteButton>
											<div>
												<div className="flex items-center gap-2">
													<h2 className="text-sm sm:text-base font-bold text-[var(--ink)]">
														{cfg.title}
													</h2>
													<span
														className="px-2 py-0.5 rounded-full text-xs font-mono font-bold"
														style={{
															backgroundColor: cfg.badgeBg,
															borderColor: cfg.badgeBorder,
															color: cfg.badgeText,
														}}
													>
														{stageCount} {stageCount === 1 ? "план" : "планов"}
													</span>
												</div>
												<p className="text-xs text-[var(--ink-muted)]">{cfg.hint}</p>
											</div>
										</div>

										<div className="text-right">
											<span className="text-xs text-[var(--ink-muted)] block">Сумма этапа</span>
											<DenteMoney kopecks={stageTotalKopecks} size="md" className="text-[var(--primary)]" />
										</div>
									</div>

									{/* Cards List */}
									<div className="p-4 space-y-3">
										{cards.length === 0 ? (
											<div className="p-12 text-center text-xs text-[var(--ink-muted)] border border-dashed border-[var(--line)] rounded-xl bg-[var(--paper-soft)]/50">
												В статусе «{cfg.title}» сейчас нет активных планов лечения (перетащите карточку сюда для смены этапа)
											</div>
										) : (
											cards.map((card) => (
												<PipelineCardItem
													key={card.id}
													card={card}
													stageKey={selectedStage}
													viewMode="horizontal"
													copiedToken={copiedToken}
													isGeneratingLink={isGeneratingLink}
													onCopyOrGenerateLink={onCopyOrGenerateLink}
													onOpenPlan={onOpenPlan}
													onTransitionStage={onTransitionStage}
													onCreateRecallTask={onCreateRecallTask}
												/>
											))
										)}
									</div>
								</div>
							);
						})()
					) : (
						/* ALL STAGES SWIMLANES VIEW */
						<div className="space-y-2.5">
							{PIPELINE_STAGES.map((stageKey) => {
								const cfg = STAGE_CONFIG[stageKey];
								const cards = data.pipeline[stageKey] || [];
								const stageCount = cards.length;
								const stageTotalKopecks = cards.reduce(
									(acc, c) => acc + resolvePipelineCardNetKopecks(c),
									0,
								);

								return (
									<div
										key={stageKey}
										className="bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm overflow-hidden"
										onDragOver={(e) => {
											e.preventDefault();
											e.dataTransfer.dropEffect = "move";
										}}
										onDrop={(e) => handleDrop(e, stageKey)}
									>
										{/* Swimlane Section Header */}
										<div
											className={`px-4 py-2.5 flex items-center justify-between gap-3 bg-[var(--paper-soft)]/40 ${
												cards.length > 0 ? "border-b border-[var(--line)]" : ""
											}`}
											style={{ borderLeft: `4px solid ${cfg.accentColor}` }}
										>
											<div className="flex items-center gap-2.5 min-w-0">
												<h3 className="text-xs sm:text-sm font-bold text-[var(--ink)]">
													{cfg.title}
												</h3>
												<span
													className="px-2 py-0.5 rounded-full text-xs font-mono font-bold shrink-0"
													style={{
														backgroundColor: cfg.badgeBg,
														borderColor: cfg.badgeBorder,
														color: cfg.badgeText,
													}}
												>
													{stageCount}
												</span>
												<span className="text-xs text-[var(--ink-muted)] hidden sm:inline">
													• {cfg.hint}
												</span>
												{cards.length === 0 && (
													<span className="text-xs text-[var(--ink-muted)] italic hidden md:inline ml-2">
														— перетащите карточку сюда для перевода в статус
													</span>
												)}
											</div>

											<div className="flex items-center gap-3 shrink-0">
												<DenteMoney kopecks={stageTotalKopecks} size="sm" />
												<DenteButton
													variant="secondary"
													size="sm"
													onClick={() => onSelectStage(stageKey)}
													title={`Раскрыть только этап «${cfg.title}»`}
													rightIcon={<ChevronRight className="w-3 h-3 shrink-0" />}
												>
													Раскрыть
												</DenteButton>
											</div>
										</div>

										{/* Swimlane Cards Container */}
										{cards.length > 0 && (
											<div className="p-3 space-y-2.5">
												{cards.map((card) => (
													<PipelineCardItem
														key={card.id}
														card={card}
														stageKey={stageKey}
														viewMode="horizontal"
														copiedToken={copiedToken}
														isGeneratingLink={isGeneratingLink}
														onCopyOrGenerateLink={onCopyOrGenerateLink}
														onOpenPlan={onOpenPlan}
														onTransitionStage={onTransitionStage}
														onCreateRecallTask={onCreateRecallTask}
													/>
												))}
											</div>
										)}
									</div>
								);
							})}
						</div>
					)
				) : (
					/* KANBAN COLUMNS VIEW via Unified <DenteKanbanBoard> */
					<DenteKanbanBoard<PipelineStage, PipelineCard>
						columns={kanbanColumns}
						itemsByStage={data.pipeline}
						getItemId={(card) => card.id}
						getItemAmountKopecks={resolvePipelineCardNetKopecks}
						desktopMinColumnWidthPx={248}
						testId="pipeline-kanban-board"
						onMoveItem={async (itemId, _fromStage, targetStage) => {
							const allCards = Object.values(data.pipeline).flat();
							const card = allCards.find((c) => c.id === itemId);
							if (card && onTransitionStage) {
								await onTransitionStage(card, targetStage);
							}
						}}
						onDragOverColumn={(e) => {
							e.preventDefault();
							e.dataTransfer.dropEffect = "move";
						}}
						onDropColumn={(e, stageKey) => {
							void handleDrop(e, stageKey);
						}}
						renderCard={(card, stageKey) => (
							<PipelineCardItem
								card={card}
								stageKey={stageKey}
								viewMode="kanban"
								copiedToken={copiedToken}
								isGeneratingLink={isGeneratingLink}
								onCopyOrGenerateLink={onCopyOrGenerateLink}
								onOpenPlan={onOpenPlan}
								onTransitionStage={onTransitionStage}
								onCreateRecallTask={onCreateRecallTask}
							/>
						)}
					/>
				)}
			</div>
		</>
	);
};
