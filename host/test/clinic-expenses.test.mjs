import test from 'node:test';
import assert from 'node:assert/strict';
import { registerClinicExpenseCommand } from '../src/commands/clinic-expenses.mjs';
import { registerClinicExpenseQuery } from '../src/queries/clinic-expenses.mjs';

const actor={userId:'323e4567-e89b-12d3-a456-426614174000',displayName:'مدیر'};
const expenseRegistry = () => registerClinicExpenseCommand(new Map(), { assertWorkdayOpen: async () => {} });
test('expense command is individually permissioned and supports staff with grant',async()=>{
 const h=expenseRegistry().get('expense.create');
 assert.equal(await h.assertScope({actor:{isManager:false}}),true);
 const calls=[];
 const result=await h.operation({client:{query:async(sql,params)=>{calls.push({sql,params});return sql.includes('SELECT id FROM dr.expenses')?{rowCount:0,rows:[]}:{rowCount:1,rows:[]};}},actor,payload:{expenseDateJalali:'1405/08/06',category:'اجاره',payee:'مالک',description:'اجاره ماهانه',amountRial:'12500000',method:'transfer',reference:'RENT-1405-08'}});
 assert.equal(result.amountRial,'12500000');
 assert.equal(calls.at(-1).params[2],'2026-10-28');
});
test('expense command rejects invalid money, method and unexpected fields',async()=>{
 const h=expenseRegistry().get('expense.create');
 const invoke=payload=>h.operation({client:{query:async()=>({rowCount:0,rows:[]})},actor,payload});
 await assert.rejects(()=>invoke({expenseDateJalali:'1405/08/06',category:'اجاره',description:'اجاره',amountRial:'1.5',method:'cash'}),e=>e.code==='INVALID_EXPENSE_AMOUNT');
 await assert.rejects(()=>invoke({expenseDateJalali:'1405/08/06',category:'اجاره',description:'اجاره',amountRial:'1',method:'crypto'}),e=>e.code==='INVALID_EXPENSE_PAYMENT_METHOD');
 await assert.rejects(()=>invoke({expenseDateJalali:'1405/08/06',category:'اجاره',description:'اجاره',amountRial:'1',method:'cash',isApproved:true}),e=>e.code==='INVALID_EXPENSE_PAYLOAD');
});
test('expense query validates filters and returns exact Rial strings',async()=>{
 const h=registerClinicExpenseQuery(new Map()).get('expense.register.view');
 await assert.rejects(()=>h.query({client:{query:async()=>({rows:[]})},criteria:{fromJalali:'1405-13-01'},page:{limit:10,cursor:null}}),e=>e.code==='INVALID_EXPENSE_DATE_FILTER');
 await assert.rejects(()=>h.query({client:{query:async()=>({rows:[]})},criteria:{fromJalali:'1405-08-32'},page:{limit:10,cursor:null}}),e=>e.code==='INVALID_EXPENSE_DATE_FILTER');
 let calls=0;
 const result=await h.query({client:{query:async(sql)=>{calls++;return calls===1?{rows:[{id:'423e4567-e89b-12d3-a456-426614174000',expense_date_jalali:'1405-08-06',expense_date_gregorian:'2026-10-28',category_label:'اجاره',payee_label:null,description:'اجاره',amount_rial:'5000',method_code:'cash',payment_reference:null,creator_label_snapshot:'مدیر',created_at_utc:'2026-10-28T00:00:00Z'}]}:{rows:[{total_rial:'5000',entry_count:1}]};}},criteria:{fromJalali:'1405-08-01',toJalali:'1405-08-30'},page:{limit:10,cursor:null}});
 assert.equal(result.items[0].entries[0].amountRial,'5000');
 assert.equal(result.items[0].totalFilteredRial,'5000');
});
