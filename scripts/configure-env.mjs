import {readFile,readdir} from 'node:fs/promises';
const token=process.env.LIARA_API_TOKEN;if(!token)throw Error('Missing Liara token');
async function api(path,body){const r=await fetch('https://api.liara.ir/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Liara HTTP '+r.status);const text=await r.text();return text?JSON.parse(text):{};}
const {project}=await api('v1/projects/bstage');const vars=new Map((project.envs||[]).map(x=>[x.key,x.value]));let copied=0;
const names=(await readdir('apps',{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name);
const configs=new Map();
for(const name of names){const cfg=JSON.parse(await readFile('apps/'+name+'/app.json','utf8'));if(!cfg.env_prefix)throw Error('Missing app env prefix');configs.set(name,cfg);if(cfg.migrate_unprefixed === false)continue;for(const key of cfg.env_allowlist||[]){if(vars.has(key)&&!vars.has(cfg.env_prefix+key)){vars.set(cfg.env_prefix+key,vars.get(key));copied++;}}}
// Every app is checked, including source-local ones such as cafe that have no deploy.lock.json entry.
for(const [name,cfg] of configs){for(const key of cfg.required_env||[]){if(!vars.get((cfg.env_prefix||'')+key))throw Error('Missing required environment variable for '+name+': '+key);}}
if(copied)await api('v1/projects/update-envs',{project:'bstage',variables:[...vars].map(([key,value])=>({key,value}))});console.log('App env migration complete; '+copied+' prefixed values added; no values logged.');
