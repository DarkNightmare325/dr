'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const APPLICATION_ID='saadat-clinic-desktop';
const RECOVERY_FORMAT='saadat-clinic-recovery-key';
const RECOVERY_VERSION=1;
const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH=26; // 128 random bits, Base32 without padding.
const KEY_BYTES=32, SALT_BYTES=16, IV_BYTES=12, TAG_BYTES=16;
const SCRYPT_N=1<<15, SCRYPT_R=8, SCRYPT_P=1;
const MAX_FILE_BYTES=16*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertKey(key) {
  if(!Buffer.isBuffer(key)||key.length!==KEY_BYTES) throw new TypeError('کلید دیتابیس برای ساخت فایل بازیابی معتبر نیست.');
}
function encodeBase32(bytes) {
  let bits=0, acc=0, out='';
  for(const byte of bytes) {
    acc=(acc<<8)|byte; bits+=8;
    while(bits>=5) { bits-=5; out+=ALPHABET[(acc>>>bits)&31]; }
  }
  if(bits) out+=ALPHABET[(acc<<(5-bits))&31];
  return out;
}
function normalizeRecoveryCode(value) {
  if(typeof value!=='string'||value.length>80) throw new Error('کد بازیابی معتبر نیست.');
  const compact=value.trim().toUpperCase().replace(/[\s-]/g,'');
  if(compact.slice(0,2)!=='DR'||compact.length!==CODE_LENGTH+2) throw new Error('کد بازیابی معتبر نیست.');
  const encoded=compact.slice(2);
  if([...encoded].some(ch=>!ALPHABET.includes(ch))||(ALPHABET.indexOf(encoded[CODE_LENGTH-1])&3)!==0) {
    throw new Error('کد بازیابی معتبر نیست.');
  }
  return encoded;
}
function deriveKey(code,salt) {
  return crypto.scryptSync(normalizeRecoveryCode(code),
    Buffer.concat([Buffer.from('saadat-clinic-recovery-v1\0','utf8'),salt]),
    KEY_BYTES,{N:SCRYPT_N,r:SCRYPT_R,p:SCRYPT_P,maxmem:64*1024*1024});
}
function aad(envelope) {
  return Buffer.from([APPLICATION_ID,RECOVERY_FORMAT,String(RECOVERY_VERSION),envelope.clinicId,String(envelope.revision)].join('\0'),'utf8');
}
function decode64(value,length,label) {
  if(typeof value!=='string'||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('فایل بازیابی: بخش '+label+' معتبر نیست.');
  }
  const data=Buffer.from(value,'base64');
  if(data.toString('base64')!==value||data.length!==length) throw new Error('فایل بازیابی: اندازه بخش '+label+' معتبر نیست.');
  return data;
}
function validateEnvelope(e) {
  if(!e||typeof e!=='object'||Array.isArray(e)||e.application!==APPLICATION_ID||
    e.format!==RECOVERY_FORMAT||e.version!==RECOVERY_VERSION||typeof e.clinicId!=='string'||
    !UUID.test(e.clinicId)||!Number.isSafeInteger(e.revision)||e.revision<1||
    e.kdf!=='scrypt'||e.scryptN!==SCRYPT_N||e.scryptR!==SCRYPT_R||e.scryptP!==SCRYPT_P||
    e.cipher!=='AES-256-GCM') throw new Error('ساختار فایل بازیابی مطب معتبر نیست.');
  decode64(e.salt,SALT_BYTES,'salt'); decode64(e.iv,IV_BYTES,'nonce');
  decode64(e.ciphertext,KEY_BYTES+TAG_BYTES,'ciphertext');
  return e;
}
function createRecoveryEnvelope(databaseKey,options={}) {
  assertKey(databaseKey);
  const clinicId=options.clinicId||crypto.randomUUID();
  const revision=options.revision===undefined?1:options.revision;
  if(typeof clinicId!=='string'||!UUID.test(clinicId)) throw new TypeError('شناسه نصب مطب برای فایل بازیابی معتبر نیست.');
  if(!Number.isSafeInteger(revision)||revision<1) throw new RangeError('شماره نسخه کد بازیابی معتبر نیست.');
  const code='DR'+encodeBase32(crypto.randomBytes(16));
  const salt=crypto.randomBytes(SALT_BYTES), iv=crypto.randomBytes(IV_BYTES);
  const envelope={application:APPLICATION_ID,format:RECOVERY_FORMAT,version:RECOVERY_VERSION,
    clinicId,revision,kdf:'scrypt',scryptN:SCRYPT_N,scryptR:SCRYPT_R,scryptP:SCRYPT_P,
    cipher:'AES-256-GCM',salt:salt.toString('base64'),iv:iv.toString('base64')};
  const wrappingKey=deriveKey(code,salt);
  try {
    const cipher=crypto.createCipheriv('aes-256-gcm',wrappingKey,iv);
    cipher.setAAD(aad(envelope));
    envelope.ciphertext=Buffer.concat([cipher.update(databaseKey),cipher.final(),cipher.getAuthTag()]).toString('base64');
  } finally { wrappingKey.fill(0); }
  const encoded=code.slice(2);
  return {code:'DR-'+encoded.match(/.{1,4}/g).join('-'),envelope};
}
function unwrapDatabaseKey(code,candidate) {
  const e=validateEnvelope(candidate), salt=decode64(e.salt,SALT_BYTES,'salt');
  const iv=decode64(e.iv,IV_BYTES,'nonce'), ciphertext=decode64(e.ciphertext,KEY_BYTES+TAG_BYTES,'ciphertext');
  const wrappingKey=deriveKey(code,salt);
  try {
    const decipher=crypto.createDecipheriv('aes-256-gcm',wrappingKey,iv);
    decipher.setAAD(aad(e)); decipher.setAuthTag(ciphertext.subarray(KEY_BYTES));
    const key=Buffer.concat([decipher.update(ciphertext.subarray(0,KEY_BYTES)),decipher.final()]);
    if(key.length!==KEY_BYTES) throw new Error('Invalid recovered key length');
    return key;
  } catch {
    throw new Error('کد بازیابی نادرست است یا فایل بازیابی آسیب دیده است؛ اطلاعات مطب تغییر نکرد.');
  } finally { wrappingKey.fill(0); }
}
function rotateRecoveryEnvelope(databaseKey,currentEnvelope) {
  assertKey(databaseKey); const previous=validateEnvelope(currentEnvelope);
  return createRecoveryEnvelope(databaseKey,{clinicId:previous.clinicId,revision:previous.revision+1});
}
function databaseKeysMatch(a,b) {
  return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===KEY_BYTES&&b.length===KEY_BYTES&&crypto.timingSafeEqual(a,b);
}
function writeRecoveryEnvelope(filePath,envelope) {
  validateEnvelope(envelope);
  const body=JSON.stringify(envelope,null,2);
  if(Buffer.byteLength(body,'utf8')>MAX_FILE_BYTES) throw new Error('حجم فایل بازیابی معتبر نیست.');
  fs.mkdirSync(path.dirname(filePath),{recursive:true});
  const temp=filePath+'.tmp-'+process.pid+'-'+crypto.randomUUID();
  const fd=fs.openSync(temp,'wx',0o600);
  try { fs.writeFileSync(fd,body,'utf8'); fs.fsyncSync(fd); }
  catch(error) { try{fs.closeSync(fd);}catch{} try{fs.unlinkSync(temp);}catch{} throw error; }
  fs.closeSync(fd);
  try { fs.renameSync(temp,filePath); }
  catch(error) { try{fs.unlinkSync(temp);}catch{} throw error; }
}
function readRecoveryEnvelope(filePath) {
  const stat=fs.statSync(filePath);
  if(!stat.isFile()||stat.size<=0||stat.size>MAX_FILE_BYTES) throw new Error('حجم فایل بازیابی معتبر نیست.');
  let value; try { value=JSON.parse(fs.readFileSync(filePath,'utf8')); }
  catch { throw new Error('محتوای فایل بازیابی قابل خواندن نیست.'); }
  return validateEnvelope(value);
}
module.exports={createRecoveryEnvelope,unwrapDatabaseKey,rotateRecoveryEnvelope,databaseKeysMatch,
  validateEnvelope,normalizeRecoveryCode,writeRecoveryEnvelope,readRecoveryEnvelope,RECOVERY_FORMAT,RECOVERY_VERSION};
