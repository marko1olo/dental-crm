/**
 * routeFactories.ts — Типизированные фабрики Fastify-маршрутов с явным
 * управлением жизненным циклом транзакций PG18 (READ ONLY / READ WRITE / Stream).
 *
 * Все маршруты, зарегистрированные через эти фабрики, автоматически помечаются
 * `config: { tenantTxSelfManaged: true }` для обхода глобального хука `onRoute`.
 */

import type {
	FastifyContextConfig,
	FastifyInstance,
	FastifyReply,
	FastifyRequest,
} from "fastify";
import type { ZodTypeAny, z } from "zod";
import type { TenantDb } from "../db/client.js";
import { runWithStrictUnscopedDbTrap } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { extractIdempotencyKey } from "../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	type BufferedReplyTxExecution,
	executeIdempotentMutationTx,
	executeWithBufferedReplyInTx,
	flushBufferedReplyAfterTx,
	type PermissionRequirement,
	type PrincipalAuthOptions,
	requireVerifiedPrincipal,
	type TenantPermissionRequirement,
	type VerifiedPrincipal,
} from "../security/unifiedAuthPerimeter.js";

type InferOrUndefined<TSchema extends ZodTypeAny | undefined> =
	TSchema extends ZodTypeAny ? z.infer<TSchema> : undefined;

export type RouteFactoryKind =
	| "tenant_query"
	| "tenant_mutation"
	| "stream_route"
	| "public_route"
	| "webhook_route";

export interface FactoryRouteConfig {
	tenantTxSelfManaged: true;
	routeFactoryKind: RouteFactoryKind;
	idempotencySelfManaged?: true | undefined;
}

export interface TenantQueryContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> {
	tx: TenantDb;
	principal: VerifiedPrincipal;
	organizationId: string;
	params: InferOrUndefined<TParams>;
	query: InferOrUndefined<TQuery>;
	body: InferOrUndefined<TBody>;
	request: FastifyRequest;
	req: FastifyRequest;
	reply: FastifyReply;
	/** Планирует асинхронный write-хук (например, аудит 152-ФЗ) строго ПОСЛЕ закрытия READ ONLY транзакции и ДО отправки HTTP-ответа. */
	afterRead: (fn: () => Promise<void>) => void;
}

export interface TenantQueryRouteSpec<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
	TBody extends ZodTypeAny | undefined = undefined,
> {
	method?: "GET" | "HEAD" | "POST" | undefined;
	path: string;
	permission: TenantPermissionRequirement;
	authOptions?: PrincipalAuthOptions | undefined;
	schema?: Record<string, unknown> | undefined;
	paramsSchema?: TParams | undefined;
	querySchema?: TQuery | undefined;
	bodySchema?: TBody | undefined;
	validationErrorCode?: string | undefined;
	validationErrorMessage?:
		| string
		| ((issues: ReadonlyArray<z.ZodIssue>) => string)
		| undefined;
	onHandlerError?:
		| ((
				err: unknown,
				reply: FastifyReply,
				request: FastifyRequest,
		  ) => boolean | Promise<boolean>)
		| undefined;
	handler?: ((ctx: TenantQueryContext<TParams, TQuery, TBody>) => Promise<TResult>) | undefined;
	query?: ((ctx: TenantQueryContext<TParams, TQuery, TBody>) => Promise<TResult>) | undefined;
}

export interface TenantMutationContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> {
	tx: TenantDb;
	principal: VerifiedPrincipal;
	organizationId: string;
	idempotencyKey: string | null;
	params: InferOrUndefined<TParams>;
	query: InferOrUndefined<TQuery>;
	body: InferOrUndefined<TBody>;
	request: FastifyRequest;
	req: FastifyRequest;
	reply: FastifyReply;
}

