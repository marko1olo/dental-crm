import { EmptyState } from "../../EmptyState";
import { DenteButton } from "../../ui";
import { CommunicationEventRow } from "../CommunicationEventRow";
import type { CommunicationEvent, CommunicationsJournalAsideProps } from "./types";

export function CommunicationsJournalAside({
	journal,
	journalSlice,
	onShowMoreJournal,
	communicationChannelLabels,
	communicationStatusLabels,
	formatDateTime,
}: CommunicationsJournalAsideProps) {
	return (
		<aside className="communication-side">
			<section
				aria-label="Журнал связи"
				className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4"
			>
				<div className="panel-heading">
					<h3>Журнал связи</h3>
					{(journal.total > 0 || journal.phase === "failed") && (
						<span className={journal.totalPillClass}>{journal.totalLabel}</span>
					)}
				</div>
				{journal.undeliveredLabel && (
					<p className="text-xs font-semibold text-[var(--bad-fg,#b42318)] mb-2" role="alert">
						{journal.undeliveredLabel} — пациенты этого не получили. Причина отказа по каждому сообщению видна в «Отправке сообщений», раздел «Журнал отправки».
					</p>
				)}
				{journal.pendingLabel && (
					<p className="text-xs text-[var(--muted)] mb-2">{journal.pendingLabel}.</p>
				)}
				{journal.phase === "failed" ? (
					<div role="alert" className="p-3 rounded-lg border text-xs leading-relaxed bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/50 dark:text-amber-100 dark:border-amber-900">
						<div className="font-semibold">{journal.title}.</div>
						<div className="mt-0.5">{journal.hint}</div>
					</div>
				) : journal.phase === "empty" ? (
					<EmptyState
						title={journal.title}
						description={journal.hint}
						className="my-2 py-6"
						style={{ border: "none", boxShadow: "none", background: "transparent" }}
					/>
				) : (
					<div className="template-list">
						{journalSlice.visibleItems?.map((event: CommunicationEvent) => (
							<CommunicationEventRow
								key={event.id} event={event} formatDateTime={formatDateTime}
								communicationChannelLabels={communicationChannelLabels}
								communicationStatusLabels={communicationStatusLabels}
							/>
						))}
						{journalSlice.hasMore && (
							<div className="flex justify-center p-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									data-testid="btn-communications-journal-show-more"
									onClick={onShowMoreJournal}
								>
									Показать ещё 40 записей
								</DenteButton>
							</div>
						)}
					</div>
				)}
			</section>
		</aside>
	);
}
