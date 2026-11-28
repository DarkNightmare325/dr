import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerClinicExpenseCommand,
  registerClinicExpenseReversalCommand,
} from '../src/commands/clinic-expenses.mjs';
import { registerClinicExpenseQuery } from '../src/queries/clinic-expenses.mjs';

const actor={userId:'323e4567-e89b-12d3-a456-426614174000',displayName:'مدیر',isManager:true};
const expenseId='423e4567-e89b-12d3-a456-426614174000';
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

test('expense query rejects invalid filters and exposes gross, reversed and exact net Rial totals',async()=>{
 const h=registerClinicExpenseQuery(new Map()).get('expense.register.view');
 await assert.rejects(()=>h.query({
   client:{query:async()=>({rows:[]})},criteria:{fromJalali:'1405-13-01'},page:{limit:10,cursor:null},
 }),e=>e.code==='INVALID_EXPENSE_DATE_FILTER');
 await assert.rejects(()=>h.query({
   client:{query:async()=>({rows:[]})},criteria:{fromJalali:'1405-08-32'},page:{limit:10,cursor:null},
 }),e=>e.code==='INVALID_EXPENSE_DATE_FILTER');
 await assert.rejects(()=>h.query({
   client:{query:async()=>({rows:[]})},criteria:{fromJalali:'1405-09-01',toJalali:'1405-08-30'},page:{limit:10,cursor:null},
 }),e=>e.code==='INVALID_EXPENSE_DATE_RANGE');
 let calls=0;
 const result=await h.query({client:{query:async()=>{calls++;return calls===1?{rows:[{
   id:expenseId,expense_date_jalali:'1405-08-06',expense_date_gregorian:'2026-10-28',
   category_label:'اجاره',payee_label:null,description:'اجاره',amount_rial:'5000',
   reversed_amount_rial:'1000',net_amount_rial:'4000',
   reversals:[{reversalId:'523e4567-e89b-12d3-a456-426614174001',amountRial:'1000',reason:'استرداد بخشی از هزینه'}],
   method_code:'cash',payment_reference:null,creator_label_snapshot:'مدیر',created_at_utc:'2026-10-28T00:00:00Z',
 }]}:{rows:[{gross_total_rial:'5000',reversed_total_rial:'1000',net_total_rial:'4000',entry_count:1}]};}},
 criteria:{fromJalali:'1405-08-01',toJalali:'1405-08-30'},page:{limit:10,cursor:null}});
 assert.equal(result.items[0].entries[0].amountRial,'5000');
 assert.equal(result.items[0].entries[0].reversedAmountRial,'1000');
 assert.equal(result.items[0].entries[0].netAmountRial,'4000');
 assert.equal(result.items[0].entries[0].reversals[0].reason,'استرداد بخشی از هزینه');
 assert.equal(result.items[0].grossFilteredRial,'5000');
 assert.equal(result.items[0].reversedFilteredRial,'1000');
 assert.equal(result.items[0].totalFilteredRial,'4000');
});

test('expense reversal is fixed Manager-only and enforces the workday',async()=>{
 const h=registerClinicExpenseReversalCommand(new Map(),{assertWorkdayOpen:async()=>{} }).get('expense.reverse');
 assert.equal(h.permissionId,'expense.reverse');
 assert.equal(await h.assertScope({actor}),true);
 assert.equal(await h.assertScope({actor:{isManager:false}}),false);
 await assert.rejects(h.operation({
   client:{query:async()=>{throw new Error('No SQL expected');}},actor:{...actor,isManager:false},
   payload:{expenseId,reversalDateJalali:'1405-08-06',amountRial:'100',reason:'استرداد هزینه'}
 }),{code:'MANAGER_REQUIRED',status:403});
});

test('expense reversal checks reason, remaining balance and stores the separate dated reversal',async()=>{
 const guardedDates=[]; const calls=[];
 const h=registerClinicExpenseReversalCommand(new Map(),{
   assertWorkdayOpen:async(_client,{dateJalali})=>guardedDates.push(dateJalali),
 }).get('expense.reverse');
 const client={query:async(sql,params)=>{
   const statement=String(sql); calls.push({statement,params});
   if(statement.includes('FROM dr.expenses WHERE id')) return {rowCount:1,rows:[{
     id:expenseId,expense_date_jalali:'1405-08-01',expense_date_gregorian:'2026-10-23',amount_rial:'10000',
   }]};
   if(statement.includes('FROM dr.expense_reversals WHERE expense_id')) return {rowCount:1,rows:[{reversed_amount_rial:'2500'}]};
   return {rowCount:1,rows:[]};
 }};
 await assert.rejects(h.operation({client,actor,payload:{
   expenseId,reversalDateJalali:'1405-08-06',amountRial:'100',reason:'  x  ',
 }}),{code:'INVALID_EXPENSE_REVERSAL_REASON',status:400});
 const result=await h.operation({client,actor,payload:{
   expenseId,reversalDateJalali:'1405/08/06',amountRial:'7500',reason:'استرداد بخشی از هزینه',
 }});
 assert.equal(result.expenseId,expenseId);
 assert.equal(result.amountRial,'7500');
 assert.equal(result.remainingReversibleRial,'0');
 assert.deepEqual(guardedDates,['1405-08-06']);
 const lock=calls.find(c=>c.statement.includes('pg_advisory_xact_lock'));
 assert.equal(lock.params[0],'expense-reversal:'+expenseId);
 const insert=calls.find(c=>c.statement.includes('INSERT INTO dr.expense_reversals'));
 assert.equal(insert.params[2],'1405-08-06');
 assert.equal(insert.params[3],'2026-10-28');
 assert.equal(insert.params[4],'7500');
});

test('expense reversal rejects missing expenses, earlier dates and over-reversal before insert',async()=>{
 const h=registerClinicExpenseReversalCommand(new Map(),{assertWorkdayOpen:async()=>{} }).get('expense.reverse');
 let expenseRow={id:expenseId,expense_date_jalali:'1405-08-01',expense_date_gregorian:'2026-10-23',amount_rial:'1000'};
 let reversed='500';
 const client={query:async(sql)=>{
   if(String(sql).includes('FROM dr.expenses WHERE id')) return {rowCount:expenseRow?1:0,rows:expenseRow?[expenseRow]:[]};
   if(String(sql).includes('FROM dr.expense_reversals WHERE expense_id')) return {rowCount:1,rows:[{reversed_amount_rial:reversed}]};
   return {rowCount:1,rows:[]};
 }};
 const invoke=(payload)=>h.operation({client,actor,payload});
 await assert.rejects(()=>invoke({expenseId,reversalDateJalali:'1405-07-30',amountRial:'100',reason:'تاریخ اشتباه'}),{code:'EXPENSE_REVERSAL_PRECEDES_ORIGINAL',status:400});
 await assert.rejects(()=>invoke({expenseId,reversalDateJalali:'1405-08-06',amountRial:'501',reason:'بیش از مانده'}),{code:'EXPENSE_REVERSAL_EXCEEDS_BALANCE',status:409});
 expenseRow=null;
 await assert.rejects(()=>invoke({expenseId,reversalDateJalali:'1405-08-06',amountRial:'100',reason:'هزینه پیدا نشد'}),{code:'EXPENSE_NOT_FOUND',status:404});
});