export interface TenantMutationRouteSpec<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
> {
	method: "POST" | "PUT" | "PATCH" | "DELETE";
	path: string;
	permission: TenantPermissionRequirement;
	authOptions?: PrincipalAuthOptions | undefined;
	bodyLimit?: number | undefined;
	schema?: Record<string, unknown> | undefined;
	idempotency?:
		| "required_header"
		| "optional_header"
		| "exempt_idempotent_put_or_delete"
		| "domain_managed"
		| undefined;
	/**
	 * Optional sanitizer applied only to the idempotency cache copy (PG18 + RAM).
	 * Prevents one-time credentials (tempPin, invite tokens) from persisting on disk/RAM.
	 */
	redactResponseForIdempotency?: ((response: unknown) => unknown) | undefined;
	paramsSchema?: TParams | undefined;
	querySchema?: TQuery | undefined;
	bodySchema?: TBody | undefined;
	validationErrorCode?: string | undefined;
	validationErrorMessage?:
		| string
		| ((issues: ReadonlyArray<z.ZodIssue>) => string)
		| undefined;
	/**
	 * Вызывается строго ПОСЛЕ отката транзакции PG18 (`withTenantWriteCtx`) и
	 * очистки in-memory записи идемпотентности.
	 * Ошибки, требующие `ROLLBACK` (включая доменные `400`/`404`/`409`/`422`),
	 * ОБЯЗАНЫ выбрасываться из `handler`/`execute` и обрабатываться здесь через
	 * `await reply.code(...).send(...)` + `return true`.
	 * Не перехватывайте исключения с `return reply.code(4xx)` внутри `handler`,
	 * если до этого были записи в `tx` (исключение — намеренная фиксация
	 * статуса ошибки/повторной авторизации вроде `yandexCalendar.ts:569-649`).
	 */
	onHandlerError?:
		| ((err: unknown, reply: FastifyReply) => boolean | Promise<boolean>)
		| undefined;
	handler?: ((
		ctx: TenantMutationContext<TParams, TQuery, TBody>,
	) => Promise<TResult>) | undefined;
	execute?: ((
		ctx: TenantMutationContext<TParams, TQuery, TBody>,
	) => Promise<TResult>) | undefined;
}

export type { VerifiedPrincipal };

export type TenantTxRunner = <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;

export interface StreamRouteContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> {
	principal: VerifiedPrincipal;
	organizationId: string;
	runReadTx: TenantTxRunner;
	runWriteTx: TenantTxRunner;
	params: InferOrUndefined<TParams>;
	query: InferOrUndefined<TQuery>;
	body: InferOrUndefined<TBody>;
	request: FastifyRequest;
	reply: FastifyReply;
}

export type TenantStreamRouteContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> = StreamRouteContext<TParams, TQuery, TBody>;

export type TenantStreamHandlerContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> = StreamRouteContext<TParams, TQuery, TBody>;

export interface TenantStreamRouteSpec<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
> {
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	path: string;
	permission: TenantPermissionRequirement;
	authOptions?: PrincipalAuthOptions | undefined;
	bodyLimit?: number | undefined;
	schema?: Record<string, unknown> | undefined;
	paramsSchema?: TParams | undefined;
	querySchema?: TQuery | undefined;
	bodySchema?: TBody | undefined;
	validationErrorCode?: string | undefined;
	validationErrorMessage?: string | undefined;
	idempotencySelfManaged?: boolean | undefined;
	handler: (
		ctx: StreamRouteContext<TParams, TQuery, TBody>,
	) => Promise<TResult>;
}

export interface PublicRouteContext<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
> {
	params: InferOrUndefined<TParams>;
	query: InferOrUndefined<TQuery>;
	body: InferOrUndefined<TBody>;
	request: FastifyRequest;
	reply: FastifyReply;
}

