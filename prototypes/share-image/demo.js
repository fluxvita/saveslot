// The demo's page and its preview. Everything in the data is made up.
const $ = (id) => document.getElementById(id);
const months = (values) => values.map((v, i) => [`${i + 1} 月`, v]);
const pace = (v) => `${Math.floor(v / 60)}′${String(v % 60).padStart(2, "0")}″`;

const NUMBERS = [
  { id: "km", name: "总里程", value: "1,284", unit: "公里" },
  { id: "runs", name: "次数", value: "156", unit: "次" },
  { id: "pace", name: "平均配速", value: "5′42″", unit: "每公里" },
  { id: "hours", name: "总时长", value: "122", unit: "小时" },
  { id: "longest", name: "最长一次", value: "32.4", unit: "公里" },
  { id: "climb", name: "累计爬升", value: "8,640", unit: "米" },
];
const CHARTS = [
  {
    id: "km",
    name: "每月公里数",
    kind: "bars",
    unit: "公里",
    points: months([62, 71, 98, 104, 118, 121, 96, 88, 127, 142, 131, 126]),
    period: "2026 年",
    before: { name: "2025 年", points: months([40, 52, 70, 81, 90, 95, 77, 66, 92, 101, 88, 84]) },
  },
  {
    id: "kind",
    name: "按训练类型",
    kind: "ranked",
    unit: "公里",
    points: [
      ["轻松跑", 702],
      ["长距离", 356],
      ["节奏跑", 148],
      ["间歇", 78],
    ],
  },
  {
    id: "hours",
    name: "每月时长",
    kind: "bars",
    unit: "小时",
    points: months([6, 7, 9, 10, 11, 12, 9, 8, 12, 13, 13, 12]),
    period: "2026 年",
    before: { name: "2025 年", points: months([4, 5, 7, 8, 9, 9, 8, 6, 9, 10, 8, 8]) },
  },
  {
    id: "pace",
    name: "每月平均配速",
    kind: "line",
    unit: "每公里",
    format: pace,
    points: months([358, 355, 352, 349, 346, 344, 347, 348, 340, 334, 332, 330]),
  },
  {
    id: "runs",
    name: "每月次数",
    kind: "bars",
    unit: "次",
    points: months([9, 10, 12, 13, 14, 14, 12, 11, 15, 16, 15, 15]),
  },
  {
    id: "heart",
    name: "每月平均心率",
    kind: "line",
    unit: "次/分",
    points: months([152, 151, 151, 149, 150, 148, 151, 152, 147, 146, 145, 146]),
  },
  {
    id: "weekday",
    name: "星期几跑得多",
    kind: "ranked",
    unit: "次",
    points: [
      ["周六", 38],
      ["周四", 26],
      ["周日", 26],
      ["周二", 24],
      ["周三", 20],
      ["周一", 12],
      ["周五", 10],
    ],
  },
  {
    id: "route",
    name: "按路线",
    kind: "ranked",
    unit: "公里",
    points: [
      ["河滨步道", 512],
      ["体育公园", 388],
      ["环湖", 246],
      ["其他", 138],
    ],
  },
];
const KINDS = { bars: "柱状图", line: "折线图", ranked: "条形图" };
const without = ({ before, period, ...c }) => c;
const PAGES = {
  full: { title: "2026 年跑步记录", numbers: NUMBERS, charts: CHARTS },
  noYear: { title: "2026 年跑步记录", numbers: NUMBERS, charts: CHARTS.map(without) },
  one: {
    title: "2026 年跑步记录",
    numbers: NUMBERS.slice(0, 1),
    charts: CHARTS.slice(0, 1).map(without),
  },
  long: {
    title: "2026 年跑步记录与马拉松备赛计划 Marathon training log, all routes and shoes included",
    numbers: NUMBERS.map((n) => ({
      ...n,
      name: `${n.name}（不含跑步机与热身放松）`,
      value: n.id === "km" ? "1,284,000.25" : n.value,
    })),
    charts: CHARTS.map((c) => ({
      ...c,
      name: `${c.name}，不含跑步机、热身与放松，按出发当天的日期算在一起`,
      points:
        c.kind === "ranked"
          ? c.points.map(([l, v]) => [
              `${l} from the north gate to the old bridge and back again`,
              v,
            ])
          : c.points,
    })),
  },
};

