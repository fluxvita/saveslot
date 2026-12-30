// Tabs as the ARIA pattern has them: one of them in the tab order, the arrow keys, Home and End move
// between them, and each names the panel it shows.

import { type KeyboardEvent, type ReactNode, useId } from "react";

export interface TabItem<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly count?: number | undefined;
}

export function Tabs<K extends string>({
  label,
  items,
  active,
  onChange,
  look = "tabs",
  before,
  after,
  children,
}: {
  readonly label: string;
  readonly items: readonly TabItem<K>[];
  readonly active: K;
  readonly onChange: (key: K) => void;
  readonly look?: "tabs" | "pills";
  /** On the line of the tabs, at either side of them. */
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  /** The panel of the active tab. */
  readonly children: ReactNode;
}) {
  const id = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = items.findIndex((i) => i.key === active);
    const to =
      e.key === "ArrowRight"
        ? (at + 1) % items.length
        : e.key === "ArrowLeft"
          ? (at - 1 + items.length) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : undefined;
    const item = to === undefined ? undefined : items[to];
    if (item === undefined) return;
    e.preventDefault();
    onChange(item.key);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to ?? 0]?.focus();
  };
  const classOf = (on: boolean) =>
    look === "tabs"
      ? `wv-subtab ${on ? "is-active" : ""}`
      : `wv-btn wv-btn-sm ${on ? "wv-btn-primary" : ""}`;
  const list = (
    <div
      className={look === "tabs" ? "wv-subtabs" : "wv-mode-pills"}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="tab"
          id={`${id}-${item.key}`}
          aria-selected={item.key === active}
          aria-controls={item.key === active ? `${id}-panel` : undefined}
          tabIndex={item.key === active ? 0 : -1}
          className={classOf(item.key === active)}
          onClick={() => onChange(item.key)}
        >
          <span>{item.label}</span>
          {item.count !== undefined && <span className="wv-subtab-count num">{item.count}</span>}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {before === undefined && after === undefined ? (
        list
      ) : (
        <div className="wv-tabs-line">
          {before}
          {list}
          {after}
        </div>
      )}
      <div
        id={`${id}-panel`}
        className="wv-tabpanel"
        role="tabpanel"
        aria-labelledby={`${id}-${active}`}
      >
        {children}
      </div>
    </>
  );
}
