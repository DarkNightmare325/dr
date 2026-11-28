import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { assertCurrentWorkdayOpen } from './workdays.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MOVEMENT_KINDS=Object.freeze(['inbound','outbound']);
const EXPORT_LIMIT=5000;

function fail(code,status=400){throw new CommandAuthorizationError(code,status);}
function object(value,code='INVALID_INVENTORY_PAYLOAD'){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)fail(code);
}
function text(value,code,max,{required=true,min=1}={}){
  if(value===undefined||value===null){if(required)fail(code);return null;}
  if(typeof value!=='string')fail(code);
  const v=value.normalize('NFC').trim();
  if((required&&v.length<min)||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(code);
  return v||null;
}
function itemCode(value){
  if(value===undefined||value===null||value==='')return null;
  const v=text(value,'INVALID_INVENTORY_ITEM_CODE',80);
  if(!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(v))fail('INVALID_INVENTORY_ITEM_CODE');
  return v;
}
function uuid(value,code){
  if(typeof value!=='string'||!UUID.test(value))fail(code);
  return value;
}
function decimal(value,code,{allowZero=true}={}){
  if(typeof value!=='string'||!/^(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/.test(value))fail(code);
  const [whole,fraction='']=value.split('.');
  const milli=BigInt(whole)*1000n+BigInt((fraction+'000').slice(0,3));
  if(!allowZero&&milli===0n)fail(code);
  if(milli>999999999999999999n)fail(code);
  return {sql:(BigInt(whole).toString()+'.'+(fraction+'000').slice(0,3)),milli};
}
function dbMilli(value,code){
  if(typeof value!=='string'||!/^(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/.test(value))fail(code,500);
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*1000n+BigInt((fraction+'000').slice(0,3));
}
function jalali(value,code){
  if(typeof value!=='string'||value.length>24)fail(code);
  try{return normalizeJalaliDateInput(value);}catch{fail(code);}
}
function localTime(value){
  if(value===undefined||value===null||value==='')return null;
  if(typeof value!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value))fail('INVALID_INVENTORY_LOCAL_TIME');
  return value.length===5?value+':00':value;
}
function register(registry,id,operation,maxExecutionMs=7000){
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Inventory command registry collision: '+id);
  registry.set(id,Object.freeze({
    permissionId:id,entityType:'inventory',resource:'inventory',maxExecutionMs,
    assertScope:async()=>true,operation,
  }));
}
function normalizeCatalogCriteria(criteria){
  object(criteria,'INVALID_INVENTORY_QUERY');
  if(Object.keys(criteria).some(k=>!['search','categoryCode','includeInactive','lowStockOnly'].includes(k)))fail('INVALID_INVENTORY_QUERY');
  const search=criteria.search==null?null:text(criteria.search,'INVALID_INVENTORY_SEARCH',120,{required:false});
  const category=criteria.categoryCode==null?null:text(criteria.categoryCode,'INVALID_INVENTORY_CATEGORY',80);
  const includeInactive=criteria.includeInactive??false;
  const lowStockOnly=criteria.lowStockOnly??false;
  if(typeof includeInactive!=='boolean'||typeof lowStockOnly!=='boolean')fail('INVALID_INVENTORY_QUERY');
  return {search,category,includeInactive,lowStockOnly};
}
function normalizeMovementCriteria(criteria){
  object(criteria,'INVALID_INVENTORY_MOVEMENT_QUERY');
  if(Object.keys(criteria).some(k=>!['itemId','fromJalali','toJalali','movementKind'].includes(k)))fail('INVALID_INVENTORY_MOVEMENT_QUERY');
  const itemId=criteria.itemId==null?null:uuid(criteria.itemId,'INVALID_INVENTORY_ITEM_ID');
  const from=criteria.fromJalali==null?null:jalali(criteria.fromJalali,'INVALID_INVENTORY_MOVEMENT_DATE');
  const to=criteria.toJalali==null?null:jalali(criteria.toJalali,'INVALID_INVENTORY_MOVEMENT_DATE');
  if(from&&to&&from>to)fail('INVALID_INVENTORY_MOVEMENT_DATE_RANGE');
  const movementKind=criteria.movementKind??null;
  if(movementKind!==null&&!['opening','inbound','outbound','correction'].includes(movementKind))fail('INVALID_INVENTORY_MOVEMENT_KIND');
  return {itemId,from,to,movementKind};
}
function catalogRows(rows){
  return rows.map(r=>({
    itemId:r.item_id,itemCode:r.item_code,name:r.name,categoryCode:r.category_code,
    categoryLabel:r.category_label_snapshot,unitCode:r.unit_code,reorderThreshold:r.reorder_threshold,
    isActive:r.is_active,currentQuantity:r.current_quantity,belowReorderThreshold:r.below_reorder_threshold,
    createdAtUtc:r.created_at_utc,updatedAtUtc:r.updated_at_utc,
  }));
}
function movementRows(rows){
  return rows.map(r=>({
    movementId:r.movement_id,itemId:r.item_id,itemCode:r.item_code,itemName:r.item_name,
    movementKind:r.movement_kind,quantity:r.quantity,signedQuantity:r.signed_quantity,
    movementDateJalali:r.movement_date_jalali,localTime:r.local_time,reason:r.reason,
    recordedBy:r.actor_label_snapshot,createdAtUtc:r.created_at_utc,
  }));
}

async function createInventoryItem({client,actor,payload,assertWorkdayOpen=assertCurrentWorkdayOpen}){
  object(payload);
  const allowed=['itemCode','name','categoryCode','categoryLabelSnapshot','unitCode','reorderThreshold',
    'openingQuantity','openingDateJalali','openingReason','openingLocalTime'];
  if(Object.keys(payload).some(k=>!allowed.includes(k)))fail('UNEXPECTED_INVENTORY_ITEM_FIELD');
  const code=itemCode(payload.itemCode);
  const name=text(payload.name,'INVALID_INVENTORY_ITEM_NAME',200,{min:2});
  const normalizedName=name.normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase();
  const category=text(payload.categoryCode,'INVALID_INVENTORY_CATEGORY',80);
  const categoryLabel=text(payload.categoryLabelSnapshot,'INVALID_INVENTORY_CATEGORY_LABEL',120,{required:false});
  const unit=text(payload.unitCode,'INVALID_INVENTORY_UNIT',40);
  const threshold=decimal(payload.reorderThreshold??'0','INVALID_INVENTORY_REORDER_THRESHOLD');
  const opening=decimal(payload.openingQuantity??'0','INVALID_INVENTORY_OPENING_QUANTITY');
  const hasOpening=opening.milli>0n;
  const openingDate=hasOpening?jalali(payload.openingDateJalali,'INVENTORY_OPENING_DATE_REQUIRED'):null;
  const openingReason=hasOpening?text(payload.openingReason,'INVENTORY_OPENING_REASON_REQUIRED',1000,{min:3}):null;
  const openingTime=hasOpening?localTime(payload.openingLocalTime):null;
  if(!hasOpening&&(payload.openingDateJalali!=null||payload.openingReason!=null||payload.openingLocalTime!=null)){
    fail('INVENTORY_OPENING_DETAILS_WITHOUT_QUANTITY');
  }
  if(hasOpening) await assertWorkdayOpen(client,{dateJalali:openingDate});
  const id=randomUUID();
  try{
    await client.query(
      'INSERT INTO dr.inventory_items (id,item_code,name,normalized_name,category_code,category_label_snapshot,unit_code,reorder_threshold,is_active,created_by_user_id) '+
      'VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8::numeric,TRUE,$9::uuid)',
      [id,code,name,normalizedName,category,categoryLabel,unit,threshold.sql,actor.userId],
    );
  }catch(error){
    if(error?.code==='23505')fail('INVENTORY_ITEM_CODE_EXISTS',409);
    throw error;
  }
  await client.query(
    'INSERT INTO dr.inventory_balance_projections (item_id,current_quantity,source_movement_version) VALUES ($1::uuid,0,0)',
    [id],
  );
  if(hasOpening){
    await client.query(
      'INSERT INTO dr.inventory_movements (id,item_id,movement_kind,quantity,signed_quantity,movement_date_jalali,local_time,reason,actor_user_id,actor_label_snapshot,source_idempotency_key) '+
      'VALUES ($1::uuid,$2::uuid,\'opening\',$3::numeric,$3::numeric,$4::dr.jalali_date,$5,$6,$7::uuid,$8,$9::uuid)',
      [randomUUID(),id,opening.sql,openingDate,openingTime,openingReason,actor.userId,actor.displayName,randomUUID()],
    );
    await client.query(
      'UPDATE dr.inventory_balance_projections SET current_quantity=$2::numeric,source_movement_version=1,updated_at_utc=clock_timestamp() WHERE item_id=$1::uuid',
      [id,opening.sql],
    );
  }
  return {entityId:id,itemCode:code,name,openingQuantity:opening.sql,status:'created'};
}

async function editInventoryItem({client,payload}){
  object(payload);
  const allowed=['itemId','itemCode','name','categoryCode','categoryLabelSnapshot','unitCode','reorderThreshold'];
  if(Object.keys(payload).some(k=>!allowed.includes(k)))fail('UNEXPECTED_INVENTORY_ITEM_EDIT_FIELD');
  const id=uuid(payload.itemId,'INVALID_INVENTORY_ITEM_ID');
  const fields=[],values=[id];
  const add=(column,value,cast='')=>{values.push(value);fields.push(column+'=$'+values.length+cast);};
  if(Object.hasOwn(payload,'itemCode'))add('item_code',itemCode(payload.itemCode));
  if(Object.hasOwn(payload,'name')){
    const name=text(payload.name,'INVALID_INVENTORY_ITEM_NAME',200,{min:2});
    add('name',name);add('normalized_name',name.normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase());
  }
  if(Object.hasOwn(payload,'categoryCode'))add('category_code',text(payload.categoryCode,'INVALID_INVENTORY_CATEGORY',80));
  if(Object.hasOwn(payload,'categoryLabelSnapshot'))add('category_label_snapshot',text(payload.categoryLabelSnapshot,'INVALID_INVENTORY_CATEGORY_LABEL',120,{required:false}));
  if(Object.hasOwn(payload,'unitCode'))add('unit_code',text(payload.unitCode,'INVALID_INVENTORY_UNIT',40));
  if(Object.hasOwn(payload,'reorderThreshold'))add('reorder_threshold',decimal(payload.reorderThreshold,'INVALID_INVENTORY_REORDER_THRESHOLD').sql,'::numeric');
  if(!fields.length)fail('EMPTY_INVENTORY_ITEM_UPDATE');
  values.push(id);
  let result;
  try{
    result=await client.query(
      'UPDATE dr.inventory_items SET '+fields.join(',')+',updated_at_utc=clock_timestamp() WHERE id=$1::uuid AND is_active=TRUE RETURNING id::text AS item_id,item_code,name,category_code,unit_code',
      values.slice(0,-1),
    );
  }catch(error){
    if(error?.code==='23505')fail('INVENTORY_ITEM_CODE_EXISTS',409);
    throw error;
  }
  if(result.rowCount!==1)fail('ACTIVE_INVENTORY_ITEM_NOT_FOUND',404);
  return {entityId:result.rows[0].item_id,itemCode:result.rows[0].item_code,name:result.rows[0].name,status:'updated'};
}

async function deactivateInventoryItem({client,payload}){
  object(payload);
  if(Object.keys(payload).some(k=>k!=='itemId'))fail('UNEXPECTED_INVENTORY_DEACTIVATE_FIELD');
  const id=uuid(payload.itemId,'INVALID_INVENTORY_ITEM_ID');
  const item=await client.query('SELECT id FROM dr.inventory_items WHERE id=$1::uuid AND is_active=TRUE FOR UPDATE',[id]);
  if(item.rowCount!==1)fail('ACTIVE_INVENTORY_ITEM_NOT_FOUND',404);
  const balance=await client.query('SELECT current_quantity::text AS current_quantity FROM dr.inventory_balance_projections WHERE item_id=$1::uuid FOR UPDATE',[id]);
  if(balance.rowCount!==1)fail('INVENTORY_BALANCE_PROJECTION_MISSING',500);
  if(dbMilli(balance.rows[0].current_quantity,'INVALID_INVENTORY_BALANCE')!==0n)fail('INVENTORY_ITEM_HAS_STOCK',409);
  await client.query('UPDATE dr.inventory_items SET is_active=FALSE,updated_at_utc=clock_timestamp() WHERE id=$1::uuid',[id]);
  return {entityId:id,status:'deactivated'};
}

async function recordInventoryMovement({client,actor,payload,assertWorkdayOpen=assertCurrentWorkdayOpen}){
  object(payload);
  const allowed=['itemId','movementKind','quantity','movementDateJalali','localTime','reason'];
  if(Object.keys(payload).some(k=>!allowed.includes(k)))fail('UNEXPECTED_INVENTORY_MOVEMENT_FIELD');
  const itemId=uuid(payload.itemId,'INVALID_INVENTORY_ITEM_ID');
  if(!MOVEMENT_KINDS.includes(payload.movementKind))fail('INVALID_INVENTORY_MOVEMENT_KIND');
  const quantity=decimal(payload.quantity,'INVALID_INVENTORY_MOVEMENT_QUANTITY',{allowZero:false});
  const date=jalali(payload.movementDateJalali,'INVALID_INVENTORY_MOVEMENT_DATE');
  const time=localTime(payload.localTime);
  const reason=text(payload.reason,'INVALID_INVENTORY_MOVEMENT_REASON',1000,{min:3});
  await assertWorkdayOpen(client,{dateJalali:date});
  const item=await client.query('SELECT id FROM dr.inventory_items WHERE id=$1::uuid AND is_active=TRUE FOR UPDATE',[itemId]);
  if(item.rowCount!==1)fail('ACTIVE_INVENTORY_ITEM_NOT_FOUND',404);
  const balance=await client.query('SELECT current_quantity::text AS current_quantity FROM dr.inventory_balance_projections WHERE item_id=$1::uuid FOR UPDATE',[itemId]);
  if(balance.rowCount!==1)fail('INVENTORY_BALANCE_PROJECTION_MISSING',500);
  const currentMilli=dbMilli(balance.rows[0].current_quantity,'INVALID_INVENTORY_BALANCE');
  if(payload.movementKind==='outbound'&&currentMilli<quantity.milli)fail('INVENTORY_INSUFFICIENT_STOCK',409);
  if(payload.movementKind==='inbound'&&currentMilli+quantity.milli>999999999999999999n)fail('INVENTORY_QUANTITY_OVERFLOW',409);
  const movementId=randomUUID(),sourceKey=randomUUID();
  const signed=payload.movementKind==='outbound'?'-'+quantity.sql:quantity.sql;
  await client.query(
    'INSERT INTO dr.inventory_movements (id,item_id,movement_kind,quantity,signed_quantity,movement_date_jalali,local_time,reason,actor_user_id,actor_label_snapshot,source_idempotency_key) '+
    'VALUES ($1::uuid,$2::uuid,$3,$4::numeric,$5::numeric,$6::dr.jalali_date,$7,$8,$9::uuid,$10,$11::uuid)',
    [movementId,itemId,payload.movementKind,quantity.sql,signed,date,time,reason,actor.userId,actor.displayName,sourceKey],
  );
  const projection=payload.movementKind==='inbound'
    ? await client.query(
      'UPDATE dr.inventory_balance_projections SET current_quantity=current_quantity+$2::numeric,source_movement_version=source_movement_version+1,updated_at_utc=clock_timestamp() WHERE item_id=$1::uuid RETURNING current_quantity::text AS current_quantity',
      [itemId,quantity.sql],
    )
    : await client.query(
      'UPDATE dr.inventory_balance_projections SET current_quantity=current_quantity-$2::numeric,source_movement_version=source_movement_version+1,updated_at_utc=clock_timestamp() WHERE item_id=$1::uuid AND current_quantity >= $2::numeric RETURNING current_quantity::text AS current_quantity',
      [itemId,quantity.sql],
    );
  if(projection.rowCount!==1)fail('INVENTORY_INSUFFICIENT_STOCK',409);
  return {entityId:movementId,itemId,movementKind:payload.movementKind,quantity:quantity.sql,
    signedQuantity:signed,currentQuantity:projection.rows[0].current_quantity,status:'recorded'};
}

async function exportInventoryCatalog({client,payload}){
  const f=normalizeCatalogCriteria(payload??{});
  const result=await client.query(
    'SELECT i.id::text AS item_id,i.item_code,i.name,i.category_code,i.category_label_snapshot,i.unit_code,'+
    'i.reorder_threshold::text AS reorder_threshold,i.is_active,COALESCE(b.current_quantity,0)::text AS current_quantity,'+
    '(COALESCE(b.current_quantity,0)<=i.reorder_threshold) AS below_reorder_threshold '+
    'FROM dr.inventory_items i LEFT JOIN dr.inventory_balance_projections b ON b.item_id=i.id '+
    'WHERE ($1::boolean OR i.is_active=TRUE) AND ($2::text IS NULL OR i.category_code=$2) '+
    'AND ($3::text IS NULL OR i.name ILIKE \'%\'||$3||\'%\' OR i.item_code ILIKE \'%\'||$3||\'%\') '+
    'AND ($4::boolean=FALSE OR COALESCE(b.current_quantity,0)<=i.reorder_threshold) '+
    'ORDER BY i.normalized_name,i.id LIMIT $5',
    [f.includeInactive,f.category,f.search,f.lowStockOnly,EXPORT_LIMIT+1],
  );
  if(result.rows.length>EXPORT_LIMIT)fail('INVENTORY_EXPORT_LIMIT_EXCEEDED',413);
  return {format:'csv',fileName:'inventory-catalog.csv',columns:['itemCode','name','categoryCode','categoryLabel','unitCode','reorderThreshold','currentQuantity','isActive'],
    rows:catalogRows(result.rows),rowCount:result.rows.length};
}
async function exportInventoryMovements({client,payload}){
  const f=normalizeMovementCriteria(payload??{});
  const result=await client.query(
    'SELECT m.id::text AS movement_id,m.item_id::text AS item_id,i.item_code,i.name AS item_name,m.movement_kind,'+
    'm.quantity::text AS quantity,m.signed_quantity::text AS signed_quantity,m.movement_date_jalali::text AS movement_date_jalali,'+
    'm.local_time::text AS local_time,m.reason,m.actor_label_snapshot,m.created_at_utc '+
    'FROM dr.inventory_movements m JOIN dr.inventory_items i ON i.id=m.item_id '+
    'WHERE ($1::uuid IS NULL OR m.item_id=$1::uuid) AND ($2::dr.jalali_date IS NULL OR m.movement_date_jalali >= $2::dr.jalali_date) '+
    'AND ($3::dr.jalali_date IS NULL OR m.movement_date_jalali <= $3::dr.jalali_date) '+
    'AND ($4::text IS NULL OR m.movement_kind=$4) '+
    'ORDER BY m.movement_date_jalali DESC,m.id DESC LIMIT $5',
    [f.itemId,f.from,f.to,f.movementKind,EXPORT_LIMIT+1],
  );
  if(result.rows.length>EXPORT_LIMIT)fail('INVENTORY_EXPORT_LIMIT_EXCEEDED',413);
  return {format:'csv',fileName:'inventory-movements.csv',columns:['itemCode','itemName','movementKind','quantity','signedQuantity','movementDateJalali','localTime','reason','recordedBy'],
    rows:movementRows(result.rows),rowCount:result.rows.length};
}

export function registerInventoryCommands(registry,{assertWorkdayOpen=assertCurrentWorkdayOpen}={}){
  register(registry,'inventory.item.create',(context)=>createInventoryItem({...context,assertWorkdayOpen}));
  register(registry,'inventory.item.edit',editInventoryItem);
  register(registry,'inventory.item.deactivate',deactivateInventoryItem);
  register(registry,'inventory.stock.movement.record',(context)=>recordInventoryMovement({...context,assertWorkdayOpen}));
  register(registry,'inventory.catalog.export',exportInventoryCatalog,12000);
  register(registry,'inventory.movement.export',exportInventoryMovements,12000);
  return registry;
}
