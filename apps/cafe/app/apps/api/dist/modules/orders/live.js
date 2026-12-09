const a=new WeakMap;async function l(n,e){let r=a.get(n);r||(r=(async()=>{const s=await n.connect(),c={subscribers:new Set,client:s,closed:!1},i=()=>{if(!c.closed){c.closed=!0,a.delete(n);for(const o of[...c.subscribers])o.close();s.release(!0)}};s.on("error",i),s.on("notification",o=>{if(o.channel==="sb_orders_changed")for(const d of[...c.subscribers])d.changed()});try{await s.query("LISTEN sb_orders_changed")}catch(o){throw i(),o}return c})(),a.set(n,r),r.catch(()=>a.delete(n)));const t=await r;if(t.closed)throw new Error("Order listener closed");return t.subscribers.add(e),()=>{t.subscribers.delete(e),!t.subscribers.size&&!t.closed&&(t.closed=!0,a.delete(n),t.client.release(!0))}}async function u(n,e){const r=()=>{e.destroyed||e.write(`event: changed
data: {}

`)},t=await l(n,{changed:r,close:()=>e.end()});if(e.destroyed){t();return}e.set({"Content-Type":"text/event-stream","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no"}),e.flushHeaders(),e.write(`retry: 3000

`),r();const s=setInterval(()=>{e.destroyed||e.write(`: keepalive

`)},2e4),c=setTimeout(()=>e.end(),6e4);e.on("close",()=>{clearInterval(s),clearTimeout(c),t()})}export{u as streamOrders};
