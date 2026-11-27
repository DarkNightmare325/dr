import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';

function fail(code){throw new QueryAuthorizationError(code,400);}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function object(value,code){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)fail(code);
}
function normalizeCatalogCriteria(criteria={}){
  object(criteria,'INVALID_INVENTORY_QUERY');
  if(Object.keys(criteria).some(k=>!['search','categoryCode','includeInactive','lowStockOnly'].includes(k)))fail('INVALID_INVENTORY_QUERY');
  const searchInput=criteria.search??null;
  if(searchInput!==null&&(typeof searchInput!=='string'||searchInput.length>120||/[\u0000-\u001f\u007f]/.test(searchInput)))fail('INVALID_INVENTORY_SEARCH');
  const search=searchInput===null?null:searchInput.trim()||null;
  const category=criteria.categoryCode??null;
  if(category!==null&&(typeof category!=='string'||category.trim().length<1||category.length>80))fail('INVALID_INVENTORY_CATEGORY');
  const includeInactive=criteria.includeInactive??false,lowStockOnly=criteria.lowStockOnly??false;
  if(typeof includeInactive!=='boolean'||typeof lowStockOnly!=='boolean')fail('INVALID_INVENTORY_QUERY');
  return {search:search?.trim()||null,category:category?.trim()??null,includeInactive,lowStockOnly};
}
function normalizeMovementCriteria(criteria={}){
  object(criteria,'INVALID_INVENTORY_MOVEMENT_QUERY');
  if(Object.keys(criteria).some(k=>!['itemId','fromJalali','toJalali','movementKind'].includes(k)))fail('INVALID_INVENTORY_MOVEMENT_QUERY');
  const itemId=criteria.itemId??null;
  if(itemId!==null&&(typeof itemId!=='string'||!UUID.test(itemId)))fail('INVALID_INVENTORY_ITEM_ID');
  const date=(value)=>{
    if(value==null)return null;
    if(typeof value!=='string'||value.length>24)fail('INVALID_INVENTORY_MOVEMENT_DATE');
    try{return normalizeJalaliDateInput(value);}catch{fail('INVALID_INVENTORY_MOVEMENT_DATE');}
  };
  const from=date(criteria.fromJalali),to=date(criteria.toJalali);
  if(from&&to&&from>to)fail('INVALID_INVENTORY_MOVEMENT_DATE_RANGE');
  const movementKind=criteria.movementKind??null;
  if(movementKind!==null&&!['opening','inbound','outbound','correction'].includes(movementKind))fail('INVALID_INVENTORY_MOVEMENT_KIND');
  return {itemId,from,to,movementKind};
}
function encodeCatalogCursor(row){
  return Buffer.from(JSON.stringify({name:row.normalized_name,id:row.item_id}),'utf8').toString('base64url');
}
function decodeCatalogCursor(value){
  if(value===null)return null;
  try{
    const json=Buffer.from(value,'base64url').toString('utf8'),c=JSON.parse(json);
    if(Buffer.from(json,'utf8').toString('base64url')!==value||!c||typeof c!=='object'||Array.isArray(c)
      ||Object.keys(c).sort().join(',')!=='id,name'||typeof c.name!=='string'||c.name.length<2||c.name.length>200
      ||typeof c.id!=='string'||!UUID.test(c.id))throw new Error();
    return c;
  }catch{fail('INVALID_INVENTORY_CATALOG_CURSOR');}
}
function encodeMovementCursor(row){
  return Buffer.from(JSON.stringify({date:row.movement_date_jalali,id:row.movement_id}),'utf8').toString('base64url');
}
function decodeMovementCursor(value){
  if(value===null)return null;
  try{
    const json=Buffer.from(value,'base64url').toString('utf8'),c=JSON.parse(json);
    if(Buffer.from(json,'utf8').toString('base64url')!==value||!c||typeof c!=='object'||Array.isArray(c)
      ||Object.keys(c).sort().join(',')!=='date,id'||typeof c.date!=='string'
      ||typeof c.id!=='string'||!UUID.test(c.id))throw new Error();
    normalizeJalaliDateInput(c.date);
    return c;
  }catch{fail('INVALID_INVENTORY_MOVEMENT_CURSOR');}
}
function catalogItems(rows){
  return rows.map(r=>({
    itemId:r.item_id,itemCode:r.item_code,name:r.name,categoryCode:r.category_code,
    categoryLabel:r.category_label_snapshot,unitCode:r.unit_code,reorderThreshold:r.reorder_threshold,
    isActive:r.is_active,currentQuantity:r.current_quantity,belowReorderThreshold:r.below_reorder_threshold,
  }));
}
function movementItems(rows){
  return rows.map(r=>({
    movementId:r.movement_id,itemId:r.item_id,itemCode:r.item_code,itemName:r.item_name,
    movementKind:r.movement_kind,quantity:r.quantity,signedQuantity:r.signed_quantity,
    movementDateJalali:r.movement_date_jalali,localTime:r.local_time,reason:r.reason,
    recordedBy:r.actor_label_snapshot,createdAtUtc:r.created_at_utc,
  }));
}
export function registerInventoryCatalogQuery(registry){
  const id='inventory.catalog.view';
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Inventory catalog query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'inventory',maxExecutionMs:6000,assertScope:async()=>true,
    query:async({client,criteria,page})=>{
      const f=normalizeCatalogCriteria(criteria),cursor=decodeCatalogCursor(page.cursor);
      const result=await client.query(
        'SELECT i.id::text AS item_id,i.item_code,i.name,i.normalized_name,i.category_code,i.category_label_snapshot,'+
        'i.unit_code,i.reorder_threshold::text AS reorder_threshold,i.is_active,'+
        'COALESCE(b.current_quantity,0)::text AS current_quantity,'+
        '(COALESCE(b.current_quantity,0)<=i.reorder_threshold) AS below_reorder_threshold '+
        'FROM dr.inventory_items i LEFT JOIN dr.inventory_balance_projections b ON b.item_id=i.id '+
        'WHERE ($1::boolean OR i.is_active=TRUE) AND ($2::text IS NULL OR i.category_code=$2) '+
        'AND ($3::text IS NULL OR i.name ILIKE \'%\'||$3||\'%\' OR i.item_code ILIKE \'%\'||$3||\'%\') '+
        'AND ($4::boolean=FALSE OR COALESCE(b.current_quantity,0)<=i.reorder_threshold) '+
        'AND ($5::text IS NULL OR i.normalized_name>$5 OR (i.normalized_name=$5 AND i.id>$6::uuid)) '+
        'ORDER BY i.normalized_name,i.id LIMIT $7',
        [f.includeInactive,f.category,f.search,f.lowStockOnly,cursor?.name??null,cursor?.id??null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      return {items:catalogItems(visible),nextCursor:result.rows.length>page.limit&&visible.length?encodeCatalogCursor(visible[visible.length-1]):null};
    },
  }));
  return registry;
}
export function registerInventoryMovementQuery(registry){
  const id='inventory.movement.view';
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Inventory movement query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'inventory',maxExecutionMs:7000,assertScope:async()=>true,
    query:async({client,criteria,page})=>{
      const f=normalizeMovementCriteria(criteria),cursor=decodeMovementCursor(page.cursor);
      const result=await client.query(
        'SELECT m.id::text AS movement_id,m.item_id::text AS item_id,i.item_code,i.name AS item_name,'+
        'm.movement_kind,m.quantity::text AS quantity,m.signed_quantity::text AS signed_quantity,'+
        'm.movement_date_jalali::text AS movement_date_jalali,m.local_time::text AS local_time,m.reason,'+
        'm.actor_label_snapshot,m.created_at_utc '+
        'FROM dr.inventory_movements m JOIN dr.inventory_items i ON i.id=m.item_id '+
        'WHERE ($1::uuid IS NULL OR m.item_id=$1::uuid) '+
        'AND ($2::dr.jalali_date IS NULL OR m.movement_date_jalali >= $2::dr.jalali_date) '+
        'AND ($3::dr.jalali_date IS NULL OR m.movement_date_jalali <= $3::dr.jalali_date) '+
        'AND ($4::text IS NULL OR m.movement_kind=$4) '+
        'AND ($5::dr.jalali_date IS NULL OR m.movement_date_jalali<$5::dr.jalali_date OR (m.movement_date_jalali=$5::dr.jalali_date AND m.id<$6::uuid)) '+
        'ORDER BY m.movement_date_jalali DESC,m.id DESC LIMIT $7',
        [f.itemId,f.from,f.to,f.movementKind,cursor?.date??null,cursor?.id??null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      return {items:movementItems(visible),nextCursor:result.rows.length>page.limit&&visible.length?encodeMovementCursor(visible[visible.length-1]):null};
    },
  }));
  return registry;
}
