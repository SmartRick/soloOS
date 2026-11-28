/* eslint-disable @typescript-eslint/no-explicit-any */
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

export interface CollectedMetric {
  views: number | null;
  likes?: number | null;
  comments?: number | null;
  favorites?: number | null;
  shares?: number | null;
  extra?: Record<string, unknown>;
}

function siteConfig(settings: PublishSettings) {
  const raw = settings.site;
  if (!raw || raw.enabled === false) return null;
  const base = String(raw.base ?? "").replace(/\/$/, "");
  return {
    admin: base + String(raw.adminPath ?? "/admin"),
    coursesApi: String(raw.coursesApi ?? "/api/courses?admin=1"),
    salesOnly: raw.salesOnly === true || raw.provider === "xiaoe",
  };
}

export function createMetricCollectors(
  driver: PublishDriver,
  settings: PublishSettings,
) {
  const site = siteConfig(settings);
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
                `document.querySelectorAll('[class*=video-card-info]').length`,
              )
              .catch(() => 0));
            index++
          )
            await sleep(2000);
          await sleep(1500);
          return driver.evaluate(
            tab,
            `(()=>{for(const c of document.querySelectorAll('[class*=video-card-info]')){const k=Object.keys(c).find(k=>k.startsWith('__reactFiber'));let f=c[k];for(let i=0;i<25&&f;i++,f=f.return){const pr=f.memoizedProps;if(!pr)continue;const v=Object.values(pr).find(v=>v&&typeof v==='object'&&v.aweme_id&&v.desc!==undefined);if(v){if((${J(id)}&&v.aweme_id===${J(id)})||v.item_title===${J(p.title)})return v.statistics||null;break;}}}return null})()`,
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

    async zsz({ url, p }: { url?: string; p: any }) {
      const id = idOf(url, /courseId=(\w+)/);
      if (!site || site.salesOnly) return null;
      const course = await driver.withTab(site.admin, (tab) =>
        driver.evaluate(
          tab,
          `fetch(${J(site.coursesApi)},{credentials:'include'}).then(r=>r.json()).then(x=>{const c=(x.courses||[]).find(c=>c._id===${J(id)}||c.title===${J(p.title)});return c?{views:c.viewCount||0}:null})`,
        ),
      );
      return course && { views: course.views };
    },
  };
}

export type MetricCollectors = ReturnType<
  typeof createMetricCollectors
>;