// ---- what is chosen ----
let page;
/** Ids in the order of their places. One order for all layouts, so that a choice stays when these change. */
let chosen;
const byId = (list, ids) => ids.map((id) => list.find((x) => x.id === id));
const value = (name) => document.querySelector(`[name=${name}]:checked`)?.value;
const comparable = () => page.charts.filter((c) => c.before !== undefined);
/** What can be in the place of a slot. */
const optionsOf = (kind) =>
  kind === "number" ? page.numbers : kind === "chart" ? page.charts : comparable();
const orderOf = (kind) =>
  kind === "number" ? chosen.numbers : kind === "chart" ? chosen.charts : chosen.compared;
/** How many of a kind the layout shows. */
const shownOf = (kind) => (value("layout") !== "overview" ? 1 : kind === "number" ? 3 : 2);

/** Puts `id` at `index`. What was there goes where `id` was, so nothing is on the picture twice. */
function put(kind, index, id) {
  const order = orderOf(kind);
  const from = order.indexOf(id);
  [order[index], order[from]] = [order[from], order[index]];
}

let drawn;
function draw() {
  const isPublic = $("public").value === "yes";
  drawn = drawPicture($("picture"), {
    layout: value("layout"),
    shape: value("shape"),
    theme: value("theme"),
    title: page.title,
    asOf: "2026-12-31 18:00",
    numbers: byId(page.numbers, chosen.numbers),
    charts: byId(page.charts, chosen.charts),
    compared: byId(page.charts, chosen.compared)[0],
    code: isPublic ? DEMO_CODE : undefined,
  });
  $("paper").style.setProperty("--ratio", drawn.width / drawn.height);
  $("picture").setAttribute("aria-label", `图片预览：${drawn.texts.map((t) => t.text).join("，")}`);
  $("code").textContent = isPublic
    ? "二维码是这个页面的公开链接，扫了能看到最新数据。"
    : "这个页面没有公开，图上不放二维码。";
  $("told").textContent = "";
  placeSlots();
}

// ---- the places, over the picture and not in it ----
let open;
const nameOf = { number: "数字", chart: "图", compare: "对比" };
function placeSlots() {
  // The buttons are kept while the places are the same: one of them may have the focus.
  const want = drawn.slots.filter((s) => optionsOf(s.kind).length > 1);
  const have = [...$("slots").children];
  want.forEach((s, i) => {
    const b = have[i] ?? $("slots").appendChild(document.createElement("button"));
    b.type = "button";
    b.className = "wv-picture-slot";
    b.style.cssText = `left:${(s.x / drawn.width) * 100}%;top:${(s.y / drawn.height) * 100}%;width:${(s.w / drawn.width) * 100}%;height:${(s.h / drawn.height) * 100}%`;
    const now = optionsOf(s.kind).find((x) => x.id === orderOf(s.kind)[s.index]);
    b.setAttribute("aria-label", `换掉${nameOf[s.kind]}：${now.name}`);
    b.setAttribute("aria-expanded", String(open?.kind === s.kind && open.index === s.index));
    b.onclick = () => choose(s.kind, s.index);
  });
  for (const b of have.slice(want.length)) b.remove();
  $("hint").hidden = want.length === 0;
}
const slotButton = ({ kind, index }) => {
  const i = drawn.slots
    .filter((s) => optionsOf(s.kind).length > 1)
    .findIndex((s) => s.kind === kind && s.index === index);
  return $("slots").children[i];
};

/** A chart as small as an icon: its shape, without a word. */
function sketch(canvas, chart) {
  const c = canvas.getContext("2d");
  const [w, h] = [canvas.width, canvas.height];
  const css = getComputedStyle(document.documentElement);
  c.fillStyle = c.strokeStyle = css.getPropertyValue("--ssui-ink-3");
  const values = chart.points.map(([, v]) => v);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const n = values.length;
  if (chart.kind === "line") {
    c.lineWidth = 5;
    c.lineJoin = "round";
    c.beginPath();
    for (const [i, v] of values.entries())
      c.lineTo(4 + ((w - 8) * i) / (n - 1), h - 6 - ((h - 12) * (v - low)) / (high - low || 1));
    c.stroke();
  } else
    values.forEach((v, i) => {
      if (chart.kind === "bars")
        c.fillRect((w / n) * i + 1, h - (h * v) / high, w / n - 3, (h * v) / high);
      else c.fillRect(0, (h / n) * i + 1, (w * v) / high, h / n - 4);
    });
}

