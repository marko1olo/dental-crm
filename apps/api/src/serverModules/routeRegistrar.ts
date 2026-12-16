import type { FastifyInstance } from "fastify";
import { attachApiContainerToFastify, createApiContainer } from "../di/createApiContainer.js";
import type { DenteApiContainer } from "../di/types.js";
import { registerAgentRoutes } from "../routes/agentRoutes.js";
import { registerAiModelsSyncRoutes } from "../routes/aiModelsSyncRoutes.js";
import { registerAccountingPeriodsRoutes } from "../routes/accountingPeriodsRoutes.js";
import { registerRecognitionRoutes } from "../routes/ai/recognitionRoutes.js";
import { registerAnalyticsRoutes } from "../routes/analytics.js";
import { registerAnesthesiaRoutes } from "../routes/anesthesia.js";
import { registerAuditRoutes } from "../routes/audit.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { registerBillingRoutes } from "../routes/billingRoutes/index.js";
import { registerBootstrapRoutes } from "../routes/bootstrapRoutes.js";
import { registerCatalogsRoutes } from "../routes/catalogsRoutes.js";
import { registerCommerceMlRoutes } from "../routes/commerceMl.js";
import { registerEnterpriseData1cRoutes } from "../routes/finance/enterpriseData1cRoutes.js";
import { registerW18FiscalClearingRoutes } from "../routes/finance/fiscalSagaClearingAcquiringRoutes.js";
import { registerChatRoutes } from "../routes/chat.js";
import { registerClinicalRoutes } from "../routes/clinical.js";
import { registerClinicalImplantRoutes } from "../routes/clinicalImplants.js";
import { registerSurgeryRoutes } from "../routes/surgery/index.js";
import { registerClinicWorkflowsRoutes } from "../routes/clinicWorkflows.js";
import { registerCommunicationReceiptRoutes } from "../routes/communicationReceipts.js";
import { registerCommunicationRoutes } from "../routes/communications.js";
import { registerMessageTemplateRoutes } from "../routes/messageTemplates.js";
import { registerCommunicationOutboxRoutes } from "../routes/communicationsOutbox.js";
import { registerDashboardRoutes } from "../routes/dashboard.js";
import { registerDayConfirmationRoutes } from "../routes/dayConfirmations.js";
import { registerDemoRoutes } from "../routes/demo/index.js";
import registerDiaryRoutes from "../routes/diary.js";
import { registerDicomwebRoutes } from "../routes/dicomweb.js";
import { registerDocumentRoutes } from "../routes/documents.js";
import { registerConsentRoutes } from "../routes/consents/index.js";
import { registerDocumentTemplateRoutes } from "../routes/documentTemplates.js";
import registerEgiszRoutes from "../routes/egisz.js";
import { registerCryptoProNativeRoutes } from "../routes/cryptoProNativeRoutes.js";
import { registerFilesRoutes } from "../routes/files.js";
import { registerExpensesRoutes } from "../routes/expenses.js";
import { registerBankStatementsRoutes } from "../routes/bankStatements.js";
import { registerCashboxRoutes } from "../routes/cashbox.js";
import { registerFinancialPnlRoutes } from "../routes/financialPnl.js";
import { registerPatientRelationshipsRoutes } from "../routes/patientRelationships.js";
import { registerFamilyFinanceRoutes } from "../routes/finance_family.js";
import { registerHealthRoutes } from "../routes/health.js";
import { registerHardwareRoutes } from "../routes/hardware.js";
import { registerImagingRoutes } from "../routes/imaging.js";
import { registerImagingPlanningRoutes } from "../routes/imaging_planning.js";
import { registerRadiology3dRoutes } from "../routes/radiology3dRoutes.js";
import { registerRadiologyDicomRoutes } from "../routes/radiology/dicomReceiverRoutes.js";
import { registerIntraoralScansRoutes } from "../routes/intraoralScansRoutes.js";
import { registerImportRoutes } from "../routes/imports.js";
import { registerOnboardingRoutes } from "../routes/onboarding/index.js";
import { registerIngestionRoutes } from "../routes/ingestion.js";
import { registerInsuranceRoutes } from "../routes/insurance.js";
import { registerInvoiceRoutes } from "../routes/invoices.js";
import { registerDiagnocatIntegrationRoutes } from "../routes/integrations/diagnocat.js";
import { registerFlexbeRoutes } from "../routes/integrations/flexbe.js";
import { registerProdoctorovRoutes } from "../routes/integrations/prodoctorov.js";
import { registerAggregatorsRoutes } from "../routes/integrations/aggregators.js";
import { registerCalendarSyncRoutes } from "../routes/integrations/calendarSyncRoutes.js";
import { registerDadataLandingIntegrationRoutes } from "../routes/integrations/dadataLandingIntegrationRoutes.js";
import { inventoryRoutes } from "../routes/inventory.js";
import { registerLabRoutes } from "../routes/lab/index.js";
import { registerLeadsRoutes } from "../routes/leads.js";
import { registerLoyaltyRoutes } from "../routes/loyalty.js";
import { registerExportRoutes } from "../routes/export.js";
import { registerBackupSnapshotRoutes } from "../routes/backupSnapshotRoutes.js";
import { registerMarketingRoutes } from "../routes/marketing.js";
import { registerMaxRoutes } from "../routes/max.js";
import { registerMdlpRoutes } from "../routes/mdlp.js";
import { registerMobileOtaRoutes } from "../routes/mobileOta.js";
import { registerPharmacologyRoutes } from "../routes/pharmacology.js";
import { registerPrescriptionRoutes } from "../routes/prescriptions.js";
import { registerMigrationRoutes } from "../routes/migration.js";
import { registerMigrationRunRoutes } from "../routes/migrationRuns.js";
import { registerOdontogramRoutes } from "../routes/odontogram.js";
import { registerPeriodontogramRoutes } from "../routes/periodontogram/index.js";
import { registerPediatricRoutes as registerPediatricDomainRoutes } from "../routes/pediatric/index.js";
import { registerOrthodonticsRoutes } from "../routes/orthodontics/index.js";
import { registerOutpatientRoutes } from "../routes/outpatient.js";
import { registerPatientDuplicateRoutes } from "../routes/patientDuplicates.js";
import { registerPatientRecallRoutes } from "../routes/patientRecall.js";
import { registerPatientRoutes } from "../routes/patients.js";
import { registerPhotoBridgeRoutes } from "../routes/photoBridgeRoutes.js";
import { portalRoutes } from "../routes/portal/index.js";
import { publicBudgetRoutes } from "../routes/publicBudgetRoutes.js";
import { treatmentPlanRoutes } from "../routes/treatmentPlanRoutes.js";
import { clinicalBundlesRoutes } from "../routes/clinicalBundlesRoutes.js";
import { registerPricelistRoutes } from "../routes/pricelist.js";
import { registerPublicAppointmentActionRoutes } from "../routes/publicAppointmentActions.js";
import { registerPublicGapOfferRoutes } from "../routes/publicGapOfferRoutes.js";
import { registerRevenueAutopilotRoutes } from "../routes/revenueAutopilotRoutes.js";
import { registerPublicBookingRoutes } from "../routes/publicBooking/index.js";
import { registerPublicBookingLegacyDoctorsRoutes } from "../routes/publicBookingLegacyDoctors.js";
import { registerReportRoutes } from "../routes/reports.js";
import { registerManagerReportsRoutes } from "../routes/managerReportsRoutes.js";
import { registerSberbankRoutes } from "../routes/sberbankRoutes/index.js";
import { registerAcquiringRoutes } from "../routes/acquiring/index.js";
import { registerSberPosWebhookRoutes } from "../routes/payments/sberWebhook/index.js";
import { registerFiscalReceiptRoutes } from "../routes/fiscal/fiscalReceiptRoutes.js";
import { registerV3F1F2FiscalAndFleetRoutes } from "../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import { registerPaymentSagaRoutes } from "../routes/payments/paymentSagaRoutes.js";
import { registerSbpRoutes as registerSbpQrRoutes } from "../routes/sbp/index.js";
import { registerScheduleRoutes } from "../routes/schedule.js";
import { registerSettingsRoutes } from "../routes/settings.js";
import { registerSettingsV2Routes } from "../routes/settingsV2/index.js";
import { registerDoctorPreferencesRoutes } from "../routes/doctorPreferencesRoutes.js";
import { registerPayrollRoutes } from "../routes/payroll.js";
import { registerStaffRoutes } from "../routes/staff.js";
import { registerStaffChatRoutes } from "../routes/staffChat.js";
import { registerSpeechRoutes } from "../routes/speech.js";
import { registerSpeechLiveRoutes } from "../routes/speechLive.js";
import { registerSanpinRoutes } from "../routes/sanpin.js";
import { registerSyncRoutes } from "../routes/sync/index.js";
import { registerSystemRoutes } from "../routes/system.js";
import { registerTelegramRoutes } from "../routes/telegram.js";
import { registerTelegramReferralLoyaltyRoutes } from "../routes/telegramReferralLoyalty.js";
import { registerTasksRoutes } from "../routes/tasks.js";
import { telephonyRoutes } from "../routes/telephony/index.js";
import registerTemplateRoutes from "../routes/templates.js";
import { treatmentConsumablesRoutes } from "../routes/inventory/consumables/index.js";
import { registerVisitRoutes } from "../routes/visits.js";
import { registerVkRoutes } from "../routes/vk.js";
import { registerWaitlistRoutes } from "../routes/waitlist.js";
import { registerWaitlistMatchRoutes } from "../routes/waitlistMatches.js";
import { registerWebsocketRoutes } from "../routes/websocket.js";
import { registerWhatsappRoutes } from "../routes/whatsapp.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { workspaceProfileRoutes } from "../routes/workspaceProfile.js";
import { registerLanNetworkRoutes } from "../routes/lanNetwork.js";
import { registerYandexCalendarRoutes } from "../routes/yandexCalendar.js";
import { registerWarrantyRoutes } from "../routes/warranty/index.js";
import { registerShiftRoutes } from "../routes/shifts/index.js";
import { registerLicensingRoutes } from "../routes/licensingRoutes.js";
import { registerNetworkRoutes } from "../routes/network/index.js";
import { registerLabExchangeRoutes } from "../routes/labExchange/index.js";
import { registerSupplyEdoRoutes } from "../routes/supplyEdo/index.js";
import { registerImplantsAndOrthoRoutes } from "../routes/implantsOrtho/index.js";
import { registerV3B4Routes } from "../routes/v3b4/index.js";
import { registerV3B5Routes } from "../routes/v3b5/index.js";
import { registerV3B6Routes } from "../routes/v3b6/index.js";
import { registerSec6Routes } from "../routes/sec6/index.js";
import { registerPublicAssetsRoutes } from "../routes/publicAssetsRoutes.js";
import { registerPublicAtmosphereRoutes } from "../routes/publicAtmosphereRoutes.js";
import { registerAmbientMusicRoutes } from "../routes/ambientMusicRoutes.js";
import { registerMedLegalRoutes } from "../routes/medlegal/index.js";
import { registerWhiteLabelRoutes } from "../routes/whitelabel/whitelabelRoutes.js";
import { registerAestheticOrthoPerioRoutes } from "../routes/aestheticOrthoPerioRoutes.js";

