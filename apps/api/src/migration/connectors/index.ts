/**
 * apps/api/src/migration/connectors/index.ts
 *
 * Unified export facade for Wave M4 Read-Only DB, 1C OData, and Cloud API connectors.
 */

export * from "./sqlReadOnlyGuard.js";
export * from "./postgresConnector.js";
export * from "./mssqlConnector.js";
export * from "./firebirdConnector.js";
export * from "./mysqlConnector.js";
export * from "./odata1cConnector.js";
export * from "./cloudApi/rateLimiter.js";
export * from "./cloudApi/ndjsonPullCache.js";
export * from "./cloudApi/dentalproApiConnector.js";
export * from "./cloudApi/stomxApiConnector.js";
export * from "./cloudApi/renovatioApiConnector.js";
export * from "./cloudApi/sqnsApiConnector.js";
export * from "./cloudApi/yclientsAltegioConnector.js";
