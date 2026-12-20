import React, { useMemo, useState } from "react";
import { Eye, EyeOff, FileText, FolderOpen, Printer } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
} from "../../../components/ui";
import { printHtmlViaIframe } from "../../../components/documents/printHtmlViaIframe";
import { showToast } from "../../../components/GlobalToast";
import type {
	OnboardingV2CompleteResponse,
	WizardProfileDraft,
} from "./onboardingV2Types";
import {
	STARTER_DOCUMENT_DESCRIPTORS,
	STARTER_DOCUMENT_SELECT_OPTIONS,
	type StarterDocumentTemplateId,
	buildStarterDocumentsPackageHtml,
	summarizeClinicRequisitesReadiness,
} from "./starterDocumentsPackageBuilder";

export interface StarterDocumentsPackageCardProps {
	readonly result: OnboardingV2CompleteResponse;
	readonly clinicProfile?: Partial<WizardProfileDraft> | null | undefined;
	readonly doctorFullName?: string | null | undefined;
	readonly onOpenDocumentsSection?: (() => void) | undefined;
}

export const StarterDocumentsPackageCard: React.FC<StarterDocumentsPackageCardProps> = ({
	result,
	clinicProfile,
	doctorFullName,
	onOpenDocumentsSection,
}) => {
	const [selectedTemplate, setSelectedTemplate] = useState<StarterDocumentTemplateId>("all");
	const [showPreview, setShowPreview] = useState(false);

	const readiness = useMemo(
		() => summarizeClinicRequisitesReadiness(clinicProfile),
		[clinicProfile],
	);

	const generatedHtml = useMemo(
		() =>
			buildStarterDocumentsPackageHtml({
				templateId: selectedTemplate,
				profile: clinicProfile,
				result,
				doctorFullName,
			}),
		[selectedTemplate, clinicProfile, result, doctorFullName],
	);

	const handlePrint = () => {
		printHtmlViaIframe(generatedHtml, "dente-onboarding-starter-docs-iframe");
		showToast("Стартовый пакет документов подготовлен к печати", "success", 3500);
	};

	const activeOptionLabel =
		STARTER_DOCUMENT_SELECT_OPTIONS.find((opt) => opt.value === selectedTemplate)?.label ??
		"Стартовый пакет";

	return (
		<DenteCard
			padding="md"
			title="Стартовый пакет документов клиники"
			subtitle="Реквизиты клиники уже подставлены в бланки. Нажмите на нужный бланк для просмотра или распечатайте весь пакет сразу."
			headerActions={
				<DenteBadge
					tone={readiness.isFullyFilled ? "success" : "neutral"}
					icon={<FileText className="w-3 h-3 shrink-0" />}
				>
					{readiness.isFullyFilled ? "Реквизиты подставлены" : "Дополните в Настройках"}
				</DenteBadge>
			}
			data-testid="clinic-launch-starter-docs-card"
		>
			<div className="space-y-3 min-w-0">
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-2)] space-y-1"
					data-testid="clinic-launch-starter-requisites-summary"
				>
					<div className="font-semibold text-[var(--ink)] break-words">
						{readiness.clinicTitle}
					</div>
					<div className="text-[var(--ink-muted)] break-words">
						{[
							readiness.inn ? `ИНН ${readiness.inn}` : "ИНН: строка ____",
							readiness.ogrn ? `ОГРН/ОГРНИП ${readiness.ogrn}` : "ОГРН/ОГРНИП: строка ____",
							readiness.address ? readiness.address : "Адрес: строка ____",
						].join(" · ")}
					</div>
					{!readiness.isFullyFilled ? (
						<div className="text-[var(--ink-muted)]">
							Заполните реквизиты в Настройках — они появятся в бланках автоматически. Сейчас незаполненные поля выводятся строками ____.
						</div>
					) : null}
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
					{STARTER_DOCUMENT_DESCRIPTORS.map((doc) => {
						const active = selectedTemplate === doc.id;
						return (
							<DenteButton
								key={doc.id}
								type="button"
								variant="secondary"
								multiline={true}
								onClick={() => {
									setSelectedTemplate((prev) => (prev === doc.id ? "all" : doc.id));
									setShowPreview(true);
								}}
								aria-pressed={active}
								className={[
									"h-auto min-h-[44px] w-full justify-between px-2.5 py-2 text-left min-w-0",
									active
										? "border-[var(--primary)] bg-[var(--teal-surface)]/45 text-[var(--ink)]"
										: "",
								].join(" ")}
								data-testid={`clinic-launch-starter-tile-${doc.id}`}
							>
								<span className="font-medium text-[var(--ink)] break-words min-w-0 flex-1 text-left">
									{doc.title}
								</span>
								<DenteBadge tone={active ? "accent" : "neutral"} className="shrink-0">
									{doc.formatLabel}
								</DenteBadge>
							</DenteButton>
						);
					})}
				</div>

				<div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 pt-0.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={handlePrint}
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						className="max-md:w-full"
						data-testid="clinic-launch-print-starter-docs-btn"
					>
						{selectedTemplate === "all"
							? "Открыть и распечатать стартовый пакет"
							: `Распечатать: ${STARTER_DOCUMENT_DESCRIPTORS.find((d) => d.id === selectedTemplate)?.title ?? "бланк"}`}
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={() => setShowPreview((prev) => !prev)}
						leftIcon={
							showPreview ? (
								<EyeOff className="w-4 h-4 shrink-0" />
							) : (
								<Eye className="w-4 h-4 shrink-0" />
							)
						}
						aria-expanded={showPreview}
						className="max-md:w-full"
						data-testid="clinic-launch-preview-starter-docs-btn"
					>
						{showPreview ? "Скрыть предпросмотр" : "Предпросмотр"}
					</DenteButton>

					{selectedTemplate !== "all" ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setSelectedTemplate("all")}
							className="max-md:w-full"
							data-testid="clinic-launch-reset-starter-pack-btn"
						>
							Весь пакет (6 форм)
						</DenteButton>
					) : null}

					{onOpenDocumentsSection ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							onClick={onOpenDocumentsSection}
							leftIcon={<FolderOpen className="w-4 h-4 shrink-0" />}
							className="max-md:w-full"
							data-testid="clinic-launch-open-documents-btn"
						>
							Раздел документов
						</DenteButton>
					) : null}
				</div>

				{showPreview ? (
					<div
						className="space-y-2 pt-1"
						data-testid="clinic-launch-starter-docs-preview"
					>
						<div className="text-xs font-medium text-[var(--ink-muted)]">
							Предпросмотр: {activeOptionLabel}
						</div>
						<iframe
							title={`Предпросмотр: ${activeOptionLabel}`}
							sandbox=""
							srcDoc={generatedHtml}
							className="print-paper-sheet w-full h-72 rounded-lg border border-[var(--line)] bg-[var(--paper)]"
						/>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
