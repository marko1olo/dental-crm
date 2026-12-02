import React from "react";
import { Printer, Award, FileCheck2 } from "lucide-react";
import { DenteBadge, DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import type { ConsentTemplateKey } from "../../consents/consentTemplates";
import type { ConsentRecordState } from "./visitConsentTypes";

export interface ConsentArchiveItem {
	key: ConsentTemplateKey;
	code: string;
	title: string;
	category: string;
	statutoryBasis: string;
	record: ConsentRecordState;
}

export interface ConsentArchiveSectionProps {
	readonly archiveList: readonly ConsentArchiveItem[];
	readonly onPrintSingleFilled: (key: ConsentTemplateKey) => void;
	readonly onOpenWarrantyModal?: (() => void) | undefined;
}

export function ConsentArchiveSection({
	archiveList,
	onPrintSingleFilled,
	onOpenWarrantyModal,
}: ConsentArchiveSectionProps) {
	const columns: readonly DenteVirtualColumn<ConsentArchiveItem>[] = [
		{
			key: "title",
			header: "Код и наименование",
			widthClass: "min-w-[200px]",
			render: (doc) => (
				<div className="flex items-center gap-2">
					<DenteBadge tone="neutral">{doc.code}</DenteBadge>
					<span className="font-semibold text-[var(--ink)]">{doc.title}</span>
				</div>
			),
		},
		{
			key: "basis",
			header: "Нормативное основание",
			render: (doc) => <span className="text-xs text-[var(--muted)]">{doc.statutoryBasis}</span>,
		},
		{
			key: "signedAt",
			header: "Дата и время",
			render: (doc) => <span className="font-mono text-xs">{doc.record.signedAt || "—"}</span>,
		},
		{
			key: "method",
			header: "Способ",
			render: (doc) => (
				<DenteBadge tone="success">
					{doc.record.method === "paper" ? "На бумаге" : "Планшет Touch"}
				</DenteBadge>
			),
		},
		{
			key: "hash",
			header: "Хеш целостности SHA-256",
			render: (doc) => (
				<span className="font-mono text-xs text-[var(--primary-text,var(--accent-text))]">
					{doc.record.integrityHash ? `${doc.record.integrityHash.slice(0, 16)}...` : "—"}
				</span>
			),
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			render: (doc) => (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onPrintSingleFilled(doc.key)}
					leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					title="Повторная печать согласия из архива"
				>
					<span>Печать</span>
				</DenteButton>
			),
		},
	];

	return (
		<div className="flex flex-col gap-3.5">
			<DenteVirtualTable
				rows={archiveList}
				columns={columns}
				getRowKey={(doc) => doc.key}
				rowHeightPx={54}
				containerHeightPx={360}
				ariaLabel="Архив подписанных согласий"
				emptyState={
					<DenteEmptyState
						icon={<FileCheck2 className="w-10 h-10 stroke-1" />}
						title="У пациента пока нет архивных подписанных согласий"
						description="После подписания согласия здесь появится запись с хешем целостности."
					/>
				}
				renderMobileCard={(doc) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 text-xs">
						<div className="flex items-start justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">{doc.title}</span>
							<DenteBadge tone="success">
								{doc.record.method === "paper" ? "На бумаге" : "Планшет Touch"}
							</DenteBadge>
						</div>
						<div className="text-[var(--muted)]">{doc.record.signedAt || "—"}</div>
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onPrintSingleFilled(doc.key)}
								leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Печать</span>
							</DenteButton>
						</div>
					</div>
				)}
			/>

			{/* Блок гарантийного паспорта */}
			<div className="bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl px-4 py-3.5 flex items-center justify-between gap-4 flex-wrap">
				<div className="flex items-center gap-3 max-w-[600px]">
					<Award className="w-7 h-7 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<div>
						<div className="text-sm font-semibold text-[var(--ink)]">
							Гарантийный паспорт и сроки службы стоматологических услуг
						</div>
						<div className="text-xs text-[var(--muted)] mt-0.5">
							В соответствии со ст. 5, 10, 29 Закона РФ «О защите прав потребителей» и протоколами СтАР. Световые пломбы: гарантия 12–24 мес., металлокерамика и диоксид циркония: 12–36 мес.
						</div>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					onClick={onOpenWarrantyModal}
					leftIcon={<Award className="w-4 h-4 shrink-0" aria-hidden="true" />}
					title="Оформить официальный гарантийный паспорт на оказанные услуги"
				>
					<span>Оформить гарантийный паспорт</span>
				</DenteButton>
			</div>
		</div>
	);
}
