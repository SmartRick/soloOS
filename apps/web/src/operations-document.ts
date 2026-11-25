interface DocumentSources { template: string; css: string; tokens: string; script?: string; route: string; origin: string }

// Reuse the shipped page markup, styles and interactions without publishing
// another standalone HTML route. The outer workspace owns navigation.
export function buildOperationsDocument({ template, css, tokens, script = "", route, origin }: DocumentSources): string {
  const adapt = (value: string) => value
    .replace(/(["'`])\/api\//g, "$1/api/operations/")
    .replace(/(["'`])\/(cover|shot|site-logo)(?=[?"'`])/g, "$1/api/operations/$2")
    .replace(/\blocation\.hash\b/g, "window.__maitianRoute.hash");
  const cssText = tokens + "\n" + css.replace(/@import\s+["']\.\/tokens\.css["'];?/, "");
  const scriptText = adapt(script).replace(/<\/script/gi, "<\\/script");
  const bridge = `<base href=${JSON.stringify(origin + "/")}><style>${cssText}
/* The workspace already provides the page title and navigation. */
.top,.page>.h1,.page>.lead,.sales-page-title>.h1,body>h1{display:none!important}
.screen{grid-template-rows:minmax(0,1.55fr) minmax(0,1fr) auto}
.screen:has(.sales-dashboard){grid-template-rows:minmax(320px,1.55fr) minmax(160px,1fr) auto}
@media(max-width:1100px){.hero .float{width:min(260px,62vw)}.hero .cv{width:100%}}
</style><script>
window.__maitianRoute={hash:${JSON.stringify(route)}};
(()=>{
  const notify=(page,view)=>parent.postMessage({type:'maitian:operations-route',page,view},${JSON.stringify(origin)});
  const go=(hash)=>{
    window.__maitianRoute.hash=hash;
    dispatchEvent(new HashChangeEvent('hashchange'));
    const page=hash.startsWith('#/ep/')?'publishing':({traffic:'traffic',calendar:'calendar',convert:'convert',archive:'publishing',system:'system'})[hash.slice(2).split('/')[0]];
    if(page)notify(page,hash);
  };
  addEventListener('message',event=>{
    if(event.source!==parent||event.origin!==${JSON.stringify(origin)}||event.data?.type!=='maitian:operations-route')return;
    if(event.data.view!==window.__maitianRoute.hash)go(event.data.view);
  });
  document.addEventListener('click',event=>{
    const anchor=event.target.closest?.('a[href]');if(!anchor||anchor.target==='_blank')return;
    const href=anchor.getAttribute('href');
    if(href==='/'||href==='/board'){event.preventDefault();notify('board','');return;}
    if(href.startsWith('/p#/')||href.startsWith('#/')){event.preventDefault();go(href.startsWith('/p')?href.slice(2):href);}
  },true);
})();
</script>`;
  let html = adapt(template)
    .replace(/<link[^>]+href=["']\/static\/mt\.css["'][^>]*>/, "")
    .replace(/<link[^>]+href=["']\/manifest\.webmanifest["'][^>]*>/, "")
    .replaceAll("/static/icon-180.png", "/brand/maitian.png")
    .replace(/<script src=["']\/static\/mt\.js["']><\/script>/, () => `<script>${scriptText}</script>`);
  html = html.replace("</head>", () => `${bridge}</head>`);
  return html;
}
