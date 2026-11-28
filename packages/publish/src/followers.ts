/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PublishSettings } from "./config.js";
import { PublishDriver, sleep } from "./driver.js";
import { num, TH_FOLLOWERS } from "./metrics.js";

const J = JSON.stringify;

export const dayOf = (value: string | number | Date): string => {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export const today = (): string => dayOf(Date.now());

const get = (url: string) =>
  `fetch(${J(url)},{credentials:'include'}).then(r=>r.json())`;

const SHADOW_TEXT = `(()=>{const R=document.querySelector('wujie-app')&&document.querySelector('wujie-app').shadowRoot;if(!R)return '';const w=document.createTreeWalker(R,NodeFilter.SHOW_TEXT);let s=[],x;while(x=w.nextNode()){const p=x.parentElement;if(p&&/STYLE|SCRIPT/.test(p.tagName))continue;const v=x.textContent.trim().replace(/\\s+/g,' ');if(v)s.push(v)}return s.join(' | ')})()`;

export interface FollowerHistory {
  day: string;
  total?: number | null;
  net?: number | null;
  gain?: number | null;
  loss?: number | null;
}

export interface FollowerResult {
  total: number;
  todayNet?: number;
  history: FollowerHistory[];
}

function siteConfig(settings: PublishSettings) {
  const raw = settings.site;
  if (!raw || raw.enabled === false) return null;
  const base = String(raw.base ?? "").replace(/\/$/, "");
  return {
    admin: base + String(raw.adminPath ?? "/admin"),
    dashboardApi: String(
      raw.dashboardApi ?? "/api/admin/dashboard",
    ),
    salesOnly: raw.salesOnly === true || raw.provider === "xiaoe",
  };
}

export function createFollowerCollectors(
  driver: PublishDriver,
  settings: PublishSettings,
) {
  const site = siteConfig(settings);
  return {
    async bilibili(): Promise<FollowerResult | null> {
      const result = await driver.withTab(
        "https://member.bilibili.com/platform/home",
        (tab) =>
          driver.evaluate(
            tab,
            `Promise.all([${get("/x/web/index/stat")},${get("/x/web/data/v2/overview/stat/graph?period=2&s_locale=zh_CN&type=fan")}]).then(([a,b])=>({total:a.data&&a.data.total_fans,inc:a.data&&a.data.incr_fans,tend:(b.data&&b.data.tendency)||[]}))`,
          ),
      );
      return (
        result &&
        result.total != null && {
          total: result.total,
          todayNet: result.inc || 0,
          history: (result.tend || []).map((row: any) => ({
            day: dayOf(row.date_key * 1000),
            net: row.total_inc,
          })),
        }
      );
    },

    async douyin(): Promise<FollowerResult | null> {
      const total = await driver.withTab(
        "https://creator.douyin.com/creator-micro/home",
        async (tab) => {
          await sleep(3000);
          return driver.evaluate(
            tab,
            `${get("/web/api/media/user/info/")}.then(x=>x.user&&x.user.follower_count)`,
          );
        },
      );
      return total != null ? { total, history: [] } : null;
    },

    async xhs(): Promise<FollowerResult | null> {
      const result = await driver.withTab(
        "https://creator.xiaohongshu.com/statistics/fans-data",
        async (tab) => {
          await sleep(3000);
          return driver.evaluate(
            tab,
            `${get("/api/galaxy/creator/data/fans/overall_new")}.then(x=>{const d=x.data.thirty,m=(a)=>Object.fromEntries((a||[]).map(i=>[i.date,i.count]));const g=m(d.rise_fans_list),l=m(d.leave_fans_list);return {total:d.fans_count,list:(d.fans_list||[]).map(i=>({date:i.date,total:i.count,gain:g[i.date],loss:l[i.date]}))}})`,
          );
        },
      );
      return (
        result &&
        result.total != null && {
          total: result.total,
          history: result.list.map((row: any) => ({
            day: dayOf(row.date),
            total: row.total,
            gain: row.gain ?? null,
            loss: row.loss ?? null,
          })),
        }
      );
    },

    async channels(): Promise<FollowerResult | null> {
      const text = await driver.withTab(
        "https://channels.weixin.qq.com/platform/statistic/follower",
        async (tab) => {
          for (let index = 0; index < 8; index++) {
            await sleep(2000);
            const content = await driver
              .evaluate(tab, SHADOW_TEXT)
              .catch(() => "");
            if (
              /关注者总数 \| \d/.test(content) &&
              /\d{4}\/\d+\/\d+ \|/.test(content)
            )
              return content;
          }
          return driver.evaluate(tab, SHADOW_TEXT);
        },
        { wait: 9000 },
      );
      const total = num(
        (
          (text || "").match(
            /关注者总数 \| ([\d,.万]+)/,
          ) || []
        )[1],
      );
      if (total == null) return null;
      const history = [
        ...(text || "").matchAll(
          /(\d{4})\/(\d{1,2})\/(\d{1,2}) \| (-?[\d,]+) \| ([\d,]+) \| ([\d,]+) \| ([\d,]+)/g,
        ),
      ].map((match) => ({
        day: `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`,
        total: num(match[7]),
        gain: num(match[5]),
        loss: num(match[6]),
      }));
      return { total, history };
    },

    async youtube(): Promise<FollowerResult | null> {
      const text = await driver.withTab(
        "https://studio.youtube.com/",
        async (tab) => {
          for (let index = 0; index < 8; index++) {
            await sleep(2500);
            const content = await driver
              .evaluate(tab, `document.body.innerText`)
              .catch(() => "");
            if (
              /当前订阅人数|Current subscribers/.test(content)
            )
              return content;
          }
          return "";
        },
        { wait: 9000 },
      );
      const total = num(
        (
          (text || "").match(
            /(?:当前订阅人数|Current subscribers)\s*\n?\s*([\d,.]+\s*[万KM]?)/,
          ) || []
        )[1],
      );
      return total != null ? { total, history: [] } : null;
    },

    async x(): Promise<FollowerResult | null> {
      const handle = settings.xHandle;
      if (!handle) return null;
      const text = await driver.withTab(
        `https://x.com/${handle}`,
        async (tab) => {
          for (let index = 0; index < 6; index++) {
            await sleep(2000);
            const value = await driver
              .evaluate(
                tab,
                `(document.querySelector('a[href$="/verified_followers"],a[href$="/followers"]')||{}).innerText||''`,
              )
              .catch(() => "");
            if (value) return value;
          }
          return "";
        },
        { wait: 9000 },
      );
      const total = num((text || "").replace(/\n/g, " "));
      return total != null ? { total, history: [] } : null;
    },

    async instagram(): Promise<FollowerResult | null> {
      const text = await driver.withTab(
        "https://www.instagram.com/",
        async (tab) => {
          let url: string | null = null;
          for (let index = 0; index < 8 && !url; index++) {
            await sleep(2000);
            url = await driver
              .evaluate(
                tab,
                `(()=>{const i=[...document.querySelectorAll('a[href] img[alt]')].find(i=>/的头像|profile picture/i.test(i.alt)&&i.getBoundingClientRect().x<150);return i?i.closest('a').getAttribute('href'):null})()`,
              )
              .catch(() => null);
          }
          if (!url) return null;
          await driver.evaluate(
            tab,
            `(location.href=${J(url)},1)`,
          );
          for (let index = 0; index < 8; index++) {
            await sleep(2500);
            const value = await driver
              .evaluate(
                tab,
                `(document.body.innerText.match(/([\\d,.]+\\s*[万KM]?)\\s*(?:粉丝|位粉丝|followers)/i)||[])[1]||''`,
              )
              .catch(() => "");
            if (value) return value;
          }
          return null;
        },
        { wait: 6000 },
      );
      const total = num(text);
      return total != null ? { total, history: [] } : null;
    },

    async threads(): Promise<FollowerResult | null> {
      const text = await driver.withTab(
        "https://www.threads.com/",
        async (tab) => {
          let url: string | null = null;
          for (let index = 0; index < 8 && !url; index++) {
            await sleep(2000);
            url = await driver
              .evaluate(
                tab,
                `(()=>{const a=[...document.querySelectorAll('a[href^="/@"]')].find(a=>/个人主页|Profile/.test((a.getAttribute('aria-label')||'')+a.innerText)||a.getBoundingClientRect().x<120);return a?a.getAttribute('href').split('/').slice(0,2).join('/'):null})()`,
              )
              .catch(() => null);
          }
          if (!url) return null;
          await driver.evaluate(
            tab,
            `(location.href=${J(url)},1)`,
          );
          for (let index = 0; index < 8; index++) {
            await sleep(2500);
            const value = await driver
              .evaluate(
                tab,
                `(document.body.innerText.match(${TH_FOLLOWERS})||[])[1]||''`,
              )
              .catch(() => "");
            if (value) return value;
          }
          return null;
        },
        { wait: 6000 },
      );
      const total = num(text);
      return total != null ? { total, history: [] } : null;
    },

    async zsz(): Promise<FollowerResult | null> {
      if (!site || site.salesOnly) return null;
      const result = await driver.withTab(site.admin, (tab) =>
        driver.evaluate(
          tab,
          `${get(site.dashboardApi)}.then(x=>({total:x.funnel.totalRegistered,trend:x.registrationTrend||[]}))`,
        ),
      );
      return (
        result &&
        result.total != null && {
          total: result.total,
          todayNet:
            (result.trend[result.trend.length - 1] || {}).count || 0,
          history: result.trend
            .slice(0, -1)
            .map((row: any) => ({
              day: row.date,
              net: row.count,
              gain: row.count,
              loss: 0,
            })),
        }
      );
    },
  };
}

export type FollowerCollectors = ReturnType<
  typeof createFollowerCollectors
>;
