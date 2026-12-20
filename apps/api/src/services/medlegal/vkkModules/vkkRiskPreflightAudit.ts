import type {
	DisputeBasisCode,
	DisputeDomainId,
	DisputeDomainProfile,
	VkkProtocolGenerateBody,
} from "@dental/shared";
import {
	extractMaxIropzFromText,
	type VkkRiskPreflightSummary,
	type VkkVulnerableDefect,
} from "./vkkTypes.js";

export interface RiskPreflightAuditInput {
	readonly domainProfile: DisputeDomainProfile;
	readonly domainId: DisputeDomainId;
	readonly disputeBasis: DisputeBasisCode;
	readonly body: VkkProtocolGenerateBody;
	readonly patientBirthDate: string | null | undefined;
	readonly reclamationDetails: string;
	readonly targetToothNumbersInt: readonly number[];
	readonly matchesTargetTooth: (toothCode: string | null | undefined) => boolean;
	readonly diaryRows: readonly {
		doctorId: string | null;
		complaint: string | null;
		statusLocalis: string | null;
		treatmentDescription: string | null;
		complications: string | null;
		content: string | null;
		instrumentTrayBarcode: string | null;
	}[];
	readonly toothRows: readonly {
		notes: string | null;
		clinicalData: unknown;
	}[];
	readonly itemRows: readonly {
		toothCode: string | null;
		title: string;
	}[];
	readonly imagingRows: readonly {
		kind: string | null;
		modality: string | null;
	}[];
	readonly photoLinkCount: number;
	readonly photoProtocolCount: number;
	readonly docRows: readonly {
		id: string;
		kind: string;
		title: string;
		voidedAt: Date | null;
		signatureSvg: string | null;
		cryptoSignaturePkcs7: string | null;
		issuedSnapshotSha256: string | null;
	}[];
	readonly signatureRows: readonly { documentId: string }[];
	readonly consentRows: readonly {
		kind: string;
		grantedAt: Date | null;
		revokedAt: Date | null;
	}[];
	readonly implantRows: readonly {
		toothNumberFdi: number;
		serialNumber: string | null;
		lotNumber: string | null;
		finalInsertionTorqueNcm: string | null;
		baselineIsq: number | null;
	}[];
	readonly warrantyCycleRows: readonly { status: string }[];
	readonly labOrderRows: readonly {
		isLockedInstalled: boolean;
		material: string | null;
		colorVita: string | null;
	}[];
	readonly orthoCourseCount: number;
	readonly orthoHandoverCount: number;
	readonly trayBarcodes: readonly string[];
	readonly linkedSterilizationLogs: readonly {
		status: string;
		passedIndicator: boolean;
	}[];
}

