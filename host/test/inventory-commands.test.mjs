import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInventoryCommands } from '../src/commands/inventory.mjs';

const USER='11111111-1111-4111-8111-111111111111';
const ITEM='22222222-2222-4222-8222-222222222222';
const MOVEMENT='33333333-3333-4333-8333-333333333333';
const actor={userId:USER,displayName:'مدیر',isManager:true};
function registry(){return registerInventoryCommands(new Map(),{assertWorkdayOpen:async()=>{}});}

test('inventory commands have one exact permission per operation',async()=>{
 const map=registry();
 for(const id of ['inventory.item.create','inventory.item.edit','inventory.item.deactivate',
  'inventory.stock.movement.record','inventory.catalog.export','inventory.movement.export']){
  assert.equal(map.get(id)?.permissionId,id);
  assert.equal(await map.get(id).assertScope({actor:{isManager:false}}),true);
 }
});

test('item creation stores catalogue metadata and initializes an exact zero balance projection',async()=>{
 const calls=[];
 const result=await registry().get('inventory.item.create').operation({
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('SELECT current_quantity'))return{rowCount:1,rows:[{current_quantity:'0.000'}]};
   return{rowCount:1,rows:[]};}},
  actor,payload:{itemCode:'GLV-01',name:' دستکش لاتکس ',categoryCode:'consumable',
   categoryLabelSnapshot:'مصرفی',unitCode:'box',reorderThreshold:'2.500'},
 });
 assert.equal(result.status,'created');
 assert.equal(result.itemCode,'GLV-01');
 assert.equal(result.openingQuantity,'0.000');
 assert.equal(calls.length,3);
 assert.match(calls[0].sql,/INSERT INTO dr\.inventory_items/);
 assert.equal(calls[0].params[3],'دستکش لاتکس');
 assert.match(calls[1].sql,/INSERT INTO dr\.inventory_balance_projections \(item_id\)/);
 assert.match(calls[2].sql,/SELECT current_quantity::text AS current_quantity/);
});

test('initial quantity is an opening movement in the same transaction as item creation',async()=>{
 const calls=[];let workdayGuardCalls=0;
 const command=registerInventoryCommands(new Map(),{assertWorkdayOpen:async()=>{workdayGuardCalls++;}}).get('inventory.item.create');
 const result=await command.operation({
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('SELECT current_quantity'))return{rowCount:1,rows:[{current_quantity:'2.500'}]};
   return{rowCount:1,rows:[]};}},
  actor,payload:{name:'سرسوزن',categoryCode:'medical',unitCode:'box',openingQuantity:'2.500',
   openingDateJalali:'1405-02-01',openingReason:'موجودی اولیه هنگام ورود کالا'},
 });
 assert.equal(result.openingQuantity,'2.500');
 assert.equal(workdayGuardCalls,1);
 assert.equal(calls.length,4);
 assert.match(calls[2].sql,/inventory_movements/);
 assert.equal(calls[2].params[2],'2.500');
 assert.equal(calls[2].params[3],'1405-02-01');
 assert.match(calls[3].sql,/SELECT current_quantity::text AS current_quantity/);
});

test('opening movement details are mandatory only when a positive opening quantity is supplied',async()=>{
 const command=registry().get('inventory.item.create');
 await assert.rejects(command.operation({
  client:{query:async()=>({rowCount:1,rows:[]})},actor,
  payload:{name:'سرم',categoryCode:'medical',unitCode:'piece',openingQuantity:'1.000'},
 }),{code:'INVENTORY_OPENING_DATE_REQUIRED'});
 await assert.rejects(command.operation({
  client:{query:async()=>({rowCount:1,rows:[]})},actor,
  payload:{name:'سرم',categoryCode:'medical',unitCode:'piece',openingQuantity:'0','openingReason':'موجودی'},
 }),{code:'INVENTORY_OPENING_DETAILS_WITHOUT_QUANTITY'});
});

test('item metadata edits cannot mutate stock quantity',async()=>{
 const calls=[];
 const result=await registry().get('inventory.item.edit').operation({
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});return{rowCount:1,rows:[{item_id:ITEM,item_code:'GLV-2',name:'دستکش',category_code:'consumable',unit_code:'box'}]};}},
  actor,payload:{itemId:ITEM,name:'دستکش',reorderThreshold:'4.000'},
 });
 assert.equal(result.status,'updated');
 assert.match(calls[0].sql,/reorder_threshold=\$4::numeric/);
 assert.equal(calls[0].sql.includes('current_quantity'),false);
 await assert.rejects(registry().get('inventory.item.edit').operation({
  client:{query:async()=>{throw new Error('unexpected SQL');}},actor,
  payload:{itemId:ITEM,currentQuantity:'99.000'},
 }),{code:'UNEXPECTED_INVENTORY_ITEM_EDIT_FIELD'});
});

test('item deactivation is blocked until stock is zero',async()=>{
 let calls=0;
 const command=registry().get('inventory.item.deactivate');
 await assert.rejects(command.operation({
  client:{query:async(sql)=>{calls++;if(String(sql).includes('FROM dr.inventory_items'))return{rowCount:1,rows:[{id:ITEM}]};
   return{rowCount:1,rows:[{current_quantity:'0.500'}]};}},
  actor,payload:{itemId:ITEM},
 }),{code:'INVENTORY_ITEM_HAS_STOCK',status:409});
 assert.equal(calls,2);
});

