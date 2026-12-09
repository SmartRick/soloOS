/* eslint-disable @typescript-eslint/no-explicit-any */
import { DOUYIN_CARD } from "./account-collectors.js";
import type { PublishSettings } from "./config.js";
import { PublishDriver, sleep } from "./driver.js";

const J = JSON.stringify;

export function num(value: unknown): number | null {
  if (value == null) return null;
  const text = String(value).replace(/,/g, "").trim();
  const match = text.match(/^([\d.]+)\s*(万|萬|亿|K|M|w)?/i);
  if (!match) return null;
  const multiplier =
    {
      万: 1e4,
      萬: 1e4,
      w: 1e4,
      亿: 1e8,
      k: 1e3,
      m: 1e6,
    }[(match[2] || "").toLowerCase()] || 1;
  return Math.round(parseFloat(match[1]!) * multiplier);
}

const idOf = (url: string | undefined, re: RegExp): string =>
  ((url || "").match(re) || [])[1] ?? "";

export const TH_ACTIONS = {
  likes: ["赞", "取消赞", "讚", "讚好", "Like", "Unlike"],
  comments: ["回复", "Reply"],
  reposts: ["转发", "轉發", "Repost"],
  shares: ["分享", "Share"],
};

export const TH_FOLLOWERS =
  /([\d,.]+\s*[万萬KM]?)\s*(?:位粉丝|粉丝|位粉絲|followers)/i;

export const thActionsJs = `(()=>{const L=${J(TH_ACTIONS)};const o={};let hit=0;
      for(const [k,ls] of Object.entries(L)){const s=[...document.querySelectorAll('svg')].find(s=>ls.includes(s.getAttribute('aria-label')||(s.querySelector('title')||{}).textContent||''));const b=s&&s.closest('[role=button],button');if(!b){o[k]=null;continue}hit++;o[k]=b.innerText.trim()||'0'}
      return hit?o:null})()`;

const kuaishouCount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : null;

export interface KuaishouVideoCard {
  workId: string;
  playCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
}