export interface PublicRouteSpec<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
> {
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	path: string;
	reason?: string | undefined;
	bodyLimit?: number | undefined;
	schema?: Record<string, unknown> | undefined;
	rateLimit?: FastifyContextConfig["rateLimit"] | undefined;
	paramsSchema?: TParams | undefined;
	querySchema?: TQuery | undefined;
	bodySchema?: TBody | undefined;
	validationErrorCode?: string | undefined;
	validationErrorMessage?: string | undefined;
	idempotencySelfManaged?: boolean | undefined;
	handler: (
		ctx: PublicRouteContext<TParams, TQuery, TBody>,
	) => Promise<TResult>;
}

export interface WebhookRouteContext<
	TParams extends ZodTypeAny | undefined,
	TQuery extends ZodTypeAny | undefined,
	TBody extends ZodTypeAny | undefined,
> {
	params: InferOrUndefined<TParams>;
	query: InferOrUndefined<TQuery>;
	body: InferOrUndefined<TBody>;
	runTenantReadTx: <T>(
		organizationId: string,
		fn: (tx: TenantDb) => Promise<T>,
	) => Promise<T>;
	runTenantWriteTx: <T>(
		organizationId: string,
		fn: (tx: TenantDb) => Promise<T>,
	) => Promise<T>;
	request: FastifyRequest;
	reply: FastifyReply;
}

export interface WebhookRouteSpec<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
> {
	method: "GET" | "POST";
	path: string;
	bodyLimit?: number | undefined;
	verifySignature?:
		| ((request: FastifyRequest, reply: FastifyReply) => Promise<boolean> | boolean)
		| undefined;
	paramsSchema?: TParams | undefined;
	querySchema?: TQuery | undefined;
	bodySchema?: TBody | undefined;
	validationErrorCode?: string | undefined;
	validationErrorMessage?: string | undefined;
	idempotencySelfManaged?: boolean | undefined;
	handler: (
		ctx: WebhookRouteContext<TParams, TQuery, TBody>,
	) => Promise<TResult>;
}

function parseSchemaOrReply<TSchema extends ZodTypeAny | undefined>(
	schema: TSchema | undefined,
	rawInput: unknown,
	reply: FastifyReply,
	errorCode?: string,
	errorMessage?: string | ((issues: ReadonlyArray<z.ZodIssue>) => string),
): { ok: true; data: InferOrUndefined<TSchema> } | { ok: false } {
	if (!schema) {
		return { ok: true, data: undefined as InferOrUndefined<TSchema> };
	}
	const parsed = schema.safeParse(rawInput ?? {});
	if (!parsed.success) {
		const resolvedMessage =
			typeof errorMessage === "function"
				? errorMessage(parsed.error.issues)
				: (errorMessage ?? "Некорректные параметры запроса.");
		reply.code(400).send({
			error: errorCode ?? "ValidationError",
			message: resolvedMessage,
			issues: parsed.error.issues,
		});
		return { ok: false };
	}
	return { ok: true, data: parsed.data as InferOrUndefined<TSchema> };
}

function finalizeFactoryResponse(
	reply: FastifyReply,
	result: unknown,
	wasReplySendCalled: boolean,
): unknown {
	if (wasReplySendCalled || reply.sent || result === reply) {
		return reply;
	}
	if (result !== undefined) {
		return reply.send(result);
	}
	return reply;
}

async function runScopedTxWithBufferedReply<T>(
	reply: FastifyReply,
	runTx: (
		fn: (tx: TenantDb) => Promise<BufferedReplyTxExecution<T>>,
	) => Promise<BufferedReplyTxExecution<T>>,
	fn: (tx: TenantDb) => Promise<T>,
): Promise<T> {
	const buffered = await runTx((tx) =>
		executeWithBufferedReplyInTx(reply, () => fn(tx)),
	);
	if (!reply.sent && buffered.handlerCalledSend) {
		if (buffered.hasCapturedPayload) {
			reply.send(buffered.capturedPayload);
		} else {
			reply.send();
		}
	}
	return buffered.rawResult;
}

export function defineTenantQuery<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
	TBody extends ZodTypeAny | undefined = undefined,
