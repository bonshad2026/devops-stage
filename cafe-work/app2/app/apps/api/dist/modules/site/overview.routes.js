import{ApiRouter as E}from"../../common/http.js";function c(){const a=new E("/api/v1/sites/:siteId/overview","Site settings",!0);return a.route({method:"get",path:"/",summary:"Dashboard summary"},async({req:n})=>{const t=n.tenant,e=t.db,s=async u=>(await e.query(u)).rows[0],r=await s(`SELECT
        (SELECT count(*)::int FROM pages) AS pages,
        (SELECT count(*)::int FROM pages WHERE published IS NOT NULL) AS "publishedPages",
        (SELECT count(*)::int FROM pages WHERE published IS NULL OR draft <> published OR title <> published_title) AS "pagesWithDrafts",
        (SELECT count(*)::int FROM products) AS products,
        (SELECT count(*)::int FROM services) AS services,
        (SELECT count(*)::int FROM assets) AS files`),o=t.permissions.has("leads:read")?{...await s('SELECT count(*) FILTER (WHERE unread)::int AS "new", count(*)::int AS total FROM leads'),recent:(await e.query('SELECT id, number::text AS number, name, type, status, unread, created_at AS "createdAt" FROM leads ORDER BY created_at DESC LIMIT 5')).rows}:null,i=t.permissions.has("orders:read")?{...await s(`SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*)::int AS total,
                          coalesce(sum(total_minor) FILTER (WHERE payment_status = 'paid'), 0)::text AS "paidRevenueMinor",
                          coalesce(sum(total_minor) FILTER (WHERE payment_status = 'test_paid'), 0)::text AS "testRevenueMinor" FROM orders`),recent:(await e.query('SELECT id, number::text, status, payment_status AS "paymentStatus", total_minor::text AS "totalMinor", created_at AS "createdAt" FROM orders ORDER BY created_at DESC LIMIT 5')).rows}:null;return{data:{content:r,leads:o,orders:i}}}),a.router}export{c as overviewRoutes};
