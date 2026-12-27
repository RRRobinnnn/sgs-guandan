// For provisioning hosts whose secret manager cannot read a local env file.
// Only the encrypted envelope is transferable. Never accept credentials in argv.
import {createCipheriv,hkdfSync,randomBytes} from 'node:crypto';

export function sealOpenAI(value,owner){
  if(typeof value!=='string'||!/^[\x21-\x7e]{8,512}$/.test(value)||
     typeof owner!=='string'||!/^SGS-OWNER-[a-zA-Z0-9_-]{40,96}$/.test(owner))
    throw new Error('需要有效的服务密钥和随机生成的管理员凭据。');
  const salt=randomBytes(16),iv=randomBytes(12);
  const key=hkdfSync('sha256',Buffer.from(owner),salt,Buffer.from('sgs:openai:v1'),32);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  return 'v1.'+Buffer.concat([salt,iv,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('hex');
}
