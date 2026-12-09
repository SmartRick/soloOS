/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PublishDriver } from "./driver.js";
import { sleep } from "./driver.js";

export interface AccountVideo {
  id: string;
  title: string;
  url: string;
  publishedAt?: string | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  favorites?: number | null;
  shares?: number | null;
  extra?: Record<string, unknown>;
}

const PAGE_SIZE = 50;
const MAX_PAGES = 200;

// 抖音作品卡片根节点。改版后 class 为 video-card-<hash>（同行还有 video-card-v2-<hash>）。
// 不用 creator-work-card：封面/标题子节点也带该前缀，会把一张卡片拆成多条。
export const DOUYIN_CARD = "[class*=video-card-]";

export function createAccountCollectors(driver: PublishDriver) {
  return {
    async bilibili(): Promise<AccountVideo[]> {
      try {
        return await driver.withTab(
          "https://member.bilibili.com/platform/upload-manager/article",
          async (tab) => {
            const videos: AccountVideo[] = [];
            const seen = new Set<string>();
            let total: number | null = null;
            for (let page = 1; page <= MAX_PAGES; page++) {
              const result = await driver.evaluate(
                tab,
                `(async()=>{try{
                  const r=await fetch('/x/web/archives?status=pubed&pn=${page}&ps=${PAGE_SIZE}&coop=1',{credentials:'include',signal:AbortSignal.timeout(15000)});
                  if(!r.ok)return {error:'HTTP '+r.status};
                  return {body:await r.json()};
                }catch(e){return {error:e.message||'请求失败'}}})()`,
              );
              if (!result || result.error)
                throw new Error(result?.error || "接口没有响应");
              const body = result.body;
              if (body?.code !== 0)
                throw new Error(
                  body?.code === -101 ? "账号未登录" : "接口返回错误",
                );
              const rows = body.data?.arc_audits;
              const pageInfo = body.data?.page;
              if (
                !Array.isArray(rows) ||
                !Number.isSafeInteger(pageInfo?.count) ||
                pageInfo.count < 0 ||
                (pageInfo.pn != null && pageInfo.pn !== page)
              )
                throw new Error("作品列表格式异常");
              if (total != null && total !== pageInfo.count)
                throw new Error("作品数量在采集中变化，请重试");
              total = pageInfo.count;
              if (Math.ceil(total! / PAGE_SIZE) > MAX_PAGES)
                throw new Error(
                  `作品超过 ${MAX_PAGES * PAGE_SIZE} 条上限，无法完整采集`,
                );
              if (
                rows.length !==
                Math.min(
                  PAGE_SIZE,
                  total! - (page - 1) * PAGE_SIZE,
                )
              )
                throw new Error("作品列表不完整，请重试");
              for (const row of rows) {
                const archive = row?.Archive;
                const stat = row?.stat;
                if (
                  !archive ||
                  !/^BV[0-9A-Za-z]{10}$/.test(archive.bvid) ||
                  typeof archive.title !== "string" ||
                  !archive.title.trim() ||
                  !stat ||
                  !Number.isSafeInteger(stat.view) ||
                  stat.view < 0
                )
                  throw new Error("作品或播放数据格式异常");
                if (seen.has(archive.bvid))
                  throw new Error(
                    "作品分页重复，无法完整采集，请重试",
                  );
                seen.add(archive.bvid);
                if (
                  archive.state != null &&
                  archive.state < 0
                )
                  continue;
                const count = (key: string) => {
                  if (stat[key] == null) return null;
                  if (
                    !Number.isSafeInteger(stat[key]) ||
                    stat[key] < 0
                  )
                    throw new Error("互动数据格式异常");
                  return stat[key];
                };
                const publishedAt =
                  Number.isSafeInteger(archive.pubdate) &&
                  archive.pubdate > 0
                    ? new Date(
                        archive.pubdate * 1000,
                      ).toISOString()
                    : null;
                videos.push({
                  id: archive.bvid,
                  title: archive.title,
                  url: `https://www.bilibili.com/video/${archive.bvid}/`,
                  publishedAt,
                  views: stat.view,
                  likes: count("like"),
                  comments: count("reply"),
                  favorites: count("favorite"),
                  shares: count("share"),
                  extra: {
                    投币: count("coin"),
                    弹幕: count("danmaku"),
                  },
                });
              }
              if (page * PAGE_SIZE >= total!) return videos;
              await sleep(1000);
            }
            throw new Error("作品页数超过上限，无法完整采集");
          },
        );
      } catch (error) {
        throw new Error(
          `B站流量采集失败：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },

    async douyin(): Promise<AccountVideo[]> {
      const NEXT =
        '[aria-label="下一页"],[title="下一页"],[aria-label="Next Page"],[title="Next Page"],[class*="page-next"]';
      const LIST_SCROLL = 'div[class*="list-scroll"]';
      const TOTAL_ROOT =
        '[class*="pagination"],[class*="page-item"],[class*="list-header"]';
      const SCROLL_STALLS = 3;
      const SCROLL = `(() => {
  const box = document.querySelector(${JSON.stringify(LIST_SCROLL)});
  if (box) { box.scrollTop = box.scrollHeight; return String(box.className).slice(0, 60); }
  window.scrollTo(0, document.body.scrollHeight); return 'window';
})()`;
      const readPage = `(() => {
  const cards = [...document.querySelectorAll(${JSON.stringify(DOUYIN_CARD)})], text = document.body.innerText || '';
  if (!cards.length) {
    if (/扫码登录|登录后查看|请先登录/.test(text)) return {error:'请先登录抖音'};
    if (/暂无作品|暂无视频|还没有作品/.test(text)) return {videos:[], signature:'empty', finished:true};
    return null;
  }
  const videos = [], ids = [];
  for (const card of cards) {
    const key = Object.keys(card).find(k => k.startsWith('__reactFiber'));
    let fiber = card[key], video;
    for (let i=0; i<25 && fiber; i++, fiber=fiber.return) {
      if (!fiber.memoizedProps) continue;
      video = Object.values(fiber.memoizedProps).find(v => v && typeof v==='object' && v.aweme_id && v.desc!==undefined);
      if (video) break;
    }
    if (!video || !/^\\d+$/.test(String(video.aweme_id))) return {error:'抖音作品数据格式已变化'};
    const id = String(video.aweme_id), published = Number(video.publish_time || video.create_time);
    ids.push(id);
    if (video.status?.in_reviewing || published * 1000 > Date.now()) continue;
    const stat = video.statistics;
    if (!stat || typeof stat!=='object') return {error:'抖音作品统计数据未读到'};
    const metric = key => stat[key] == null ? null : typeof stat[key]==='number' || typeof stat[key]==='string' && /^\\d+$/.test(stat[key]) ? Number(stat[key]) : NaN;
    const m = {views:metric('play_count'),likes:metric('digg_count'),comments:metric('comment_count'),favorites:metric('collect_count'),shares:metric('share_count')};
    if (Object.values(m).every(v => v==null) || Object.values(m).some(v => v!=null && (!Number.isSafeInteger(v) || v<0))) return {error:'抖音作品统计数据格式已变化'};
    videos.push({id,title:String(video.item_title || video.desc || id),url:'https://www.douyin.com/video/'+id,publishedAt:Number.isFinite(published)&&published>0?new Date(published*1000).toISOString():null,...m,extra:{}});
  }
  const next = document.querySelector(${JSON.stringify(NEXT)});
  const disabled = !!next && (next.disabled || next.getAttribute('aria-disabled')==='true' || /disabled/.test(String(next.className)+' '+String(next.parentElement?.className || '')));
  const countRoot = document.querySelector(${JSON.stringify(TOTAL_ROOT)});
  const countText = countRoot ? String(countRoot.innerText || '') : '';
  const total = (countText.match(/共\\s*(\\d+)\\s*(?:条|个)/) || [])[1];
  const endHint = /没有更多|全部加载完成|到底了/.test(text);
  const uniqueIds = [...new Set(ids)];
  if (!next) {
    const reachedTotal = total!=null && Number(total)<=uniqueIds.length;
    return {videos,signature:uniqueIds.join(','),scroll:true,finished:endHint || reachedTotal};
  }
  return {videos,signature:uniqueIds.join(','),finished:disabled};
})()`;
      return driver.withTab(
        "https://creator.douyin.com/creator-micro/content/manage",
        async (tab) => {
          const videos = new Map<string, AccountVideo>();
          const seen = new Set<string>();
          let previous = "";
          let stalled = 0;
          for (let page = 0; page < 500; page++) {
            let data: any;
            for (let attempt = 0; attempt < 30; attempt++) {
              data = await driver.evaluate(tab, readPage);
              if (data?.error) throw new Error(data.error);
              if (data && data.signature !== previous) break;
              await sleep(1000);
            }
            if (!data || data.signature === previous) {
              if (!data?.scroll)
                throw new Error(
                  previous
                    ? "抖音翻页后作品列表未变化"
                    : "抖音作品列表未就绪",
                );
              if (data.finished || ++stalled >= SCROLL_STALLS)
                return [...videos.values()];
              await driver.evaluate(tab, SCROLL);
              await sleep(1000);
              continue;
            }
            stalled = 0;
            if (seen.has(data.signature))
              throw new Error("抖音分页重复，未保存不完整采集");
            seen.add(data.signature);
            for (const video of data.videos)
              videos.set(video.id, video);
            if (data.finished) return [...videos.values()];
            previous = data.signature;
            if (data.scroll) await driver.evaluate(tab, SCROLL);
            else
              await driver.click(
                tab,
                `document.querySelector(${JSON.stringify(NEXT)})`,
              );
            await sleep(1000);
          }
          throw new Error("抖音作品超过 500 页，未保存不完整采集");
        },
        { wait: 6000 },
      );
    },

    async xhs(): Promise<AccountVideo[]> {
      const nextButton = `([...document.querySelectorAll('button,[role="button"],a')].find(e => {
  const r = e.getBoundingClientRect(), label = e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || '';
  return r.width > 0 && r.height > 0 && (/下一页|next page/i.test(label) || /btn-next|pagination-next|next-page/.test(String(e.className)));
}))`;
      const readPage = `(()=>{
  const text = document.body.innerText || '', cards = [...document.querySelectorAll('.note-card')];
  if (/\\/login(?:[/?#]|$)/.test(location.href) || (!cards.length && /扫码登录|手机号登录|验证码登录/.test(text))) return {error:'小红书没有登录'};
  const next = ${nextButton}, total = text.match(/共\\s*(\\d+)\\s*(?:条|篇)|全部\\s*(\\d+)/);
  return { cards: cards.map(c => {
    let id = ''; try { id = JSON.parse(c.getAttribute('data-impression')).noteTarget.value.noteId; } catch {}
    const text = c.innerText || '';
    return { id, title: ((c.querySelector('.note-card__title') || {}).innerText || '').trim(),
      unpublished: /审核中|审核未通过|定时发布|笔记未通过|未发布|草稿|已删除/.test(text),
      time: (text.match(/\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/) || [])[0] || '',
      stats: [...c.querySelectorAll('.note-card__stat')].map(e => e.innerText.trim()) };
  }), next: !!next, ended: !!next && (next.disabled || next.getAttribute('aria-disabled') === 'true' || /disabled/.test(String(next.className))),
  endText: /没有更多了|暂无更多|已全部加载|已经到底|已到底/.test(text), empty: /暂无笔记|还没有发布|暂无内容|暂无数据/.test(text), total: total ? Number(total[1] ?? total[2]) : null };
})()`;
      const count = (value: unknown) => {
        const match = String(value ?? "")
          .replace(/,/g, "")
          .trim()
          .match(/^(\d+(?:\.\d+)?)\s*(万|亿|k|m|w)?$/i);
        return match
          ? Math.round(
              Number(match[1]) *
                ({
                  万: 1e4,
                  亿: 1e8,
                  k: 1e3,
                  m: 1e6,
                  w: 1e4,
                }[match[2]?.toLowerCase() ?? ""] || 1),
            )
          : null;
      };
      return driver.withTab(
        "https://creator.xiaohongshu.com/new/note-manager",
        async (tab) => {
          const rows = new Map<string, AccountVideo>();
          const all = new Set<string>();
          let state: any = await driver.evaluate(tab, readPage);
          let stagnant = 0;
          for (
            let index = 0;
            index < 30 &&
            !state.error &&
            !state.cards?.length &&
            !state.empty;
            index++
          ) {
            await sleep(1000);
            state = await driver.evaluate(tab, readPage);
          }
          for (let page = 0; page < 500; page++) {
            if (state.error) throw new Error(state.error);
            if (!Array.isArray(state.cards))
              throw new Error("小红书作品列表格式不对");
            const before = all.size;
            for (const card of state.cards) {
              if (!card.id || !/^[\w-]+$/.test(card.id))
                throw new Error("小红书作品 ID 没读到");
              all.add(card.id);
              if (card.unpublished) continue;
              if (
                !card.title ||
                card.stats.length < 5 ||
                count(card.stats[0]) == null
              )
                throw new Error(
                  `小红书作品指标没读到：${card.id}`,
                );
              const date =
                card.time &&
                new Date(`${card.time.replace(" ", "T")}:00+08:00`);
              rows.set(card.id, {
                id: card.id,
                title: card.title,
                url: `https://www.xiaohongshu.com/explore/${card.id}`,
                publishedAt:
                  date && Number.isFinite(date.getTime())
                    ? date.toISOString()
                    : null,
                views: count(card.stats[0]),
                comments: count(card.stats[1]),
                likes: count(card.stats[2]),
                favorites: count(card.stats[3]),
                shares: count(card.stats[4]),
                extra: {},
              });
            }
            if (
              state.ended ||
              state.endText ||
              (all.size > 0 &&
                state.total != null &&
                all.size >= state.total) ||
              (!all.size && state.empty)
            )
              return [...rows.values()];
            const signature = state.cards
              .map((card: any) => card.id)
              .join("|");
            if (state.next) {
              await driver.evaluate(
                tab,
                `(()=>{const next=${nextButton};if(!next||next.disabled||next.getAttribute('aria-disabled')==='true')return false;next.click();return true})()`,
              );
              let changed = false;
              for (let index = 0; index < 10; index++) {
                await sleep(1000);
                state = await driver.evaluate(tab, readPage);
                if (
                  state.error ||
                  state.cards
                    ?.map((card: any) => card.id)
                    .join("|") !== signature
                ) {
                  changed = true;
                  break;
                }
              }
              if (!changed)
                throw new Error("小红书翻页后作品列表未变化");
            } else {
              stagnant =
                all.size === before ? stagnant + 1 : 0;
              if (stagnant >= 3)
                throw new Error(
                  `小红书未确认已加载全部作品（已读 ${all.size} 条，无下一页或结束标记）`,
                );
              await driver.evaluate(
                tab,
                `(()=>{let p=document.querySelector('.note-card')?.parentElement;while(p&&!(/auto|scroll/.test(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight))p=p.parentElement;if(p)p.scrollTop=p.scrollHeight;else window.scrollTo(0,Math.max(document.body.scrollHeight,document.documentElement.scrollHeight))})()`,
              );
              await sleep(1000);
              state = await driver.evaluate(tab, readPage);
            }
          }
          throw new Error(
            "小红书作品超过 500 页，本次未保存，请缩小采集范围",
          );
        },
        { wait: 12000 },
      );
    },
  };
}
