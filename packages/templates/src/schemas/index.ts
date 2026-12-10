import { type Locale, type SchemaTable, type TemplateDef, tablesOf } from "./define.ts";
import { BABY_CARE } from "./templates/baby-care.ts";
import { BILLS_SUBSCRIPTIONS } from "./templates/bills-subscriptions.ts";
import {
  CREATOR_PARTNERSHIPS,
  HANDMADE_SHOP,
  RESALE_PROFIT,
  SHOP_ORDERS,
} from "./templates/commerce.ts";
import { CONTENT_STUDIO } from "./templates/content-studio.ts";
import { FOUNDER_RELATIONSHIP_CRM, SOLO_BUSINESS_CRM } from "./templates/crm.ts";
import { FITNESS_LOG } from "./templates/fitness-log.ts";
import { HIRING_TRACKER, JOB_SEARCH } from "./templates/hiring.ts";
import { PROJECT_KEEPER } from "./templates/project-keeper.ts";
import { COMPETITOR_TRACKER, INDUSTRY_TRACKER, RESEARCH_HUB } from "./templates/research.ts";
import { SCHOOL_FAMILY } from "./templates/school-family.ts";

export { type Problem, problemsOf } from "./check.ts";
export type { FieldDef, Locale, SchemaTable, TableDef, TemplateDef, Text } from "./define.ts";
export { fieldDescription, tableDescription, tablesOf } from "./define.ts";

/**
 * The built-in templates' tables (docs/08-template-schema-rules.md), by catalog id. A Slot made from
 * one gets exactly these tables; the blank Slot's starter table is the console's own.
 */
export const BUILTIN_TEMPLATES: readonly TemplateDef[] = [
  FITNESS_LOG,
  BABY_CARE,
  SOLO_BUSINESS_CRM,
  FOUNDER_RELATIONSHIP_CRM,
  CREATOR_PARTNERSHIPS,
  SHOP_ORDERS,
  RESALE_PROFIT,
  HANDMADE_SHOP,
  CONTENT_STUDIO,
  BILLS_SUBSCRIPTIONS,
  RESEARCH_HUB,
  INDUSTRY_TRACKER,
  COMPETITOR_TRACKER,
  JOB_SEARCH,
  HIRING_TRACKER,
  PROJECT_KEEPER,
  SCHOOL_FAMILY,
];

/** A built-in template's tables as kernel schema tables, or null for an id that is not built in. */
export function builtinTables(id: string, locale: Locale): SchemaTable[] | null {
  const template = BUILTIN_TEMPLATES.find((t) => t.id === id);
  return template ? tablesOf(template, locale) : null;
}