/**
 * Регистрация всех доменных групп маршрутов Dente API.
 * Порядок регистрации со 100% точностью повторяет канонический порядок (Zero Logic Mutation).
 */
export async function registerAllRoutes(
	app: FastifyInstance,
	container: DenteApiContainer = createApiContainer({ logger: app.log }),
): Promise<void> {
	attachApiContainerToFastify(app, container);

	await registerHealthRoutes(app);
	await registerLanNetworkRoutes(app);
	await registerHardwareRoutes(app);
	await registerMobileOtaRoutes(app);

	await registerRecognitionRoutes(app);
	await registerBillingRoutes(app);
	await registerCommerceMlRoutes(app);
	await registerEnterpriseData1cRoutes(app);
	await app.register(registerSberbankRoutes, { container });
	await registerAcquiringRoutes(app);
	await registerSberPosWebhookRoutes(app);
	await registerClinicalRoutes(app);
	await registerTasksRoutes(app);
	await registerChatRoutes(app);
	await registerCommunicationRoutes(app);
	await registerMessageTemplateRoutes(app);
	await registerDashboardRoutes(app);
	await registerDemoRoutes(app);
	await registerDocumentRoutes(app);
	await registerConsentRoutes(app);
	await registerDocumentTemplateRoutes(app);
	await registerImagingRoutes(app);
	await registerImagingPlanningRoutes(app);
	await registerRadiologyDicomRoutes(app);
	await registerIntraoralScansRoutes(app);
	await registerIngestionRoutes(app);
	await registerImportRoutes(app);
	await registerOnboardingRoutes(app);
	// Движок переноса чужой базы: стейджинг, карантин, сверка, откат.
	await registerMigrationRoutes(app);
	// Оркестрация по фазам для больших выгрузок: заливка потоком, очередь, воркер.
	await registerMigrationRunRoutes(app);
	// Зубная формула и история зуба. Оба модуля были написаны, но ни разу не
	// зарегистрированы: Fastify отвечал «Route POST:/api/patients/:id/
	// tooth-states/batch not found», поэтому состояния зубов физически не могли
	// сохраниться, а вкладка «История зуба» не имела источника данных.
	await registerOdontogramRoutes(app);
	await registerPediatricDomainRoutes(app);
	await registerPeriodontogramRoutes(app);
	await registerOutpatientRoutes(app);
	await registerLoyaltyRoutes(app);
	await registerAnesthesiaRoutes(app);
	await registerClinicalImplantRoutes(app);
	await registerSurgeryRoutes(app);
	registerSbpQrRoutes(app, { container });
	await registerPaymentSagaRoutes(app);
	await app.register(registerFiscalReceiptRoutes, { container });
	await registerPharmacologyRoutes(app);
	await registerPrescriptionRoutes(app);
	await registerMdlpRoutes(app);
	// Ни один из этих модулей раньше не регистрировался, поэтому семейный кошелёк,
	// ДМС, зуботехническая лаборатория, лист ожидания, лиды, стерилизация,
	// файлы, планирование по снимкам и каналы VK/WhatsApp/MAX отвечали 404.
	// Проверено на дубли: среди 225 объявленных путей пересечений с уже
	// работающими маршрутами нет.
	await registerFilesRoutes(app);
	await registerFamilyFinanceRoutes(app);
	await registerInsuranceRoutes(app);
	await registerInvoiceRoutes(app);
	await app.register(registerLabRoutes, { container });
	await registerLeadsRoutes(app);
	/* registerMaxRoutes и registerWhatsappRoutes навешивают внутри себя
     app.addHook("preHandler", ...) с проверкой requireNonDoctorAccess. При
     вызове напрямую с корневым экземпляром хук попадает в корневую область и
     срабатывает на КАЖДОМ запросе всего API, а не только на своих маршрутах.

     Замерено на живом сервере, scratch/probe-doctor-403-scope.mjs: врач,
     разблокировавший смену своим PIN, получал 403 «Доктора не могут
     выполнять это действие: non-doctor mutation» на всё, включая
     /api/health, /api/dashboard, /api/patients и чтение зубной формулы. Без
     токена сотрудника те же маршруты отвечали 200. То есть стоматолог,
     войдя под собой, не мог работать в программе вообще — а зубная формула
     это его основной инструмент.

     app.register создаёт границу инкапсуляции: хук остаётся внутри своего
     модуля. Маршруты внутри объявлены абсолютными путями (/api/max/...,
     /api/whatsapp/...), поэтому префикс не нужен и адреса не меняются. */
	await app.register(registerMaxRoutes);
	await registerSanpinRoutes(app);
	await registerVkRoutes(app);
	await registerWaitlistRoutes(app);
	// registerWhatsappRoutes инкапсулирует канонический вебхук-контур (/api/whatsapp/webhook и /api/v1/webhooks/whatsapp)
	await app.register(registerWhatsappRoutes);
	await registerPatientRoutes(app);
	await registerPhotoBridgeRoutes(app);
	await registerOrthodonticsRoutes(app);
	await registerExportRoutes(app);
	await registerMarketingRoutes(app);
	await registerPricelistRoutes(app);
	await registerScheduleRoutes(app);
	await app.register(registerSettingsRoutes, { container });
	await registerSettingsV2Routes(app);
	registerBootstrapRoutes(app);
	registerCatalogsRoutes(app);
	await registerDoctorPreferencesRoutes(app);
	await registerPayrollRoutes(app);
	await registerStaffRoutes(app);
	await registerStaffChatRoutes(app);
	await registerSpeechRoutes(app);
	await registerSpeechLiveRoutes(app);
	await registerYandexCalendarRoutes(app);
	await registerCalendarSyncRoutes(app);
	await registerClinicWorkflowsRoutes(app);
	await registerSyncRoutes(app);
	await registerSystemRoutes(app);
	// Живые обновления. Раньше плагин не регистрировался вовсе, поэтому
	// /api/ws/schedule отвечал 404, а все wsBroker.broadcast* были пустышками.
	await registerWebsocketRoutes(app);
	await app.register(registerTelegramRoutes, { container });
	await registerTelegramReferralLoyaltyRoutes(app);
	await app.register(registerOmnichannelBotRoutes, { container });
	await registerVisitRoutes(app);
	await registerDicomwebRoutes(app);
	await registerDiagnocatIntegrationRoutes(app);
	await registerAuthRoutes(app);
	await registerAnalyticsRoutes(app);
	await registerAuditRoutes(app);
	await workspaceProfileRoutes(app);
	await registerFlexbeRoutes(app);
	await registerProdoctorovRoutes(app);
	await registerAggregatorsRoutes(app);
	await registerDadataLandingIntegrationRoutes(app);

	// Вторая партия ранее незарегистрированных модулей.
	await registerDiaryRoutes(app);
	await registerEgiszRoutes(app);
	await registerCryptoProNativeRoutes(app);
	// templates.ts нашёл тест routeRegistrationCoverage: полностью готовый
	// CRUD шаблонов приёма (аналог «Шаблонов амбулаторных карт»), при этом
	// apps/web обращается к /api/templates, а маршрута не существовало.
	await registerTemplateRoutes(app);
	await app.register(inventoryRoutes, { prefix: "/api/inventory" });
	await app.register(treatmentConsumablesRoutes, {
		prefix: "/api/treatment-consumables",
	});
	await app.register(portalRoutes, { prefix: "/api/portal", container });
	await app.register(publicBudgetRoutes);
	await app.register(treatmentPlanRoutes);
	await app.register(clinicalBundlesRoutes);
	await app.register(registerExpensesRoutes);
	await app.register(registerBankStatementsRoutes);
	await registerCashboxRoutes(app);
	await registerAccountingPeriodsRoutes(app);
	await registerFinancialPnlRoutes(app);
	await registerPatientRelationshipsRoutes(app);
	await app.register(registerPublicBookingRoutes, {
		prefix: "/api/public/booking",
	});
	await app.register(registerPublicBookingLegacyDoctorsRoutes, {
		prefix: "/api/public-booking",
	});
	await app.register(telephonyRoutes, { prefix: "/api/telephony", container });

	// Сообщения пациентам: справочник шаблонов, очередь отправки, согласия,
	// настройки рассылки и состояние шлюзов.
	await registerCommunicationOutboxRoutes(app);

	// Отчёты руководителю.
	await registerReportRoutes(app);
	await registerManagerReportsRoutes(app);

	// Квитанции о доставке от провайдеров.
	await registerCommunicationReceiptRoutes(app);

	// Подтверждение и отмена приёма пациентом по ссылке из напоминания.
	await registerPublicAppointmentActionRoutes(app);

	// Утренний обзвон: кто подтвердил, до кого напоминание не дошло и кому поэтому надо звонить.
	await registerDayConfirmationRoutes(app);

	// Разбор дублей пациентов.
	await registerPatientDuplicateRoutes(app);

	// Возврат пациентов.
	await registerPatientRecallRoutes(app);

	// Кому предложить окно после отмены.
	await registerWaitlistMatchRoutes(app);

	// Автономный клинический агент DENTE (/api/agent/chat, /api/agent/tools).
	await app.register(registerAgentRoutes);

	// Гарантийные паспорта и публичная верификация QR
	await app.register(registerWarrantyRoutes);

	// Смена врача и авто-закрытие по расписанию (Mandates 8e, 8n)
	await registerShiftRoutes(app);

	// SaaS подписки и офлайн-лицензирование Ed25519 (без блокировки врачебной работы и кассы)
	await registerLicensingRoutes(app);

	// Потоковая отдача тяжёлых ONNX-моделей и демо-DICOM/RVG из apps/api/data/ (Волна F6)
	await registerPublicAssetsRoutes(app);

	// On-demand галерея фонов VisualAtmosphereEngine v2 вне Android APK (Волна V3-F9)
	await registerPublicAtmosphereRoutes(app);

	// Потоковая фоновая музыка клиники и каталог треков без раздувания APK (Волна MA-1/MA-2 Core)
	await registerAmbientMusicRoutes(app);

	// Multi-Branch Network & Franchise HQ (Волна V3-B1)
	await registerNetworkRoutes(app);

	// Digital Dental Lab B2B Exchange (Волна V3-B2, DDL 0318)
	await registerLabExchangeRoutes(app);

	// Real-Time Visit Unit Margin, Smart Supply & ЭДО/УПД (Волна V3-B3, DDL 0319)
	await registerSupplyEdoRoutes(app);

	// Цифровой паспорт имплантата (GS1 UDI), ортодонтические курсы (ст. 32 ЗоЗПП) и гарантийный клиринг (Волна V3-B3B, DDL 0320)
	await registerImplantsAndOrthoRoutes(app);

	// Агрегаторы записи (6 каналов), Automated DMS Clearinghouse, Корпоративные B2B-договоры и СНГ-мультивалютность (Волна V3-B4, DDL 0321)
	await registerV3B4Routes(app);

	// Гибридный флот, автопроверка резервных копий и открытая экосистема (Волна V3-B5, DDL 0322)
	await registerV3B5Routes(app);

	// Native PG18 Analytics Warehouse, Финансовая Броня & Fraud Detection Engine (Волна V3-B6, DDL 0323)
	await registerV3B6Routes(app);

	// Anti-Exfiltration DLP Shield (Волна SEC-6, DDL 0324)
	await registerSec6Routes(app);

	// Revenue Autopilot 2.0, Gap-Filler /api/g/:shortCode & Reputation Shield (Волна R2+R3, DDL 0325)
	await registerPublicGapOfferRoutes(app);
	await registerRevenueAutopilotRoutes(app);

	// MedLegal Shield L2 + L3 (SigningEngine, Frozen PDF, ClinicalEvidenceScorer, Warranty, Judicial Vault)
	await registerMedLegalRoutes(app);

	// Live ModelManifestV2 sync, availability reporting & on-device STT routes
	await registerAiModelsSyncRoutes(app);

	// G1 White-Label PWA, WebPush (0 PHI), APK Build Queue & Ephemeral /demo Sandbox
	await registerWhiteLabelRoutes(app);

	// Horizon-V3F1F2: Mixed VAT 2026, PaymentFiscalSaga, Branch Offline Leases, Fleet Upgrade & Resource Governor
	registerV3F1F2FiscalAndFleetRoutes(app);

	// Wave W18 (DDL 0344): Two-phase PaymentFiscalSaga + MINE-27, 3-branch clearing & streaming acquiring reconciliation
	registerW18FiscalClearingRoutes(app);

	// Horizon-V3-3D: DICOM+STL Registration, All-on-4/6 Biomechanics, Endo/Sinus/Multi-Implant Critics & DENTE-GUIDE-v1
	await registerRadiology3dRoutes(app);

	// Wave V3-A1..A4: DSD 2.0, Ceph Collage Critic (MINE-10), Ortho Monitoring, Gnathology/TMJ
	await registerAestheticOrthoPerioRoutes(app);
}
