// Width-measured KPI typography auto-fit.
// Measures single-line `scrollWidth` vs container `clientWidth` (via ResizeObserver) so values
// with units (e.g. "10,972 kcal") keep full sibling font size whenever they fit, while genuinely
// overflowing strings step down cleanly ("is-long" -> "is-xlong") without ellipsis truncation.

import { useLayoutEffect, useRef, useState } from "react";

type KpiSizeClass = "" | "is-long" | "is-xlong";

export function KpiValue({
  main,
  unit,
  isNull,
  title,
}: {
  readonly main: string;
  readonly unit?: string | undefined;
  readonly isNull: boolean;
  readonly title: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [sizeCls, setSizeCls] = useState<KpiSizeClass>("");

  const fitKey = `${main}\u0000${unit ?? ""}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null || isNull) {
      setSizeCls("");
      return;
    }
    el.dataset["kpiFit"] = fitKey;
    let cancelled = false;
    const fit = () => {
      if (cancelled) return;
      const parent = el.parentElement;
      const parentStyle = parent !== null ? window.getComputedStyle(parent) : null;
      const avail =
        parent !== null && parentStyle !== null && parentStyle.flexDirection === "row"
          ? parent.clientWidth -
            Number.parseFloat(parentStyle.paddingLeft || "0") -
            Number.parseFloat(parentStyle.paddingRight || "0")
          : el.clientWidth;
      if (avail <= 0) return;
      const prevWhiteSpace = el.style.whiteSpace;
      const prevOverflow = el.style.overflow;
      const prevClass = el.className;
      el.style.whiteSpace = "nowrap";
      el.style.overflow = "hidden";

      let chosen: KpiSizeClass = "";
      const tiers: readonly KpiSizeClass[] = ["", "is-long", "is-xlong"];
      for (const tier of tiers) {
        el.className = tier ? `ss-kpi-val num ${tier}` : "ss-kpi-val num";
        if (el.scrollWidth <= avail + 1) {
          chosen = tier;
          break;
        }
        chosen = tier;
      }

      el.className = prevClass;
      el.style.whiteSpace = prevWhiteSpace;
      el.style.overflow = prevOverflow;
      setSizeCls((prev) => (prev === chosen ? prev : chosen));
    };

    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(fit).catch(() => {});
    }
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [fitKey, isNull]);

  const cls = isNull ? "is-null" : sizeCls;
  return (
    <div ref={ref} className={`ss-kpi-val num ${cls}`} title={title}>
      {main}
      {unit !== undefined && unit !== "" && <span className="ss-kpi-unit">{unit}</span>}
    </div>
  );
}
