// Probe: does node:sqlite support the features the cafe API needs?
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const db = new DatabaseSync(':memory:');
console.log('sqlite_version', db.prepare('select sqlite_version() as v').get().v);

db.function('gen_random_uuid', () => randomUUID());
db.function('translate', (text, from, to) => {
  if (text == null) return null;
  const f = [...from], t = [...to];
  return [...text].map((ch) => {
    const i = f.indexOf(ch);
    return i === -1 ? ch : (t[i] ?? ch);
  }).join('');
});
db.function('regexp_replace', (text, pattern, replacement, flags) => {
  if (text == null) return null;
  return String(text).replace(new RegExp(pattern, flags ?? ''), replacement);
});
db.function('regexp', (pattern, value) => (value == null ? null : new RegExp(pattern).test(String(value)) ? 1 : 0));
db.function('jsonb_build_object', { varargs: true }, (...args) => {
  const obj = {};
  for (let i = 0; i < args.length; i += 2) obj[String(args[i])] = typeof args[i + 1] === 'string' ? tryParse(args[i + 1]) : args[i + 1];
  return JSON.stringify(obj);
});
db.function('jsonb_typeof', (value) => {
  if (value == null) return null;
  const v = tryParse(value);
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object') return 'object';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return Number.isInteger(v) ? 'number' : 'number';
  return 'string';
});
db.function('seq_restart', (name, value) => { db.exec('create table if not exists _seq(name text primary key, value integer not null)'); db.prepare('insert into _seq(name,value) values(?,?) on conflict(name) do update set value=excluded.value').run(name, value); return value; });

function tryParse(value) { try { return JSON.parse(value); } catch { return value; } }

db.exec(`create table if not exists _seq(name text primary key, value integer not null)`);
db.function('nextval', (name) => {
  db.prepare('insert into _seq(name,value) values(?,1) on conflict(name) do update set value=_seq.value+1 returning value').get(name);
  return db.prepare('select value from _seq where name=?').get(name).value;
});

db.exec(`
  create table t (
    id text primary key default (gen_random_uuid()),
    n integer not null default (nextval('order_number_seq')),
    flag integer not null default 1,
    data text not null default '{}',
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
`);

const ins = db.prepare("insert into t(flag,data) values(?,?) returning *").get(1, JSON.stringify({ a: 1 }));
console.log('returning', ins);

console.log('arrow', db.prepare(`select data->>'a' as a from t limit 1`).get());
console.log('json_each', db.prepare(`select value from json_each(?)`).all(JSON.stringify(['x', 'y'])));
console.log('in_json_each', db.prepare(`select id from t where id in (select value from json_each(?))`).all(JSON.stringify([ins.id])));
console.log('jsonb', db.prepare(`select jsonb_build_object('stage','new') as s, jsonb_typeof(data) as ty from t`).get());
console.log('now_minus', db.prepare(`select strftime('%Y-%m-%dT%H:%M:%fZ','now','-20 minutes') as t`).get());
console.log('seq', db.prepare(`select nextval('order_number_seq') as n`).get(), db.prepare(`select nextval('order_number_seq') as n`).get());
console.log('iseq', db.prepare(`select seq_restart('order_number_seq', 1001) as n`).get(), db.prepare(`select nextval('order_number_seq') as n`).get());
console.log('regexp', db.prepare(`select 'abc-1' regexp '^[a-z]+-[0-9]+$' as ok`).get());
console.log('translate', db.prepare(`select translate('۰۹۱۲', '۰۱۲۳۴۵۶۷۸۹', '0123456789') as p`).get());
console.log('changes', db.prepare('update t set flag=0 where id=?').run(ins.id));
console.log('date_text_cmp', db.prepare(`select ? > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minutes') as newer`).get('2026-12-09T10:00:00.000Z'));
db.close();
