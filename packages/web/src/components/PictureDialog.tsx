// Saving an Artifact as a picture (docs/spec/13-web-viewer/05-browsing.md «Saving it as a picture»): the
// picture as it will be, what is on it, and taking it away. What is saved is the canvas of the preview. The
// places that can hold something else are buttons over it, and never in the picture.

import type { ShownEvaluation, ThemeMode } from "@fluxvita/saveslot-ui";
import type {
  Drawn,
  Layout,
  PictureChart,
  PictureNumber,
  Shape,
} from "@fluxvita/saveslot-ui/picture";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { pictureFile, placed } from "../picture-places.ts";
import { Overlay } from "./Overlay.tsx";

type Drawing = typeof import("@fluxvita/saveslot-ui/picture");
type Kind = Drawn["slots"][number]["kind"];
interface Place {
  readonly kind: Kind;
  readonly index: number;
}
/** IDs in the order of their places. One order for all layouts, so that a choice stays when these change. */
type Order = Readonly<Record<Kind, readonly string[]>>;

interface Props {
  readonly title: string;
  readonly blocks: readonly unknown[];
  readonly evaluation: ShownEvaluation;
  /** The public link; `unread`: it is public, and the link is not known. Absent: it is not public. */
  readonly link?: string | "unread" | undefined;
  /** Something was chosen on the page, which its link does not say. */
  readonly chosen: boolean;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
}