>(
	app: FastifyInstance,
	spec: TenantQueryRouteSpec<TParams, TQuery, TResult, TBody>,
): void {
	app.route({
		method: spec.method ?? "GET",
		url: spec.path,
		...(spec.schema !== undefined ? { schema: spec.schema } : {}),
		config: {
			tenantTxSelfManaged: true,
			routeFactoryKind: "tenant_query",
		} satisfies FactoryRouteConfig,
		handler: async (request, reply) => {
			let sendCalled = false;
			const origSend = reply.send.bind(reply);
			reply.send = ((...args: Parameters<typeof origSend>) => {
				sendCalled = true;
				origSend(...args);
				return reply;
			});
			try {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					spec.permission,
					spec.authOptions,
				);
				if (!principal) return reply;

				const paramsRes = parseSchemaOrReply(
					spec.paramsSchema,
					request.params,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!paramsRes.ok) return reply;

				const queryRes = parseSchemaOrReply(
					spec.querySchema,
					request.query,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!queryRes.ok) return reply;

				const bodyRes = parseSchemaOrReply(
					spec.bodySchema,
					request.body,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!bodyRes.ok) return reply;

				const queryFn = spec.handler ?? spec.query;
				if (!queryFn) {
					throw new Error(
						`TenantQueryRouteSpec for ${spec.path} must define either handler or query`,
					);
				}
				const afterReadHooks: Array<() => Promise<void>> = [];
				let buffered: BufferedReplyTxExecution<TResult>;
				try {
					buffered = await withTenantReadCtx(
						principal.organizationId,
						(tx) =>
							executeWithBufferedReplyInTx(reply, () =>
								queryFn({
									tx,
									principal,
									organizationId: principal.organizationId,
									params: paramsRes.data,
									query: queryRes.data,
									body: bodyRes.data,
									request,
									req: request,
									reply,
									afterRead: (fn) => {
										afterReadHooks.push(fn);
									},
								}),
							),
					);
				} catch (err) {
					if (
						spec.onHandlerError &&
						(await spec.onHandlerError(err, reply, request))
					) {
						return sendCalled || reply.sent ? reply : undefined;
					}
					throw err;
				}

				for (const hook of afterReadHooks) {
					await hook();
				}

				flushBufferedReplyAfterTx(reply, buffered, sendCalled);
				return sendCalled || reply.sent ? reply : undefined;
			} finally {
				reply.send = origSend;
			}
		},
	});
}

export function defineTenantMutation<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
>(
	app: FastifyInstance,
	spec: TenantMutationRouteSpec<TParams, TQuery, TBody, TResult>,
): void {
	app.route({
		method: spec.method,
		url: spec.path,
		...(spec.bodyLimit !== undefined ? { bodyLimit: spec.bodyLimit } : {}),
		...(spec.schema !== undefined ? { schema: spec.schema } : {}),
		config: {
			tenantTxSelfManaged: true,
			routeFactoryKind: "tenant_mutation",
		} satisfies FactoryRouteConfig,
		handler: async (request, reply) => {
			let sendCalled = false;
			const origSend = reply.send.bind(reply);
			reply.send = ((...args: Parameters<typeof origSend>) => {
				sendCalled = true;
				origSend(...args);
				return reply;
			});
			try {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					spec.permission,
					spec.authOptions,
				);
				if (!principal) return reply;

				const paramsRes = parseSchemaOrReply(
					spec.paramsSchema,
					request.params,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!paramsRes.ok) return reply;

				const queryRes = parseSchemaOrReply(
					spec.querySchema,
					request.query,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!queryRes.ok) return reply;

				const bodyRes = parseSchemaOrReply(
					spec.bodySchema,
					request.body,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!bodyRes.ok) return reply;

				const requireHeader =
					(spec.idempotency ?? "required_header") === "required_header";

				const mutationFn = spec.handler ?? spec.execute;
				if (!mutationFn) {
					throw new Error(
						`TenantMutationRouteSpec for ${spec.path} must define either handler or execute`,
					);
				}

				try {
					if (spec.idempotency === "domain_managed") {
						const domainKey = extractIdempotencyKey(request) ?? null;
						const buffered = await withTenantWriteCtx(
							principal.organizationId,
							(tx) =>
								executeWithBufferedReplyInTx(reply, () =>
									mutationFn({
										tx,
										principal,
										organizationId: principal.organizationId,
										idempotencyKey: domainKey,
										params: paramsRes.data,
										query: queryRes.data,
										body: bodyRes.data,
										request,
										req: request,
										reply,
									}),
								),
						);
						flushBufferedReplyAfterTx(reply, buffered, sendCalled);
						return sendCalled || reply.sent ? reply : undefined;
					}

					await executeIdempotentMutationTx({
						request,
						reply,
						organizationId: principal.organizationId,
						requireHeader,
						...(spec.redactResponseForIdempotency !== undefined
							? { redactResponseForIdempotency: spec.redactResponseForIdempotency }
							: {}),
						execute: (tx, idempotencyKey) =>
							mutationFn({
								tx,
								principal,
								organizationId: principal.organizationId,
								idempotencyKey,
								params: paramsRes.data,
								query: queryRes.data,
								body: bodyRes.data,
								request,
								req: request,
								reply,
							}),
					});
					return sendCalled || reply.sent ? reply : undefined;
				} catch (err) {
					if (spec.onHandlerError && (await spec.onHandlerError(err, reply))) {
						return sendCalled || reply.sent ? reply : undefined;
					}
					throw err;
				}
			} finally {
				reply.send = origSend;
			}
		},
	});
}

