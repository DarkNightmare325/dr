import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInventoryCatalogQuery, registerInventoryMovementQuery } from '../src/queries/inventory.mjs';

const ITEM='22222222-2222-4222-8222-222222222222';
const MOVE='33333333-3333-4333-8333-333333333333';

test('inventory catalogue query has an exact grant and returns projection-backed quantity',async()=>{
 const entry=registerInventoryCatalogQuery(new Map()).get('inventory.catalog.view');
 assert.equal(entry.permissionId,'inventory.catalog.view');
 let sql,params;
 const result=await entry.query({client:{query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  item_id:ITEM,item_code:'GLV-01',name:'دستکش',normalized_name:'دستکش',category_code:'consumable',
  category_label_snapshot:'مصرفی',unit_code:'box',reorder_threshold:'2.000',is_active:true,
  current_quantity:'1.500',below_reorder_threshold:true,
 }]};}},criteria:{lowStockOnly:true},page:{cursor:null,limit:20}});
 assert.match(sql,/inventory_balance_projections/);
 assert.equal(params[3],true);
 assert.equal(result.items[0].currentQuantity,'1.500');
 assert.equal(result.items[0].belowReorderThreshold,true);
});

test('inventory catalogue validates filters and rejects malformed cursor before SQL',async()=>{
 const entry=registerInventoryCatalogQuery(new Map()).get('inventory.catalog.view');
 const client={query:async()=>{throw new Error('unexpected SQL');}};
 await assert.rejects(entry.query({client,criteria:{search:42},page:{cursor:null,limit:20}}),{code:'INVALID_INVENTORY_SEARCH'});
 await assert.rejects(entry.query({client,criteria:{secret:true},page:{cursor:null,limit:20}}),{code:'INVALID_INVENTORY_QUERY'});
 await assert.rejects(entry.query({client,criteria:{},page:{cursor:'bad',limit:20}}),{code:'INVALID_INVENTORY_CATALOG_CURSOR'});
});

test('inventory movement history is paginated and returns append-only movement data',async()=>{
 const entry=registerInventoryMovementQuery(new Map()).get('inventory.movement.view');
 assert.equal(entry.permissionId,'inventory.movement.view');
 let sql,params;
 const result=await entry.query({client:{query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  movement_id:MOVE,item_id:ITEM,item_code:'GLV-01',item_name:'دستکش',movement_kind:'outbound',
  quantity:'1.000',signed_quantity:'-1.000',movement_date_jalali:'1405-02-03',
  local_time:'10:00:00',reason:'مصرف',actor_label_snapshot:'مدیر',created_at_utc:'2026-04-23T10:00:00Z',
 }]};}},criteria:{itemId:ITEM,fromJalali:'1405-02-01',toJalali:'1405-02-30'},page:{cursor:null,limit:20}});
 assert.match(sql,/inventory_movements/);
 assert.deepEqual(params.slice(0,4),[ITEM,'1405-02-01','1405-02-30',null]);
 assert.equal(result.items[0].signedQuantity,'-1.000');
});

test('inventory movement query rejects unsupported direction and reversed date range',async()=>{
 const entry=registerInventoryMovementQuery(new Map()).get('inventory.movement.view');
 const client={query:async()=>{throw new Error('unexpected SQL');}};
 await assert.rejects(entry.query({client,criteria:{movementKind:'adjust'},page:{cursor:null,limit:20}}),{code:'INVALID_INVENTORY_MOVEMENT_KIND'});
 await assert.rejects(entry.query({client,criteria:{fromJalali:'1405-03-01',toJalali:'1405-02-01'},page:{cursor:null,limit:20}}),{code:'INVALID_INVENTORY_MOVEMENT_DATE_RANGE'});
});
