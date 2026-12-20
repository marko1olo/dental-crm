export const DISPUTE_DOMAIN_IDS = [
	"therapy_endo",
	"periodontology_laser_hygiene",
	"surgery_implant",
	"orthopedics_lab",
	"orthodontics_art32",
	"pediatric_dentistry",
	"patient_refusal_noshow",
	"emk_extract_only",
] as const;
export type DisputeDomainId = (typeof DISPUTE_DOMAIN_IDS)[number];

export const DISPUTE_BASIS_CODES = [
	"quality_claim",
	"art32_cancellation",
	"emk_extract_request",
	"orthopedic_aesthetics",
	"doctor_handover",
	"patient_noncompliance",
] as const;
export type DisputeBasisCode = (typeof DISPUTE_BASIS_CODES)[number];

export type EvidenceCheckRuleCode =
	| "informed_consent"
	| "clinical_imaging"
	| "endo_xray_dynamics"
	| "photo_protocol"
	| "iropz_prosthetic_check"
	| "post_visit_recommendations"
	| "periodontal_soft_tissue_healing"
	| "sterilization_tray_link"
	| "legal_guardian_age_regime"
	| "doctor_handover_continuity"
	| "implant_udi_passport"
	| "implant_torque_isq_check"
	| "cbct_anatomical_clearance"
	| "warranty_checkup_adherence"
	| "color_shape_approval"
	| "work_completion_act"
	| "incurred_cost_breakdown"
	| "refusal_or_noshow_act"
	| "representative_authority";

export interface DisputeDomainProfile {
	readonly id: DisputeDomainId;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly defaultBasis: DisputeBasisCode;
	readonly supportedBases: readonly DisputeBasisCode[];
	readonly requiresZozpp10dTimer: boolean;
	readonly requiresEmk30dTimerByDefault: boolean;
	readonly requiresTargetTeeth: boolean;
	readonly defaultIcd10Codes: readonly string[];
	readonly requiredEvidenceChecks: readonly EvidenceCheckRuleCode[];
	readonly neutralConclusionTemplateRu: string;
}

export const DISPUTE_BASIS_LABELS_RU: Readonly<Record<DisputeBasisCode, string>> = {
	quality_claim: "Претензия к качеству лечения",
	art32_cancellation: "Односторонний отказ от плана (ст. 32 ЗоЗПП)",
	emk_extract_request: "Запрос выписки и копий медкарты",
	orthopedic_aesthetics: "Эстетика, цвет или прикус ортопедии",
	doctor_handover: "Долечивание или передача другому врачу",
	patient_noncompliance: "Отказ пациента от вмешательства или неявка",
};

/**
 * Универсальный справочник клинико-правовых профилей для разбора обращений и заседаний ВК.
 */