export function defineStreamRoute<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
>(
	app: FastifyInstance,
	spec: TenantStreamRouteSpec<TParams, TQuery, TBody, TResult>,
): void {
	app.route({
		method: spec.method,
		url: spec.path,
		...(spec.bodyLimit !== undefined ? { bodyLimit: spec.bodyLimit } : {}),
		...(spec.schema !== undefined ? { schema: spec.schema } : {}),
		config: {
			tenantTxSelfManaged: true,
			routeFactoryKind: "stream_route",
			...(spec.idempotencySelfManaged ? { idempotencySelfManaged: true } : {}),
		} satisfies FactoryRouteConfig,
		handler: async (request, reply) => {
			let sendCalled = false;
			const origSend = reply.send.bind(reply);
			reply.send = ((...args: Parameters<typeof origSend>) => {
				sendCalled = true;
				origSend(...args);
				return reply;
			});
			try {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					spec.permission,
					spec.authOptions,
				);
				if (!principal) return reply;

				const paramsRes = parseSchemaOrReply(
					spec.paramsSchema,
					request.params,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!paramsRes.ok) return reply;

				const queryRes = parseSchemaOrReply(
					spec.querySchema,
					request.query,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!queryRes.ok) return reply;

				const bodyRes = parseSchemaOrReply(
					spec.bodySchema,
					request.body,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!bodyRes.ok) return reply;

				const orgId = principal.organizationId;
				const result = await runWithStrictUnscopedDbTrap(() =>
					spec.handler({
						principal,
						organizationId: orgId,
						runReadTx: (fn) =>
							runScopedTxWithBufferedReply(
								reply,
								(wrapped) => withTenantReadCtx(orgId, wrapped),
								fn,
							),
						runWriteTx: (fn) =>
							runScopedTxWithBufferedReply(
								reply,
								(wrapped) => withTenantWriteCtx(orgId, wrapped),
								fn,
							),
						params: paramsRes.data,
						query: queryRes.data,
						body: bodyRes.data,
						request,
						reply,
					}),
				);

				return finalizeFactoryResponse(reply, result, sendCalled);
			} finally {
				reply.send = origSend;
			}
		},
	});
}

