import {
  amount,
  CURRENCY,
  choice,
  date,
  happenedOn,
  integer,
  ref,
  type TemplateDef,
  text,
} from "../define.ts";

const PAYMENT = ["unpaid", "deposit", "paid", "refunded"] as const;

export const CREATOR_PARTNERSHIPS: TemplateDef = {
  id: "creator-partnerships",
  tables: [
    {
      name: "influencers",
      label: ["Influencers", "达人库"],
      about: ["Every influencer once, one row each.", "每位达人只存一次，一人一行。"],
      time: { type: "none" },
      fields: [
        text("handle", "Handle", "达人", { required: true }),
        text("platform", "Platform", "平台"),
        text("profile_link", "Profile link", "主页链接"),
        text("niche", "Niche", "领域"),
        integer("followers", "Followers", "粉丝量", { min: 0 }),
        text("contact", "Email or channel", "联系方式"),
        text("notes", "Notes", "备注"),
      ],
    },
    {
      name: "collaborations",
      label: ["Collaborations", "合作跟进"],
      about: [
        "One row per collaboration. A status change corrects this row.",
        "每次合作一行。状态变了就改这一行。",
      ],
      time: { type: "none" },
      together: [["fee", "currency"]],
      fields: [
        ref("influencer", "Influencer", "达人", "influencers"),
        text("campaign", "Campaign", "项目名称", { required: true }),
        choice("status", "Status", "合作状态", [
          "prospect",
          "contacted",
          "negotiating",
          "agreed",
          "posted",
          "completed",
          "declined",
        ]),
        text("deliverables", "Deliverables", "合作内容"),
        amount("fee", "Fee", "报价"),
        CURRENCY,
        date("post_date", "Post date", "发布日期"),
        date("next_follow_up", "Next follow-up", "下次跟进"),
        choice("payment", "Payment", "付款", PAYMENT),
        text("content_link", "Content link", "内容链接"),
        text("basis", "Basis", "依据"),
      ],
    },
  ],
};

export const SHOP_ORDERS: TemplateDef = {
  id: "shop-orders",
  tables: [
    {
      name: "products_and_stock",
      label: ["Products and stock", "商品与库存"],
      about: [
        "One row per product, with the stock last counted.",
        "每个商品一行，带最近一次清点的库存。",
      ],
      time: { type: "none" },
      together: [["price", "cost", "currency"]],
      fields: [
        text("photo", "Photo", "图片"),
        text("product", "Product", "商品", { required: true }),
        amount("price", "Price", "售价"),
        amount("cost", "Cost", "成本"),
        CURRENCY,
        integer("stock_counted", "Stock counted", "清点库存", { min: 0 }),
        date("counted_on", "Counted on", "清点日期"),
        integer("restock_at", "Restock at", "补货提醒", { min: 0 }),
        choice("status", "Status", "状态", ["active", "paused", "sold_out", "retired"]),
      ],
    },
    {
      name: "orders",
      label: ["Orders", "订单"],
      about: ["One row per order.", "每笔订单一行。"],
      time: { type: "event", field: "order_date" },
      together: [["amount", "currency"]],
      fields: [
        happenedOn("order_date", "Order date", "下单日期"),
        text("buyer", "Buyer", "买家"),
        ref("product", "Product", "商品", "products_and_stock"),
        integer("qty", "Qty", "数量", { min: 0 }),
        amount("amount", "Amount", "金额"),
        CURRENCY,
        choice("payment", "Payment", "收款", PAYMENT),
        choice("shipping", "Shipping", "发货", [
          "pending",
          "shipped",
          "delivered",
          "returned",
          "cancelled",
        ]),
        text("channel", "Channel", "渠道"),
        text("notes", "Notes", "备注"),
      ],
    },
  ],
};

export const RESALE_PROFIT: TemplateDef = {
  id: "resale-profit",
  tables: [
    {
      name: "items",
      label: ["Items", "物品"],
      about: ["One row per item, from buying it to selling it.", "每件物品一行，从买入到卖出。"],
      time: { type: "none" },
      together: [["purchase_price", "sold_for", "fees", "currency"]],
      fields: [
        text("photo", "Photo", "图片"),
        text("item", "Item", "物品", { required: true }),
        date("bought_on", "Bought on", "买入日期"),
        amount("purchase_price", "Purchase price", "进价"),
        amount("sold_for", "Sold for", "卖价"),
        amount("fees", "Fees and shipping", "费用与运费"),
        CURRENCY,
        choice("status", "Status", "状态", ["holding", "listed", "sold", "kept", "returned"]),
        date("sold_on", "Sold on", "售出日期"),
        text("platform", "Platform", "平台"),
        text("notes", "Notes", "备注"),
      ],
    },
  ],
};

export const HANDMADE_SHOP: TemplateDef = {
  id: "handmade-shop",
  tables: [
    {
      name: "products",
      label: ["Products", "商品"],
      about: ["One row per product you make.", "你做的每个商品一行。"],
      time: { type: "none" },
      together: [["making_cost", "price", "currency"]],
      fields: [
        text("photo", "Photo", "图片"),
        text("product", "Product", "商品", { required: true }),
        text("materials", "Main materials", "主要材料"),
        amount("making_cost", "Making cost", "制作成本"),
        amount("price", "Price", "售价"),
        CURRENCY,
        integer("in_stock", "In stock", "现货", { min: 0 }),
        choice("status", "Status", "状态", ["active", "made_to_order", "paused", "retired"]),
      ],
    },
    {
      name: "orders_and_custom_requests",
      label: ["Orders and custom requests", "订单与定制"],
      about: ["One row per order or custom request.", "每笔订单或定制需求一行。"],
      time: { type: "event", field: "order_date" },
      together: [["amount", "currency"]],
      fields: [
        happenedOn("order_date", "Order date", "下单日期"),
        text("buyer", "Buyer", "买家"),
        ref("product", "Product", "商品", "products"),
        integer("qty", "Qty", "数量", { min: 0 }),
        amount("amount", "Amount", "金额"),
        CURRENCY,
        text("custom_request", "Custom request", "定制需求"),
        choice("progress", "Progress", "进度", [
          "new",
          "making",
          "ready",
          "shipped",
          "delivered",
          "cancelled",
        ]),
        choice("payment", "Payment", "收款", PAYMENT),
        date("ship_by", "Ship by", "承诺发货"),
      ],
    },
  ],
};
