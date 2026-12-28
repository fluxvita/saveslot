// An Artifact as a host shows it: the parameter bar with the data's time and its refresh, then the
// blocks (12-artifacts). It takes the Spec and an evaluation the host fetched with its own
// credentials, and emits the parameters chosen, a refresh and a pending item to open; it fetches nothing. It gives the
// parameter bar no `key`: to drop the custom ranges being typed (when it switches Artifacts, say),
// give the ArtifactView itself a new `key`.

import type { ArtifactEvaluation, ParamValue } from "@fluxvita/saveslot-contract";
import { useMemo } from "react";
import { ArtifactBlocks } from "./blocks/ArtifactBlocks.tsx";
import {
  type ArtifactStyle,
  normalizeArtifactStyle,
  type ThemeMode,
} from "./blocks/chart-theme.ts";
import { getStrings, normalizeLocale, type ViewerLocale } from "./i18n.ts";
import { Freshness, ParamsBar, paramsDeclared } from "./params.tsx";

export function ArtifactView({
  spec,
  evaluation,
  chosen,
  unchangedAt,
  refreshing = false,
  locale: given,
  theme,
  artifactStyle: givenStyle,
  onParamsChange,
  onRefresh,
  onOpenPendingItem,
}: {
  /** The Spec as the Artifact holds it. */
  readonly spec: Record<string, unknown>;
  /** The evaluation to show; `null` while the first one is being fetched. */
  readonly evaluation: ArtifactEvaluation | null;
  /** The parameter values chosen so far. */
  readonly chosen?: Readonly<Record<string, ParamValue>>;
  /** When a refresh last found the data unchanged. */
  readonly unchangedAt?: Date;
  readonly refreshing?: boolean;
  readonly locale: ViewerLocale;
  readonly theme: ThemeMode;
  /** Visual presentation preset (`default` | `montra` | `stub` | `brutalist`). */
  readonly artifactStyle?: ArtifactStyle | undefined;
  readonly onParamsChange: (params: Record<string, ParamValue>) => void;
  readonly onRefresh: () => void;
  /**
   * A pending item to open, by its ID, from a block's data marks: the host opens it where it shows
   * its pending items. Without it, the marks' item IDs are text.
   */
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
}) {
  // A locale the components do not have (a host's mistake) is English.
  const locale = normalizeLocale(given);
  const style = normalizeArtifactStyle(givenStyle);
  const s = getStrings(locale);
  const hasParams = useMemo(() => paramsDeclared(spec).length > 0, [spec]);
  const blocks = Array.isArray(spec["blocks"]) ? spec["blocks"] : [];
  const freshness = (
    <Freshness
      evaluation={evaluation}
      {...(unchangedAt !== undefined ? { unchangedAt } : {})}
      refreshing={refreshing}
      locale={locale}
      onRefresh={onRefresh}
    />
  );
  return (
    <div
      className="ss-artifact-view"
      {...(style !== "default" ? { "data-artifact-style": style } : {})}
    >
      {hasParams ? (
        <div className="wv-controls-strip">
          <ParamsBar
            spec={spec}
            evaluation={evaluation}
            {...(chosen !== undefined ? { chosen } : {})}
            locale={locale}
            onChange={onParamsChange}
          />
          {freshness}
        </div>
      ) : (
        freshness
      )}
      {evaluation !== null ? (
        <ArtifactBlocks
          rawBlocks={blocks}
          evaluation={evaluation}
          mode={theme}
          artifactStyle={style}
          locale={locale}
          specVersion={spec["spec_version"]}
          onOpenPendingItem={onOpenPendingItem}
        />
      ) : (
        <div className="ss-empty-compact">{s.loading}</div>
      )}
    </div>
  );
}
