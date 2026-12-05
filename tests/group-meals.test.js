import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context = vm.createContext({});
for (const name of ['group-meals.js', 'group-ledger.js']) vm.runInContext(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'), context);
const api = context.TravelGroup;
const plain = value => JSON.parse(JSON.stringify(value));

test('solo elimina viajeros sin referencias, incluida identidad, borradores y devoluciones anuladas',()=>{
 const base={selfId:'a',participants:[{id:'a',name:'Yo'},{id:'b',name:'Invitado'}],meals:[],settlements:[]};
 const before=JSON.stringify(base),removed=api.removeParticipant(base,'b');assert.equal(removed.participants.length,1);assert.equal(JSON.stringify(base),before);
 const cases=[{selfId:'b'},{meals:[{status:'draft',attendees:['b']}]},{meals:[{status:'closed',payerId:'b'}]},{meals:[{items:[{shares:{b:0}}]}]},{settlements:[{fromId:'b',voided:true}]},{settlements:[{toId:'b'}]}];
 for(const changes of cases)assert.throws(()=>api.removeParticipant({...base,...changes},'b'),/desactivarlo/);
 assert.throws(()=>api.removeParticipant(base,'b',{meal:{attendees:['b']}}),/desactivarlo/);
 assert.throws(()=>api.removeParticipant(base,'inexistente'),/ya no está/);
});
test('desglosar unidades conserva nombres y céntimos y permite un plato individual y otro compartido',()=>{
  const original={id:'line',name:'Paella',quantity:2,amountCents:2400,shares:{}};
  const items=api.expandUnits([original]);
  assert.equal(items.length,2);assert.deepEqual(plain(items.map(i=>[i.name,i.quantity,i.amountCents])),[['Paella',1,1200],['Paella',1,1200]]);
  items[0].shares={a:1};items[1].shares={b:1,c:1};
  const result=api.allocation({attendees:['a','b','c'],totalCents:2400,items});
  assert.deepEqual(plain(result.totals),{a:1200,b:600,c:600});assert.equal(result.errors.length,0);
  assert.deepEqual(original.shares,{});
  const odd=api.expandUnits([{...original,quantity:3,amountCents:1000}]);
  assert.deepEqual(plain(odd.map(i=>i.amountCents)),[334,333,333]);
  assert.equal(odd.reduce((s,i)=>s+i.amountCents,0),1000);
  assert.equal(api.expandUnits([{...original,quantity:1.5}])[0].quantity,1.5);
  assert.throws(()=>api.expandUnits([{...original,quantity:501}]),/500/);
});
test('cualquier concepto conserva varias unidades en un único reparto, incluso copa 33',()=>{
  const lines=api.parseItems('3 Agua mineral 9,00\n2 Pan 4,00\n4 Cervezas 12,00\n2 Café con leche 5,00\n2 Paella 24,00\n3 Copa 33 9,00').items;
  const proposed=api.expandUnits(lines,api.keepUnitsTogether);
  assert.deepEqual(plain(proposed.map(item=>[item.name,item.quantity,item.amountCents])),[
    ['Agua mineral',3,900],['Pan',2,400],['Cervezas',4,1200],['Café con leche',2,500],['Paella',2,2400],['Copa 33',3,900]
  ]);
  assert.equal(proposed[0].common,true);
  assert.equal(proposed[1].common,true);
  assert.equal(proposed[2].common,false);
  assert.equal(api.keepUnitsTogether('Tinto de verano'),true);
  assert.equal(api.keepUnitsTogether('Paella'),true);
});
function fixture() {
  return api.normalize({ enabled: true, selfId: 'a', integrate: true,
    participants: [{id:'a',name:'Lucio'}, {id:'b',name:'Ana'}, {id:'c',name:'Luis'}],
    meals: [{id:'m1', name:'Cena',date:'2026-11-28',currency:'EUR',attendees:['a','b','c'],status:'closed',payerId:'a',accountId:1,totalCents:6000,
      items: [{id:'i1',name:'Platos',amountCents:5400,shares:{a:1,b:1,c:1}}, {id:'i2',name:'Pan y agua',amountCents:600,common:true}]}] });
}
const snapshot = () => ({ cuentas:[{id:1,nombre:'Revolut',moneda:'EUR',viajeId:5,saldoActual:500}], gastos:[], transferencias:[], categorias:[{id:1,nombre:'Comidas',parentId:null}] });

test('justificante personal desglosa solo su consumo, conserva céntimos y descuenta devoluciones activas',()=>{
  const group=fixture(),meal=group.meals[0];
  group.settlements=[{id:'s',mealId:'m1',fromId:'b',toId:'a',amountCents:1000,date:'2026-11-28'}, {id:'v',mealId:'m1',fromId:'b',toId:'a',amountCents:500,voided:true,voidReason:'Error'}];
  const before=JSON.stringify(group),receipt=api.personalReceipt(group,meal,'b');
  assert.deepEqual(plain(receipt.rows),[{name:'Platos',label:'Platos (compartido 3)',amountCents:1800},{name:'Pan y agua',label:'Pan y agua (común)',amountCents:200}]);
  assert.equal(receipt.totalCents,2000);assert.equal(receipt.paidCents,1000);assert.equal(receipt.remainingCents,1000);
  assert.equal(receipt.participantName,'Ana');assert.equal(JSON.stringify(group),before);
  assert.doesNotMatch(JSON.stringify(receipt),/accountId|ticketData|participants|settlements/);
  const payer=api.personalReceipt(group,meal,'a');assert.equal(payer.isPayer,true);assert.equal(payer.remainingCents,0);assert.equal(payer.paidCents,2000);
  assert.throws(()=>api.personalReceipt(group,meal,'missing'),/asistente/);
  assert.throws(()=>api.personalReceipt(group,{...meal,status:'draft'},'b'),/Cierra/);
});

test('los justificantes usan el mismo reparto con pesos y céntimos sobrantes, sin agrupar platos repetidos',()=>{
 const group=fixture(),meal=group.meals[0];
 meal.totalCents=1001;meal.items=[{id:'x',name:'Tapa',amountCents:501,shares:{b:1,c:2}},{id:'y',name:'Tapa',amountCents:500,common:true}];
 const receipts=meal.attendees.map(id=>api.personalReceipt(group,meal,id));
 for(const receipt of receipts)assert.equal(receipt.rows.reduce((s,row)=>s+row.amountCents,0),receipt.totalCents);
 assert.equal(receipts.reduce((s,r)=>s+r.totalCents,0),1001);
 assert.deepEqual(plain(receipts[1].rows.map(row=>row.amountCents)),[167,167]);
 assert.equal(receipts[0].rows.length,1);assert.equal(receipts[1].rows.length,2);
});
test('los céntimos de un importe indivisible entre doce cuadran exactamente', () => {
  const result = api.split(1000, Object.fromEntries(Array.from({length:12},(_,i)=>[`p${i}`,1])));
  assert.equal(Object.values(result).reduce((sum,value)=>sum+value,0),1000);
  assert.equal(Math.max(...Object.values(result))-Math.min(...Object.values(result)),1);
});
test('reparte por unidades y solo entre los consumidores indicados', () => {
  assert.deepEqual(plain(api.split(900,{a:2,b:1})),{a:600,b:300});
});
test('los compartidos incluyen solo asistentes y no los doce viajeros por defecto', () => {
  const group=fixture(); group.meals[0].attendees=['a','b']; group.meals[0].items=[{name:'Agua',amountCents:501,common:true}];group.meals[0].totalCents=501;
  const result=api.allocation(group.meals[0]);
  assert.deepEqual(plain(result.totals),{a:251,b:250}); assert.equal(result.errors.length,0);
});
test('no permite cerrar con conceptos sin asignar ni un total distinto del ticket', () => {
  const group=fixture(); group.meals[0].items[0].shares={};
  assert.throws(()=>api.validate(group),/asignar/);
  group.meals[0].items[0].shares={a:1};group.meals[0].totalCents++;
  assert.throws(()=>api.validate(group),/difieren/);
});
test('rechaza asignaciones a ausentes y cobros superiores a la deuda', () => {
  const group=fixture();group.meals[0].items[0].shares={ausente:1};
  assert.throws(()=>api.validate(group),/ausente/);
  const next=fixture();next.settlements=[{id:'r1',mealId:'m1',fromId:'b',toId:'a',amountCents:2001}];
  assert.throws(()=>api.validate(next),/supera/);
});
test('el pagador cubre su consumo y los cobros parciales reducen el pendiente', () => {
  const group=fixture();group.settlements=[{id:'r1',mealId:'m1',fromId:'b',toId:'a',amountCents:500,accountId:1,date:'2026-11-28'}];
  api.validate(group);
  assert.equal(api.mealPayments(group,group.meals[0]).find(p=>p.id==='a').remaining,0);
  assert.equal(api.mealPayments(group,group.meals[0]).find(p=>p.id==='b').remaining,1500);
  const rows=api.balances(group);assert.equal(rows.reduce((sum,row)=>sum+row.balance,0),0);
  assert.equal(rows.find(row=>row.id==='a').balance,3500);
});
test('lee conceptos con unidades sin sumar de nuevo total, IGIC ni pago', () => {
  const result=api.parseItems('2 Ensalada 9,00 18,00\n1 Entrecot 26,00\nAgua 4,00\nPan 3,00\nIGIC 7% 3,34\nTOTAL 51,00\nTarjeta 51,00');
  assert.equal(result.items.length,4);assert.equal(result.items[0].quantity,2);assert.equal(result.items[0].amountCents,1800);
  assert.equal(result.items[0].name,'Ensalada');assert.equal(result.items[2].common,true);
  assert.equal(result.items.reduce((sum,row)=>sum+row.amountCents,0),5100);
});

test('anular una devolución restaura el pendiente de la comida y del resumen', () => {
  const group = fixture();
  group.settlements = [
    {id:'r1',mealId:'m1',fromId:'b',toId:'a',amountCents:500,date:'2026-11-28',voided:true,voidReason:'Registro duplicado'},
    {id:'r2',mealId:'m1',fromId:'b',toId:'a',amountCents:300,date:'2026-11-28'}
  ];
  api.validate(group);
  const row = api.mealPayments(group, group.meals[0]).find(person => person.id === 'b');
  assert.equal(row.paid, 300);
  assert.equal(row.remaining, 1700);
  assert.equal(api.balances(group).find(person => person.id === 'b').balance, -1700);
  assert.match(api.summary(group, group.meals[0]), /pendiente 17,00/);
});
test('los importes españoles se convierten a céntimos y se rechazan fracciones de céntimo',()=>{
  assert.equal(api.cents('1.234,56 €'),123456);assert.equal(api.cents('12.34'),1234);
  assert.throws(()=>api.cents('1.2345'));assert.throws(()=>api.cents(''));
});
test('adelantar 60 euros registra 20 de consumo propio y 40 a recuperar',()=>{
  const operations=context.TravelGroupLedger.plan(fixture(),{id:5,nombre:'Tenerife'},snapshot());
  const expense=operations.find(o=>o.store==='gastos').data;
  const advance=operations.find(o=>o.store==='transferencias').data;
  assert.equal(expense.importe,20);assert.equal(advance.importeFrom,60);
  assert.equal(operations.find(o=>o.store==='cuentas'&&o.data.id===1).data.saldoActual,440);
  assert.equal(operations.find(o=>o.store==='cuentas'&&o.data.groupClearing).data.saldoActual,40);
});
test('si otro paga, mi consumo queda pendiente sin descontar todavía mi banco',()=>{
  const group=fixture();group.meals[0].payerId='b';group.meals[0].accountId=null;
  const operations=context.TravelGroupLedger.plan(group,{id:5},snapshot());
  assert.equal(operations.filter(o=>o.store==='transferencias').length,0);
  assert.equal(operations.find(o=>o.store==='cuentas'&&o.data.groupClearing).data.saldoActual,-20);
});
test('los reembolsos recibidos vuelven al banco sin generar otro gasto',()=>{
  const group=fixture();group.settlements=[{id:'r1',mealId:'m1',fromId:'b',toId:'a',amountCents:2000,accountId:1,date:'2026-11-28'}];
  const operations=context.TravelGroupLedger.plan(group,{id:5},snapshot());
  assert.equal(operations.filter(o=>o.store==='gastos').length,1);
  assert.equal(operations.find(o=>o.store==='cuentas'&&o.data.id===1).data.saldoActual,460);
  assert.equal(operations.find(o=>o.store==='cuentas'&&o.data.groupClearing).data.saldoActual,20);
});
test('guardar por segunda vez conserva IDs y no descuenta otra vez los adelantos',()=>{
  const group=fixture(), data=snapshot();
  const operations=context.TravelGroupLedger.plan(group,{id:5},data);
  for(const operation of operations){if(operation.store==='viajes')continue; const rows=data[operation.store];const index=rows.findIndex(row=>row.id===operation.data.id);if(index<0)rows.push(plain(operation.data));else rows[index]=plain(operation.data);}
  group.revision++;
  const next=context.TravelGroupLedger.plan(group,{id:5},data);
  assert.equal(next.find(o=>o.store==='cuentas'&&o.data.id===1).data.saldoActual,440);
  assert.equal(next.find(o=>o.store==='gastos').data.id,operations.find(o=>o.store==='gastos').data.id);
});
test('importar otro viaje remapea las cuentas de adelantos y cobros',()=>{
  const group=fixture();group.settlements=[{id:'r1',accountId:1}];
  const result=api.remapAccounts(group,{1:37});
  assert.equal(result.meals[0].accountId,37);assert.equal(result.settlements[0].accountId,37);assert.equal(group.meals[0].accountId,1);
});

test('agrupar conserva cantidades, importes y céntimos por persona incluso con repartos distintos y redondeos',()=>{
 for(const items of [
  [{id:'a',name:'Paella',quantity:1,amountCents:1200,shares:{a:1}},{id:'b',name:'Paella',quantity:1,amountCents:1200,shares:{b:1,c:1}}],
  [{id:'a',name:'Agua',quantity:1,amountCents:1,common:true},{id:'b',name:'Agua',quantity:1,amountCents:1,common:true}]
 ]){
  const before=JSON.stringify(items),attendees=['a','b','c'],totalCents=items.reduce((sum,item)=>sum+item.amountCents,0),original=api.allocation({attendees,items,totalCents});
  const result=api.regroupUnits(items,attendees);assert.equal(result.needsReset,false);assert.equal(result.item.quantity,2);assert.equal(result.item.amountCents,totalCents);
  assert.deepEqual(plain(api.allocation({attendees,items:[result.item],totalCents}).totals),plain(original.totals));assert.equal(JSON.stringify(items),before);
 }
});
test('agrupar unidades sin asignar permite volver al general y advierte antes de perder un reparto parcial',()=>{
 const items=[{id:'a',name:'Copa 33',quantity:1,amountCents:300,shares:{}},{id:'b',name:'Copa 33',quantity:1,amountCents:300,shares:{}}];
 assert.equal(api.regroupUnits(items,['a']).needsReset,false);items[0].shares={a:1};const result=api.regroupUnits(items,['a']);assert.equal(result.needsReset,true);assert.deepEqual(plain(result.item.shares),{});
 assert.throws(()=>api.regroupUnits([{...items[0],amountCents:null},items[1]],['a']),/Revisa/);
 assert.throws(()=>api.regroupUnits([items[0],{...items[1],name:'Paella'}],['a']),/mismo concepto/);
});

test('las porciones deben sumar las unidades de cada línea sin compensar faltantes con sobrantes',()=>{
 const item=(quantity,shares)=>({quantity,shares});
 assert.equal(api.checkAssignedUnits([item(1,{a:0.5,b:0.5})],['a','b']).valid,true);
 assert.equal(api.checkAssignedUnits([item(1,{a:0.1,b:0.2,c:0.7})],['a','b','c']).valid,true);
 const missing=api.checkAssignedUnits([item(2,{a:0.5})],['a']);assert.equal(missing.valid,false);assert.equal(missing.issues[0].difference,1.5);
 const compensated=api.checkAssignedUnits([item(1,{a:1.5}),item(1,{b:0.5})],['a','b']);assert.equal(compensated.expected,compensated.assigned);assert.equal(compensated.valid,false);assert.equal(compensated.issues.length,2);
 for(const shares of [{a:-1},{a:NaN},{absent:1}])assert.equal(api.checkAssignedUnits([item(1,shares)],['a']).valid,false);
 assert.equal(api.checkAssignedUnits([{quantity:2,common:true}],['a','b']).valid,true);
});

test('tercios y quintos se escriben como fracción o decimal y completan una unidad sin falsos faltantes',()=>{
 assert.equal(api.parsePortion('0,5'),0.5);assert.equal(api.parsePortion('1/3'),0.333333);assert.equal(api.parsePortion('1/5'),0.2);assert.equal(Number.isNaN(api.parsePortion('1/0')),true);assert.equal(Number.isNaN(api.parsePortion('abc')),true);
 for(const people of [3,5]){
  const attendees=Array.from({length:people},(_,i)=>String(i)),shares=Object.fromEntries(attendees.map(id=>[id,api.parsePortion('1/'+people)]));
  assert.equal(api.checkAssignedUnits([{quantity:1,shares}],attendees).valid,true);
  const result=api.allocation({attendees,items:[{name:'Tapa',quantity:1,amountCents:1000,shares}],totalCents:1000});assert.equal(result.errors.length,0);assert.equal(Object.values(result.totals).reduce((a,b)=>a+b,0),1000);
 }
});

test('solo propone compartir por igual unidades individuales con varios checks de una unidad',()=>{
 const items=[{id:'unit',quantity:1,shares:{a:1,b:1,c:1}},{id:'mixed',quantity:2,shares:{a:1,b:1,c:1}},{id:'manual',quantity:1,shares:{a:0.5,b:0.5}},{id:'absent',quantity:1,shares:{a:1,missing:1}}];
 const candidates=api.sharedUnitCandidates(items,['a','b','c']);assert.equal(candidates.length,1);assert.equal(candidates[0].id,'unit');assert.equal(candidates[0].people.length,3);
 assert.equal(api.sharedUnitCandidates([{id:'common',quantity:1,common:true}],['a','b','c']).length,1);
});

test('dos batidos individuales y un batido repartido entre dos',()=>{
  const group=fixture(),meal=group.meals[0];
  const item={id:'batido',name:'Batido Mix Natural',quantity:2,amountCents:1500,shares:{a:1,b:1}};
  meal.items=[item];meal.totalCents=1500;
  for(const id of ['a','b']){
    const row=api.personalReceipt(group,meal,id).rows[0];
    assert.equal(row.label,item.name);assert.equal(row.amountCents,750);
  }
  item.quantity=1;item.shares={a:0.5,b:0.5};
  assert.equal(api.personalReceipt(group,meal,'b').rows[0].label,'Batido Mix Natural (compartido 2)');
});
