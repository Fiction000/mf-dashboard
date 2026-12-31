import { z } from "zod";

const yen = z.number().int().nonnegative();
const isoDate = z.iso.date();

const amazonOrderKindSchema = z.enum(["physical", "digital"]);
export type AmazonOrderKind = z.infer<typeof amazonOrderKindSchema>;

export const amazonOrderSchema = z
  .object({
    dedupeKey: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{16,64}$/),
    orderDate: isoDate,
    totalAmount: yen,
    itemAmounts: z.array(yen),
    items: z.array(z.string().trim().min(1).max(200)).min(1),
    kind: amazonOrderKindSchema,
  })
  .strict();

export const amazonOrdersCacheSchema = z
  .object({
    schema_version: z.literal(1),
    updated_at: z.string(),
    orders: z.array(amazonOrderSchema),
  })
  .strict();

export type AmazonOrder = z.infer<typeof amazonOrderSchema>;
export type AmazonOrdersCache = z.infer<typeof amazonOrdersCacheSchema>;

type AmazonOrderMatchType = "total" | "item_split";
type AmazonOrderMatchConfidence = "high" | "medium";

export interface AmazonOrderHint {
  matched: boolean;
  orderDate?: string;
  dayDiff?: number;
  kind?: AmazonOrderKind;
  matchType?: AmazonOrderMatchType;
  confidence?: AmazonOrderMatchConfidence;
  orderTotalAmount?: number;
  orderItemCount?: number;
  items: string[];
  recommendedCategory: string;
  recommendedSubCategory: string;
  categoryMatchedByRule?: boolean;
}

export const AMAZON_FALLBACK_CATEGORY = {
  category: "その他",
  subCategory: "雑費",
} as const;

export const AMAZON_DIGITAL_FALLBACK_CATEGORY = {
  category: "教養・教育",
  subCategory: "書籍",
} as const;

// Match Amazon retail/marketplace/Kindle descriptions while excluding 3rd-party Amazon Pay charges.
const AMAZON_TX_PATTERN = /amazon(?!\s*pay)|amzn|アマゾン|kindle|キンドル/i;

export function isAmazonTransactionDescription(description: string): boolean {
  return AMAZON_TX_PATTERN.test(description.normalize("NFKC"));
}

