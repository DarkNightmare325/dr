'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {writeTransferManifest,verifyTransferPackage,validateManifest}=require('./clinic-transfer-package.cjs');
async function fixture(){
  const root=await fs.promises.mkdtemp(path.join(os.tmpdir(),'dr-clinic-transfer-'));
  const database=path.join(root,'clinic.sqlite'),recovery=path.join(root,'clinic-recovery-key.json');
  const bytes=crypto.randomBytes(4096),envelope={clinicId:'c2bd5e40-9b12-4c22-9f0f-52af9a815fd1',revision:4};
  await fs.promises.writeFile(database,bytes);await fs.promises.writeFile(recovery,JSON.stringify(envelope));
  await writeTransferManifest(root,envelope);return {root,database,recovery,bytes,envelope};
}
test('creates and verifies a manifest for transfer files',async()=>{
  const f=await fixture();try{const p=await verifyTransferPackage(f.root);
    assert.equal(p.manifest.clinicId,f.envelope.clinicId);assert.equal(p.manifest.recoveryRevision,4);
    assert.equal(p.manifest.files.database.size,f.bytes.length);assert.equal(p.databasePath,f.database);
  }finally{await fs.promises.rm(f.root,{recursive:true,force:true});}
});
test('rejects changed database bytes with an unchanged file size',async()=>{
  const f=await fixture();try{
    const changed=Buffer.from(f.bytes);
    changed[0]^=0xff;
    await fs.promises.writeFile(f.database,changed);
    await assert.rejects(()=>verifyTransferPackage(f.root),/هش فایل‌های بسته انتقال/);
  }finally{await fs.promises.rm(f.root,{recursive:true,force:true});}
});
test('rejects a database whose file size changed',async()=>{
  const f=await fixture();try{
    await fs.promises.appendFile(f.database,Buffer.from('changed'));
    await assert.rejects(()=>verifyTransferPackage(f.root),/حذف شده یا اندازه آن تغییر کرده است/);
  }finally{await fs.promises.rm(f.root,{recursive:true,force:true});}
});
test('rejects recovery envelope identity mismatch',async()=>{
  const f=await fixture();try{
    await fs.promises.writeFile(f.recovery,JSON.stringify({...f.envelope,revision:7}));
    const {sha256,size}=await (async()=>{const b=await fs.promises.readFile(f.recovery);return {sha256:crypto.createHash('sha256').update(b).digest('hex'),size:b.length};})();
    const manifest=JSON.parse(await fs.promises.readFile(path.join(f.root,'manifest.json'),'utf8'));
    manifest.files.recoveryEnvelope={name:'clinic-recovery-key.json',sha256,size};
    await fs.promises.writeFile(path.join(f.root,'manifest.json'),JSON.stringify(manifest));
    await assert.rejects(()=>verifyTransferPackage(f.root),/شناسه مطب یا نسخه کلید/);
  }finally{await fs.promises.rm(f.root,{recursive:true,force:true});}
});
test('rejects path traversal metadata',()=>{
  assert.throws(()=>validateManifest({
    application:'saadat-clinic-desktop',format:'saadat-clinic-sqlite-transfer',version:1,
    clinicId:'c2bd5e40-9b12-4c22-9f0f-52af9a815fd1',recoveryRevision:1,createdAt:new Date().toISOString(),
    files:{database:{name:'../clinic.sqlite',size:1,sha256:'a'.repeat(64)},
      recoveryEnvelope:{name:'clinic-recovery-key.json',size:1,sha256:'b'.repeat(64)}}
  }),/مشخصات دیتابیس/);
});
test('rejects symbolic links where creation is permitted',async(t)=>{
  const f=await fixture(),outside=path.join(f.root,'outside.sqlite');
  try{
    await fs.promises.writeFile(outside,f.bytes);await fs.promises.unlink(f.database);
    try{await fs.promises.symlink(outside,f.database);}
    catch(error){if(['EPERM','EACCES','ENOTSUP','UNKNOWN'].includes(error.code)){t.skip('Symlink creation not permitted');return;}throw error;}
    await assert.rejects(()=>verifyTransferPackage(f.root),/لینک|حذف شده/);
  }finally{await fs.promises.rm(f.root,{recursive:true,force:true});}
});