export function PictureDialog(p: Props) {
  const s = getStrings(p.locale);
  const t = s.picture;
  const [drawing, setDrawing] = useState<Drawing | "failed">();
  // Only once it is asked for: the charts and the code's maker are in it.
  const load = () => {
    setDrawing(undefined);
    import("@fluxvita/saveslot-ui/picture").then(setDrawing, () => setDrawing("failed"));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(load, []);
  const back = useRef<() => boolean>(() => false);
  return (
    <Overlay
      label={t.heading}
      centered
      onEscape={() => {
        // The list of what a place can hold first, the dialog from there.
        if (!back.current()) p.onClose();
      }}
      onBackdrop={p.onClose}
    >
      <div className="wv-modal wv-share wv-picture">
        <div className="wv-drawer-head">
          <h2>{t.heading}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={p.onClose}>
            {s.close}
          </button>
        </div>
        {drawing === undefined ? (
          <div className="wv-drawer-body">
            <div className="ss-empty-compact">{s.loading}</div>
          </div>
        ) : drawing === "failed" ? (
          <div className="wv-drawer-body">
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>{t.unloaded}</span>
              <button type="button" className="wv-btn wv-btn-sm" onClick={load}>
                {s.retry}
              </button>
            </div>
          </div>
        ) : (
          <Choices {...p} drawing={drawing} back={back} />
        )}
      </div>
    </Overlay>
  );
}

function Choices({
  drawing,
  back,
  title,
  blocks,
  evaluation,
  link,
  chosen,
  theme,
  locale,
}: Props & { readonly drawing: Drawing; readonly back: { current: () => boolean } }) {
  const t = getStrings(locale).picture;
  const { numbers, charts } = useMemo(() => {
    const has = drawing.pictureContent(blocks, evaluation, locale);
    return { numbers: has.numbers, charts: drawing.smallFirst(has.charts) };
  }, [drawing, blocks, evaluation, locale]);
  const compared = useMemo(() => charts.filter((c) => c.lastYear !== undefined), [charts]);
  const layouts = drawing.layoutsFor(numbers, charts);
  const [layout, setLayout] = useState<Layout | undefined>(
    () => drawing.firstLayout(numbers, charts) ?? layouts[0],
  );
  const [shape, setShape] = useState<Shape>("portrait");
  const [tone, setTone] = useState<ThemeMode>(theme);
  const ids = (of: readonly { readonly id: string }[]) => of.map((x) => x.id);
  const [order, setOrder] = useState<Order>(() => ({
    number: ids(numbers),
    chart: ids(charts),
    compare: ids(compared),
  }));
  const [open, setOpen] = useState<Place>();
  const [drawn, setDrawn] = useState<Drawn>();
  const [told, setTold] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const slots = useRef<HTMLDivElement>(null);
  /** The place whose button the focus goes back to once the list is gone. */
  const [backTo, setBackTo] = useState<Place>();

  const from = { number: numbers, chart: charts, compare: compared } as const;
  const inOrder = <T extends { readonly id: string }>(of: readonly T[], by: readonly string[]) =>
    by.flatMap((id) => of.find((x) => x.id === id) ?? []);
  const code = link === "unread" ? undefined : link;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `inOrder` is made of what is listed
  useEffect(() => {
    if (canvas.current === null || layout === undefined) return;
    setTold("");
    setDrawn(
      drawing.drawPicture(canvas.current, {
        layout,
        shape,
        theme: tone,
        locale,
        title,
        asOf: formatInstantShort(evaluation.at, locale, {
          includeYear: true,
          ...(evaluation.timezone !== undefined ? { timeZone: evaluation.timezone } : {}),
        }),
        numbers: inOrder(numbers, order.number),
        charts:
          layout === "compare" ? inOrder(compared, order.compare) : inOrder(charts, order.chart),
        ...(code !== undefined ? { link: code } : {}),
      }),
    );
  }, [drawing, layout, shape, tone, locale, title, evaluation, numbers, charts, order, code]);

  const places = (drawn?.slots ?? []).filter((x) => from[x.kind].length > 1);
  const same = (a: Place | undefined, b: Place) => a?.kind === b.kind && a.index === b.index;
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the list has gone, and not when drawn
  useEffect(() => {
    if (backTo === undefined) return;
    const i = places.findIndex((x) => same(backTo, x));
    slots.current?.querySelectorAll("button")[i]?.focus();
    setBackTo(undefined);
  }, [backTo]);
  const closeList = () => {
    if (open === undefined) return false;
    setBackTo(open);
    setOpen(undefined);
    return true;
  };
  back.current = closeList;

  if (layout === undefined)
    return (
      <div className="wv-drawer-body">
        <p className="wv-hint-text">{t.nothing}</p>
      </div>
    );

  const png = () =>
    new Promise<Blob>((done, failed) => {
      const made = (b: Blob | null) => (b === null ? failed(new Error("no picture")) : done(b));
      if (canvas.current === null) made(null);
      else canvas.current.toBlob(made, "image/png");
    });
  const file = pictureFile(title, evaluation.at, evaluation.timezone);
  const save = async () => {
    try {
      const url = URL.createObjectURL(await png());
      const a = Object.assign(document.createElement("a"), { href: url, download: file });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setTold(t.saved);
    } catch {
      setTold(t.saveFailed);
    }
  };
  const copy = async () => {
    try {
      // The promise, not what it gives: Safari takes it only from the press itself.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
      setTold(t.copied);
    } catch {
      setTold(t.copyFailed);
    }
  };
  const send = async () => {
    try {
      await navigator.share({ files: [new File([await png()], file, { type: "image/png" })] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setTold(t.sendFailed);
    }
  };

  const percent = (part: number, of: number) => `${(part / of) * 100}%`;
  return (
    <>
      <div className={`wv-drawer-body ${open !== undefined ? "is-choosing" : ""}`}>
        <div className="wv-picture-stage">
          <div className={`wv-picture-paper is-${shape}`}>
            <canvas
              ref={canvas}
              role="img"
              aria-label={t.preview((drawn?.texts ?? []).map((x) => x.text).join(", "))}
            />
            <div ref={slots}>
              {drawn !== undefined &&
                places.map((x) => (
                  <button
                    key={`${x.kind}${x.index}`}
                    type="button"
                    className={`wv-picture-slot is-${x.kind}`}
                    style={{
                      left: percent(x.x, drawn.width),
                      top: percent(x.y, drawn.height),
                      width: percent(x.w, drawn.width),
                      height: percent(x.h, drawn.height),
                    }}
                    aria-label={t.change(
                      x.kind,
                      from[x.kind].find((y) => y.id === order[x.kind][x.index])?.name ?? "",
                    )}
                    aria-expanded={same(open, x)}
                    onClick={() => setOpen({ kind: x.kind, index: x.index })}
                  />
                ))}
            </div>
          </div>
        </div>
        {open !== undefined ? (
          <Choosing
            key={`${open.kind}${open.index}`}
            place={open}
            options={from[open.kind]}
            order={order[open.kind]}
            shown={(drawn?.slots ?? []).filter((x) => x.kind === open.kind).length}
            locale={locale}
            onChoose={(id) =>
              setOrder((was) => ({
                ...was,
                [open.kind]: placed(was[open.kind], open.index, id),
              }))
            }
            onDone={closeList}
          />
        ) : (
          <div className="wv-picture-side">
            {layouts.length > 1 && (
              <Segments
                legend={t.layout}
                options={layouts}
                words={t.layouts}
                value={layout}
                onChange={setLayout}
              />
            )}
            <div className="wv-picture-pair">
              <Segments
                legend={t.shape}
                options={["portrait", "landscape"]}
                words={t.shapes}
                value={shape}
                onChange={setShape}
              />
              <Segments
                legend={t.tone}
                options={["light", "dark"]}
                words={t.tones}
                value={tone}
                onChange={setTone}
              />
            </div>
            {places.length > 0 && <p className="wv-hint-text">{t.canChange}</p>}
            <p className="wv-hint-text">
              {link === undefined ? t.noCode : link === "unread" ? t.codeUnread : t.withCode}
              {code !== undefined && chosen && ` ${t.withCodeChosen}`}
            </p>
            <p className="wv-hint-text">{t.stays}</p>
          </div>
        )}
      </div>
      <div className="wv-drawer-foot wv-picture-foot">
        <span role="status">{told}</span>
        {typeof ClipboardItem !== "undefined" && navigator.clipboard?.write !== undefined && (
          <button type="button" className="wv-btn" onClick={() => void copy()}>
            {t.copy}
          </button>
        )}
        {canSend() && (
          <button type="button" className="wv-btn" onClick={() => void send()}>
            {t.send}
          </button>
        )}
        <button type="button" className="wv-btn wv-btn-primary" onClick={() => void save()}>
          {t.save}
        </button>
      </div>
    </>
  );
}

/** By the system's own sheet: on a phone or a tablet, where a saved file is hard to find again. */
function canSend(): boolean {
  if (!window.matchMedia("(pointer: coarse)").matches) return false;
  return navigator.canShare?.({ files: [new File([], "a.png", { type: "image/png" })] }) === true;
}

function Segments<T extends string>({
  legend,
  options,
  words,
  value,
  onChange,
}: {
  readonly legend: string;
  readonly options: readonly T[];
  readonly words: Readonly<Record<T, string>>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className="wv-segs">
        {options.map((x) => (
          <label key={x}>
            <input type="radio" name={name} checked={x === value} onChange={() => onChange(x)} />
            {words[x]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What one place can hold, where the other choices were. One chosen is on the picture at once. */
function Choosing({
  place,
  options,
  order,
  shown,
  locale,
  onChoose,
  onDone,
}: {
  readonly place: Place;
  readonly options: readonly (PictureNumber | PictureChart)[];
  readonly order: readonly string[];
  /** How many of them the picture has now. */
  readonly shown: number;
  readonly locale: ViewerLocale;
  readonly onChoose: (id: string) => void;
  readonly onDone: () => void;
}) {
  const t = getStrings(locale).picture;
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const now = list.current?.querySelector<HTMLInputElement>("input:checked");
    now?.focus();
    now?.closest("label")?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="wv-picture-side">
      <div className="wv-picture-which">
        <h3 id={id}>{t.which[place.kind]}</h3>
        <button type="button" className="wv-btn wv-btn-sm" onClick={onDone}>
          {t.done}
        </button>
      </div>
      <div ref={list} className="wv-picture-list" role="radiogroup" aria-labelledby={id}>
        {options.map((x) => {
          const at = order.indexOf(x.id);
          const what =
            "value" in x ? [x.value, x.unit].filter(Boolean).join(" ") : t.kinds[x.block.kind];
          return (
            <label key={x.id}>
              <input
                type="radio"
                name={`${id}item`}
                checked={at === place.index}
                onChange={() => onChoose(x.id)}
              />
              <span className="wv-picture-item">
                <span>{x.name}</span>
                <small>
                  {what}
                  {at !== place.index && at < shown && ` · ${t.swaps}`}
                </small>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