export function evaluateVkkRiskPreflight(
	input: RiskPreflightAuditInput,
): VkkRiskPreflightSummary {
	const vulnerableDefects: VkkVulnerableDefect[] = [];
	const signedDocIds = new Set(input.signatureRows.map((s) => s.documentId));

	const allClinicalText = [
		input.reclamationDetails,
		...input.diaryRows.map((d) =>
			[d.complaint, d.statusLocalis, d.treatmentDescription, d.complications, d.content]
				.filter(Boolean)
				.join(" "),
		),
		...input.toothRows.map((t) =>
			[t.notes, JSON.stringify(t.clinicalData ?? {})].filter(Boolean).join(" "),
		),
	].join("\n");

	// #808: засчитывается только реально подписанное/подтверждённое ИДС (не пустой черновик)
	const consentDocs = input.docRows.filter(
		(d) =>
			!d.voidedAt &&
			(d.kind === "informed_consent" ||
				d.kind === "procedure_specific_consent_packet"),
	);
	const hasSignedIdsDoc = consentDocs.some(
		(d) =>
			Boolean(d.signatureSvg) ||
			Boolean(d.cryptoSignaturePkcs7) ||
			Boolean(d.issuedSnapshotSha256) ||
			signedDocIds.has(d.id),
	);
	const hasActiveConsentRecord = input.consentRows.some(
		(c) =>
			!c.revokedAt &&
			Boolean(c.grantedAt) &&
			(c.kind.includes("informed") ||
				c.kind.includes("consent") ||
				c.kind.includes("intervention")),
	);
	const hasSignedIds = hasSignedIdsDoc || hasActiveConsentRecord;
	const hasPhotoProtocol = input.photoLinkCount > 0 || input.photoProtocolCount > 0;
	const hasRecommendations =
		input.docRows.some((d) => d.kind === "post_visit_recommendations") ||
		/(рекоменд|заживлен|осмотр|гигиен|эксплуатац|чувствит)/i.test(allClinicalText);
	const targetTreatmentItems = input.itemRows.filter((it) =>
		input.matchesTargetTooth(it.toothCode),
	);

	for (const rule of input.domainProfile.requiredEvidenceChecks) {
		switch (rule) {
			case "informed_consent": {
				if (!hasSignedIds) {
					vulnerableDefects.push({
						code:
							consentDocs.length > 0
								? "UNSIGNED_INFORMED_CONSENT"
								: "MISSING_INFORMED_CONSENT",
						severity: "high",
						titleRu:
							consentDocs.length > 0
								? "Информированное добровольное согласие (ИДС) оформлено без подтверждённой подписи"
								: "Отсутствует подписанное информированное добровольное согласие (ИДС)",
						recommendationRu:
							"Отсутствие подписанного ИДС на конкретный вид вмешательства критически ослабляет позицию клиники при проверке и в суде.",
					});
				}
				break;
			}
			case "clinical_imaging": {
				if (input.imagingRows.length === 0) {
					vulnerableDefects.push({
						code: "MISSING_CLINICAL_IMAGING",
						severity: "medium",
						titleRu: "Отсутствуют прикреплённые рентген-снимки / КТ",
						recommendationRu:
							"Приобщите прицельные снимки, ОПТГ или КЛКТ для объективного подтверждения объёма и качества лечения.",
					});
				}
				break;
			}
			case "endo_xray_dynamics": {
				const isEndoCase =
					/(пульпит|периодонтит|канал|эндо|K04)/i.test(allClinicalText) ||
					input.body.icd10Codes.some((c) => c.toUpperCase().startsWith("K04"));
				const hasEndoControl =
					input.imagingRows.length >= 2 ||
					/(обтурац|рабоч[а-я]*\s+длин|апекслокац|контрольн[а-я]*\s+сним)/i.test(
						allClinicalText,
					);
				if (isEndoCase && !hasEndoControl) {
					vulnerableDefects.push({
						code: "MISSING_ENDO_OBTURATION_XRAY",
						severity: "high",
						titleRu:
							"При эндодонтическом лечении отсутствует контрольная рентгенография и замер рабочей длины",
						recommendationRu:
							"Приобщите диагностический и контрольный снимок обтурации корневых каналов.",
					});
				}
				break;
			}
			case "periodontal_soft_tissue_healing": {
				const hasSoftTissueProof =
					consentDocs.some((d) =>
						/(гингив|пародонт|лазер|мягк|слизист)/i.test(d.title),
					) ||
					/(гингив|пародонт|эпителизац|кровоточив|bop|карман)/i.test(allClinicalText);
				if (!hasSoftTissueProof) {
					vulnerableDefects.push({
						code: "MISSING_PERIODONTAL_SOFT_TISSUE_PROOF",
						severity: "high",
						titleRu:
							"Не зафиксированы пародонтальный статус и отдельное информирование о заживлении мягких тканей",
						recommendationRu:
							"При вмешательствах на маргинальной десне и пародонте приложите отдельное ИДС и данные пародонтограммы / индекса BOP.",
					});
				}
				break;
			}
			case "sterilization_tray_link": {
				const defectiveLogs = input.linkedSterilizationLogs.filter(
					(l) =>
						!l.passedIndicator || l.status === "failed" || l.status === "defective",
				);
				if (defectiveLogs.length > 0) {
					vulnerableDefects.push({
						code: "DEFECTIVE_STERILIZATION_BATCH",
						severity: "high",
						titleRu:
							"К визиту привязан стерилизационный цикл с браком индикатора (СанПиН)",
						recommendationRu:
							"Проверьте журнал автоклавирования и проведите немедленный санитарный разбор с назначением профилактического контроля.",
					});
				} else if (
					input.trayBarcodes.length === 0 &&
					(input.itemRows.length > 0 || input.diaryRows.length > 0)
				) {
					vulnerableDefects.push({
						code: "MISSING_STERILIZATION_LINK",
						severity: "medium",
						titleRu:
							"В дневнике приёма отсутствует привязка лотка стерильных инструментов (СанПиН)",
						recommendationRu:
							"Уточните штрихкод крафт-пакета / лотка в журнале стерилизации за дату приёма.",
					});
				}
				break;
			}
			case "photo_protocol": {
				if (!hasPhotoProtocol) {
					vulnerableDefects.push({
						code: "MISSING_PHOTO_PROTOCOL",
						severity: "medium",
						titleRu: "Отсутствует клинический фотопротокол до и после лечения",
						recommendationRu:
							"Приобщите фотоматериалы этапов лечения или зафиксированный отказ пациента от фотосъёмки.",
					});
				}
				break;
			}
			case "iropz_prosthetic_check": {
				const maxIropz = extractMaxIropzFromText(allClinicalText);
				const hasProstheticEvidence =
					targetTreatmentItems.some((it) =>
						/(коронк|вкладк|накладк|винир|ортопед|протез)/i.test(it.title),
					) ||
					input.labOrderRows.some((lo) => lo.isLockedInstalled || Boolean(lo.material)) ||
					input.docRows.some((d) => d.kind === "medical_intervention_refusal") ||
					/(?:установлен[ао]?|фиксац(?:ия|ией)|изготовлен[ао]?|протезировани[ея]\s+выполнено)\s+(?:коронк|вкладк|накладк|винир)/i.test(
						allClinicalText,
					);
				if (maxIropz !== null && maxIropz > 0.4 && !hasProstheticEvidence) {
					vulnerableDefects.push({
						code: "IROPZ_PROSTHETIC_THRESHOLD",
						severity: "high",
						titleRu: `Превышен порог ИРОПЗ (${maxIropz.toFixed(2)} > 0.4) без ортопедического обоснования или отказа`,
						recommendationRu:
							"При ИРОПЗ > 0.4 пломбирование без фиксации рекомендаций по ортопедии или отказа пациента повышает риск спора.",
					});
				}
				break;
			}
			case "post_visit_recommendations": {
				if (!hasRecommendations) {
					vulnerableDefects.push({
						code: "MISSING_POST_VISIT_RECOMMENDATIONS",
						severity: "medium",
						titleRu: "Не зафиксирована выдача постпроцедурных рекомендаций и графика контроля",
						recommendationRu:
							"Убедитесь в приобщении памятки пациента или записи в дневнике о разъяснении режима заживления.",
					});
				}
				break;
			}
			case "implant_udi_passport": {
				const matching =
					input.targetToothNumbersInt.length > 0
						? input.implantRows.filter((imp) =>
								input.targetToothNumbersInt.includes(imp.toothNumberFdi),
							)
						: input.implantRows;
				if (matching.length === 0 || matching.some((imp) => !imp.serialNumber && !imp.lotNumber)) {
					vulnerableDefects.push({
						code: "MISSING_IMPLANT_UDI_PASSPORT",
						severity: "high",
						titleRu: "Отсутствуют серия / партия (UDI) в хирургическом паспорте имплантата",
						recommendationRu:
							"Заполните серию/лот имплантата в хирургическом журнале для трассируемости изделия.",
					});
				}
				break;
			}
			case "implant_torque_isq_check": {
				const matching =
					input.targetToothNumbersInt.length > 0
						? input.implantRows.filter((imp) =>
								input.targetToothNumbersInt.includes(imp.toothNumberFdi),
							)
						: input.implantRows;
				if (
					matching.length === 0 ||
					matching.some((imp) => !imp.finalInsertionTorqueNcm && imp.baselineIsq === null)
				) {
					vulnerableDefects.push({
						code: "MISSING_IMPLANT_TORQUE_ISQ",
						severity: "medium",
						titleRu: "Не зафиксированы торк установки (Н·см) или первичная стабильность ISQ",
						recommendationRu:
							"Добавьте показатели торка и ISQ для обоснования сроков нагрузки и приживления имплантата.",
					});
				}
				break;
			}
			case "cbct_anatomical_clearance": {
				const hasCbct = input.imagingRows.some(
					(img) =>
						img.kind === "cbct" ||
						(img.modality ?? "").toUpperCase().includes("CBCT") ||
						(img.modality ?? "").toUpperCase().includes("CT"),
				);
				if (!hasCbct) {
					vulnerableDefects.push({
						code: "MISSING_CBCT_PLANNING",
						severity: "high",
						titleRu: "В карте отсутствует 3D КЛКТ-исследование для оценки костной ткани и каналов",
						recommendationRu:
							"При имплантации/сложной хирургии прикрепите КЛКТ с измерением расстояния до нерва/пазухи.",
					});
				}
				break;
			}
			case "warranty_checkup_adherence": {
				const missed = input.warrantyCycleRows.filter((c) => c.status === "missed_confirmed");
				if (missed.length > 0) {
					vulnerableDefects.push({
						code: "WARRANTY_CHECKUP_MISSED_BY_PATIENT",
						severity: "medium",
						titleRu: `Подтверждён пропуск профилактического осмотра пациентом (${missed.length})`,
						recommendationRu:
							"Включите подтверждение уведомлений о профосмотре в мотивированную часть протокола ВК.",
					});
				}
				break;
			}
			case "color_shape_approval": {
				const hasColor =
					input.labOrderRows.some((lo) => Boolean(lo.colorVita)) ||
					/(цвет|оттен|vita|форма\s+согласован)/i.test(allClinicalText);
				if (!hasColor) {
					vulnerableDefects.push({
						code: "MISSING_COLOR_SHAPE_APPROVAL",
						severity: "medium",
						titleRu: "Не зафиксировано письменное согласование цвета (Vita) и формы конструкции",
						recommendationRu:
							"При эстетических спорах проверьте наряд ЗТЛ и подпись пациента на этапе примерки.",
					});
				}
				break;
			}
			case "work_completion_act": {
				const hasAct =
					input.docRows.some((d) => d.kind === "completed_works_act") ||
					input.labOrderRows.some((lo) => lo.isLockedInstalled);
				if (!hasAct) {
					vulnerableDefects.push({
						code: "MISSING_WORK_COMPLETION_ACT",
						severity: "high",
						titleRu: "Отсутствует подписанный акт сдачи-приёмки ортопедической работы",
						recommendationRu:
							"Без акта сдачи-приёмки и фиксации установки сложно доказать принятие работы пациентом.",
					});
				}
				break;
			}
			case "incurred_cost_breakdown": {
				if (input.orthoCourseCount > 0 && input.orthoHandoverCount === 0) {
					vulnerableDefects.push({
						code: "MISSING_ART32_INCURRED_COST_ACT",
						severity: "medium",
						titleRu:
							"По ортодонтическому курсу не сформирован акт расчёта фактически понесённых расходов",
						recommendationRu:
							"Для урегулирования по ст. 32 ЗоЗПП оформите акт передачи/расчёта этапов без обвинения в дефекте.",
					});
				}
				break;
			}
			case "refusal_or_noshow_act": {
				const hasRefusal =
					Boolean(input.body.patientNoShowAct) ||
					input.docRows.some((d) => d.kind === "medical_intervention_refusal");
				if (!hasRefusal) {
					vulnerableDefects.push({
						code: "MISSING_REFUSAL_OR_NOSHOW_ACT",
						severity: "medium",
						titleRu: "Отсутствует зафиксированный акт отказа от вмешательства или неявки",
						recommendationRu:
							"Отметьте акт неявки на очный осмотр ВК или приложите отказ пациента от рекомендованного лечения.",
					});
				}
				break;
			}
			case "legal_guardian_age_regime": {
				const bd = input.patientBirthDate ? new Date(input.patientBirthDate) : null;
				const ageYears =
					bd && !Number.isNaN(bd.getTime())
						? Math.floor((Date.now() - bd.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
						: null;
				const hasGuardianRef =
					Boolean(input.body.representativeDocumentRef?.trim()) ||
					/(законн[а-я]*\s+представител|родител|мать|отец|опекун)/i.test(
						[...input.docRows.map((d) => d.title), allClinicalText].join(" "),
					);
				if (ageYears !== null && ageYears < 15 && !hasGuardianRef) {
					vulnerableDefects.push({
						code: "MISSING_LEGAL_GUARDIAN_CONSENT",
						severity: "high",
						titleRu: "Для пациента младше 15 лет не подтверждена подпись законного представителя",
						recommendationRu:
							"Для несовершеннолетнего до 15 лет обязательны ИДС и договор с подписью родителя / законного представителя (ч. 2 ст. 20 323-ФЗ).",
					});
				}
				break;
			}
			case "doctor_handover_continuity": {
				const hasHandoverEvidence =
					input.orthoHandoverCount > 0 ||
					/(переда[нч]|преемствен|другому\s+врачу|консилиум)/i.test(allClinicalText) ||
					new Set(input.diaryRows.map((d) => d.doctorId).filter(Boolean)).size >= 2;
				if (input.disputeBasis === "doctor_handover" && !hasHandoverEvidence) {
					vulnerableDefects.push({
						code: "MISSING_DOCTOR_HANDOVER_RECORD",
						severity: "medium",
						titleRu: "Не оформлена преемственность передачи клинического случая другому врачу",
						recommendationRu:
							"Зафиксируйте этапный эпикриз / акт передачи плана лечения между врачами клиники.",
					});
				}
				break;
			}
			case "representative_authority": {
				if (
					input.body.requesterRole === "legal_representative" &&
					!input.body.representativeDocumentRef?.trim()
				) {
					vulnerableDefects.push({
						code: "MISSING_REPRESENTATIVE_AUTHORITY",
						severity: "high",
						titleRu: "Не указаны реквизиты доверенности/документа законного представителя",
						recommendationRu:
							"Перед выдачей копий меддокументации представителю зафиксируйте документ, подтверждающий полномочия.",
					});
				}
				break;
			}
		}
	}

	const hasHighRisk = vulnerableDefects.some((d) => d.severity === "high");
	let recommendedStrategy: VkkRiskPreflightSummary["recommendedStrategy"] = "defensible_position";
	let summaryRu =
		"Доказательная база по профилю случая полная: необходимые согласия, диагностика и акты подтверждены.";

	if (input.domainId === "emk_extract_only") {
		recommendedStrategy = "extract_only_compliance";
		summaryRu =
			vulnerableDefects.length > 0
				? "Перед выдачей выписки медкарты устраните указанные замечания по полномочиям и описи материалов."
				: "Запрос на выдачу медицинской документации может быть исполнен в штатном 30-дневном порядке.";
	} else if (input.disputeBasis === "art32_cancellation") {
		recommendedStrategy = "art32_incurred_settlement";
		summaryRu =
			"Случай рассматривается по ст. 32 ЗоЗПП (односторонний отказ от исполнения договора без дефекта качества): возмещению подлежит остаток за вычетом фактически понесённых расходов.";
	} else if (hasHighRisk) {
		recommendedStrategy = "settlement_or_rework";
		summaryRu =
			"Обнаружены критические пробелы доказательной базы карты. Рекомендуется рассмотреть мировое соглашение или безвозмездное долечивание (включая передачу другому врачу клиники) вместо жёсткого отказа.";
	} else if (vulnerableDefects.length > 0) {
		recommendedStrategy = "settlement_or_rework";
		summaryRu =
			"Выявлены некритические пробелы в документации. Перед вынесением отказа рассмотрите мировое решение или долечивание.";
	}

	return {
		domainId: input.domainId,
		disputeBasis: input.disputeBasis,
		recommendedStrategy,
		summaryRu,
		checkedRules: input.domainProfile.requiredEvidenceChecks,
		vulnerableDefects,
		missingEvidenceGaps: vulnerableDefects,
	};
}
