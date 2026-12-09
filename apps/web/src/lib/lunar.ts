import { Solar } from "lunar-typescript";

export interface LunarDayInfo {
  /** Short label displayed directly in the calendar cell (festival > solar term > lunar month/day) */
  label: string;
  /** Visual kind for styling */
  kind: "festival" | "term" | "month" | "day";
  /** Full lunar date string e.g. "丙午年十月廿八" */
  lunarFull: string;
  /** Compact lunar date e.g. "十月廿八" */
  lunarShort: string;
  /** All festivals and solar terms falling on this date (for tooltip) */
  tags: string[];
}

const SOLAR_FESTIVALS: Record<string, string> = {
  "1-1": "元旦",
  "2-14": "情人节",
  "3-8": "妇女节",
  "3-12": "植树节",
  "3-15": "消费者日",
  "4-1": "愚人节",
  "5-1": "劳动节",
  "5-4": "青年节",
  "6-1": "儿童节",
  "6-18": "618",
  "7-1": "建党节",
  "8-1": "建军节",
  "9-10": "教师节",
  "10-1": "国庆节",
  "10-24": "程序员节",
  "10-31": "万圣夜",
  "11-11": "双十一",
  "12-12": "双十二",
  "12-24": "平安夜",
  "12-25": "圣诞节",
};

const LUNAR_FESTIVAL_SHORT: Record<string, string> = {
  春节: "春节",
  除夕: "除夕",
  元宵节: "元宵",
  龙头节: "龙抬头",
  上巳节: "上巳节",
  端午节: "端午",
  七夕节: "七夕",
  中元节: "中元",
  中秋节: "中秋",
  重阳节: "重阳",
  寒衣节: "寒衣节",
  下元节: "下元节",
  腊八节: "腊八",
  小年: "小年",
};

/** Compute nth weekday of a month (e.g. Mother's Day: 2nd Sunday of May, Father's Day: 3rd Sunday of June) */
function nthWeekdayFestival(date: Date): string | null {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dow = date.getDay(); // 0 = Sun, 4 = Thu
  if (month === 5 && dow === 0 && day >= 8 && day <= 14) return "母亲节";
  if (month === 6 && dow === 0 && day >= 15 && day <= 21) return "父亲节";
  if (month === 11 && dow === 4 && day >= 22 && day <= 28) return "感恩节";
  return null;
}

const cache = new Map<string, LunarDayInfo>();

export function getLunarDayInfo(date: Date): LunarDayInfo {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const key = `${y}-${m}-${d}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const solar = Solar.fromYmd(y, m, d);
  const lunar = solar.getLunar();

  const monthCn = lunar.getMonthInChinese(); // e.g. "正", "冬", "腊", "闰四"
  const dayCn = lunar.getDayInChinese(); // e.g. "初一", "廿八"
  const monthLabel = `${monthCn}月`;
  const lunarShort = `${monthLabel}${dayCn}`;
  const lunarFull = `${lunar.getYearInGanZhi()}${lunar.getYearShengXiao()}年 ${lunarShort}`;

  const lunarFestsRaw = [
    ...lunar.getFestivals(),
    ...lunar.getOtherFestivals().filter((f) => f === "小年" || f === "寒衣节" || f === "上巳节" || f === "龙头节"),
  ];
  // Deduplicate & check northern/southern Xiaonian cleanly
  const lunarFests: string[] = [];
  for (const f of lunarFestsRaw) {
    const clean = LUNAR_FESTIVAL_SHORT[f] ?? f;
    if (clean && !lunarFests.includes(clean)) lunarFests.push(clean);
  }
  // Explicit 除夕 detection: tomorrow is 春节 (正月初一)
  const tomorrowLunar = solar.next(1).getLunar();
  if (
    tomorrowLunar.getMonth() === 1 &&
    tomorrowLunar.getDay() === 1 &&
    !lunarFests.includes("除夕")
  ) {
    lunarFests.unshift("除夕");
  }

  const jieQi = lunar.getJieQi(); // e.g. "清明", "大雪", "冬至", or ""
  const solarFest = SOLAR_FESTIVALS[`${m}-${d}`] ?? null;
  const nthFest = nthWeekdayFestival(date);

  const tags: string[] = [];
  for (const f of lunarFests) {
    if (!tags.includes(f)) tags.push(f);
  }
  if (jieQi === "清明" && !tags.includes("清明")) {
    tags.push("清明");
  }
  if (solarFest && !tags.includes(solarFest)) {
    tags.push(solarFest);
  }
  if (nthFest && !tags.includes(nthFest)) {
    tags.push(nthFest);
  }
  if (jieQi && !tags.includes(jieQi)) {
    tags.push(jieQi);
  }

  let label = dayCn;
  let kind: LunarDayInfo["kind"] = "day";
  if (lunarFests.length > 0) {
    label = lunarFests[0]!;
    kind = "festival";
  } else if (jieQi === "清明") {
    label = "清明";
    kind = "festival";
  } else if (solarFest) {
    label = solarFest;
    kind = "festival";
  } else if (nthFest) {
    label = nthFest;
    kind = "festival";
  } else if (jieQi) {
    label = jieQi;
    kind = "term";
  } else if (lunar.getDay() === 1) {
    label = monthLabel;
    kind = "month";
  }

  const info: LunarDayInfo = {
    label,
    kind,
    lunarFull,
    lunarShort,
    tags,
  };
  cache.set(key, info);
  return info;
}
