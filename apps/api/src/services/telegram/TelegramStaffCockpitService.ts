/**
 * TelegramStaffCockpitService.ts
 *
 * Канонический фасад мобильного кокпита персонала в Telegram (Staff Dispatcher & Doctor Chairside Cockpit).
 * Декомпозирован в директорию ./staffCockpit/ согласно DAG Layering архитектуре.
 * Сохраняет 100% обратную совместимость для всех импортов в кодовой базе.
 */

export type {
	StaffCockpitRole,
	MedicalSecrecySanitizeResult,
	StaffAuthTokenRecord,
	DoctorEventType,
	DoctorEventPushParams,
	DoctorEventPushResult,
	DoctorMorningDigestResult,
	ExecutiveEveningReportResult,
	ChairOccupancyReportResult,
	HallPatientsReportResult,
	InventoryShortageItem,
	LowInventoryAlertResult,
} from "./staffCockpit/index.js";

export {
	mapUserRoleToStaffCockpitRole,
	formatStaffRoleLabel,
	formatPatientInitials,
	sanitizePhoneForCall,
	sanitizeStaffPushFor323FZ,
	clearInMemoryStaffTokensForTest,
	inMemoryStaffTokens,
	buildStaffRoleMenuKeyboard,
	buildDoctorMorningDigest,
	buildDoctorEventPush,
	buildExecutiveEveningReport,
	buildChairOccupancyReport,
	buildHallPatientsReport,
	buildLowInventoryAlert,
	dispatchDoctorPush,
	TelegramStaffCockpitService,
} from "./staffCockpit/index.js";
