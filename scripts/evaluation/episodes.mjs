// Fastify + temporary SQLite. No public servers or personal links required.
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {PrismaClient} from '@prisma/client';
import assert from 'node:assert/strict';
const compiled=p=>import(pathToFileURL(resolve(process.argv[2] || 'dist',p)));
const {buildServer}=await compiled('apps/api/server.js');
const {loadConfig}=await compiled('apps/api/config.js');
const dir=mkdtempSync(join(tmpdir(),'episode-test-'));
const file=join(dir,'episodes.db');
const url='file:'+file;
writeFileSync(file,'');
const db=new PrismaClient({datasources:{db:{url}}});
const original=global.fetch;
const samples=[];
// Optional fourth argument exercises the movie path with the same transports.
const movie=process.argv[4]==='movie';
const type=movie?'movie':'series';
let searches=0, lookups=0, metadata=0;
try {
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'],{env:{...process.env,DATABASE_URL:url}});
  global.fetch=async input=>{
    const endpoint=new URL(String(input));
    if (endpoint.host==='v3-cinemeta.strem.io') {
      metadata++;
      await delay(80);
      const id=endpoint.pathname.split('/').at(-1).slice(0,-5);
      if(movie) return Response.json({meta:{type,id,name:'Test'}});
      return Response.json({meta:{type,id,name:'Test',videos:[{id:id+':1:1',title:'Pilot',released:'2018-01-01'}]}});
    }
    assert.equal(endpoint.host,'aio.example');
    searches++;
    await delay(600);
    return Response.json({streams:[{name:'Test',url:'https://video.example/pilot'}]});
  };
  const library={mode:'fixtures',resolve:async id=>{
    lookups++;
    await delay(150);
    return {id,type,name:'Test'};
  }};
  const config=loadConfig({LOG_LEVEL:'silent',AIOSTREAMS_MANIFEST_URL:'https://aio.example/manifest.json'});
  const setup=await buildServer(db,config,undefined,library);
  const {token,profile}=(await setup.inject({method:'POST',url:'/api/profiles',payload:{genres:['Drama'],favorites:[]}})).json();
  await setup.close();
  config.hubProfileId=profile.id;
  for (let i=0;i<7;i++) {
    const app=await buildServer(db,config,undefined,library);
    try {
      const headers={authorization:'Bearer '+token};
      if (process.argv[3]==='prefetch' && i===0) {
        const {rules,revision}=(await app.inject({url:'/api/hub',headers})).json();
        const result=await app.inject({url:'/api/hub/rules',method:'PUT',headers,payload:{rules:{...rules,prefetch:true},revision}});
        assert.equal(result.statusCode,200);
      }
      const id='tt'+(1234567+i);
      const begin=performance.now();
      const detail=(await app.inject('/'+token+'/meta/'+type+'/'+id+'.json')).json().meta;
      const detailMs=performance.now()-begin;
      assert.equal(detail.id,id);
      if(!movie) assert.equal(detail.videos[0].id,id+':1:1');
      await delay(400);
      const click=performance.now();
      const streams=(await app.inject('/'+token+'/stream/'+type+'/'+id+(movie?'':':1:1')+'.json')).json().streams;
      const clickMs=performance.now()-click;
      assert.equal(streams.length,1);
      samples.push({detailMs,clickMs});
    } finally {await app.close();}
  }
  const median=key=>Math.round(samples.map(s=>s[key]).sort((a,b)=>a-b)[3]);
  console.log({type,detailMs:median('detailMs'),clickMs:median('clickMs'),lookups,metadata,searches});
} finally {
  global.fetch=original;
  await db.$disconnect();
  rmSync(dir,{recursive:true,force:true});
}
