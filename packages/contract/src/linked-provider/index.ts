// The internal HTTP interface of a provider of linked tables (02-architecture «The HTTP interface in detail»):
// its JSON Schemas, a check of a value against them, and the conformance kit that checks a
// provider at any base URL. Its fake provider, for tests, is the `./linked-provider/fake` export.

export * from "./conformance.ts";
export * from "./resolution.ts";
export * from "./schemas.ts";
export { assertKnownKeywords, validate } from "./validate.ts";
