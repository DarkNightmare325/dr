'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const APPLICATION_ID='saadat-clinic-desktop';
const TRANSFER_FORMAT='saadat-clinic-sqlite-transfer';
const TRANSFER_VERSION=1;
const DATABASE_FILE_NAME='clinic.sqlite';
const RECOVERY_FILE_NAME='clinic-recovery-key.json';
const MANIFEST_FILE_NAME='manifest.json';
const MAX_MANIFEST_BYTES=32*1024;
const MAX_DATABASE_BYTES=20*1024*1024*1024;
const MAX_RECOVERY_BYTES=16*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function safePath(directory,fileName){
  const root=path.resolve(directory),target=path.resolve(root,fileName);
  if(path.dirname(target)!==root)throw new Error('مسیر فایل در بسته انتقال معتبر نیست.');
  return target;
}
function validateManifest(m){
  if(!m||typeof m!=='object'||Array.isArray(m)||m.application!==APPLICATION_ID||
    m.format!==TRANSFER_FORMAT||m.version!==TRANSFER_VERSION||typeof m.clinicId!=='string'||!UUID.test(m.clinicId)||
    !Number.isSafeInteger(m.recoveryRevision)||m.recoveryRevision<1||
    typeof m.createdAt!=='string'||!Number.isFinite(Date.parse(m.createdAt))||
    !m.files||typeof m.files!=='object'||Array.isArray(m.files))throw new Error('ساختار مانیفست بسته انتقال مطب معتبر نیست.');
  const db=m.files.database,recovery=m.files.recoveryEnvelope;
  if(!db||db.name!==DATABASE_FILE_NAME||!Number.isSafeInteger(db.size)||db.size<=0||db.size>MAX_DATABASE_BYTES||
    typeof db.sha256!=='string'||!/^[a-f0-9]{64}$/.test(db.sha256))throw new Error('مشخصات دیتابیس در بسته انتقال معتبر نیست.');
  if(!recovery||recovery.name!==RECOVERY_FILE_NAME||!Number.isSafeInteger(recovery.size)||recovery.size<=0||
    recovery.size>MAX_RECOVERY_BYTES||typeof recovery.sha256!=='string'||!/^[a-f0-9]{64}$/.test(recovery.sha256)){
    throw new Error('مشخصات فایل بازیابی در بسته انتقال معتبر نیست.');
  }
  return m;
}
async function hashFile(filePath){
  const hash=crypto.createHash('sha256');let size=0;
  for await(const chunk of fs.createReadStream(filePath)){
    size+=chunk.length;if(size>MAX_DATABASE_BYTES)throw new Error('حجم فایل انتقالی از حد مجاز بیشتر است.');
    hash.update(chunk);
  }
  return {size,sha256:hash.digest('hex')};
}
async function writeTransferManifest(directory,envelope){
  if(!envelope||typeof envelope.clinicId!=='string'||!UUID.test(envelope.clinicId)||
    !Number.isSafeInteger(envelope.revision)||envelope.revision<1)throw new Error('پاکت کلید بازیابی معتبر نیست.');
  const root=path.resolve(directory),rootStat=await fs.promises.lstat(root);
  if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw new Error('مسیر بسته انتقال باید پوشه واقعی باشد.');
  const databasePath=safePath(root,DATABASE_FILE_NAME),recoveryPath=safePath(root,RECOVERY_FILE_NAME);
  for(const filePath of [databasePath,recoveryPath]){
    const stat=await fs.promises.lstat(filePath);
    if(!stat.isFile()||stat.isSymbolicLink())throw new Error('فایل بسته انتقال نباید لینک باشد.');
  }
  const database=await hashFile(databasePath),recovery=await hashFile(recoveryPath);
  if(database.size<=0||recovery.size<=0||recovery.size>MAX_RECOVERY_BYTES)throw new Error('اندازه فایل‌های بسته انتقال معتبر نیست.');
  const manifest={
    application:APPLICATION_ID,format:TRANSFER_FORMAT,version:TRANSFER_VERSION,
    clinicId:envelope.clinicId,recoveryRevision:envelope.revision,createdAt:new Date().toISOString(),
    files:{database:{name:DATABASE_FILE_NAME,...database},recoveryEnvelope:{name:RECOVERY_FILE_NAME,...recovery}},
  };
  validateManifest(manifest);
  const target=safePath(root,MANIFEST_FILE_NAME),temporary=target+'.tmp-'+process.pid+'-'+crypto.randomUUID();
  const handle=await fs.promises.open(temporary,'wx',0o600);
  try{await handle.writeFile(JSON.stringify(manifest,null,2)+'\n','utf8');await handle.sync();}finally{await handle.close();}
  await fs.promises.rename(temporary,target);
  return manifest;
}
async function verifyTransferPackage(directory){
  const root=path.resolve(directory),rootStat=await fs.promises.lstat(root);
  if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw new Error('بسته انتقال باید پوشه واقعی باشد.');
  const manifestPath=safePath(root,MANIFEST_FILE_NAME),manifestStat=await fs.promises.lstat(manifestPath);
  if(!manifestStat.isFile()||manifestStat.isSymbolicLink()||manifestStat.size<=0||manifestStat.size>MAX_MANIFEST_BYTES){
    throw new Error('فایل مانیفست بسته انتقال معتبر نیست.');
  }
  let manifest;try{manifest=JSON.parse(await fs.promises.readFile(manifestPath,'utf8'));}catch{throw new Error('مانیفست بسته انتقال قابل خواندن نیست.');}
  validateManifest(manifest);
  const databasePath=safePath(root,manifest.files.database.name),recoveryPath=safePath(root,manifest.files.recoveryEnvelope.name);
  for(const [filePath,metadata] of [[databasePath,manifest.files.database],[recoveryPath,manifest.files.recoveryEnvelope]]){
    const stat=await fs.promises.lstat(filePath);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==metadata.size)throw new Error('فایل بسته انتقال حذف شده یا اندازه آن تغییر کرده است.');
    const actual=await hashFile(filePath);
    if(actual.size!==metadata.size||actual.sha256!==metadata.sha256)throw new Error('هش فایل‌های بسته انتقال مطابقت ندارد؛ دیتابیس نصب نشد.');
  }
  let envelope;try{envelope=JSON.parse(await fs.promises.readFile(recoveryPath,'utf8'));}catch{throw new Error('پاکت کلید بازیابی قابل خواندن نیست.');}
  if(!envelope||envelope.clinicId!==manifest.clinicId||envelope.revision!==manifest.recoveryRevision){
    throw new Error('شناسه مطب یا نسخه کلید در مانیفست و پاکت بازیابی یکسان نیست.');
  }
  return {directory:root,manifest,databasePath,recoveryPath,envelope};
}
module.exports={APPLICATION_ID,TRANSFER_FORMAT,TRANSFER_VERSION,DATABASE_FILE_NAME,RECOVERY_FILE_NAME,MANIFEST_FILE_NAME,
  writeTransferManifest,verifyTransferPackage,validateManifest,hashFile};
