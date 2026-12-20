import type { BusboyConfig } from "@fastify/busboy";
import type {
	FastifyMultipartBaseOptions,
	MultipartFile,
} from "@fastify/multipart";
import type { RateLimitOptions } from "@fastify/rate-limit";

/**
 * Mirrors the module augmentations shipped by hoisted root packages
 * (@fastify/rate-limit@11, @fastify/multipart@10) onto the workspace-nested
 * fastify@5 instance under apps/api/node_modules/fastify (same reason as
 * fastifyWebsocket.d.ts). Signatures and modifiers match the upstream `.d.ts`
 * declarations verbatim so declaration merging stays conflict-free even when
 * fastify is hoisted to the monorepo root.
 */
declare module "fastify" {
	interface FastifyContextConfig {
		rateLimit?: RateLimitOptions | false;
	}

	interface FastifyRequest {
		file: (
			options?: Omit<BusboyConfig, "headers"> | FastifyMultipartBaseOptions,
		) => Promise<MultipartFile | undefined>;
	}
}
