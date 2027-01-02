// The words of saving an Artifact as a picture (docs/spec/13-web-viewer/05-browsing.md «Saving it as a picture»).

export interface PictureStrings {
  /** The title of the dialog, and the button that opens it. */
  readonly heading: string;
  readonly unloaded: string;
  /** The page has neither a number nor a chart a picture can have. */
  readonly nothing: string;
  readonly preview: (texts: string) => string;
  readonly layout: string;
  readonly layouts: Readonly<Record<"number" | "compare" | "overview", string>>;
  readonly shape: string;
  readonly shapes: Readonly<Record<"portrait" | "landscape", string>>;
  readonly tone: string;
  readonly tones: Readonly<Record<"light" | "dark", string>>;
  /** By pointing at the picture. */
  readonly canChange: string;
  readonly withCode: string;
  /** The link opens the page as it is without anything chosen in it. */
  readonly withCodeChosen: string;
  readonly noCode: string;
  readonly codeUnread: string;
  readonly stays: string;
  /** What a place on the picture holds, and what it can hold. */
  readonly change: (kind: "number" | "chart" | "compare", name: string) => string;
  readonly which: Readonly<Record<"number" | "chart" | "compare", string>>;
  readonly kinds: Readonly<Record<string, string>>;
  readonly swaps: string;
  readonly done: string;
  readonly save: string;
  readonly saved: string;
  readonly saveFailed: string;
  readonly copy: string;
  readonly copied: string;
  readonly copyFailed: string;
  readonly send: string;
  readonly sendFailed: string;
}

export const PICTURE_ZH: PictureStrings = {
  heading: "存成图片",
  unloaded: "没能打开，请检查网络后再试。",
  nothing: "这个页面上没有能放进图片的数字或图表。",
  preview: (texts) => `图片预览：${texts}`,
  layout: "版式",
  layouts: { number: "大数", compare: "比去年", overview: "概览" },
  shape: "方向",
  shapes: { portrait: "竖", landscape: "横" },
  tone: "颜色",
  tones: { light: "浅色", dark: "深色" },
  canChange: "点图上的数字或图表，可以换成页面里别的。",
  withCode: "二维码是这个页面的公开链接，扫了能看到最新数据。",
  withCodeChosen: "扫码看到的是页面默认的样子，不是你现在选的条件。",
  noCode: "这个页面没有公开，图上不放二维码。",
  codeUnread: "现在读不到公开链接，图上不放二维码。",
  stays: "图片发出去就收不回。以后停止分享或删除数据，已发出的图片不会变。",
  change: (kind, name) =>
    `换掉${{ number: "数字", chart: "图表", compare: "对比" }[kind]}：${name}`,
  which: {
    number: "这个位置放哪个数字",
    chart: "这个位置放哪张图表",
    compare: "拿哪张图表和去年比",
  },
  kinds: {
    line: "折线图",
    area: "面积图",
    bar: "柱状图",
    stacked_bar: "堆叠柱状图",
    scatter: "散点图",
    hbar: "条形图",
    donut: "环形图",
  },
  swaps: "已在图上，会对调",
  done: "完成",
  save: "保存图片",
  saved: "图片已交给浏览器下载。",
  saveFailed: "没能生成图片，请再试一次。",
  copy: "复制图片",
  copied: "已复制。",
  copyFailed: "没能复制，请改用保存。",
  send: "发送…",
  sendFailed: "没能打开发送，请改用保存。",
};

export const PICTURE_EN: PictureStrings = {
  heading: "Save as a picture",
  unloaded: "It could not be opened. Check the connection and try again.",
  nothing: "This page has no number or chart that a picture can show.",
  preview: (texts) => `Preview of the picture: ${texts}`,
  layout: "Layout",
  layouts: { number: "Number", compare: "Last year", overview: "Overview" },
  shape: "Shape",
  shapes: { portrait: "Upright", landscape: "Wide" },
  tone: "Colors",
  tones: { light: "Light", dark: "Dark" },
  canChange: "Press a number or a chart on the picture to have another one of the page there.",
  withCode: "The code is this page's public link. Whoever scans it sees the latest data.",
  withCodeChosen:
    "The link opens the page with its default settings, not with what you chose on it.",
  noCode: "This page is not public, so the picture has no code.",
  codeUnread: "The public link cannot be read now, so the picture has no code.",
  stays:
    "A picture you have sent cannot be taken back. It stays as it is if you stop sharing or delete data later.",
  change: (kind, name) =>
    `Change the ${{ number: "number", chart: "chart", compare: "comparison" }[kind]}: ${name}`,
  which: {
    number: "Which number goes here",
    chart: "Which chart goes here",
    compare: "Which chart to compare with last year",
  },
  kinds: {
    line: "Line chart",
    area: "Area chart",
    bar: "Bar chart",
    stacked_bar: "Stacked bar chart",
    scatter: "Scatter plot",
    hbar: "Horizontal bar chart",
    donut: "Donut chart",
  },
  swaps: "on the picture, changes places",
  done: "Done",
  save: "Save picture",
  saved: "The picture was given to the browser to download.",
  saveFailed: "The picture could not be made. Try again.",
  copy: "Copy picture",
  copied: "Copied.",
  copyFailed: "It could not be copied. Save it instead.",
  send: "Send…",
  sendFailed: "It could not be sent from here. Save it instead.",
};