const AMAZON_CATEGORY_RULES: ReadonlyArray<{
  pattern: RegExp;
  category: string;
  subCategory: string;
}> = [
  {
    pattern:
      /kindle版|kindle|キンドル|単行本|文庫|新書|書籍|参考書|技術書|入門書|雑誌|コミック|漫画|マンガ|小説|ガイドブック|audible|オーディオブック|教科書|辞書|辞典|洋書|電子書籍|ペーパーバック|ハードカバー|実践ガイド|図鑑/i,
    category: "教養・教育",
    subCategory: "書籍",
  },
  {
    pattern:
      /prime\s*video|プライムビデオ|blu-ray|ブルーレイ|dvd|サウンドトラック|mp3|デジタルミュージック|nintendo|switch|playstation|ps5|ps4|xbox|steam|コントローラー|ゲームソフト|amiibo|カードゲーム|ボードゲーム/i,
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
  },
  {
    pattern:
      /microsoft\s*365|adobe|ウイルスバスター|ノートン|サブスクリプション|年間プラン|月額プラン|ソフトウェア|ライセンス|オンラインコード/i,
    category: "通信費",
    subCategory: "情報サービス",
  },
  {
    pattern:
      /ペーパータオル|キッチンペーパー|ティッシュ|トイレットペーパー|ウェットティッシュ|おしりふき|ゴミ袋|ごみ袋|ポリ袋|ジップロック|ラップ|アルミホイル|クッキングシート|洗剤|柔軟剤|漂白剤|アタック|アリエール|ボールド|ナノックス|キュキュット|ジョイ|食洗機|ファブリーズ|リセッシュ|消臭|芳香剤|カビキラー|パイプユニッシュ|マジックリン|クイックル|コロコロ|スポンジ|たわし|歯ブラシ|歯磨き粉|デンタルフロス|マウスウォッシュ|シャンプー|コンディショナー|リンス|トリートメント|ボディソープ|ハンドソープ|石鹸|石けん|入浴剤|洗顔|綿棒|コットン|カミソリ|シェーバー替刃|乾電池|電池|単三|単四|エネループ|led電球|電球|ハンガー|洗濯バサミ|バスタオル|フェイスタオル|タオル|日用品|消耗品|掃除|モップ|殺虫剤|虫除け|防虫剤|除湿剤|マスク|カイロ|ボールペン|シャープペン|ノート|付箋|メモ帳|バインダー|ホッチキス|はさみ|カッター|封筒|コピー用紙|文房具|クリアファイル/i,
    category: "日用品",
    subCategory: "日用品",
  },
  {
    pattern:
      /天然水|ミネラルウォーター|炭酸水|いろはす|クリスタルガイザー|ウィルキンソン|おーいお茶|綾鷹|伊右衛門|緑茶|麦茶|ほうじ茶|烏龍茶|お茶|紅茶|コーヒー|珈琲|カフェオレ|エスプレッソ|豆乳|牛乳|アーモンドミルク|ジュース|エナジードリンク|ポカリ|アクエリアス|スポーツドリンク|プロテイン|ホエイ|コシヒカリ|玄米|お米|精米|オートミール|グラノーラ|シリアル|パスタ|うどん|そば|ラーメン|カップ麺|レトルト|カレー|味噌汁|スープ|缶詰|ツナ|サバ缶|ナッツ|アーモンド|くるみ|チョコ|お菓子|スナック|クッキー|煎餅|調味料|醤油|味噌|オリーブオイル|ごま油|はちみつ|ジャム|食品|食料|食材|冷凍食品|惣菜|ベーグル|チーズ|ヨーグルト|納豆|豆腐/i,
    category: "食費",
    subCategory: "食料品",
  },
  {
    pattern:
      /医薬品|第[123]類|風邪薬|頭痛薬|鎮痛剤|胃薬|目薬|点眼|湿布|絆創膏|バンドエイド|消毒|マルチビタミン|ビタミン|サプリ|亜鉛|鉄分|マグネシウム|乳酸菌|整腸剤|鼻炎|漢方|トローチ|コンタクト|装着液|洗浄液|体温計|血圧計/i,
    category: "健康・医療",
    subCategory: "薬",
  },
  {
    pattern:
      /化粧水|乳液|美容液|日焼け止め|ハンドクリーム|スキンケア|クレンジング|ヘアオイル|制汗剤|デオドラント|ボディケア|フォームローラー|ヨガマット|ダンベル|筋トレ/i,
    category: "健康・医療",
    subCategory: "ボディケア",
  },
  {
    pattern:
      /tシャツ|パーカー|スウェット|ジャケット|コート|ジーンズ|デニム|スニーカー|シューズ|サンダル|ブーツ|靴下|ソックス|下着|インナー|ボクサー|ヒートテック|キャップ|ニット帽|ベルト|ネクタイ|財布|リュック|バックパック|トートバッグ|レインコート|サングラス|メガネ|眼鏡|腕時計|パジャマ|ルームウェア/i,
    category: "衣服・美容",
    subCategory: "衣服",
  },
  {
    pattern:
      /anker|アンカー|充電器|モバイルバッテリー|usb|type-c|lightning|hdmi|アダプタ|電源タップ|延長コード|イヤホン|ヘッドホン|スピーカー|マウス|キーボード|モニター|ディスプレイ|webカメラ|マイク|ssd|hdd|microsd|sdカード|ルーター|wi-fi|プリンター|インク|トナー|掃除機|ドライヤー|シェーバー|電気ケトル|炊飯器|電子レンジ|トースター|コーヒーメーカー|空気清浄機|加湿器|除湿機|サーキュレーター|扇風機|ヒーター|デスクライト|チェア|椅子|デスク|ラック|収納ボックス|マットレス|枕|布団|シーツ|カーテン|家電|家具|switchbot|スマートプラグ|fire\s*tv|echo|タブレット|保護フィルム|ガラスフィルム/i,
    category: "特別な支出",
    subCategory: "家具・家電",
  },
  {
    pattern:
      /キャンプ|テント|アウトドア|釣り|カメラ|レンズ|三脚|プラモデル|模型|フィギュア|楽器|ギター|ピアノ|ランニング|サイクリング|自転車|ゴルフ|テニス|登山|ハイキング|スーツケース/i,
    category: "趣味・娯楽",
    subCategory: "趣味",
  },
  {
    pattern: /ギフト券|ギフトカード|プレゼント|贈答|お中元|お歳暮|ラッピング|内祝い/i,
    category: "交際費",
    subCategory: "プレゼント",
  },
];

export function recommendAmazonCategory(
  items: readonly string[],
  kind: AmazonOrderKind = "physical",
): {
  category: string;
  subCategory: string;
  matchedByRule: boolean;
} {
  const combinedText = items.join(" ").normalize("NFKC");
  for (const rule of AMAZON_CATEGORY_RULES) {
    if (rule.pattern.test(combinedText)) {
      return {
        category: rule.category,
        subCategory: rule.subCategory,
        matchedByRule: true,
      };
    }
  }
  if (kind === "digital") {
    return {
      ...AMAZON_DIGITAL_FALLBACK_CATEGORY,
      matchedByRule: false,
    };
  }
  return {
    ...AMAZON_FALLBACK_CATEGORY,
    matchedByRule: false,
  };
}

function dayDiffBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86400000);
}

/**
 * Match a single MF / credit-card Amazon transaction against cached Amazon orders
 * using exact amount match within ±windowDays (default ±5 days).
 * Prioritizes exact `totalAmount` match over `itemAmounts` split-charge match.
 * Returns null for non-Amazon descriptions or when no cached orders are available
 * (graceful degradation when AMAZON_ORDERS_JSON_PATH is unset/missing).
 */
export function matchAmazonOrder(
  tx: { date: string; amount: number; description: string },
  orders: readonly AmazonOrder[],
  windowDays = 5,
): AmazonOrderHint | null {
  if (!isAmazonTransactionDescription(tx.description)) return null;
  if (orders.length === 0) return null;

  interface Candidate {
    order: AmazonOrder;
    dayDiff: number;
    matchType: AmazonOrderMatchType;
  }

  const candidates: Candidate[] = [];
  for (const order of orders) {
    const dayDiff = dayDiffBetween(order.orderDate, tx.date);
    if (!Number.isFinite(dayDiff) || Math.abs(dayDiff) > windowDays) continue;

    if (order.totalAmount === tx.amount) {
      candidates.push({ order, dayDiff, matchType: "total" });
    } else if (order.itemAmounts.includes(tx.amount)) {
      candidates.push({ order, dayDiff, matchType: "item_split" });
    }
  }

  candidates.sort((a, b) => {
    const typeA = a.matchType === "total" ? 0 : 1;
    const typeB = b.matchType === "total" ? 0 : 1;
    if (typeA !== typeB) return typeA - typeB;

    const absDiff = Math.abs(a.dayDiff) - Math.abs(b.dayDiff);
    if (absDiff !== 0) return absDiff;

    // Prefer orders placed on or before the card posting date (dayDiff >= 0)
    const dirA = a.dayDiff >= 0 ? 0 : 1;
    const dirB = b.dayDiff >= 0 ? 0 : 1;
    if (dirA !== dirB) return dirA - dirB;

    return a.order.dedupeKey.localeCompare(b.order.dedupeKey);
  });

  const best = candidates[0];
  if (!best) {
    return {
      matched: false,
      items: [],
      recommendedCategory: AMAZON_FALLBACK_CATEGORY.category,
      recommendedSubCategory: AMAZON_FALLBACK_CATEGORY.subCategory,
      categoryMatchedByRule: false,
    };
  }

  let matchedItems = best.order.items;
  if (
    best.matchType === "item_split" &&
    best.order.itemAmounts.length === best.order.items.length
  ) {
    const specificItems = best.order.items.filter(
      (_item, index) => best.order.itemAmounts[index] === tx.amount,
    );
    if (specificItems.length > 0) {
      matchedItems = specificItems;
    }
  }

  const recommendation = recommendAmazonCategory(matchedItems, best.order.kind);
  return {
    matched: true,
    orderDate: best.order.orderDate,
    dayDiff: best.dayDiff,
    kind: best.order.kind,
    matchType: best.matchType,
    confidence: best.matchType === "total" ? "high" : "medium",
    orderTotalAmount: best.order.totalAmount,
    orderItemCount: best.order.items.length,
    items: matchedItems,
    recommendedCategory: recommendation.category,
    recommendedSubCategory: recommendation.subCategory,
    categoryMatchedByRule: recommendation.matchedByRule,
  };
}

/**
 * Synthetic non-PII Amazon order fixtures used exclusively when DEMO_MODE=true.
 */
const DEMO_AMAZON_ORDERS: readonly AmazonOrder[] = amazonOrdersCacheSchema.parse({
  schema_version: 1,
  updated_at: "2026-12-15T00:00:00Z",
  orders: [
    {
      dedupeKey: "11111111111111111111111111111111",
      orderDate: "2026-12-08",
      totalAmount: 1443,
      itemAmounts: [1443],
      items: ["サンプル天然水 ラベルレス 2L×9本"],
      kind: "physical",
    },
    {
      dedupeKey: "22222222222222222222222222222222",
      orderDate: "2026-12-09",
      totalAmount: 2916,
      itemAmounts: [1362, 1554],
      items: ["サンプル ペーパータオル 6ロール", "サンプル緑茶 ラベルレス 525ml×24本"],
      kind: "physical",
    },
    {
      dedupeKey: "33333333333333333333333333333333",
      orderDate: "2026-12-10",
      totalAmount: 1650,
      itemAmounts: [1650],
      items: ["実践 TypeScript 入門 (Kindle版)"],
      kind: "digital",
    },
  ],
}).orders;

export function getDemoAmazonOrders(): AmazonOrder[] {
  return DEMO_AMAZON_ORDERS.map((order) => ({
    ...order,
    itemAmounts: [...order.itemAmounts],
    items: [...order.items],
  }));
}
