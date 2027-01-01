import React from "react";
import { ArrowRight, ShieldCheck } from "../components/Icons";
import {
	LEGAL_DOCUMENTS,
	LEGAL_OPERATOR_CONFIG,
	type LegalDocumentDef,
	formatRequisiteValue,
} from "../data/legalDocuments";

export const LegalDocumentPage: React.FC<{ readonly doc: LegalDocumentDef }> = ({ doc }) => (
	<div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">
				<ShieldCheck className="w-3.5 h-3.5" />
				<span>{doc.badge}</span>
			</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">{doc.title}</h1>
			<p className="text-xs text-[var(--ink-muted)]">Версия документа: {doc.version}</p>
		</div>

		<nav aria-label="Правовые документы" className="flex flex-wrap gap-2">
			{LEGAL_DOCUMENTS.map((item) => {
				const isCurrent = item.slug === doc.slug;
				return (
					<a
						key={item.slug}
						href={item.routePath}
						aria-current={isCurrent ? "page" : undefined}
						className={
							isCurrent
								? "dente-btn-primary dente-btn-md text-xs"
								: "dente-btn-secondary dente-btn-md text-xs"
						}
					>
						{item.navLabel}
					</a>
				);
			})}
		</nav>

		<section className="dente-card-soft p-5 space-y-2.5">
			<h2 className="text-sm font-bold text-[var(--ink)]">Коротко о главном</h2>
			<ul className="space-y-1.5 text-sm text-[var(--ink-2)] list-disc pl-5">
				{doc.shortSummary.map((line) => (
					<li key={line}>{line}</li>
				))}
			</ul>
		</section>

		<div className="dente-card p-6 sm:p-8 flex flex-col gap-6">
			{doc.sections.map((section) => (
				<section key={section.heading} className="space-y-2.5">
					<h2 className="text-lg font-bold text-[var(--ink)]">{section.heading}</h2>
					{section.paragraphs.map((text) => (
						<p key={text} className="text-sm text-[var(--ink-2)] leading-relaxed">
							{text}
						</p>
					))}
					{section.bullets && (
						<ul className="space-y-1.5 text-sm text-[var(--ink-2)] list-disc pl-5">
							{section.bullets.map((bullet) => (
								<li key={bullet}>{bullet}</li>
							))}
						</ul>
					)}
				</section>
			))}

			{doc.showOperatorTable && (
				<section className="pt-5 border-t border-[var(--line)] space-y-3">
					<h2 className="text-lg font-bold text-[var(--ink)]">Реквизиты оператора и лицензиара</h2>
					<p className="text-xs text-[var(--ink-muted)]">
						Выдуманные реквизиты на сайте не публикуются. Реальные данные юрлица или ИП, адрес и номер записи в реестре операторов персональных данных будут внесены в конфигурацию перед стартом приёма заявок и платежей.
					</p>
					<dl className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-sm">
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">Наименование</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{formatRequisiteValue(LEGAL_OPERATOR_CONFIG.fullName)}
							</dd>
						</div>
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">ИНН / ОГРН</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{LEGAL_OPERATOR_CONFIG.inn && LEGAL_OPERATOR_CONFIG.ogrn
									? `${LEGAL_OPERATOR_CONFIG.inn} / ${LEGAL_OPERATOR_CONFIG.ogrn}`
									: formatRequisiteValue(null)}
							</dd>
						</div>
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">Адрес</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{formatRequisiteValue(LEGAL_OPERATOR_CONFIG.legalAddress)}
							</dd>
						</div>
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">Почта по вопросам персональных данных</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{formatRequisiteValue(LEGAL_OPERATOR_CONFIG.privacyEmail)}
							</dd>
						</div>
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">Номер в реестре РКН</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{formatRequisiteValue(LEGAL_OPERATOR_CONFIG.rknRegistryNumber)}
							</dd>
						</div>
						<div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1">
							<dt className="font-medium text-[var(--ink-2)]">Дата публикации редакции</dt>
							<dd className="sm:col-span-2 text-[var(--ink)]">
								{formatRequisiteValue(LEGAL_OPERATOR_CONFIG.publishedDate)}
							</dd>
						</div>
					</dl>
				</section>
			)}
		</div>

		<div className="flex flex-wrap gap-3">
			<a href="/tariffs#checkout" className="dente-btn-primary">
				<span>Перейти к тарифам</span>
				<ArrowRight className="w-4 h-4" />
			</a>
			<a href="/trust" className="dente-btn-secondary">
				<span>Безопасность и локальная работа</span>
			</a>
		</div>
	</div>
);
