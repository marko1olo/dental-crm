/**
 * staffCockpit/digestBuilders.ts — Thin facade for staff Telegram cockpit digests & reports (W23-E).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./digestModules/*`.
 */

export {
	buildDoctorEventPush,
	buildStaffRoleMenuKeyboard,
} from "./digestModules/digestTimeAndKeyboard.pure.js";
export {
	buildChairOccupancyReport,
	buildDoctorMorningDigest,
	buildExecutiveEveningReport,
	buildHallPatientsReport,
	buildLowInventoryAlert,
} from "./digestModules/digestService.js";
