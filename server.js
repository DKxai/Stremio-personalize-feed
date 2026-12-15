import {pack,builtins,defaults} from './engine.js';
import {addon} from './addon.js';
import {dirname,join} from 'node:path';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {gzipSync,brotliCompressSync,constants} from 'node:zlib';
import {storage,digest} from './db.js';
import {route,cache,media,imdb} from './catalog.js';
import {picks} from './picks.js';
import {pathToFileURL} from 'node:url';

const version='kaiplay-2.0.0';
const read=p=>readFileSync(new URL('./public/'+p,import.meta.url),'utf8');
function assets(controls=false){
  const css=read('style.css')+(controls?read('controls.css'):''),js=controls?read('controls.js'):read('app.js');
  const hash=s=>Buffer.from(digest(s),'hex').toString('base64');
  const raw=Buffer.from(read(controls?'controls.html':'index.html').replace('INLINE_STYLE',()=>css)
    .replace('SEED_DATA',()=>JSON.stringify(controls?{builtins:builtins.map(b=>b[0]),defaults}:picks)).replace('INLINE_APP',()=>js));
  return {raw,cssHash:hash(css),jsHash:hash(js),etag:'"'+digest(raw).slice(0,20)+'"',gzip:gzipSync(raw),
    br:brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:4}})};
}
export function createHub(file='data/hub.sqlite',load){
  const store=storage(file),get=cache(store,load),home=assets(),controls=assets(true);
  const combined=addon(store,get,picks,file===':memory:'?null:join(dirname(file),'setup.txt'));
  let windowStart=Date.now(),writes=0,reads=0;
  const server=createServer(async(req,res)=>{
    const asset=req.url.split('?')[0]==='/configure'?controls:home;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'sha256-"+asset.jsHash+"'; style-src 'sha256-"+asset.cssHash+"'; img-src https: data:; media-src https: blob:; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    function send(status,obj){
      const data=typeof obj==='string'?obj:JSON.stringify(obj);
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.statusCode=status;
      if(data.length>1200 && /\bgzip\b/.test(req.headers['accept-encoding']||'')){
        res.setHeader('Vary','Accept-Encoding');
        res.setHeader('Content-Encoding','gzip');
        return res.end(gzipSync(data,{level:1}));
      }
      res.end(data);
    }
    try {
      if(req.url.length>1024)return send(414,{error:'length'});
      const {pathname:path,searchParams}=new URL(req.url,'http://localhost');
      if(Date.now()-windowStart>60000){windowStart=Date.now();writes=reads=0}
      if(['/api/setup','/api/mix','/api/preset'].includes(path)){
        if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return send(405,{});
        if(++writes>120)return send(429,{});
        let buf='';
        for await(const chunk of req.setEncoding('utf8')){
          buf+=chunk;
          if(buf.length>80000)return send(413,{});
        }
        const {pin,sources,enabled,cfg,rd,existing,profile,type,id}=JSON.parse(buf);
        if(path==='/api/mix'){
          if(typeof profile!=='string'||!/^([a-f0-9]{64}|p:[a-z0-9-]{1,65})$/.test(profile)||typeof id!=='string')return send(400,{});
          const out=await combined.mix(profile,type,id);
          return out?send(200,out):send(404,{});
        }
        if(path==='/api/preset'){
          try{return send(200,{path:'/p/'+pack(cfg)+'/manifest.json'})}
          catch{return send(400,{})}
        }
        try{
          const token=combined.setup(pin,sources,enabled===true,cfg,rd,existing);
          return token?send(200,{path:'/a/'+token+'/manifest.json'}):send(403,{});
        }catch{return send(400,{})}
      }
      if(path==='/api/me') {
        const key=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
        if(!key)return send(401,{error:'profile'});
        const owner=digest(key);
        if(req.method==='GET')return send(200,store.list(owner));
        if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return send(405,{});
        if(++writes>120)return send(429,{});
        let body='';
        for await(const part of req.setEncoding('utf8')) {
          body+=part;
          if(body.length>4096)return send(413,{});
        }
        const {op,media:m,video,seconds,saved}=JSON.parse(body);
        if(op!=='clear'&&(!imdb.test(m?.id)||typeof m.id!=='string'||!m.name||!['movie','series'].includes(m.type)))return send(400,{});
        if(!['save','watch','clear','remove'].includes(op))return send(400,{});
        if(op==='watch' && (typeof video!=='string'||!(video===m.id||new RegExp('^'+m.id+':\\d{1,4}:\\d{1,5}$').test(video))
          ||!Number.isInteger(seconds)||seconds<0||seconds>500000))return send(400,{});
        if(store.db.prepare('PRAGMA page_count').get().page_count>24000&&['save','watch'].includes(op))return send(507,{});
        store.update(owner,{op,media:m&&media(m),video,seconds,saved});
        return send(200,{ok:true});
      }
      if(!['HEAD','GET'].includes(req.method))return send(405,{});
      if(['/','/configure','/stremio/configure','/index.html'].includes(path)){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.setHeader('Cache-Control','public,max-age=120,stale-while-revalidate=600');
        res.setHeader('ETag',asset.etag);
        res.setHeader('Vary','Accept-Encoding');
        if(req.headers['if-none-match']===asset.etag){res.writeHead(304);return res.end()}
        const accept=req.headers['accept-encoding']||'';
        const enc=/\bbr\b/.test(accept)?'br':/\bgzip\b/.test(accept)?'gzip':'raw';
        if(enc!=='raw')res.setHeader('Content-Encoding',enc);
        res.setHeader('Content-Length',asset[enc].length);
        return res.end(asset[enc]);
      }
      if(path==='/health')return send(200,{status:'ok',build:version,db:store.db.prepare('PRAGMA user_version').get().user_version,uptime:Math.floor(process.uptime()),rssMB:Math.round(process.memoryUsage.rss()/1048576)});
      const target=path.match(/^(?:\/a\/([a-f0-9]{64})|\/p\/([a-z0-9-]{1,65}))?(\/(?:manifest\.json|(?:catalog|stream|subtitles|meta)\/.+\.json))$/);
      if(target){
        if(++reads>600)return send(429,{});
        res.setHeader('Access-Control-Allow-Origin','*');
        let data;
        try{data=await combined.handle(target[3],target[2]?'p:'+target[2]:target[1])}
        catch{return send(502,{error:'provider'})}
        return data?send(200,data):send(404,{});
      }
      if(!path.startsWith('/api/'))return send(404,{});
      const spec=route(path,searchParams);
      if(!spec)return send(400,{});
      if(++reads>600)return send(429,{});
      const result=await get(spec);
      if(!result)return send(503,{error:'provider'});
      res.setHeader('X-Cache',result.hit);
      if(spec.action!=='search')res.setHeader('Cache-Control','private,max-age='+(result.hit==='stale'?5:Math.min(spec.ttl,300)));
      send(200,result.value);
    }catch(e){
      if(!res.headersSent)send(e instanceof SyntaxError?400:500,{error:'request'});
      else res.end();
    }
  });
  server.maxConnections=100;
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  server.on('close',()=>store.db.close());
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077);
  const port=Number(process.env.SERVER_PORT||process.env.PORT||7000);
  const hub=createHub();
  hub.listen(port,'0.0.0.0',()=>console.log(version,'ready on',port));
  process.once('SIGTERM',()=>hub.close());
}
