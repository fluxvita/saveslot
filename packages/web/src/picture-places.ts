// What is where on a picture of an Artifact, and the name of its file (components/PictureDialog.tsx).

/** `id` at `index`; what was there goes where `id` was, so that nothing is on the picture twice. */
export function placed(order: readonly string[], index: number, id: string): readonly string[] {
  const out = [...order];
  const from = out.indexOf(id);
  const was = out[index];
  if (from < 0 || was === undefined) return order;
  out[index] = id;
  out[from] = was;
  return out;
}

/** A name for the file, of the title and the day the data is of: without what a file's name cannot have. */
export function pictureFile(title: string, at: string, timeZone?: string): string {
  const name = [...title.replace(/[\s\p{Cc}\p{Cf}\\/:*?"<>|]+/gu, " ").trim()]
    .slice(0, 40)
    .join("");
  return `${name.replace(/^[. ]+|[. ]+$/g, "") || "SaveSlot"} ${dayOf(at, timeZone)}.png`;
}

/** The day the picture itself says, as `YYYY-MM-DD`: in the time zone of the data (`formatInstantShort`). */
function dayOf(at: string, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      dateStyle: "short",
      ...(timeZone !== undefined ? { timeZone } : {}),
    }).format(new Date(at));
  } catch {
    return at.slice(0, 10); // A zone this browser does not know: the picture has the instant as it came.
  }
}
