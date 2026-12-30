/**
 * apps/web/src/components/settings/doctor/DoctorForm043TemplatesSection.tsx
 *
 * Секция управления и живого предпросмотра шаблонов дневников приёма
 * с автозаполнением клинических тегов ({зуб}, {диагноз}, {материал}, {анестезия}, {изоляция}).
 * Decomposed facade strictly <= 120 lines following Mandate 8b.
 */

import { Copy, FileText } from "lucide-react";
import React, { useMemo, useState } from "react";
import { useDoctorPreferencesStore } from "../../../store/doctorPreferencesStore";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard, DenteButton } from "../../ui";
import {
	buildContextFromDoctorPreferences,
	extractTemplateTags,
	interpolateDiaryTemplateTags,
	STATUTORY_DIARY_TEMPLATES,
} from "./diaryTemplateTags";
import { DoctorDiaryLivePreviewCard } from "./templates/DoctorDiaryLivePreviewCard";
import { DoctorDiaryPlaygroundBar } from "./templates/DoctorDiaryPlaygroundBar";
import { DoctorDiaryTemplateChips } from "./templates/DoctorDiaryTemplateChips";

const PREVIEW_SAMPLE_TOOTH = "16";

export function DoctorForm043TemplatesSection() {
	const preferences = useDoctorPreferencesStore((s) => s.preferences);

	const [selectedTemplateId, setSelectedTemplateId] = useState<string>("caries_restoration");
	const [activeSpecialtyFilter, setActiveSpecialtyFilter] = useState<string>("all");
	const [testTooth, setTestTooth] = useState<string>("");
	const [testDiagnosis, setTestDiagnosis] = useState<string>("K02.1 Кариес дентина");

	const filteredTemplates = useMemo(() => {
		if (activeSpecialtyFilter === "all") return STATUTORY_DIARY_TEMPLATES;
		return STATUTORY_DIARY_TEMPLATES.filter((t) => t.specialty === activeSpecialtyFilter);
	}, [activeSpecialtyFilter]);

	const currentTemplate = useMemo(() => {
		return STATUTORY_DIARY_TEMPLATES.find((t) => t.id === selectedTemplateId) ?? STATUTORY_DIARY_TEMPLATES[0];
	}, [selectedTemplateId]);

	const tagContext = useMemo(() => {
		return buildContextFromDoctorPreferences(preferences, { tooth: testTooth, diagnosis: testDiagnosis });
	}, [preferences, testTooth, testDiagnosis]);

	const hasCustomTooth = testTooth.trim().length > 0;
	const previewTagContext = useMemo(() => {
		if (hasCustomTooth) return tagContext;
		return buildContextFromDoctorPreferences(preferences, { tooth: PREVIEW_SAMPLE_TOOTH, diagnosis: testDiagnosis });
	}, [hasCustomTooth, tagContext, preferences, testDiagnosis]);

	const interpolatedComplaints = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.complaintTemplate, tagContext) : ""),
		[currentTemplate, tagContext],
	);
	const interpolatedObjective = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.objectiveTemplate, tagContext) : ""),
		[currentTemplate, tagContext],
	);
	const interpolatedTreatment = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.treatmentTemplate, tagContext) : ""),
		[currentTemplate, tagContext],
	);

	const previewComplaints = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.complaintTemplate, previewTagContext) : ""),
		[currentTemplate, previewTagContext],
	);
	const previewObjective = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.objectiveTemplate, previewTagContext) : ""),
		[currentTemplate, previewTagContext],
	);
	const previewTreatment = useMemo(
		() => (currentTemplate ? interpolateDiaryTemplateTags(currentTemplate.treatmentTemplate, previewTagContext) : ""),
		[currentTemplate, previewTagContext],
	);

	const fullDiaryText = useMemo(() => {
		return [
			`Жалобы: ${interpolatedComplaints}`,
			`Объективно: ${interpolatedObjective}`,
			`Лечение: ${interpolatedTreatment}`,
		].join("\n\n");
	}, [interpolatedComplaints, interpolatedObjective, interpolatedTreatment]);

	const templateTags = useMemo(() => {
		if (!currentTemplate) return [];
		return extractTemplateTags(
			`${currentTemplate.complaintTemplate} ${currentTemplate.objectiveTemplate} ${currentTemplate.treatmentTemplate}`,
		);
	}, [currentTemplate]);

	if (!currentTemplate) return null;

	const handleCopyFullDiary = () => {
		void copyToClinicClipboard(fullDiaryText).then((copied) => {
			showToast(
				copied
					? `Протокол «${currentTemplate.title}» скопирован`
					: "Не удалось скопировать шаблон протокола",
				copied ? "success" : "warning",
			);
		});
	};

	return (
		<div className="scroll-mt-24 p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-4" data-testid="doctor-form043-templates-section">
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<FileText size={18} />
					</div>
					<div className="min-w-0">
						<h4 className="font-extrabold text-sm sm:text-base text-[var(--ink)] m-0 leading-snug">
							Шаблоны дневников медицинской карты
						</h4>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
							Подстановка зуба, диагноза и данных осмотра
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleCopyFullDiary}
					title="Скопировать дневник с подставленными данными"
					leftIcon={<Copy size={13} className="text-[var(--primary-text)]" />}
				>
					<span>Копировать весь дневник</span>
				</DenteButton>
			</div>

			<DoctorDiaryPlaygroundBar testTooth={testTooth} onToothChange={setTestTooth} testDiagnosis={testDiagnosis} onDiagnosisChange={setTestDiagnosis} activeSpecialtyFilter={activeSpecialtyFilter} onSpecialtyFilterChange={setActiveSpecialtyFilter} />
			<DoctorDiaryTemplateChips templates={filteredTemplates} selectedTemplateId={selectedTemplateId} onSelectTemplate={setSelectedTemplateId} />
			<DoctorDiaryLivePreviewCard
				templateTitle={currentTemplate.title}
				templateTags={templateTags}
				interpolatedComplaints={previewComplaints}
				interpolatedObjective={previewObjective}
				interpolatedTreatment={previewTreatment}
				{...(!hasCustomTooth ? { sampleToothNote: PREVIEW_SAMPLE_TOOTH } : {})}
			/>
		</div>
	);
}

export default DoctorForm043TemplatesSection;
