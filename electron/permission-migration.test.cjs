'use strict';const test=require('node:test');const assert=require('node:assert/strict');const{migratePermissionSchema}=require('./permission-migration.cjs');const{ClinicAuthService,hashPassword}=require('./auth-service.cjs');
function mk(users,staff=[]){let raw=JSON.stringify(users);let staffRaw=JSON.stringify(staff);return{getItem(key){return key==='users'?raw:key==='staff'?staffRaw:null;},setItem(key,v){if(key==='users')raw=v;else if(key==='staff')staffRaw=v;},users(){return JSON.parse(raw);}};}
test('migration preserves IDs, password hashes, legacy roles and permissions',()=>{const a=[{id:'m',username:'owner',role:'manager',isActive:true,passwordHash:'mh',permissions:['view_patients']},{id:'a',username:'acct',role:'accountant',isActive:true,passwordHash:'ah',permissions:['view_accounting','manage_expenses']},{id:'t',username:'tech',role:'tech_admin',isActive:true,passwordHash:'th',permissions:['manage_features','manage_settings']}];const s=mk(a);assert.deepEqual(migratePermissionSchema(s),{changed:true,version:1,users:3});s.users().forEach((u,i)=>{assert.equal(u.id,a[i].id);assert.equal(u.passwordHash,a[i].passwordHash);assert.equal(u.role,a[i].role);assert.deepEqual(u.permissions,a[i].permissions);assert.equal(u.permissionSchemaVersion,1);});});
test('migration explicitly maps legacy hidden-treatment access',()=>{const s=mk([{id:'u',username:'u',role:'doctor',isActive:true,passwordHash:'h',permissions:['view_insurance']}]);migratePermissionSchema(s);assert.deepEqual(s.users()[0].permissions,['view_insurance','manage_hidden_treatments']);});
test('legacy accounts without staffId remain unlinked',()=>{const s=mk([{id:'old',username:'old',role:'accountant',isActive:true,passwordHash:'h',permissions:['view_accounting']}]);migratePermissionSchema(s);assert.equal(s.users()[0].staffId,null);});
test('migration is idempotent and does not write on rerun',()=>{const s=mk([{id:'u',username:'u',role:'doctor',isActive:true,passwordHash:'h',permissions:[]}]);migratePermissionSchema(s);const first=JSON.stringify(s.users());let writes=0;const w={getItem:s.getItem,setItem(_k,v){writes++;s.setItem(_k,v);}};assert.equal(migratePermissionSchema(w).changed,false);assert.equal(writes,0);assert.equal(JSON.stringify(s.users()),first);});
test('invalid legacy permissions abort before writing',()=>{const s=mk([{id:'u',username:'u',role:'doctor',isActive:true,passwordHash:'h',permissions:['view_patients','view_patients']}]);const before=JSON.stringify(s.users());assert.throws(()=>migratePermissionSchema(s),/نامعتبر یا تکراری/);assert.equal(JSON.stringify(s.users()),before);});
test('failed transactional persistence leaves original data intact',()=>{const raw=JSON.stringify([{id:'u',username:'u',role:'doctor',isActive:true,passwordHash:'h',permissions:[]}]);const s={getItem(){return raw;},setItem(){throw Error('simulated sqlite transaction failure');}};assert.throws(()=>migratePermissionSchema(s),/simulated sqlite/);});

test('existing users can log in after migration with the original password hash',async()=>{
 const password='LegacyAccountPass!2026';const hash=await hashPassword(password);
 const s=mk([{id:'legacy-user-1',username:'legacyuser',fullName:'Legacy Accountant',role:'accountant',staffId:null,isActive:true,passwordHash:hash,permissions:['view_accounting']}],[{id:'staff-accountant-1',fullName:'Legacy Accountant',role:'accountant',status:'active'}]);
 migratePermissionSchema(s);const service=new ClinicAuthService({store:s});
 const session=await service.login({username:'legacyuser',password},77);
 assert.equal(session.id,'legacy-user-1');assert.deepEqual(service.requireSession(77).permissions,['view_accounting']);
});

test('legacy grants remain unchanged and do not silently acquire new financial or all-history access',()=>{
 const s=mk([{id:'legacy',username:'legacy',role:'doctor',isActive:true,passwordHash:'h',permissions:['view_treatments','edit_treatments','view_payments','create_payments','manage_tariffs']}]);
 migratePermissionSchema(s);
 const grants=s.users()[0].permissions;
 assert.deepEqual(grants,['view_treatments','edit_treatments','view_payments','create_payments','manage_tariffs']);
 assert.equal(grants.includes('edit_treatment_financials'),false);
 assert.equal(grants.includes('view_all_treatments'),false);
 assert.equal(grants.includes('view_all_payments'),false);
});
