import type { FastifyInstance } from "fastify";
import { registerImplantPassportRoutes } from "./implantsRoutes.js";
import { registerOrthoCoursesRoutes } from "./orthoCoursesRoutes.js";

export async function registerImplantsAndOrthoRoutes(
	app: FastifyInstance,
): Promise<void> {
	await registerImplantPassportRoutes(app);
	await registerOrthoCoursesRoutes(app);
}