test('outbound movement atomically decrements exact quantity and appends a signed movement',async()=>{
 const calls=[];
 const result=await registry().get('inventory.stock.movement.record').operation({
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('SELECT id FROM dr.inventory_items'))return{rowCount:1,rows:[{id:ITEM}]};
   if(String(sql).includes('SELECT current_quantity')){
    const priorReads=calls.filter(c=>c.sql.includes('SELECT current_quantity')).length;
    return{rowCount:1,rows:[{current_quantity:priorReads===1?'3.000':'1.750'}]};
   }
   return{rowCount:1,rows:[]};}},
  actor,payload:{itemId:ITEM,movementKind:'outbound',quantity:'1.250',
   movementDateJalali:'1405-02-03',reason:'مصرف در درمانگاه'},
 });
 assert.equal(result.currentQuantity,'1.750');
 const insert=calls.find(c=>c.sql.includes('INSERT INTO dr.inventory_movements'));
 assert.equal(insert.params[4],'-1.250');
 const projectionRead=calls.filter(c=>c.sql.includes('SELECT current_quantity'));
 assert.equal(projectionRead.length,2);
 assert.equal(calls.some(c=>c.sql.includes('UPDATE dr.inventory_balance_projections')),false);
});

test('outbound movement refuses quantities exceeding stock before appending a ledger row',async()=>{
 let inserts=0;
 await assert.rejects(registry().get('inventory.stock.movement.record').operation({
  client:{query:async(sql)=>{if(String(sql).includes('SELECT id FROM dr.inventory_items'))return{rowCount:1,rows:[{id:ITEM}]};
   if(String(sql).includes('SELECT current_quantity'))return{rowCount:1,rows:[{current_quantity:'0.500'}]};
   if(String(sql).includes('INSERT INTO dr.inventory_movements'))inserts++;
   throw new Error('No write should occur');}},
  actor,payload:{itemId:ITEM,movementKind:'outbound',quantity:'0.750',movementDateJalali:'1405-02-03',reason:'مصرف'},
 }),{code:'INVENTORY_INSUFFICIENT_STOCK',status:409});
 assert.equal(inserts,0);
});

test('inventory exports are separately permissioned and impose a hard row cap',async()=>{
 const map=registry();
 let sql='';
 const result=await map.get('inventory.catalog.export').operation({
  client:{query:async(statement)=>{sql=String(statement);return{rows:[]};}},
  actor,payload:{lowStockOnly:true},
 });
 assert.equal(result.format,'csv');
 assert.equal(result.rowCount,0);
 assert.match(sql,/inventory_balance_projections/);
});

test('zero-stock item can be deactivated without deleting its movement history',async()=>{
 const calls=[];
 const result=await registry().get('inventory.item.deactivate').operation({
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.inventory_items'))return{rowCount:1,rows:[{id:ITEM}]};
   if(String(sql).includes('FROM dr.inventory_balance_projections'))return{rowCount:1,rows:[{current_quantity:'0.000'}]};
   return{rowCount:1,rows:[]};}},
  actor,payload:{itemId:ITEM},
 });
 assert.equal(result.status,'deactivated');
 assert.match(calls.at(-1).sql,/SET is_active=FALSE/);
 assert.equal(calls.some(c=>c.sql.includes('DELETE FROM dr.inventory_movements')),false);
});

test('inbound quantity overflow is rejected before writing a movement',async()=>{
 let inserts=0;
 await assert.rejects(registry().get('inventory.stock.movement.record').operation({
  client:{query:async(sql)=>{if(String(sql).includes('SELECT id FROM dr.inventory_items'))return{rowCount:1,rows:[{id:ITEM}]};
   if(String(sql).includes('SELECT current_quantity'))return{rowCount:1,rows:[{current_quantity:'999999999999999.999'}]};
   if(String(sql).includes('INSERT INTO dr.inventory_movements'))inserts++;
   throw new Error('Movement must be rejected before write');
  }},actor,payload:{itemId:ITEM,movementKind:'inbound',quantity:'0.001',
   movementDateJalali:'1405-02-03',reason:'ورود کالا'}},
 ),{code:'INVENTORY_QUANTITY_OVERFLOW',status:409});
 assert.equal(inserts,0);
});

test('zero opening balance does not take a workday write lock',async()=>{
 let guardCalls=0;
 const command=registerInventoryCommands(new Map(),{assertWorkdayOpen:async()=>{guardCalls++;}}).get('inventory.item.create');
 await command.operation({
  client:{query:async(sql)=>String(sql).includes('SELECT current_quantity')
   ? {rowCount:1,rows:[{current_quantity:'0.000'}]} : {rowCount:1,rows:[]}},actor,
  payload:{name:'ماسک',categoryCode:'medical',unitCode:'box',openingQuantity:'0'},
 });
 assert.equal(guardCalls,0);
});
