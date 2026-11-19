'use strict';
const PERMISSION_SCHEMA_VERSION=1;
function parseUsers(raw){let users;try{users=typeof raw==='string'?JSON.parse(raw||'[]'):raw;}catch{throw Error('فهرست حساب‌های کاربری برای مهاجرت مجوزها معتبر نیست.');}
 if(!Array.isArray(users)||!users.every(u=>u&&typeof u==='object'&&!Array.isArray(u)&&typeof u.id==='string'&&typeof u.username==='string'&&typeof u.passwordHash==='string'&&typeof u.isActive==='boolean'))throw Error('ساختار حساب‌ها برای مهاجرت مجوزها معتبر نیست؛ اطلاعات بدون تغییر حفظ شدند.');
 if(new Set(users.map(u=>u.id)).size!==users.length)throw Error('شناسه کاربران تکراری است؛ مهاجرت مجوزها متوقف شد.');return users;}
function migratePermissionSchema(store){if(!store||typeof store.getItem!=='function'||typeof store.setItem!=='function')throw TypeError('A transactional clinic store is required.');
 const raw=store.getItem('users');if(raw===null||raw===undefined)return{changed:false,version:PERMISSION_SCHEMA_VERSION,users:0};
 const users=parseUsers(raw);if(users.every(u=>u.permissionSchemaVersion===PERMISSION_SCHEMA_VERSION))return{changed:false,version:PERMISSION_SCHEMA_VERSION,users:users.length};
 const migrated=users.map(u=>{if(u.permissionSchemaVersion===PERMISSION_SCHEMA_VERSION)return u;
  if(u.permissions!==undefined&&(!Array.isArray(u.permissions)||u.permissions.some(p=>typeof p!=='string')||new Set(u.permissions).size!==u.permissions.length))throw Error('فهرست مجوزهای قدیمی نامعتبر یا تکراری است؛ مهاجرت بدون تغییر متوقف شد.');
  const permissions=Array.isArray(u.permissions)?[...u.permissions]:[];
  if(u.role!=='manager'&&u.role!=='receptionist'&&permissions.includes('view_insurance')&&!permissions.includes('manage_hidden_treatments'))permissions.push('manage_hidden_treatments');
  return{...u,permissions,staffId:typeof u.staffId==='string'&&u.staffId.trim()?u.staffId:null,permissionSchemaVersion:PERMISSION_SCHEMA_VERSION};});
 store.setItem('users',JSON.stringify(migrated));return{changed:true,version:PERMISSION_SCHEMA_VERSION,users:migrated.length};}
module.exports={PERMISSION_SCHEMA_VERSION,migratePermissionSchema};