/** The list for one place, where the other choices were. A choice is on the picture at once. */
function choose(kind, index) {
  open = { kind, index };
  const order = orderOf(kind);
  const many = shownOf(kind);
  $("list-title").textContent =
    kind === "compare" ? "和去年比什么" : `这个位置放哪个${nameOf[kind]}`;
  $("list").replaceChildren(
    ...optionsOf(kind).map((x) => {
      const row = document.createElement("label");
      const input = document.createElement("input");
      Object.assign(input, {
        type: "radio",
        name: "item",
        value: x.id,
        checked: order[index] === x.id,
      });
      const text = document.createElement("span");
      text.className = "wv-picture-item";
      const name = text.appendChild(document.createElement("span"));
      name.textContent = x.name;
      const more = text.appendChild(document.createElement("small"));
      const at = order.indexOf(x.id);
      const elsewhere = at !== index && at < many;
      more.textContent = `${kind === "number" ? `${x.value} ${x.unit}` : KINDS[kind === "compare" ? "line" : x.kind]}${elsewhere ? " · 已在图上，会对调" : ""}`;
      row.append(input, text);
      if (kind === "chart") {
        const icon = Object.assign(document.createElement("canvas"), { width: 96, height: 60 });
        icon.setAttribute("aria-hidden", "true");
        sketch(icon, x);
        row.append(icon);
      }
      input.onchange = () => {
        put(kind, index, x.id);
        draw();
        choose(kind, index);
      };
      return row;
    }),
  );
  $("side").hidden = true;
  $("choosing").hidden = false;
  placeSlots();
  $("list").querySelector(":checked").focus();
}
function chosenNow() {
  if (open === undefined) return;
  const back = open;
  open = undefined;
  $("side").hidden = false;
  $("choosing").hidden = true;
  placeSlots();
  slotButton(back)?.focus();
}
$("done").onclick = chosenNow;
document.querySelector("dialog").addEventListener("keydown", (e) => {
  // Escape leaves the list first, and closes the preview from there.
  if (e.key !== "Escape" || open === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  chosenNow();
});

// ---- opening ----
/** The page picks: the overview where there is enough for it, else the large number; its first blocks. */
function begin() {
  page = PAGES[$("has").value];
  open = undefined;
  $("side").hidden = false;
  $("choosing").hidden = true;
  chosen = {
    numbers: page.numbers.map((x) => x.id),
    charts: page.charts.map((x) => x.id),
    compared: comparable().map((x) => x.id),
  };
  const can = layoutsFor(page.numbers, page.charts);
  for (const l of document.querySelectorAll("[data-layout]"))
    l.hidden = !can.includes(l.dataset.layout);
  $("layouts").hidden = can.length < 2;
  document.querySelector(
    `[name=layout][value=${can.includes("overview") ? "overview" : can[0]}]`,
  ).checked = true;
  draw();
}
$("has").onchange = begin;
$("public").onchange = draw;
$("look").onchange = () => {
  document.documentElement.dataset.theme = $("look").value;
  document.querySelector(`[name=theme][value=${$("look").value}]`).checked = true;
  draw();
};
$("side").addEventListener("change", draw);

// ---- taking it away ----
const png = () => new Promise((done) => $("picture").toBlob(done, "image/png"));
const fileName = () => `${page.title.slice(0, 40)} 2026-12-31.png`;
$("save").onclick = async () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await png());
  a.download = fileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  $("told").textContent = "已保存。";
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
    $("told").textContent = "已复制。";
  } catch {
    $("told").textContent = "没能复制，请改用保存。";
  }
};
$("share").onclick = async () => {
  try {
    await navigator.share({ files: [new File([await png()], fileName(), { type: "image/png" })] });
  } catch (e) {
    if (e.name !== "AbortError") $("told").textContent = "没能打开分享，请改用保存。";
  }
};
begin();
