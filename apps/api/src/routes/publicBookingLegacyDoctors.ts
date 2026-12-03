import type { FastifyInstance } from "fastify";
import { registerPublicBookingDoctorListRoutes } from "./publicBooking/index.js";

/**
 * Legacy compatibility mount (`/api/public-booking`) exposing only the doctor-list
 * aliases actively consumed by `useBookingDoctorsQuery.ts` in `apps/web`.
 */
export const registerPublicBookingLegacyDoctorsRoutes = async (
	server: FastifyInstance,
) => {
	registerPublicBookingDoctorListRoutes(server);
};
