'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readCompletedMigrationMarker, writeCompletedMigrationMarker, hasPersistedDataMarker, writePersistedDataMarker, assertPersistedDatabasePresent } = require('./legacy-migration.cjs');
function fixture() {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'clinic-migration-'));
 return {directory,marker:path.join(directory,'clinic-sqlite-migration.json'),dataMarker:path.join(directory,'clinic-sqlite-data-present'),database:path.join(directory,'clinic.sqlite'),key:path.join(directory,'clinic-db-key.enc')};
}
test('migration marker records the one-time legacy import decision',(t)=>{
 const f=fixture(); t.after(()=>fs.rmSync(f.directory,{recursive:true,force:true}));
 assert.equal(readCompletedMigrationMarker(f.marker),false);
 writeCompletedMigrationMarker(f.marker); assert.equal(readCompletedMigrationMarker(f.marker),true);
 const marker=JSON.parse(fs.readFileSync(f.marker,'utf8'));
 assert.equal(marker.version,1); assert.equal(marker.status,'complete');
 writeCompletedMigrationMarker(f.marker); assert.equal(JSON.parse(fs.readFileSync(f.marker,'utf8')).completedAt,marker.completedAt);
});
test('corrupt migration marker fails closed instead of retrying legacy import',(t)=>{
 const f=fixture(); t.after(()=>fs.rmSync(f.directory,{recursive:true,force:true}));
 fs.writeFileSync(f.marker,'{broken'); assert.throws(()=>readCompletedMigrationMarker(f.marker),/نشانگر مهاجرت SQLite خراب است/);
});
test('persisted-data marker detects a missing database or key',(t)=>{
 const f=fixture(); t.after(()=>fs.rmSync(f.directory,{recursive:true,force:true}));
 assert.equal(hasPersistedDataMarker(f.dataMarker),false);
 writePersistedDataMarker(f.dataMarker); writePersistedDataMarker(f.dataMarker);
 assert.equal(hasPersistedDataMarker(f.dataMarker),true);
 assert.throws(()=>assertPersistedDatabasePresent({hasPersistedData:true,databasePath:f.database,keyPath:f.key}),/دیتابیس یا کلید رمزنگاری پس از ثبت اطلاعات پیدا نشد/);
 fs.writeFileSync(f.database,'encrypted-db'); fs.writeFileSync(f.key,'protected-key');
 assert.doesNotThrow(()=>assertPersistedDatabasePresent({hasPersistedData:true,databasePath:f.database,keyPath:f.key}));
});
test('fresh installation without persisted records may initialize an empty database',(t)=>{
 const f=fixture(); t.after(()=>fs.rmSync(f.directory,{recursive:true,force:true}));
 assert.doesNotThrow(()=>assertPersistedDatabasePresent({hasPersistedData:false,databasePath:f.database,keyPath:f.key}));
});


test('explicit backup recovery can replace a corrupt marker while preserving the damaged file', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.directory, { recursive: true, force: true }));
  fs.writeFileSync(f.marker, '{broken');
  assert.throws(() => writeCompletedMigrationMarker(f.marker), /نشانگر مهاجرت SQLite خراب است/);
  writeCompletedMigrationMarker(f.marker, { replaceInvalid: true });
  assert.equal(readCompletedMigrationMarker(f.marker), true);
  assert.equal(fs.readdirSync(f.directory).some((name) => name.startsWith('clinic-sqlite-migration.json.corrupt-') && name.endsWith('.bak')), true);
});