export function readKuaishouVideoCards(doc: any): KuaishouVideoCard[] {
  const idFromSrc = (src: unknown) => {
    const match = String(src || "").match(/[?&]clientCacheKey=([^&#]+)/);
    if (!match) return "";
    let raw = match[1]!;
    try {
      raw = decodeURIComponent(raw);
    } catch {
      raw = match[1]!;
    }
    raw = raw.replace(/_cccev2\.jpg$/, "");
    return /^3x[a-z0-9]+$/i.test(raw) ? raw : "";
  };
  const count = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
  const out: KuaishouVideoCard[] = [];
  for (const el of Array.from(doc.querySelectorAll(".video-item")) as any[]) {
    const vue = el.__vue__;
    const info =
      (vue && (vue.videoInfo || (vue.$props && vue.$props.videoInfo))) || null;
    const img = el.querySelector("img.video-item__cover__img");
    const workId =
      (info && info.workId) ||
      idFromSrc(img && (img.getAttribute("src") || img.src)) ||
      "";
    out.push({
      workId: String(workId || ""),
      playCount: info ? count(info.playCount) : null,
      likeCount: info ? count(info.likeCount) : null,
      commentCount: info ? count(info.commentCount) : null,
    });
  }
  return out;
}

export function kuaishouMetricsFromCards(
  cards: KuaishouVideoCard[] | null | undefined,
  id: string,
): { views: number | null; likes: number | null; comments: number | null } | null {
  if (!id || !Array.isArray(cards)) return null;
  const card = cards.find((c) => c && c.workId === id);
  if (!card) return null;
  return {
    views: card.playCount ?? null,
    likes: card.likeCount ?? null,
    comments: card.commentCount ?? null,
  };
}

export const kuaishouShareJs = `(async () => {
  const count = () => { for (const n of document.querySelectorAll('*')) { const vue = n.__vue__; const list = vue && vue._props && vue._props.workOverview && vue._props.workOverview.trendList; if (!list || !list.find) continue; const item = list.find((t) => t && t.enName === 'SHARE_CNT'); if (item && typeof item.sumCount === 'number' && Number.isFinite(item.sumCount)) return Math.round(item.sumCount); } return null; };
  for (let i = 0; i < 20; i++) { const tab = [...document.querySelectorAll('.tab')].find((n) => ((n.textContent || '').trim()) === '互动效果'); if (tab) tab.click(); const n = count(); if (n != null) return n; await new Promise((r) => setTimeout(r, 300)); }
  return null; })()`;

export function zhihuPinId(url: unknown): string {
  return (String(url || "").match(/\/pin\/(\d+)/) || [])[1] || "";
}

export interface ZhihuStatisticCard {
  title: string;
  number: number | null;
}

export function readZhihuStatisticCards(doc: any): ZhihuStatisticCard[] {
  const count = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
  const out: ZhihuStatisticCard[] = [];
  for (const el of Array.from(doc.querySelectorAll(".StatisticCard")) as any[]) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    let fiber = key ? el[key] : null;
    let props: any = null;
    for (let i = 0; i < 12 && fiber; i++, fiber = fiber.return) {
      const pr = fiber.memoizedProps;
      if (pr && typeof pr.title === "string" && "number" in pr) {
        props = pr;
        break;
      }
    }
    out.push({
      title: props ? props.title : "",
      number: props ? count(props.number) : null,
    });
  }
  return out;
}

const ZHIHU_FIELDS: Record<string, keyof CollectedMetric> = {
  播放总量: "views",
  赞同总数: "likes",
  评论总量: "comments",
  收藏总量: "favorites",
  转发总数: "shares",
};
const ZHIHU_EXTRA: Record<string, string> = {
  喜欢总量: "喜欢总量",
  分享总量: "分享总量",
};

export function zhihuMetricsFromCards(
  cards: ZhihuStatisticCard[] | null | undefined,
): CollectedMetric | null {
  if (!Array.isArray(cards)) return null;
  const by = new Map<string, number | null>();
  for (const card of cards) {
    if (!card || typeof card.title !== "string" || !card.title || by.has(card.title))
      continue;
    by.set(card.title, card.number ?? null);
  }
  const known = [...Object.keys(ZHIHU_FIELDS), ...Object.keys(ZHIHU_EXTRA)];
  if (!known.some((label) => by.has(label))) return null;
  const out: CollectedMetric = {
    views: null,
    likes: null,
    comments: null,
    favorites: null,
    shares: null,
  };
  for (const [label, key] of Object.entries(ZHIHU_FIELDS)) {
    (out as any)[key] = by.has(label) ? by.get(label) : null;
  }
  const extra: Record<string, number | null> = {};
  for (const [label, key] of Object.entries(ZHIHU_EXTRA)) {
    if (by.has(label)) extra[key] = by.get(label) ?? null;
  }
  if (Object.keys(extra).length) out.extra = extra;
  return out;
}

export interface CollectedMetric {
  views: number | null;
  likes?: number | null;
  comments?: number | null;
  favorites?: number | null;
  shares?: number | null;
  extra?: Record<string, unknown>;
}

export function createMetricCollectors(
  driver: PublishDriver,
  _settings?: PublishSettings,
) {
  return {
    async bilibili({ url, p }: { url?: string; p: any }) {
      const bvid = idOf(url, /video\/(BV\w+)/);
      const stat = await driver.withTab(
        "https://member.bilibili.com/platform/upload-manager/article",
        (tab) =>
          driver.evaluate(
            tab,
            `fetch('/x/web/archives?status=is_pubing%2Cpubed%2Cnot_pubed&pn=1&ps=50&coop=1',{credentials:'include'}).then(r=>r.json()).then(x=>{const a=(x.data&&x.data.arc_audits||[]).find(a=>a.Archive.bvid===${J(bvid)}||a.Archive.title===${J(p.title)});return a?a.stat:null})`,
          ),
      );
      return (
        stat && {
          views: stat.view,
          likes: stat.like,
          comments: stat.reply,
          favorites: stat.favorite,
          shares: stat.share,
          extra: { 投币: stat.coin, 弹幕: stat.danmaku },
        }
      );
    },

    async xhs({ url, p }: { url?: string; p: any }) {
      const id = idOf(url, /explore\/(\w+)/);
      const numbers = await driver.withTab(
        "https://creator.xiaohongshu.com/new/note-manager",
        (tab) =>
          driver.evaluate(
            tab,
            `(()=>{const c=[...document.querySelectorAll('.note-card')].find(c=>{let i='';try{i=JSON.parse(c.getAttribute('data-impression')).noteTarget.value.noteId}catch(e){};return (${J(id)}&&i===${J(id)})||((c.querySelector('.note-card__title')||{}).innerText||'').trim()===${J(p.title)}});return c?[...c.querySelectorAll('.note-card__stat')].map(e=>e.innerText.trim()):null})()`,
          ),
        { wait: 12000 },
      );
      return (
        numbers &&
        numbers.length >= 5 && {
          views: num(numbers[0]),
          comments: num(numbers[1]),
          likes: num(numbers[2]),
          favorites: num(numbers[3]),
          shares: num(numbers[4]),
        }
      );
    },

    async douyin({ url, p }: { url?: string; p: any }) {
      const id = idOf(url, /video\/(\d+)/);
      const stat = await driver.withTab(
        "https://creator.douyin.com/creator-micro/content/manage",
        async (tab) => {
          for (
            let index = 0;
            index < 15 &&
            !(await driver
              .evaluate(
                tab,
                `document.querySelectorAll(${J(DOUYIN_CARD)}).length`,
              )
              .catch(() => 0));
            index++
          )
            await sleep(2000);
          await sleep(1500);
          return driver.evaluate(
            tab,
            `(()=>{for(const c of document.querySelectorAll(${J(DOUYIN_CARD)})){const k=Object.keys(c).find(k=>k.startsWith('__reactFiber'));let f=c[k];for(let i=0;i<25&&f;i++,f=f.return){const pr=f.memoizedProps;if(!pr)continue;const v=Object.values(pr).find(v=>v&&typeof v==='object'&&v.aweme_id&&v.desc!==undefined);if(v){if((${J(id)}&&v.aweme_id===${J(id)})||v.item_title===${J(p.title)})return v.statistics||null;break;}}}return null})()`,
          );
        },
        { wait: 6000 },
      );
      return (
        stat && {
          views: stat.play_count,
          likes: stat.digg_count,
          comments: stat.comment_count,
          favorites: stat.collect_count,
          shares: stat.share_count,
        }
      );
    },

    async kuaishou({ url }: { url?: string }) {
      const id = idOf(url, /short-video\/([\w-]+)/);
      if (!id) return null;
      const cards = await driver.withTab(
        "https://cp.kuaishou.com/article/manage/video",
        async (tab) => {
          const expr = `(${readKuaishouVideoCards.toString()})(document)`;
          let found: KuaishouVideoCard[] | null = null;
          for (let i = 0; i < 8 && !(found && found.length); i++) {
            found = await driver.evaluate(tab, expr);
            if (found && found.length) break;
            await sleep(1000);
          }
          return found;
        },
        { wait: 2000 },
      );
      const base = kuaishouMetricsFromCards(cards, id);
      if (!base) return null;
      let shares: unknown = null;
      try {
        shares = await driver.withTab(
          `https://cp.kuaishou.com/statistics/article/detail/${encodeURIComponent(id)}`,
          (tab) => driver.evaluate(tab, kuaishouShareJs),
          { wait: 2000 },
        );
      } catch {
        shares = null;
      }
      return { ...base, shares: kuaishouCount(shares) };
    },

    async zhihu({ url }: { url?: string }) {
      const id = zhihuPinId(url);
      if (!id) return null;
      const expr = `(${readZhihuStatisticCards.toString()})(document)`;
      const page = `https://www.zhihu.com/creator/analytics/work/pin/${id}`;
      const cards = await driver.withTab(
        page,
        async (tab) => {
          let found: ZhihuStatisticCard[] | null = null;
          for (let i = 0; i < 8; i++) {
            found = await driver.evaluate(tab, expr);
            if (found && found.some((c) => c && c.title === "播放总量"))
              return found;
            await sleep(1000);
          }
          return found;
        },
        { wait: 2000 },
      );
      return zhihuMetricsFromCards(cards);
    },

    async channels({ p }: { p: any }) {
      const source = String(
        p?.body || p?.desc || p?.shortTitle || p?.title || "",
      );
      const first = source.split("\n")[0]!.trim().slice(0, 30);
      if (!first) return null;
      const numbers = await driver.withTab(
        "https://channels.weixin.qq.com/platform/post/list",
        (tab) =>
          driver.evaluate(
            tab,
            `(()=>{const R=document.querySelector('wujie-app')&&document.querySelector('wujie-app').shadowRoot;if(!R)return null;const c=[...R.querySelectorAll('.post-feed-item')].find(c=>c.innerText.trim().startsWith(${J(first)}));if(!c)return null;const o={};for(const d of c.querySelectorAll('.data-item')){const k=/eyes/.test(d.innerHTML)?'views':/outlined-like/.test(d.innerHTML)?'likes':/comment/.test(d.innerHTML)?'comments':/icon-share/.test(d.innerHTML)?'shares':/thumb/.test(d.innerHTML)?'recommend':'';if(k)o[k]=d.innerText.trim()}return o})()`,
          ),
        { wait: 14000 },
      );
      return (
        numbers && {
          views: num(numbers.views),
          likes: num(numbers.likes),
          comments: num(numbers.comments),
          shares: num(numbers.shares),
          extra: { 推荐: num(numbers.recommend) },
        }
      );
    },

    async youtube({ url, p }: { url?: string; p: any }) {
      const id = idOf(url, /youtu\.be\/([\w-]+)/);
      const counts = await driver.withTab(
        "https://studio.youtube.com/",
        async (tab) => {
          await driver.evaluate(
            tab,
            `(location.href = location.href.replace(/(\\/channel\\/[^/]+).*/, '$1/videos/upload'), 1)`,
          );
          await sleep(10000);
          return driver.evaluate(
            tab,
            `(()=>{const r=[...document.querySelectorAll('ytcp-video-row')].find(r=>{const a=r.querySelector('a[href*="/video/"]');return (${J(id)}&&a&&a.href.includes(${J(id)}))||((r.querySelector('#video-title')||{}).innerText||'').trim()===${J(p.title)}});if(!r)return null;const g=(k)=>((r.querySelector('.tablecell-'+k)||{}).innerText||'').trim();return {views:g('views'),comments:g('comments'),likes:g('likes')}})()`,
          );
        },
        { wait: 9000 },
      );
      return (
        counts && {
          views: num(counts.views),
          comments: num(counts.comments),
          likes: num(counts.likes),
        }
      );
    },

    async x({ url, detail }: { url?: string; detail?: string }) {
      const one = async (target: string | undefined) => {
        if (!/status\/\d+/.test(target || "")) return null;
        const label = await driver.withTab(
          target!,
          (tab) =>
            driver.evaluate(
              tab,
              `(()=>{const a=document.querySelector('article');const g=a&&a.querySelector('[role=group][aria-label]');return g?g.getAttribute('aria-label'):null})()`,
            ),
          { wait: 10000 },
        );
        if (!label) return null;
        const get = (key: string) =>
          num(
            (label.match(
              new RegExp(`([\\d,.]+[KM]?)\\s+${key}`, "i"),
            ) || [])[1],
          ) ?? 0;
        return {
          views: get("views?"),
          likes: get("likes?"),
          comments: get("repl(?:y|ies)"),
          favorites: get("bookmarks?"),
          shares: get("reposts?"),
        };
      };
      const video = await one(url);
      const article = (
        (detail || "").match(
          /长文\s*(https:\/\/x\.com\/[^\s（）()]+?\/status\/\d+)/,
        ) || []
      )[1];
      if (!article || article === url) return video;
      await sleep(2000);
      const long = await one(article);
      if (!video && !long) return null;
      const sum = (key: keyof NonNullable<typeof video>) =>
        (video?.[key] ?? 0) + (long?.[key] ?? 0);
      return {
        views: sum("views"),
        likes: sum("likes"),
        comments: sum("comments"),
        favorites: sum("favorites"),
        shares: sum("shares"),
        extra: {
          视频帖播放: video?.views ?? null,
          长文播放: long?.views ?? null,
        },
      };
    },

    async instagram({ url }: { url?: string }) {
      const shortcode = idOf(url, /\/reel\/([\w-]+)/);
      if (!shortcode) return null;
      const metric = await driver.withTab(
        url!,
        (tab) =>
          driver.evaluate(
            tab,
            `(async()=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';let pk=0n;for(const c of ${J(shortcode)})pk=pk*64n+BigInt(A.indexOf(c));
      const r=await fetch('/api/v1/media/'+pk+'/info/',{credentials:'include',headers:{'X-IG-App-ID':'936619743392459'}});if(!r.ok)return null;const it=((await r.json()).items||[])[0];
      return it?{views:it.play_count??it.ig_play_count,likes:it.like_count,comments:it.comment_count,shares:it.reshare_count}:null})()`,
          ),
        { wait: 6000 },
      );
      return (
        metric && {
          views: metric.views ?? null,
          likes: metric.likes ?? null,
          comments: metric.comments ?? null,
          shares: metric.shares ?? null,
        }
      );
    },

    async threads({ url }: { url?: string }) {
      if (!/\/post\//.test(url || "")) return null;
      const metric = await driver.withTab(
        url!,
        (tab) => driver.evaluate(tab, thActionsJs),
        { wait: 8000 },
      );
      if (!metric) return null;
      return {
        views: null,
        likes: num(metric.likes),
        comments: num(metric.comments),
        shares: num(metric.reposts),
        extra: { 分享: num(metric.shares) },
      };
    },
  };
}

export type MetricCollectors = ReturnType<
  typeof createMetricCollectors
>;