export function definePublicRoute<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
>(
	app: FastifyInstance,
	spec: PublicRouteSpec<TParams, TQuery, TBody, TResult>,
): void {
	app.route({
		method: spec.method,
		url: spec.path,
		...(spec.bodyLimit !== undefined ? { bodyLimit: spec.bodyLimit } : {}),
		...(spec.schema !== undefined ? { schema: spec.schema } : {}),
		config: {
			tenantTxSelfManaged: true,
			routeFactoryKind: "public_route",
			...(spec.rateLimit !== undefined ? { rateLimit: spec.rateLimit } : {}),
			...(spec.idempotencySelfManaged ? { idempotencySelfManaged: true } : {}),
		} satisfies FactoryRouteConfig,
		handler: async (request, reply) => {
			let sendCalled = false;
			const origSend = reply.send.bind(reply);
			reply.send = ((...args: Parameters<typeof origSend>) => {
				sendCalled = true;
				origSend(...args);
				return reply;
			});
			try {
				const paramsRes = parseSchemaOrReply(
					spec.paramsSchema,
					request.params,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!paramsRes.ok) return reply;

				const queryRes = parseSchemaOrReply(
					spec.querySchema,
					request.query,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!queryRes.ok) return reply;

				const bodyRes = parseSchemaOrReply(
					spec.bodySchema,
					request.body,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!bodyRes.ok) return reply;

				const result = await runWithStrictUnscopedDbTrap(() =>
					spec.handler({
						params: paramsRes.data,
						query: queryRes.data,
						body: bodyRes.data,
						request,
						reply,
					}),
				);

				return finalizeFactoryResponse(reply, result, sendCalled);
			} finally {
				reply.send = origSend;
			}
		},
	});
}

export function defineWebhookRoute<
	TParams extends ZodTypeAny | undefined = undefined,
	TQuery extends ZodTypeAny | undefined = undefined,
	TBody extends ZodTypeAny | undefined = undefined,
	TResult = unknown,
>(
	app: FastifyInstance,
	spec: WebhookRouteSpec<TParams, TQuery, TBody, TResult>,
): void {
	app.route({
		method: spec.method,
		url: spec.path,
		...(spec.bodyLimit !== undefined ? { bodyLimit: spec.bodyLimit } : {}),
		config: {
			tenantTxSelfManaged: true,
			routeFactoryKind: "webhook_route",
			...(spec.idempotencySelfManaged ? { idempotencySelfManaged: true } : {}),
		} satisfies FactoryRouteConfig,
		handler: async (request, reply) => {
			let sendCalled = false;
			const origSend = reply.send.bind(reply);
			reply.send = ((...args: Parameters<typeof origSend>) => {
				sendCalled = true;
				origSend(...args);
				return reply;
			});
			try {
				if (spec.verifySignature) {
					const sigOk = await spec.verifySignature(request, reply);
					if (!sigOk) return reply;
				}

				const paramsRes = parseSchemaOrReply(
					spec.paramsSchema,
					request.params,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!paramsRes.ok) return reply;

				const queryRes = parseSchemaOrReply(
					spec.querySchema,
					request.query,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!queryRes.ok) return reply;

				const bodyRes = parseSchemaOrReply(
					spec.bodySchema,
					request.body,
					reply,
					spec.validationErrorCode,
					spec.validationErrorMessage,
				);
				if (!bodyRes.ok) return reply;

				const result = await runWithStrictUnscopedDbTrap(() =>
					spec.handler({
						params: paramsRes.data,
						query: queryRes.data,
						body: bodyRes.data,
						runTenantReadTx: (organizationId, fn) =>
							runScopedTxWithBufferedReply(
								reply,
								(wrapped) => withTenantReadCtx(organizationId, wrapped),
								fn,
							),
						runTenantWriteTx: (organizationId, fn) =>
							runScopedTxWithBufferedReply(
								reply,
								(wrapped) => withTenantWriteCtx(organizationId, wrapped),
								fn,
							),
						request,
						reply,
					}),
				);

				return finalizeFactoryResponse(reply, result, sendCalled);
			} finally {
				reply.send = origSend;
			}
		},
	});
}
