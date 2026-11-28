/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PublishSettings } from "./config.js";
import { PublishDriver, sleep } from "./driver.js";

const J = JSON.stringify;
const firstLine = (text: string) => text.split("\n")[0]!.trim();

function siteConfig(settings: PublishSettings) {
  const site = settings.site;
  if (!site || site.enabled === false) return null;
  const base = String(site.base ?? "").replace(/\/$/, "");
  return {
    admin: base + String(site.adminPath ?? "/admin"),
    coursesApi: String(site.coursesApi ?? "/api/courses?admin=1"),
    salesOnly: site.salesOnly === true || site.provider === "xiaoe",
    courseUrl: (course: { seriesId?: string; id?: string; _id?: string }) =>
      base +
      String(site.coursePath ?? "/series/{seriesId}?courseId={id}")
        .replace("{seriesId}", course.seriesId ?? "")
        .replace("{id}", course.id ?? course._id ?? ""),
  };
}

export function createChecks(
  driver: PublishDriver,
  settings: PublishSettings,
) {
  const site = siteConfig(settings);

  const checks = {
    async xExisting(text: string) {
      const first = firstLine(text);
      const scheduled = await driver.withTab(
        "https://x.com/compose/post/unsent/scheduled",
        async (tab) => {
          let content = "";
          for (let index = 0; index < 10 && !content; index++) {
            await sleep(3000);
            content = await driver.evaluate(
              tab,
              `(document.querySelector('[role=dialog]')||{innerText:''}).innerText`,
            );
          }
          return {
            has: content.includes(first),
            when: (content.match(/Will send on[^\n]*/) || [""])[0]!,
          };
        },
        { wait: 2000 },
      );
      if (scheduled.has)
        return { state: "scheduled", detail: scheduled.when };
      const posted = await driver.withTab(
        "https://x.com/home",
        async (tab) => {
          const me = await driver.evaluate(
            tab,
            `(document.querySelector('a[data-testid=AppTabBar_Profile_Link]')||{}).href||''`,
          );
          if (!me) return null;
          await driver.evaluate(
            tab,
            `(location.href=${J(me)},1)`,
          );
          await sleep(8000);
          return driver.evaluate(
            tab,
            `(()=>{const a=[...document.querySelectorAll('article')].find(a=>((a.querySelector('[data-testid=tweetText]')||{}).innerText||'').trim().startsWith(${J(first)}));if(!a)return null;const t=a.querySelector('time');return t&&t.parentElement.href})()`,
          );
        },
      );
      return posted
        ? { state: "published", detail: posted, url: posted }
        : null;
    },

    async xSubmit(
      tabId: number,
      text: string,
      scheduleIso: string | null,
    ) {
      const BOX = `document.querySelector('[data-testid=tweetTextarea_0]')`;
      const BTN = `document.querySelector('[data-testid=tweetButton]')`;
      for (let index = 0; index < 180; index++) {
        const state = await driver
          .evaluate(
            tabId,
            `(()=>{const b=${BTN};return {box:!!${BOX},dlg:/compose\\/post/.test(location.href),ok:!!b&&b.getAttribute('aria-disabled')!=='true'&&!b.disabled}})()`,
          )
          .catch(() => null);
        if (state && (!state.box || !state.dlg))
          return {
            ok: false,
            reason: "X 发帖框不见了（页面被关或跳走），要重建",
          };
        if (state && state.ok) break;
        if (index === 179)
          return {
            ok: false,
            reason: "X 视频处理超过 30 分钟，按钮一直不可点",
          };
        await sleep(10000);
      }
      const got = await driver.evaluate(tabId, `${BOX}.innerText`);
      if (
        got.replace(/\s+/g, "") !== text.replace(/\s+/g, "")
      )
        return {
          ok: false,
          reason: "X 发帖框里的文案和 publish.json 不一致",
        };
      if (scheduleIso) {
        const date = new Date(scheduleIso);
        const timeZone = { timeZone: "Asia/Shanghai" };
        const day = new Intl.DateTimeFormat("en-US", {
          ...timeZone,
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(date);
        const hm = new Intl.DateTimeFormat("en-US", {
          ...timeZone,
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        }).format(date);
        const scheduled = await driver.evaluate(
          tabId,
          `(document.body.innerText.match(/Will send on[^\\n]*/)||[''])[0]`,
        );
        if (!scheduled.includes(day) || !scheduled.includes(hm))
          return {
            ok: false,
            reason: `X 定时不对：页面是「${scheduled || "没设"}」，应该是 ${day} ${hm}`,
          };
        const label = await driver.evaluate(
          tabId,
          `${BTN}.innerText.trim()`,
        );
        if (label !== "Schedule")
          return {
            ok: false,
            reason: `X 按钮是「${label}」不是 Schedule，没点`,
          };
      }
      await driver.evaluate(tabId, `${BTN}.click()`);
      await sleep(6000);
      const after = await checks.xExisting(text);
      if (after) return { ok: true, ...after };
      return {
        ok: false,
        reason:
          "X 点了提交，但定时列表和主页里都没找到这条，请人工看一眼（不要再点第二次）",
      };
    },

    async ytRows(title: string) {
      return driver.withTab(
        "https://studio.youtube.com/",
        async (tab) => {
          const url = await driver.evaluate(tab, `location.href`);
          const match = url.match(/channel\/([^/?]+)/);
          if (!match) return null;
          await driver.evaluate(
            tab,
            `(location.href='https://studio.youtube.com/channel/${match[1]}/videos/upload',1)`,
          );
          for (let index = 0; index < 12; index++) {
            await sleep(5000);
            if (
              await driver
                .evaluate(
                  tab,
                  `document.querySelectorAll('ytcp-video-row').length`,
                )
                .catch(() => 0)
            )
              break;
          }
          return driver.evaluate(
            tab,
            `[...document.querySelectorAll('ytcp-video-row')].filter(r=>r.innerText.includes(${J(title)})).map(r=>{const t=r.innerText.replace(/\\s+/g,' ');const st=(t.match(/已安排|定时|首播|公开|不公开|私享|草稿|待处理/g)||[]).join('/');const d=(t.match(/\\d{4}年\\d+月\\d+日/)||[''])[0];const a=r.querySelector('a[href*="/video/"]');return (st||'状态未知')+(d?' '+d:'')+(a?' https://youtu.be/'+a.href.split('/video/')[1].split('/')[0]:'')})`,
          );
        },
        { wait: 9000 },
      );
    },

    async ytSubmit(
      tabId: number,
      title: string,
      scheduleIso: string | null,
    ) {
      const D = `document.querySelector('ytcp-uploads-dialog')`;
      if (
        !(await driver
          .evaluate(tabId, `!!${D}`)
          .catch(() => false))
      ) {
        const rows = await checks.ytRows(title).catch(() => null);
        if (
          rows &&
          rows.length === 1 &&
          /已安排|定时|首播/.test(rows[0]!) &&
          !/草稿|待处理/.test(rows[0]!)
        )
          return {
            ok: true,
            state: "scheduled",
            detail: `${rows[0]!.replace(/ https:\S+/, "")}（上传对话框已关，Studio 列表核对）`,
            url: (rows[0]!.match(/https:\S+/) || [])[0],
          };
        return {
          ok: false,
          reason: `YouTube 上传对话框已经关了，Studio 里是「${rows ? rows.join(" / ") : "没读到"}」；是草稿的话要点「编辑草稿」重新设定时`,
        };
      }
      if (scheduleIso) {
        const date = new Date(Date.parse(scheduleIso) + 8 * 3600e3);
        const pad = (value: number) =>
          String(value).padStart(2, "0");
        const want = `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
        const got = await driver.evaluate(
          tabId,
          `(()=>{const a=document.querySelector('#datepicker-trigger');const i=document.querySelector('ytcp-visibility-scheduler input, ytcp-datetime-picker input');return (a?a.innerText.trim():'')+' '+(i?i.value:'')})()`,
        );
        if (got !== want)
          return {
            ok: false,
            reason: `YouTube 定时不对：页面是「${got.trim() || "没设"}」，应该是 ${want}`,
          };
      }
      const button = await driver.evaluate(
        tabId,
        `(()=>{const b=${D}.querySelector('#done-button');return b?b.innerText.trim()+'|'+(b.hasAttribute('disabled')||b.getAttribute('aria-disabled')==='true'):''})()`,
      );
      const want = scheduleIso ? "预定" : "发布";
      if (button !== `${want}|false`)
        return {
          ok: false,
          reason: `YouTube 提交按钮状态是「${button}」，不是可点的「${want}」，没点`,
        };
      await driver.evaluate(
        tabId,
        `${D}.querySelector('#done-button').click()`,
      );
      await sleep(8000);
      const text = await driver
        .evaluate(tabId, `document.body.innerText`)
        .catch(() => "");
      const link = (
        text.match(/https:\/\/youtu\.be\/[\w-]+/) || [""]
      )[0]!;
      let rows: string[] | null = null;
      for (let index = 0; index < 7; index++) {
        if (index) await sleep(30000);
        rows = await checks.ytRows(title).catch(() => null);
        if (
          rows &&
          rows.length === 1 &&
          /已安排|定时|公开|首播/.test(rows[0]!) &&
          !/待处理|草稿/.test(rows[0]!)
        )
          return {
            ok: true,
            state: scheduleIso ? "scheduled" : "published",
            detail: rows[0]!.replace(/ https:\S+/, ""),
            url: link || (rows[0]!.match(/https:\S+/) || [])[0],
          };
        if (rows && rows.length > 1) break;
      }
      return {
        ok: false,
        reason: `YouTube 点了「${want}」，但 Studio 里的状态没确认上（${rows ? `${rows.length} 条：${rows.join(" / ")}` : "列表没读到"}），请人工看一眼，不要重复提交`,
      };
    },

    async zszCourses(title: string) {
      if (!site || site.salesOnly) return [];
      return driver.withTab(site.admin, (tab) =>
        driver.evaluate(
          tab,
          `fetch(${J(site.coursesApi)},{credentials:'include'}).then(r=>r.json()).then(d=>(d.courses||[]).filter(c=>c.title===${J(title)}).map(c=>({id:c._id,vis:c.visibilityStatus,seriesId:c.seriesId})))`,
        ),
      );
    },

    async douyinTopics(tabId: number) {
      return driver.evaluate(
        tabId,
        `[...new Set([...document.querySelectorAll('[data-mention]')].map(e=>e.innerText.trim()).filter(Boolean))]`,
      );
    },

    async igScheduled(
      caption: string,
      scheduleIso: string | null,
    ) {
      const head = [...firstLine(caption)].slice(0, 30).join("");
      const weeks = scheduleIso
        ? Math.max(
            0,
            Math.ceil(
              (Date.parse(scheduleIso) - Date.now()) /
                (7 * 86400e3),
            ),
          ) + 1
        : 2;
      return driver.withTab(
        "https://www.instagram.com/scheduled_content/",
        async (tab) => {
          let count = -1;
          for (
            let week = 0;
            week <= Math.min(weeks, 12);
            week++
          ) {
            if (week) {
              const clicked = await driver.click(
                tab,
                `[...document.querySelectorAll('main [role=button],main button')].find(b=>(b.getAttribute('aria-label')||b.innerText).trim()==='下周'||/next week/i.test(b.getAttribute('aria-label')||''))`,
              );
              if (!clicked) break;
            }
            for (let index = 0; index < 6; index++) {
              await sleep(2500);
              count = await driver
                .evaluate(
                  tab,
                  `(()=>{const m=document.querySelector('main');if(!m||!/周视图|Week/.test(m.innerText))return -1;return m.innerText.split(${J(head)}).length-1})()`,
                )
                .catch(() => -1);
              if (count >= 0) break;
            }
            if (count < 0)
              throw new Error(
                "Instagram 定时内容页没打开（没登录或页面改版）",
              );
            if (count > 0)
              return {
                state: "scheduled",
                detail:
                  count > 1
                    ? `定时内容里有 ${count} 条同标题，可能发重了`
                    : "定时内容里已有这一期",
                count,
              };
          }
          return null;
        },
        { wait: 6000 },
      );
    },

    async igExisting(
      caption: string,
      scheduleIso: string | null,
    ) {
      const head = [...firstLine(caption)].slice(0, 30).join("");
      const scheduled = await checks
        .igScheduled(caption, scheduleIso)
        .catch(() => null);
      if (scheduled) return scheduled;
      return driver.withTab(
        "https://www.instagram.com/",
        async (tab) => {
          let username: string | null = null;
          for (
            let index = 0;
            index < 10 && !username;
            index++
          ) {
            username = await driver
              .evaluate(
                tab,
                `(()=>{const i=[...document.querySelectorAll('a[href] img[alt]')].find(i=>/的头像|profile picture/i.test(i.alt)&&i.getBoundingClientRect().x<150);return i?i.closest('a').getAttribute('href').replace(/\\//g,''):null})()`,
              )
              .catch(() => null);
            if (!username) await sleep(2000);
          }
          if (!username)
            throw new Error("Instagram 没登录或页面没打开");
          await driver.evaluate(
            tab,
            `(location.href='/${username}/reels/',1)`,
          );
          let hrefs: string[] = [];
          for (
            let index = 0;
            index < 10 && !hrefs.length;
            index++
          ) {
            await sleep(2500);
            hrefs = await driver
              .evaluate(
                tab,
                `[...new Set([...document.querySelectorAll('a[href*="/reel/"]')].map(a=>a.getAttribute('href').replace(/^.*?(\\/reel\\/[^/]+\\/).*$/,'$1')))].slice(0,4)`,
              )
              .catch(() => []);
          }
          for (const href of hrefs) {
            await driver.evaluate(
              tab,
              `(location.href='${href}',1)`,
            );
            for (let index = 0; index < 8; index++) {
              await sleep(2000);
              if (
                await driver
                  .evaluate(
                    tab,
                    `document.body.innerText.includes(${J(head)})`,
                  )
                  .catch(() => false)
              )
                return {
                  state: "published",
                  detail: "Instagram 上已有这一期",
                  url: `https://www.instagram.com${href}`,
                };
            }
          }
          return null;
        },
        { wait: 6000 },
      );
    },

    async igSubmit(
      tabId: number,
      caption: string,
      scheduleIso: string | null,
    ) {
      const DLG = `[...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join('\\n')`;
      const BOX = `document.querySelector('[role=dialog] [contenteditable=true]')`;
      if (
        !(await driver
          .evaluate(tabId, `!!${BOX}`)
          .catch(() => false))
      )
        return {
          ok: false,
          reason: "Instagram 发帖窗口不见了（页面被关或刷新），要重新填",
        };
      const norm = (value: unknown) =>
        String(value || "").replace(/\s+/g, "");
      if (
        norm(await driver.evaluate(tabId, `${BOX}.innerText`)) !==
        norm(caption)
      )
        return {
          ok: false,
          reason: "Instagram 配文和 publish.json 不一致",
        };
      const want = scheduleIso ? "预设发布时间" : "分享";
      if (scheduleIso) {
        const date = new Date(Date.parse(scheduleIso) + 8 * 3600e3);
        const expected = `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}-${date.getUTCDate()} ${date.getUTCHours()}:${date.getUTCMinutes()}`;
        const got = await driver.evaluate(
          tabId,
          `(()=>{const t=${DLG};const m=t.match(/(\\d{4})年(\\d{1,2})月(\\d{1,2})日/);const h=document.querySelector('[role=dialog] input[aria-label=Hours]'),mi=document.querySelector('[role=dialog] input[aria-label=Minutes]');return (m?[+m[1],+m[2],+m[3]].join('-'):'')+' '+(h?+h.getAttribute('aria-valuenow'):'')+':'+(mi?+mi.getAttribute('aria-valuenow'):'')})()`,
        );
        if (got !== expected)
          return {
            ok: false,
            reason: `Instagram 定时不对：页面是 ${got}，应该是 ${expected}`,
          };
      }
      const BTN = `[...document.querySelectorAll('[role=dialog] div, [role=dialog] button')].filter(e=>e.childElementCount===0&&e.getClientRects().length&&e.innerText.trim()===${J(want)}).at(-1)`;
      if (!(await driver.evaluate(tabId, `!!(${BTN})`)))
        return {
          ok: false,
          reason: `Instagram 找不到「${want}」按钮，没点`,
        };
      await driver.click(tabId, BTN);
      for (let index = 0; index < 240; index++) {
        await sleep(10000);
        const text = await driver
          .evaluate(tabId, DLG)
          .catch(() => "");
        if (
          /无法分享|出错了|无法发布|couldn.t be shared|went wrong/i.test(
            text,
          )
        )
          return {
            ok: false,
            reason: `Instagram 上传失败：${text.replace(/\n/g, " ").slice(0, 60)}（没有重试，避免发重；请人工看一眼）`,
          };
        if (
          /已分享|已预设|已安排|预设好|has been shared|scheduled/i.test(
            text,
          )
        ) {
          if (scheduleIso)
            return {
              ok: true,
              state: "scheduled",
              detail: `已预设 ${scheduleIso.slice(0, 16).replace("T", " ")}`,
            };
          const existing = await checks
            .igExisting(caption, null)
            .catch(() => null);
          return {
            ok: true,
            state: "published",
            detail: "已分享",
            url: (existing as any)?.url,
          };
        }
      }
      return {
        ok: false,
        reason:
          "Instagram 点了之后 40 分钟还没传完，请人工看一眼（不要再点第二次）",
      };
    },

    async threadsExisting(text: string) {
      const head = [...firstLine(text)].slice(0, 30).join("");
      return driver.withTab(
        "https://www.threads.com/",
        async (tab) => {
          let profile: string | null = null;
          for (
            let index = 0;
            index < 10 && !profile;
            index++
          ) {
            profile = await driver
              .evaluate(
                tab,
                `(()=>{const a=[...document.querySelectorAll('a[href^="/@"]')].find(a=>/个人主页|Profile/.test((a.getAttribute('aria-label')||'')+a.innerText)||a.getBoundingClientRect().x<120);return a?a.getAttribute('href').split('/').slice(0,2).join('/'):null})()`,
              )
              .catch(() => null);
            if (!profile) await sleep(2000);
          }
          if (!profile)
            throw new Error("Threads 没登录或页面没打开");
          await driver.evaluate(
            tab,
            `(location.href=${J(profile)},1)`,
          );
          for (let index = 0; index < 8; index++) {
            await sleep(2500);
            const href = await driver
              .evaluate(
                tab,
                `(()=>{const head=${J(head)}.replace(/\\s+/g,'');
  for(const a of document.querySelectorAll('a[href*="/post/"]')){ if(!a.querySelector('time')) continue;
    let c=a; for(let i=0;i<10&&c;i++){ c=c.parentElement; if(c&&c.innerText&&c.innerText.replace(/\\s+/g,'').includes(head)) return a.getAttribute('href').split('?')[0]; if(c&&c.querySelectorAll('a[href*="/post/"] time').length>1) break; } }
  return null})()`,
              )
              .catch(() => null);
            if (href)
              return {
                state: "published",
                detail: "Threads 上已有这一条",
                url: `https://www.threads.com${href}`,
              };
          }
          return null;
        },
        { wait: 6000 },
      );
    },

    async threadsSubmit(
      tabId: number,
      text: string,
      scheduleIso: string | null,
    ) {
      if (scheduleIso)
        return {
          ok: false,
          reason:
            "Threads 这期有定时：请在发帖窗口「…」里手动设定时，再点发布",
        };
      const DLG = `[...document.querySelectorAll('div[role=dialog]')].filter(d=>d.querySelector('[contenteditable=true]')).at(-1)`;
      if (
        !(await driver
          .evaluate(tabId, `!!(${DLG})`)
          .catch(() => false))
      )
        return {
          ok: false,
          reason: "Threads 发帖窗口不见了（页面被关或刷新），要重新填",
        };
      const norm = (value: unknown) =>
        String(value || "").replace(/\s+/g, "");
      if (
        norm(
          await driver.evaluate(
            tabId,
            `(${DLG}).querySelector('[contenteditable=true]').innerText`,
          ),
        ) !== norm(text)
      )
        return {
          ok: false,
          reason: "Threads 正文和 publish.json 不一致",
        };
      if (
        !(await driver.evaluate(
          tabId,
          `!!(${DLG}).querySelector('video')`,
        ))
      )
        return {
          ok: false,
          reason: "Threads 发帖窗口里没有视频",
        };
      const BTN = `[...(${DLG}).querySelectorAll('div[role=button],button')].filter(e=>e.getClientRects().length&&/^(发布|Post)$/.test(e.innerText.trim())).at(-1)`;
      if (
        !(await driver.evaluate(
          tabId,
          `!!(${BTN})&&(${BTN}).getAttribute('aria-disabled')!=='true'`,
        ))
      )
        return {
          ok: false,
          reason: "Threads 找不到可点的「发布」按钮，没点",
        };
      await driver.click(tabId, BTN);
      for (let index = 0; index < 30; index++) {
        await sleep(30000);
        const failed = await driver
          .evaluate(
            tabId,
            `/无法发布|发布失败|出错了|couldn.t post|went wrong/i.test(document.body.innerText)`,
          )
          .catch(() => false);
        if (failed)
          return {
            ok: false,
            reason:
              "Threads 页面提示发布失败（没有重试，避免发重；请人工看一眼）",
          };
        const existing = await checks
          .threadsExisting(text)
          .catch(() => null);
        if (existing)
          return {
            ok: true,
            state: "published",
            detail: "已发布",
            url: existing.url,
          };
      }
      return {
        ok: false,
        reason:
          "Threads 点了发布 15 分钟还没在主页看到，请人工看一眼（不要再点第二次）",
      };
    },
  };
  return checks;
}

export type Checks = ReturnType<typeof createChecks>;
