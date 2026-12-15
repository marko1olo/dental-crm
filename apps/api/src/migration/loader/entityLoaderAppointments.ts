/**
 * Загрузка записей расписания [50] (с авто-ретраем `23P01` GIST overbooking для исторических слотов)
 * и клинических приёмов [60] (`visits` + `visit_diaries` с `isLocked: true` и `doctorId` + `egisz_multiple_diagnoses`).
 * Layer 2: Appointments & Visits Entity Loaders (Facade).
 */

export { loadAppointments } from "./appointmentsModules/appointmentsLoader.js";
export { loadVisits } from "./appointmentsModules/visitsLoader.js";
