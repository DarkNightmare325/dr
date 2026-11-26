'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createRecoveryEnvelope,unwrapDatabaseKey,rotateRecoveryEnvelope,databaseKeysMatch,
  normalizeRecoveryCode,writeRecoveryEnvelope,readRecoveryEnvelope}=require('./clinic-recovery.cjs');

test('creates a high-entropy clinic code and wraps the 256-bit database key',()=>{
  const key=crypto.randomBytes(32),{code,envelope}=createRecoveryEnvelope(key);
  assert.match(code, /^DR-(?:[A-HJ-NP-Z2-9]{4}-){6}[A-HJ-NP-Z2-9]{2}$/);
  assert.equal(envelope.revision,1);
  assert.equal(JSON.stringify(envelope).includes(code),false);
  assert.equal(databaseKeysMatch(unwrapDatabaseKey(code,envelope),key),true);
});
test('rejects an incorrect recovery code',()=>{
  const {code,envelope}=createRecoveryEnvelope(crypto.randomBytes(32));
  const parts=code.split('-'); parts[1]=(parts[1][0]==='A'?'B':'A')+parts[1].slice(1);
  assert.throws(()=>unwrapDatabaseKey(parts.join('-'),envelope),/کد بازیابی نادرست/);
});
test('authenticates ciphertext, clinic identity, and envelope revision',()=>{
  const {code,envelope}=createRecoveryEnvelope(crypto.randomBytes(32));
  assert.throws(()=>unwrapDatabaseKey(code,{...envelope,ciphertext:envelope.ciphertext.slice(0,-4)+'AAAA'}),/کد بازیابی نادرست/);
  assert.throws(()=>unwrapDatabaseKey(code,{...envelope,clinicId:crypto.randomUUID()}),/کد بازیابی نادرست/);
  assert.throws(()=>unwrapDatabaseKey(code,{...envelope,revision:2}),/کد بازیابی نادرست/);
});
test('rotation preserves clinic identity and revokes the prior code',()=>{
  const key=crypto.randomBytes(32),old=createRecoveryEnvelope(key),next=rotateRecoveryEnvelope(key,old.envelope);
  assert.equal(next.envelope.clinicId,old.envelope.clinicId);
  assert.equal(next.envelope.revision,old.envelope.revision+1);
  assert.throws(()=>unwrapDatabaseKey(old.code,next.envelope),/کد بازیابی نادرست/);
  assert.equal(databaseKeysMatch(unwrapDatabaseKey(next.code,next.envelope),key),true);
});
test('normalizes separators and case while rejecting malformed codes',()=>{
  const {code}=createRecoveryEnvelope(crypto.randomBytes(32));
  assert.equal(normalizeRecoveryCode(code.toLowerCase().replace(/-/g,' ')).length,26);
  assert.throws(()=>normalizeRecoveryCode('DR-1234-INVALID'),/کد بازیابی معتبر نیست/);
});
test('writes and reads only encrypted envelope data atomically',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dr-recovery-')),file=path.join(dir,'recovery.enc');
  try {
    const key=crypto.randomBytes(32),{code,envelope}=createRecoveryEnvelope(key);
    writeRecoveryEnvelope(file,envelope); const loaded=readRecoveryEnvelope(file);
    assert.equal(databaseKeysMatch(unwrapDatabaseKey(code,loaded),key),true);
    assert.equal(fs.readFileSync(file,'utf8').includes(code),false);
    assert.deepEqual(fs.readdirSync(dir),['recovery.enc']);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('rejects invalid key sizes and malformed envelope versions',()=>{
  assert.throws(()=>createRecoveryEnvelope(Buffer.alloc(31)),/کلید دیتابیس/);
  const {envelope}=createRecoveryEnvelope(crypto.randomBytes(32));
  assert.throws(()=>unwrapDatabaseKey('not-a-code',{...envelope,version:99}),/ساختار فایل بازیابی/);
});

test('staged rotation keeps the old code active until the new offline envelope is committed',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dr-recovery-rotation-'));
  const activePath=path.join(directory,'active-recovery.json');
  try {
    const databaseKey=crypto.randomBytes(32);
    const first=createRecoveryEnvelope(databaseKey);
    writeRecoveryEnvelope(activePath,first.envelope);

    const staged=rotateRecoveryEnvelope(databaseKey,first.envelope);
    const stillActive=readRecoveryEnvelope(activePath);
    assert.equal(stillActive.revision,first.envelope.revision);
    assert.equal(databaseKeysMatch(unwrapDatabaseKey(first.code,stillActive),databaseKey),true);
    assert.throws(()=>unwrapDatabaseKey(staged.code,stillActive),/کد بازیابی نادرست/);

    writeRecoveryEnvelope(activePath,staged.envelope);
    const committed=readRecoveryEnvelope(activePath);
    assert.equal(committed.revision,first.envelope.revision+1);
    assert.equal(databaseKeysMatch(unwrapDatabaseKey(staged.code,committed),databaseKey),true);
    assert.throws(()=>unwrapDatabaseKey(first.code,committed),/کد بازیابی نادرست/);
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