export const DISPUTE_DOMAIN_PROFILES: Readonly<Record<DisputeDomainId, DisputeDomainProfile>> = {
	therapy_endo: {
		id: "therapy_endo",
		labelRu: "Терапия и эндодонтия",
		shortLabelRu: "Терапия / эндо",
		defaultBasis: "quality_claim",
		supportedBases: ["quality_claim", "doctor_handover", "art32_cancellation"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: true,
		defaultIcd10Codes: ["K02.1", "K04.0", "K04.5"],
		requiredEvidenceChecks: [
			"informed_consent",
			"clinical_imaging",
			"endo_xray_dynamics",
			"photo_protocol",
			"iropz_prosthetic_check",
			"sterilization_tray_link",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Комиссией оценены жалобы, протоколы лечения корневых каналов и реставраций, контрольные снимки, контактный пункт, окклюзия и показания к ортопедическому восстановлению.",
	},
	periodontology_laser_hygiene: {
		id: "periodontology_laser_hygiene",
		labelRu: "Пародонтология, мягкие ткани и гигиена",
		shortLabelRu: "Пародонтология",
		defaultBasis: "quality_claim",
		supportedBases: ["quality_claim", "doctor_handover", "patient_noncompliance"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: true,
		defaultIcd10Codes: ["K05.0", "K05.1", "K05.3"],
		requiredEvidenceChecks: [
			"informed_consent",
			"clinical_imaging",
			"photo_protocol",
			"periodontal_soft_tissue_healing",
			"sterilization_tray_link",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Комиссией проверены пародонтологический статус, индекс кровоточивости, обоснование коррекции маргинальной десны или гигиены, отдельное информированное согласие и рекомендации на период заживления слизистой.",
	},
	surgery_implant: {
		id: "surgery_implant",
		labelRu: "Хирургия и имплантология",
		shortLabelRu: "Хирургия / имплант",
		defaultBasis: "quality_claim",
		supportedBases: ["quality_claim", "doctor_handover", "patient_noncompliance"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: true,
		defaultIcd10Codes: ["K08.1", "K04.5"],
		requiredEvidenceChecks: [
			"informed_consent",
			"cbct_anatomical_clearance",
			"implant_udi_passport",
			"implant_torque_isq_check",
			"sterilization_tray_link",
			"warranty_checkup_adherence",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Комиссией проверены 3D-планирование и расстояния до анатомических структур, паспорт и серия имплантата, протокол операции и соблюдение графика контрольных осмотров.",
	},
	orthopedics_lab: {
		id: "orthopedics_lab",
		labelRu: "Ортопедия и зуботехническая лаборатория",
		shortLabelRu: "Ортопедия / ЗТЛ",
		defaultBasis: "orthopedic_aesthetics",
		supportedBases: ["orthopedic_aesthetics", "quality_claim", "doctor_handover"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: true,
		defaultIcd10Codes: ["K08.1", "K02.1"],
		requiredEvidenceChecks: [
			"informed_consent",
			"photo_protocol",
			"color_shape_approval",
			"work_completion_act",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Комиссией проведена проверка акта согласования цвета и формы, акта сдачи-приёмки конструкции, окклюзионных контактов и разграничена клиническая либо лабораторная ответственность.",
	},
	orthodontics_art32: {
		id: "orthodontics_art32",
		labelRu: "Ортодонтия и односторонний отказ от курса",
		shortLabelRu: "Ортодонтия / ст. 32",
		defaultBasis: "art32_cancellation",
		supportedBases: ["art32_cancellation", "doctor_handover", "quality_claim"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: false,
		defaultIcd10Codes: ["K07.2"],
		requiredEvidenceChecks: [
			"informed_consent",
			"photo_protocol",
			"incurred_cost_breakdown",
		],
		neutralConclusionTemplateRu:
			"Обращение рассмотрено в порядке одностороннего отказа пациента от исполнения договора (ст. 32 ЗоЗПП) без установления дефекта качества: произведён расчёт фактически понесённых расходов и стоимости выполненных этапов.",
	},
	pediatric_dentistry: {
		id: "pediatric_dentistry",
		labelRu: "Детская стоматология и сопровождение несовершеннолетних",
		shortLabelRu: "Педиатрия",
		defaultBasis: "quality_claim",
		supportedBases: ["quality_claim", "patient_noncompliance", "doctor_handover"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: true,
		defaultIcd10Codes: ["K02.1", "K04.0"],
		requiredEvidenceChecks: [
			"informed_consent",
			"legal_guardian_age_regime",
			"sterilization_tray_link",
			"photo_protocol",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Комиссией проверены возрастной правовой режим подписания согласий законным представителем или подростком, показания в молочном/сменном прикусе, адаптационный протокол и рекомендации родителям.",
	},
	patient_refusal_noshow: {
		id: "patient_refusal_noshow",
		labelRu: "Отказ от вмешательства, неявка или смена врача",
		shortLabelRu: "Отказ / передача",
		defaultBasis: "patient_noncompliance",
		supportedBases: ["patient_noncompliance", "doctor_handover", "quality_claim"],
		requiresZozpp10dTimer: true,
		requiresEmk30dTimerByDefault: false,
		requiresTargetTeeth: false,
		defaultIcd10Codes: ["K02.1"],
		requiredEvidenceChecks: [
			"refusal_or_noshow_act",
			"doctor_handover_continuity",
			"post_visit_recommendations",
		],
		neutralConclusionTemplateRu:
			"Зафиксированы обстоятельства отказа пациента от рекомендованного медицинского вмешательства, неявки на очный комиссионный осмотр (ч. 3 ст. 20 323-ФЗ) либо передачи клинического ведения другому специалисту.",
	},
	emk_extract_only: {
		id: "emk_extract_only",
		labelRu: "Запрос выписки медкарты или снимков (без возврата)",
		shortLabelRu: "Выписка медкарты",
		defaultBasis: "emk_extract_request",
		supportedBases: ["emk_extract_request"],
		requiresZozpp10dTimer: false,
		requiresEmk30dTimerByDefault: true,
		requiresTargetTeeth: false,
		defaultIcd10Codes: [],
		requiredEvidenceChecks: [
			"representative_authority",
			"clinical_imaging",
		],
		neutralConclusionTemplateRu:
			"Обращение касается предоставления заверенной выписки из медицинской карты и копий лучевых исследований в установленный 30-дневный срок при подтверждении полномочий заявителя.",
	},
} as const;

export function getDisputeDomainProfile(domainId: DisputeDomainId): DisputeDomainProfile {
	return DISPUTE_DOMAIN_PROFILES[domainId];
}
