import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { httpUrl } from './stream.js';

export const sportsHosts = {
  sports:['https://sports.highfly.to','https://sports.highfly.dev','https://premium.highfly.to'],
  stremverse:['https://stremverse1.alwaysdata.net'],
  formulio:['https://formulio.hayd.uk'],
};
export type Kind = keyof typeof sportsHosts | 'aio' | 'studio';
type Links = Partial<Record<Kind,string>>;

// The profile capability is random (32 bytes). Only its hash lives in User.
// Bind each encrypted link to the owner and provider, using a fresh nonce on every write.
function key(token:string, userId:string, kind:Kind) {
  return Buffer.from(hkdfSync('sha256', token, userId, 'hub-manifest-v1/'+kind, 32));
}
function seal(text:string, secret:Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',secret,nonce);
  const ciphertext = Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),ciphertext]).toString('base64');
}
function open(text:string, secret:Buffer) {
  const raw = Buffer.from(text,'base64');
  const decipher = createDecipheriv('aes-256-gcm',secret,raw.subarray(0,12));
  decipher.setAuthTag(raw.subarray(12,28));
  return Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8');
}

export function validateLink(input:string, kind:Kind, aioOrigin:string) {
  if (typeof input!=='string' || input.length>8192) throw Error('Invalid link');
  const url = httpUrl(input.trim().replace(/^stremio:\/\//i,'https://'),kind==='studio');
  if (url.search || !url.pathname.endsWith('/manifest.json') || (url.pathname==='/manifest.json' && kind!=='stremverse' && kind!=='formulio')) throw Error('Invalid manifest');
  if (kind!=='studio' && kind!=='aio') {
    if (!sportsHosts[kind].includes(url.origin)) throw Error('Invalid sports host');
  } else if (kind==='studio') {
    if (url.origin!==aioOrigin || !/^\/stremio\/(?:u\/[a-zA-Z0-9_.-]+|[0-9a-f-]{36}\/[a-zA-Z0-9_=-]+)(?:\/v\/[a-zA-Z0-9_@,.-]+)?\/manifest\.json$/i.test(url.pathname)) throw Error('Invalid studio profile');
  } else if (url.origin!==aioOrigin || !url.pathname.startsWith('/stremio/')) throw Error('Invalid AIO host');
  return url.href;
}

export class Connections {
  private ready?:Promise<void>;
  private updating=false;
  readonly links:Links = {};
  constructor(private db:PrismaClient,private aioOrigin:string,private changed:(links:Links)=>void) {}
  load(userId:string, token:string) {
    this.ready ??= this.db.hubConnection.findMany({where:{userId}}).then(rows=>{
      for (const row of rows) {
        const kind=row.kind;
        if (kind!=='sports' && kind!=='stremverse' && kind!=='formulio' && kind!=='aio' && kind!=='studio') continue;
        try {
          this.links[kind]=validateLink(open(row.ciphertext,key(token,userId,kind)),kind,this.aioOrigin);
        } catch { /* A changed host or damaged link must not disable the feed. */ }
      }
      if (rows.length) this.changed(this.links);
    }).catch(error=>{this.ready=undefined;throw error;});
    return this.ready;
  }
  async update(userId:string,token:string,kind:Kind,value:string|null) {
    if (this.updating) throw Object.assign(Error('Đang cập nhật kết nối.'),{statusCode:409});
    this.updating=true;
    try {
      const where={userId_kind:{userId,kind}};
      if (value===null) {
        await this.db.hubConnection.deleteMany({where:{userId,kind}});
        delete this.links[kind];
      } else {
        let url:string;
        try {url=validateLink(value,kind,this.aioOrigin);}
        catch {throw Object.assign(Error('Cần manifest riêng đúng máy chủ, kết thúc bằng /manifest.json.'),{statusCode:400});}
        const ciphertext=seal(url,key(token,userId,kind));
        await this.db.hubConnection.upsert({where,create:{userId,kind,ciphertext},update:{ciphertext}});
        this.links[kind]=url;
      }
      this.changed(this.links);
    } finally {this.updating=false;}
  }
}
