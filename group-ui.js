(function(root) {
  'use strict';
  const api = () => root.TravelGroup;
  let host, editor = null, saving = false, mealSaving = false, reading = false, cacheTail = Promise.resolve(), cacheTimer, paymentGroup, paymentId=null, aiEnabled=false;
  const $ = selector => document.querySelector(selector);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const uid = () => crypto.randomUUID();
  const access=root.ReceiptAccess;
  let receiptGroup,receiptMeal,receiptFiles=[],receiptSequence=0;
  const openMeals=new Set(),openConcepts=new Set();
  let pendingConceptClose=null;
  let editorDraftBefore=null,discarding=false,travelersSaving=false,travelerEditingId=null,pendingTravelerSelection=null;
  function resetTravelerEditor(){
    travelerEditingId=null;$('#group-people').value='';$('#traveler-surnames').value='';
    $('#traveler-editor-title').textContent='Añadir viajero';$('#group-add-people').textContent='Añadir viajero al catálogo';$('#traveler-cancel-edit').hidden=true;
  }
  function receiptMeals(){
    const scope=$('#receipt-scope').value;
    if(scope==='meal')return [receiptMeal];
    return receiptGroup.meals.filter(m=>m.status==='closed'&&(scope==='trip'||m.date===$('#receipt-day').value)).sort((a,b)=>a.date.localeCompare(b.date));
  }
  function receiptOptions(){
    const meals=receiptMeals(),select=$('#group-receipt-person');
    select.innerHTML=options(receiptGroup.participants.filter(p=>meals.some(m=>m.attendees.includes(p.id))),select.value,'Elige una persona');
  }
  function updateReceiptExpenses(){
    const id=$('#group-receipt-person').value;
    $('#receipt-edit-choice').innerHTML=receiptMeals().filter(m=>m.attendees.includes(id)).map(m=>`<option value="${esc(m.id)}">${esc(m.date.split('-').reverse().join('/')+' · '+m.name)}</option>`).join('');
  }
  function consumptionSummary(entries){
    const categories=[
      ['Total transporte',/\b(transportes?|taxis?|autobuses|autobus|buses|bus|guaguas?|metros?|trenes?|tren|tranvias?|ferris?|ferry|barcos?|vuelos?|avion|aviones|uber|cabify|traslados?|alquiler de coche|combustible|gasolina|peajes?|aparcamiento)\b/],
      ['Total cultural',/\b(cultural|culturales|cultura|museos?|teatros?|monumentos?|exposiciones?|conciertos?|cine)\b/],
      ['Total alimentación',/\b(alimentacion|desayunos?|comidas?|meriendas?|cenas?|bares|bar|restaurantes?|cafeterias?|almuerzos?)\b/]
    ];
    const totals=new Map();
    for(const {meal,part} of entries){
      if(!part.totalCents)continue;
      const kind=meal.kind||'Comida';
      const category=(host.getState().categorias||[]).find(c=>c.id===meal.expenseCatId);
      const text=category?.nombre||(['Varias','Otra actividad'].includes(kind)?meal.name:kind)||'';
      const normalized=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      const label=categories.find(([,pattern])=>pattern.test(normalized))?.[0]||'Otros gastos';
      totals.set(label,(totals.get(label)||0)+part.totalCents);
    }
    if(totals.size<2)return [];
    return [...categories.map(([label])=>label),'Otros gastos']
      .filter(label=>totals.has(label))
      .map(label=>({label,amount:totals.get(label)||0}));
  }
  async function renderReceipt(){
    const sequence=++receiptSequence;receiptFiles=[];
    $('#group-receipt-share').disabled=true;$('#group-receipt-download').disabled=true;
    $('#group-receipt-content').innerHTML='';$('#group-receipt-message').textContent='';$('#group-receipt-message').classList.remove('error');
    const id=$('#group-receipt-person').value;if(!id)return;
    const scope=$('#receipt-scope').value, detailed=$('#receipt-detail').checked;
    const entries=receiptMeals().filter(m=>m.attendees.includes(id)).map(meal=>({meal,part:api().personalReceipt(receiptGroup,meal,id)}));
    const receipt={...entries[0].part,summary:consumptionSummary(entries)};
    if(scope==='meal'){
      const subcategory=(host.getState().categorias||[]).find(c=>c.parentId && c.id===receiptMeal.expenseSubcatId);
      const activity=subcategory?.nombre || receiptMeal.kind?.trim() || 'Comida';
      const title=receiptMeal.name.trim();
      receipt.mealName=sameName(activity,title)?title:activity+' - '+title;
    }
    if(scope!=='meal'||!detailed){
      receipt.mealName=scope==='trip'?'Viaje · '+trip().nombre:scope==='day'?'Gastos del día':receipt.mealName;
      receipt.date=scope==='trip'?'':scope==='day'?$('#receipt-day').value:receiptMeal.date;
      receipt.payerName=[...new Set(entries.map(e=>e.part.payerName))].join(', ');
      receipt.coveredLabel=entries.every(e=>!e.part.isPayer)?'Devuelto':entries.every(e=>e.part.isPayer)?'Cubierto por ti':'Devuelto y parte propia adelantada';
      for(const field of ['totalCents','paidCents','remainingCents'])receipt[field]=sum(entries.map(e=>e.part),field);
      receipt.rows=entries.flatMap(({meal,part})=>{
        const kind=meal.kind||'Comida';
        const label=meal.name && meal.name!==kind ? kind+(kind==='Comida'?' en ':' · ')+meal.name : kind;
        const owed=meal.payerId===receiptGroup.selfId?part.remainingCents:0;
        return detailed?part.rows.map((row,i)=>({...row,date:meal.date,paid:i===0?part.paidCents:null,owed:i===0?owed:null,label:label+' · '+row.label})):[{label,date:meal.date,paid:part.paidCents,owed,amountCents:part.totalCents}];
      });
    }
    if(scope==='meal'&&detailed)receipt.rows=receipt.rows.map((row,i)=>({...row,date:receiptMeal.date,paid:i===0?receipt.paidCents:null,owed:i===0?(receiptMeal.payerId===receiptGroup.selfId?receipt.remainingCents:0):null}));
    if(scope!=='meal'){
      const totals=new Map();
      for(const {meal,part} of entries){
        const day=totals.get(meal.date)||{label:'Total día',dayTotal:true,date:meal.date,amountCents:0,paid:0,owed:0};
        day.amountCents+=part.totalCents;
        day.paid+=part.paidCents;
        if(meal.payerId===receiptGroup.selfId)day.owed+=part.remainingCents;
        totals.set(meal.date,day);
      }
      receipt.rows=receipt.rows.flatMap((row,i,rows)=>row.date!==rows[i+1]?.date?[row,totals.get(row.date)]:[row]);
    }
    receipt.owedCents=entries.reduce((n,e)=>n+(e.meal.payerId===receiptGroup.selfId?e.part.remainingCents:0),0);
    const weekdays=new Intl.DateTimeFormat('es-ES',{weekday:'long',timeZone:'UTC'});
    for(const [i,row] of receipt.rows.entries()){
      const date=new Date(row.date+'T00:00:00Z');
      if(Number.isFinite(date.getTime())){
        const day=weekdays.format(date);
        row.dayLabel=row.date.split('-').reverse().join('/')+' · '+day[0].toUpperCase()+day.slice(1);
      }
      row.newDay=i===0||row.date!==receipt.rows[i-1].date;
    }
    $('#receipt-collect').disabled=$('#receipt-settle').disabled=!receipt.owedCents;
    const history=entries.flatMap(({meal})=>receiptGroup.settlements.filter(p=>!p.voided&&p.mealId===meal.id&&p.fromId===id).map(p=>p.date+' · '+meal.name+' · '+(p.kind==='assumed'?'Diferencia asumida':'Devuelto')+' '+api().money(p.amountCents)));
    $('#group-receipt-content').innerHTML=`<h3>${esc(receipt.participantName)} · ${esc(receipt.mealName)}</h3><table class="group-receipt-table"><colgroup><col><col span="3" class="receipt-money-col"></colgroup><thead><tr><th>Concepto</th><th>Importe</th><th>Pagado</th><th>Me debe</th></tr></thead><tbody>${receipt.rows.map(row=>`${row.newDay&&row.dayLabel?`<tr class="report-new-day"><th colspan="4">${esc(row.dayLabel)}</th></tr>`:''}<tr class="${row.dayTotal?'report-day-total':''}"><td>${esc(row.label)}</td><td>${api().money(row.amountCents)}</td><td>${row.paid==null?'':api().money(row.paid)}</td><td>${row.owed==null?'':api().money(row.owed)}</td></tr>`).join('')}</tbody><tfoot><tr><th scope="row">Total consumido</th><td>${api().money(receipt.totalCents)}</td><td>${api().money(receipt.paidCents)}</td><td>${api().money(receipt.owedCents)}</td></tr><tr><th scope="row" colspan="2">${receipt.coveredLabel||(receipt.isPayer?'Cubierto por ti':'Ya devuelto')}</th><td>${api().money(receipt.paidCents)}</td></tr><tr><th scope="row" colspan="3">Pendiente</th><td>${api().money(receipt.remainingCents)}</td></tr>${receipt.summary.length?'<tr class="receipt-summary-heading"><th colspan="4">Resumen</th></tr>':''}${receipt.summary.map(row=>`<tr><th scope="row">${esc(row.label)}</th><td>${api().money(row.amount)}</td><td colspan="2"></td></tr>`).join('')}</tfoot></table><p class="small">Los importes compartidos muestran solo su parte. En detalle, «Me debe» figura una vez por gasto.</p>${history.length?`<details><summary>Movimientos de esta persona</summary><ul>${history.map(line=>'<li>'+esc(line)+'</li>').join('')}</ul></details>`:''}`;
    $('#group-receipt-message').textContent='Preparando imagen…';
    try{
      const files=await (host.prepareReceipt||root.TravelGroupReceipt.createFiles)(receipt);
      if(sequence!==receiptSequence||!$('#group-receipt-dialog').open)return;
      receiptFiles=files;$('#group-receipt-share').disabled=false;$('#group-receipt-download').disabled=false;
      $('#group-receipt-message').textContent=files.length>1?`Justificante preparado en ${files.length} imágenes. Al compartir, elige WhatsApp y el destinatario.`:'Imagen preparada. Al compartir, elige WhatsApp y el destinatario.';
    }catch(error){if(sequence===receiptSequence)message(error.message,true,'#group-receipt-message');}
  }
  function openReceipt(group,meal,personId=''){
    receiptGroup=JSON.parse(JSON.stringify(group));receiptMeal=receiptGroup.meals.find(value=>value.id===meal.id);
    const summary=Boolean(personId);
    $('#group-receipt-title').textContent=summary?'Informe de '+name(group,personId):'Justificante individual';
    $('#receipt-period').hidden=!summary;
    $('#receipt-scope option[value="meal"]').hidden=summary;
    $('#receipt-scope').value=summary?'trip':'meal';
    $('#receipt-detail').checked=!summary;
    $('#group-receipt-person').disabled=summary;
    $('#group-receipt-person').value='';receiptOptions();
    $('#group-receipt-person').value=personId;
    $('#receipt-day-label').hidden=true;
    $('#receipt-edit-box').hidden=!summary;
    if(summary){
      const meals=receiptMeals().filter(m=>m.attendees.includes(personId));
      const days=[...new Set(meals.map(m=>m.date))];
      $('#receipt-day').innerHTML=days.map(day=>`<option value="${esc(day)}">${esc(day.split('-').reverse().join('/'))}</option>`).join('');
      $('#receipt-day').value=days.at(-1);
      updateReceiptExpenses();
    }
    $('#group-receipt-dialog').showModal();return renderReceipt();
  }
  function showAICode(visible) {
    access.showCode($('#group-ai-code'),visible);
    const button=$('#group-ai-toggle-code'),label=visible?'Ocultar código':'Mostrar código';
    button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',label);button.title=label;
  }
  function restoreAICode() {
    showAICode(false);
    const saved=access.get();$('#group-ai-code').value=saved;
    $('#group-ai-access-entry').hidden=!!saved&&access.isPersistent();
    $('#group-ai-access-saved').hidden=!saved||!access.isPersistent();
    $('#group-ai-code-status').textContent=access.description();
  }
  function rememberAICode() {
    restoreAICode();
  }
  function itemShares(item,meal) {
    return item.common?Object.fromEntries(meal.attendees.map(id=>[id,1])):(item.shares||{});
  }
  function conceptGroups(items) {
    const groups=[],named=new Map();
    for(const item of items){
      const label=String(item.name||'').trim().replace(/\s+/g,' ');
      const key=label.toLocaleLowerCase('es');
      let group=key?named.get(key):null;
      if(!group){group={id:String(item.id),name:label||'Sin concepto',items:[]};groups.push(group);if(key)named.set(key,group);}
      group.items.push(item);
    }
    return groups;
  }
  function conceptSummary(group) {
    const quantities=group.items.map(item=>Number(item.quantity??1));
    const units=quantities.every(value=>Number.isFinite(value)&&value>0)
      ?quantities.reduce((total,value)=>total+value,0).toLocaleString('es-ES',{maximumFractionDigits:2}):'—';
    const amounts=group.items.map(item=>item.amountCents);
    const cents=amounts.every(Number.isSafeInteger)?amounts.reduce((total,value)=>total+value,0):null;
    return {units,price:Number.isSafeInteger(cents)?api().money(cents):'Por revisar',confirmed:group.items.every(item=>item.participantsConfirmed===true)&&api().checkAssignedUnits(group.items,editor.meal.attendees).valid};
  }
  function setConceptClosed(concept, confirmed) {
    concept.items.forEach(item=>item.participantsConfirmed=confirmed);
    openConcepts.delete(concept.id);renderItems();stash();
  }
  function closeConcept(id, askSharing = true) {
    const concept=conceptGroups(editor.meal.items).find(group=>group.id===id);if(!concept)return;
    const candidates=askSharing?api().sharedUnitCandidates(concept.items,editor.meal.attendees):[];
    if(candidates.length){
      concept.items.forEach(item=>item.participantsConfirmed=false);openConcepts.add(concept.id);renderItems();stash();
      const lines=candidates.map(candidate=>{
        const people=candidate.people.map(id=>name(editor.group,id)).join(', ');
        return (concept.items.length>1?'Unidad '+(candidate.index+1)+' de «'+concept.name+'»':'Una unidad de «'+concept.name+'»')+' entre '+candidate.people.length+' comensales: '+people+'.';
      });
      $('#group-units-title').textContent='¿Se comparte por igual?';
      $('#group-units-message').textContent=lines.join('\n')+'\n\n¿Confirmas que se comparte por igual entre los comensales seleccionados? Con Sí se calculan las porciones automáticamente.';
      $('#group-units-edit').textContent='Sí';$('#group-units-close').textContent='No';
      pendingConceptClose={editor,id:concept.id,mode:'sharing'};$('#group-units-dialog').showModal();return;
    }
    const check=api().checkAssignedUnits(concept.items,editor.meal.attendees);
    if(check.valid){setConceptClosed(concept,true);return;}
    concept.items.forEach(item=>item.participantsConfirmed=false);openConcepts.add(concept.id);renderItems();stash();
    const number=value=>Number.isFinite(value)?value.toLocaleString('es-ES',{maximumFractionDigits:6}):'—';
    const lines=check.issues.map(issue=>{
      const prefix=concept.items.length>1?'Unidad '+(issue.index+1)+': ':'';
      if(issue.reason)return prefix+issue.reason;
      const units=Math.abs(issue.difference),verb=issue.difference>0?(units===1?'Falta':'Faltan'):(units===1?'Sobra':'Sobran');
      return prefix+'Ticket: '+number(issue.expected)+' · Asignadas: '+number(issue.assigned)+'. '+verb+' '+number(units)+(units===1?' unidad':' unidades')+' (comensales o fracciones).';
    });
    $('#group-units-message').textContent='El reparto de «'+concept.name+'» no coincide con las unidades del ticket.\n\n'+lines.join('\n')+'\n\nPuedes seguir editando o cerrarlo sin marcar Hecho.';
    $('#group-units-title').textContent='Revisa las unidades asignadas';$('#group-units-edit').textContent='Seguir editando';$('#group-units-close').textContent='Cerrar sin marcar';
    pendingConceptClose={editor,id:concept.id,mode:'units'};$('#group-units-dialog').showModal();
  }
  function finishConceptClose(closeAnyway) {
    const pending=pendingConceptClose;pendingConceptClose=null;$('#group-units-dialog').close();
    if(!pending||editor!==pending.editor)return;
    const concept=conceptGroups(editor.meal.items).find(group=>group.id===pending.id);if(!concept)return;
    if(pending.mode==='sharing'){
      if(!closeAnyway){
        for(const candidate of api().sharedUnitCandidates(concept.items,editor.meal.attendees)){
          const item=concept.items.find(item=>item.id===candidate.id);
          item.shares=Object.fromEntries(candidate.people.map(id=>[id,api().parsePortion('1/'+candidate.people.length)]));item.common=false;item.mode='weights';item.participantsConfirmed=false;item.equalShareConfirmed=true;
        }
        $('#group-meal-reviewed').checked=false;
      }
      closeConcept(concept.id,false);return;
    }
    if(closeAnyway)setConceptClosed(concept,false);
    else {openConcepts.add(concept.id);renderItems();}
  }
  const today = () => { const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const amount = value => Number.isSafeInteger(value) ? (value/100).toFixed(2) : '';
  const sum = (rows,key) => rows.reduce((total,row)=>total+row[key],0);
  function paymentRows(meal) {
    // Editing replaces this payment; exclude its previous amount from the pending calculation.
    return api().mealPayments({...paymentGroup,settlements:paymentGroup.settlements.filter(payment=>payment.id!==paymentId)},meal);
  }
  function scopedMeals(meal){
    const scope=$('#group-scope').value;
    if(scope==='meal')return [meal];
    return paymentGroup.meals.filter(m=>m.status==='closed'&&m.payerId===meal.payerId&&(scope==='trip'||m.date===meal.date)).sort((a,b)=>a.date.localeCompare(b.date));
  }
  function scopedRows(meal){
    const totals=new Map();
    for(const entry of scopedMeals(meal))for(const row of paymentRows(entry)){
      if(row.remaining>0)totals.set(row.id,(totals.get(row.id)||0)+row.remaining);
    }
    return [...totals].map(([id,remaining])=>({id,remaining}));
  }
  function paymentAmount() {
    const meal=paymentGroup?.meals.find(meal=>meal.id===$('#group-payment-meal').value);
    const row=meal && scopedRows(meal).find(row=>row.id===$('#group-payment-from').value);
    $('#group-payment-amount').value=row?.remaining>0?amount(row.remaining):'';
    paymentAccountState();
  }
  function paymentAccountState(){
    const meal=paymentGroup?.meals.find(meal=>meal.id===$('#group-payment-meal').value);
    const receiving=!!paymentGroup?.selfId&&meal?.payerId===paymentGroup.selfId;
    const sending=!!paymentGroup?.selfId&&$('#group-payment-from').value===paymentGroup.selfId;
    $('#group-payment-account').required=!!(paymentGroup?.integrate&&(receiving||sending)&&!($('#group-final').checked&&readCents($('#group-payment-amount').value)===0));
    $('#group-payment-account-label').textContent=receiving?'Cuenta donde recibes el dinero':sending?'Cuenta desde la que devuelves':'Cuenta real (si yo envío o recibo)';
    $('#group-payment-account-help').textContent=receiving?'Si recibes efectivo, elige tu cuenta Efectivo. Si recibes un Bizum, elige la cuenta bancaria donde llega. Puedes registrar varios cobros de la misma persona, cada uno en una cuenta distinta.':'';
  }
  function openPayment(group,meal,id=null,selectedTrip=trip()) {
    const payment=id && group.settlements.find(payment=>payment.id===id&&!payment.voided&&payment.mealId===meal.id);
    if(payment?.kind==='assumed')throw new Error('Anula el ajuste para corregirlo.');
    if(id&&!payment)throw new Error('Esta devolución ya no se puede editar.');
    $('#group-payment-from').disabled=false;paymentGroup=JSON.parse(JSON.stringify(group));paymentId=payment?.id||null;
    $('#group-scope').value='meal';
    $('#group-scope').disabled=!!payment||selectedTrip.id<0;
    $('#group-final').checked=false;
    $('#group-final-label').hidden=!!payment||meal.payerId!==group.selfId;
    $('#group-scope').onchange=()=>{
      const rows=scopedRows(meal);
      $('#group-payment-from').innerHTML=options(rows.map(row=>({id:row.id,name:name(group,row.id)+' · '+api().money(row.remaining)})),'','Quién devuelve');
      $('#group-final').checked=false;paymentAmount();
    };
    $('#group-payment-title').textContent=payment?'Editar devolución':'Registrar devolución parcial o completa';
    $('#group-payment-save').textContent=payment?'Guardar cambios':'Guardar devolución';
    $('#group-payment-message').textContent='';$('#group-payment-meal').value=meal.id;
    $('#group-payment-from').innerHTML=options(paymentRows(meal).filter(row=>row.remaining>0).map(row=>({id:row.id,name:`${name(group,row.id)} · ${payment?'máximo':'pendiente'} ${api().money(row.remaining)}`})),payment?.fromId||'','Quién devuelve');
    $('#group-payment-account').hidden=selectedTrip.id<0;
    $('#group-payment-account-label').hidden=selectedTrip.id<0;
    $('#group-payment-account').innerHTML=options(accounts(selectedTrip.id),payment?.accountId||'','Elige una cuenta');
    $('#group-payment-date').value=payment?.date||today();$('#group-payment-amount').value=payment?amount(payment.amountCents):'';
    $('#group-payment-to').textContent=`Recibe: ${name(group,meal.payerId)}`;
    $('#group-payment-context').textContent=`${meal.name} · ${selectedTrip.nombre}`;
    $('#group-payment-dialog').dataset.revision=group.revision;$('#group-payment-dialog').dataset.tripId=selectedTrip.id;
    paymentAccountState();
    $('#group-payment-dialog').showModal();
  }
  const casualId=-1;
  let casualMode=false, presetMode=false, presetId=null;
  const presets=()=>host.getState().casualMeals?.presetGroups||[];
  const presetTrip=id=>presets().find(p=>p.id===Number(id));
  const selectedJourney=()=>host.getState().viajes.find(value=>String(value.id)===String(host.getState().selectedViajeIds?.[0])&&host.getState().selectedViajeIds.length===1);
  const casualTrip=()=>({id:casualId,nombre:'Cena puntual (sin viaje)',group:host.getState().casualMeals||api().normalize({selfId:'__user__',participants:[{id:'__user__',name:'Yo',active:true}]})});
  const trip=()=>presetMode?presetTrip(presetId):casualMode?casualTrip():selectedJourney();
  const current = () => api().normalize(trip()?.group);
  const name = (group,id) => group.participants.find(person=>person.id===id)?.name || 'Persona no disponible';
  function showError(text){
    const dialog=$('#group-error-dialog');
    $('#group-error-message').textContent=text;
    if(!dialog.open)dialog.showModal();
  }
  const message = (text,error=false,target='#group-message') => {
    $(target).textContent=text;$(target).classList.toggle('error',error);
    if(target==='#group-meal-message' && $('#group-parse-message')){
      $('#group-parse-message').textContent=text;$('#group-parse-message').classList.toggle('error',error);
    }
    if(error&&['#group-message','#group-meal-message','#group-payment-message','#travelers-message'].includes(target))showError(text);
  };
  const showParseFeedback=()=>{ $('#group-text-panel').open=true;$('#group-parse-message').scrollIntoView?.({block:'nearest'}); };
  function accounts(id) { return host.getState().cuentas.filter(account=>account.moneda==='EUR'&&!account.groupClearing&&Number(account.viajeId)===Number(id)); }
  const options = (rows,value,empty='Elige una opción') => `<option value="">${esc(empty)}</option>${rows.map(row=>`<option value="${esc(row.id)}"${String(row.id)===String(value)?' selected':''}>${esc(row.name||row.nombre)}</option>`).join('')}`;
  const ordered=people=>people.slice().sort((a,b)=>a.name.localeCompare(b.name,'es',{sensitivity:'base',numeric:true})||a.id.localeCompare(b.id));
  function renderTravelers(state,selectedTrip,group){
    const ownCatalogIds=new Set(state.viajes.flatMap(value=>(value.group?.participants||[]).filter(person=>person.id===value.group.selfId).map(person=>person.catalogId).filter(Boolean)));
    const catalog=(state.travelerCatalog||[]).filter(person=>!ownCatalogIds.has(person.id)),blocked=travelersSaving||saving;
    $('#travelers-trip').innerHTML=options(state.viajes,selectedTrip?.id,'Elige un viaje');
    $('#group-self').innerHTML=options(ordered(group.participants.filter(person=>person.active||person.id===group.selfId)),group.selfId,'Quién soy (opcional)');
    $('#group-integrate').checked=group.integrate;
    $('#group-roster').innerHTML=catalog.map(person=>{
      const pending=pendingTravelerSelection?.id===person.id&&Number(pendingTravelerSelection.tripId)===Number(selectedTrip?.id);
      const selected=pending?pendingTravelerSelection.checked:group.participants.some(value=>value.catalogId===person.id&&value.active);
      return `<li><label class="traveler-pick"><input type="checkbox" data-traveler-select="${esc(person.id)}"${selected?' checked':''}${!selectedTrip?' disabled':''}><span>${esc(person.name)}</span></label><span><button type="button" class="ghost" data-traveler-edit="${esc(person.id)}">Editar</button>${root.TravelGroupTravelers.canDelete(catalog,state.viajes,person.id)?`<button type="button" class="ghost" data-traveler-delete="${esc(person.id)}">Eliminar</button>`:''}</span></li>`;
    }).join('')||'<li>Añade los nombres al catálogo para poder seleccionarlos en tus viajes.</li>';
    $('#group-roster-count').textContent=travelersSaving?'Guardando otros viajeros…':`${catalog.length} acompañantes en el catálogo · ${selectedTrip?group.participants.filter(person=>person.active&&person.id!==group.selfId).length+' seleccionados para '+selectedTrip.nombre:'selecciona un viaje para marcar sus acompañantes'}`;
    $('#group-roster').setAttribute('aria-busy',String(travelersSaving));
    all('#config-viajeros button, #config-viajeros input, #config-viajeros textarea, #config-viajeros select').forEach(element=>element.disabled=blocked||(!selectedTrip&&(element.id==='group-self'||element.id==='group-integrate'||element.id==='group-settings-save'||!!element.dataset.travelerSelect)));
  }
  async function changeTravelers(action,text){
    if(travelersSaving||saving)return;
    const revision=host.getState().travelerCatalogRevision||0;travelersSaving=true;
    pendingTravelerSelection=action.type==='select'?action:null;
    const selectedTrip=selectedJourney();renderTravelers(host.getState(),selectedTrip,selectedTrip?.group||api().normalize());
    message('Guardando viajeros…',false,'#travelers-message');
    try{await host.saveTravelers(revision,action);message(text,false,'#travelers-message');}
    finally{
      travelersSaving=false;pendingTravelerSelection=null;
      if(action.type==='select'&&host.getState().activeTab==='config'){const selected=selectedJourney();renderTravelers(host.getState(),selected,selected?.group||api().normalize());}
      else render();
    }
  }
  async function commit(group, expected = group.revision, tripId = trip()?.id) {
    if(saving) throw new Error('Espera a que termine el guardado anterior.');
    saving=true; all('#view-grupo button, #config-viajeros button, #group-meal-dialog button, #group-payment-dialog button').forEach(button=>button.disabled=true);
    try {
      if(Number(tripId)<casualId){
        const rootGroup=api().normalize(casualTrip().group);
        const preset=rootGroup.presetGroups?.find(p=>p.id===Number(tripId));
        if(!preset || preset.group.revision!==expected)throw new Error('El grupo ha cambiado. Vuelve a abrirlo.');
        api().validate(group);
        preset.group={...group,revision:expected+1};
        return await host.saveCasual(rootGroup.revision,rootGroup);
      }
      return Number(tripId)===casualId?await host.saveCasual(expected,group):await host.save(tripId,expected,group); }
    finally { saving=false;all('#view-grupo button, #config-viajeros button, #group-meal-dialog button, #group-payment-dialog button').forEach(button=>button.disabled=false);render(); }
  }
  function render() {
    if(!host || !$('#group-trip')) return;
    const state=host.getState(), selected=state.selectedViajeIds?.length===1?String(state.selectedViajeIds[0]):'';
    $('#group-trip').innerHTML=options([{id:casualId,nombre:'Cena puntual (sin viaje)'},...state.viajes],presetMode?'':casualMode?casualId:selected,'Grupos predefinidos');
    const showPresets=!$('#group-trip').value;
    $('#preset-controls').hidden=!showPresets; $('#preset-edit').hidden=!presetTrip(presetId);
    $('#preset-select').innerHTML=options(presets(),presetId,'Elige un grupo');
    const selectedTrip=trip(),group=selectedTrip?.group||api().normalize();
    $('#group-content').hidden=!selectedTrip; $('#group-empty').hidden=!!selectedTrip||showPresets;
    renderTravelers(state,selectedJourney(),selectedJourney()?.group||api().normalize());
    $('#group-configure-people').parentElement.hidden=casualMode;
    $('#meal-with-agenda').hidden=casualMode||group.participants.some(p=>p.active&&p.id!==group.selfId);
    if(!selectedTrip)return;
    $('#group-selected-people').textContent='Participantes del viaje: '+(ordered(group.participants.filter(person=>person.active)).map(person=>person.name).join(', ')||'ninguno seleccionado. Abre Configurar otros viajeros.');
    const balances=group.meals.some(meal=>meal.status==='closed')?ordered(api().balances(group).filter(row=>row.active||row.consumed||row.advanced||row.sent||row.received)):[];
    const owedTotal=balances.reduce((total,row)=>total+Math.max(0,-row.balance),0);
    const owedToMe=new Map();
    for(const meal of group.meals.filter(m=>m.status==='closed'&&m.payerId===group.selfId)){
      for(const row of api().mealPayments(group,meal))owedToMe.set(row.id,(owedToMe.get(row.id)||0)+row.remaining);
    }
    $('#group-balances').innerHTML=balances.length?`<div class="table-wrap"><table><thead><tr><th>Viajero</th><th>Me debe</th><th>Consumido</th><th>Adelantado</th><th>Devuelto</th><th>Recibido</th><th>Saldo</th></tr></thead><tbody>${balances.map(row=>`<tr class="${owedToMe.get(row.id)>0?'owes-me':''}"><td>${!casualMode&&group.meals.some(m=>m.status==='closed'&&m.attendees.includes(row.id))?`<button type="button" class="report-name" data-summary-person="${esc(row.id)}">${esc(row.name)}</button>`:esc(row.name)}</td><td>${api().money(owedToMe.get(row.id)||0)}</td><td>${api().money(row.consumed)}</td><td>${api().money(row.advanced)}</td><td>${api().money(row.sent)}</td><td>${api().money(row.received)}</td><td>${api().money(row.balance)} ${row.balance>0?'a recuperar':row.balance<0?'a pagar':'saldado'}</td></tr>`).join('')}</tbody><tfoot><tr><th scope="row">Total</th><td>${api().money([...owedToMe.values()].reduce((s,n)=>s+n,0))}</td>${['consumed','advanced','sent','received'].map(key=>`<td>${api().money(sum(balances,key))}</td>`).join('')}<td><small class="group-balance-totals">Pendiente de liquidar</small><span${owedTotal>0?' class="group-balance-negative"':''}>${api().money(owedTotal)}</span></td></tr></tfoot></table></div>`:'<p class="small">El resumen aparecerá al cerrar el primer gasto.</p>';
    const mealTotals={amount:0,pending:0};
    const mealRows=group.meals.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).map((meal,index)=>{
      const closed=meal.status==='closed';
      const payments=closed?api().mealPayments(group,meal):[];
      const expanded=openMeals.has(String(selectedTrip.id)+'|'+meal.id);
      const pending=sum(payments,'remaining'),detailId='group-meal-details-'+index;
      if(closed){mealTotals.amount+=meal.totalCents;mealTotals.pending+=pending;}
      const pendingMarkup=pending>0?`<span class="expense-pending">${api().money(pending)}<small>Pendiente</small></span>`:'';
      const date=meal.date?meal.date.split('-').reverse().join('/'):'Sin fecha';
      return `<tr class="group-meal-row" data-group-meal-row="${esc(meal.id)}"><td class="group-meal-date"><time datetime="${esc(meal.date)}">${esc(date)}</time></td><td><button type="button" class="group-meal-toggle" data-group-toggle="${esc(meal.id)}" aria-expanded="${expanded}" aria-controls="${detailId}"><span aria-hidden="true">${expanded?'−':'+'}</span><span>${esc((meal.kind && meal.kind!=='Comida'?meal.kind+' · ':'')+(meal.name||'Gasto sin nombre'))}</span></button>${closed?'':'<span class="badge group-meal-draft">Borrador</span>'}</td><td class="group-meal-amount"><span class="expense-own-amount">${Number.isSafeInteger(meal.totalCents)?api().money(meal.totalCents):'Por revisar'}</span>${pendingMarkup}</td></tr><tr id="${detailId}" class="group-meal-body"${expanded?'':' hidden'}><td colspan="3"><article class="group-meal-card"><p><span class="badge">${closed?'Cerrada':'Borrador'}</span> ${esc(meal.date)}${meal.time?' · '+esc(meal.time):''} · ${meal.attendees.length} asistentes · ${Number.isSafeInteger(meal.totalCents)?api().money(meal.totalCents):'Total por revisar'}${closed?` · Pagó ${esc(name(group,meal.payerId))}`:''}</p><div class="actions"><button class="btn ghost" type="button" data-group-edit="${esc(meal.id)}">${closed?'Revisar / corregir':'Continuar'}</button>${closed?`<button class="btn ghost" type="button" data-group-share="${esc(meal.id)}">Compartir resumen</button>${casualMode?`<button type="button" data-copy-casual="${esc(meal.id)}">Copiar resumen</button><button type="button" data-group-delete="${esc(meal.id)}">Borrar cena</button>`:''}<button class="btn ghost" type="button" data-group-receipt="${esc(meal.id)}">Justificante individual</button><button class="btn ghost" type="button" data-group-collect="${esc(meal.id)}">Registrar devolución</button>`:`<button class="ghost" type="button" data-group-delete="${esc(meal.id)}">Eliminar borrador</button>`}</div>${closed?`<div class="table-wrap"><table><thead><tr><th>Asistente</th><th>Consumo</th><th>Devuelto / cubierto</th><th>Pendiente</th></tr></thead><tbody>${payments.map(row=>`<tr><td>${esc(name(group,row.id))}</td><td>${api().money(row.due)}</td><td>${api().money(row.paid)}</td><td>${api().money(row.remaining)}</td></tr>`).join('')}</tbody><tfoot><tr><th scope="row">Total</th>${['due','paid','remaining'].map(key=>`<td>${api().money(sum(payments,key))}</td>`).join('')}</tr></tfoot></table></div>`:''}${group.settlements.filter(payment=>payment.mealId===meal.id).map(payment=>`<p class="group-payment">${payment.kind==='assumed'?'Diferencia asumida · ':''}${esc(payment.date||'')} · ${esc(name(group,payment.fromId))} → ${esc(name(group,payment.toId))}: ${api().money(payment.amountCents)} ${payment.voided?`<strong>Anulada: ${esc(payment.voidReason)}</strong>`:`<span class="group-payment-actions"><button type="button" class="ghost" ${payment.kind==='assumed'?'hidden':''} data-group-payment-edit="${esc(payment.id)}" aria-label="Editar devolución de ${esc(name(group,payment.fromId))}">Editar</button><button type="button" class="ghost" data-group-void="${esc(payment.id)}">Anular registro</button></span>`}</p>`).join('')}</article></td></tr>`;
    }).join('');
    $('#group-meals').innerHTML=mealRows?`<table class="group-meals-table" aria-label="Gastos del viaje"><colgroup><col class="group-meal-date-column"><col><col class="group-meal-amount-column"></colgroup><thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col" class="group-meal-amount">Importe</th></tr></thead><tbody>${mealRows}</tbody>${group.meals.some(meal=>meal.status==='closed')?`<tfoot><tr><th scope="row" colspan="2">Total cerradas</th><td class="group-meal-amount"><span class="expense-own-amount">${api().money(mealTotals.amount)}</span>${mealTotals.pending>0?`<span class="expense-pending">${api().money(mealTotals.pending)}<small>Pendiente</small></span>`:''}</td></tr></tfoot>`:''}</table>`:'<p class="small">Todavía no hay gastos. Añade viajeros y pulsa Nuevo gasto.</p>';
    $('#group-new-meal').disabled=saving;
  }
  function stash(force = false) {
    if(!editor||discarding)return;
    const activeEditor=editor;
    const saved=JSON.parse(JSON.stringify({ tripId: editor.tripId, revision: editor.revision, guests: editor.group.participants.filter(p=>p.mealGuest), meal: editor.meal }));
    clearTimeout(cacheTimer);
    const write = () => { cacheTail=cacheTail.catch(()=>{}).then(()=>host.cacheDraft(saved));cacheTail.catch(error=>{if(editor===activeEditor&&!discarding)message(`No se pudo guardar el borrador local: ${error.message}`,true,'#group-meal-message');}); };
    if (force) write(); else cacheTimer=setTimeout(write,300);
  }
  function preview() {
    if(!editor)return;
    const result=api().allocation(editor.meal);
    $('#group-meal-check').textContent=result.errors.length?result.errors.join(' '):'Todo cuadra. Revisa el reparto y confirma antes de cerrar.';
    $('#group-meal-check').classList.toggle('error',result.errors.length>0);
    $('#group-meal-totals').innerHTML=`<p>Conceptos: ${api().money(result.totalCents)} · Diferencia con ticket: ${api().money(result.differenceCents)}</p><ul>${editor.meal.attendees.map(id=>`<li>${esc(name(editor.group,id))}: <strong>${api().money(result.totals[id]||0)}</strong></li>`).join('')}</ul>`;
  }
  function renderItems() {
    const meal=editor.meal,group=editor.group;
    const groups=conceptGroups(meal.items);
    $('#group-meal-items').innerHTML=groups.length?`<div class="group-concept-grid group-concept-head" aria-hidden="true"><span></span><span>Concepto</span><span>Uds.</span><span>Importe</span><span>Hecho</span></div>${groups.map((concept,index)=>{
      const summary=conceptSummary(concept),expanded=openConcepts.has(concept.id),detailsId=`group-concept-details-${index}`;
      return `<div class="group-concept" data-group-concept="${esc(concept.id)}"><div class="group-concept-grid group-concept-row"><button class="group-concept-toggle" type="button" data-group-item-toggle="${esc(concept.id)}" aria-expanded="${expanded}" aria-controls="${detailsId}" aria-label="${expanded?'Plegar':'Desplegar'} ${esc(concept.name)}"><span aria-hidden="true">${expanded?'−':'+'}</span></button><span class="group-concept-name">${esc(concept.name)}</span><span class="group-concept-units">${esc(summary.units)}</span><span class="group-concept-price">${esc(summary.price)}</span><label class="group-concept-check" title="Participantes definidos para ${esc(concept.name)}"><input type="checkbox" data-group-item-confirm="${esc(concept.id)}" aria-label="Participantes definidos para ${esc(concept.name)}"${summary.confirmed?' checked':''}></label></div><div class="group-concept-details" id="${detailsId}"${expanded?'':' hidden'}>${concept.items.map((item,itemIndex)=>{
        const shares=itemShares(item,meal);
        const people=group.participants.filter(person=>meal.attendees.includes(person.id)||Number(shares[person.id])>0);
        return `<fieldset class="group-item" data-group-item="${esc(item.id)}"><legend>${concept.items.length>1?`Unidad ${itemIndex+1} de ${concept.items.length}`:'Concepto del ticket'}</legend><div class="row3"><div><label>Concepto<input data-item-field="name" value="${esc(item.name)}" maxlength="160"></label></div><div><label>Unidades del ticket<input type="number" min="0.01" step="0.01" data-item-field="quantity" value="${esc(item.quantity??1)}"></label></div><div><label>Importe total de esta línea (€)<input inputmode="decimal" data-item-field="amountCents" value="${amount(item.amountCents)}"></label></div></div><p class="small">Marca quién consume este concepto. Si hay una unidad y marcas varias personas, al cerrar podrás confirmar que la comparten por igual. Ajustar partes permite repartos mixtos o desiguales.</p><div class="actions"><button class="ghost" type="button" data-group-item-select="all">Marcar todos</button><button class="ghost" type="button" data-group-item-select="none">Quitar todos</button></div><div class="group-shares">${people.map(person=>`<label class="check-option"><input type="checkbox" data-item-diner="${esc(person.id)}"${Number(shares[person.id])>0?' checked':''}> ${esc(person.name)}${meal.attendees.includes(person.id)?'':' · AUSENTE: retira su asignación'}</label>`).join('')||'<p>Selecciona los asistentes antes de asignar.</p>'}</div><details><summary>Ajustar partes (opcional)</summary><p class="small">Indica unidades o porciones: 1 = una unidad; 0,5 o 1/2 = media; 1/3 = un tercio; 1/5 = un quinto. Para marcar Hecho, la suma debe coincidir con las unidades del ticket.</p><div class="group-shares">${people.map(person=>`<label>Partes de ${esc(person.name)}${meal.attendees.includes(person.id)?'':' · AUSENTE'}<input type="text" inputmode="text" data-item-person="${esc(person.id)}" value="${esc(shares[person.id]||0)}"></label>`).join('')}</div></details><button class="ghost" type="button" data-group-item-expand="${esc(item.id)}"${Number.isSafeInteger(Number(item.quantity))&&Number(item.quantity)>1?'':' hidden'}>Desglosar unidades</button><div class="group-item-actions"><button class="btn" type="button" data-group-item-validate="${esc(concept.id)}"><span aria-hidden="true">✓</span> Validar</button><button class="ghost" type="button" data-group-item-remove="${esc(item.id)}">Quitar concepto</button></div></fieldset>`;
      }).join('')}${concept.items.length>1?`<button type="button" class="ghost" data-group-item-merge="${esc(concept.id)}">Agrupar unidades</button>`:''}</div></div>`;
    }).join('')}`:'';
    preview();
  }
  function refreshConceptRow(element) {
    const row=element.closest('.group-concept');if(!row)return;
    const ids=new Set(Array.from(row.querySelectorAll('[data-group-item]'),item=>item.dataset.groupItem));
    const items=editor.meal.items.filter(item=>ids.has(String(item.id)));if(!items.length)return;
    const summary=conceptSummary({items});
    row.querySelector('.group-concept-name').textContent=String(items[0].name||'').trim()||'Sin concepto';
    row.querySelector('.group-concept-units').textContent=summary.units;
    row.querySelector('.group-concept-price').textContent=summary.price;
    row.querySelector('[data-group-item-confirm]').checked=summary.confirmed;
  }
  function renderTicket() {
    const meal=editor.meal,photos=api().ticketPhotos(meal);
    $('#group-ocr').textContent=photos.length>1?'Leer todas las fotos con OCR local':'Leer foto con OCR local';
    $('#group-meal-ticket').innerHTML=photos.length?`<p class="small" role="status">${photos.length===1?'Foto cargada':'Fotos cargadas'}: ${photos.length}. Se leerán de arriba abajo como un único ticket. Subir y Bajar cambian ese orden, no giran la imagen.</p><div class="group-ticket-photos" role="list">${photos.map((photo,index)=>`<article class="group-ticket-card" role="listitem"><h4>Foto ${index+1} de ${photos.length}: ${esc(photo.name||'ticket')}</h4>${/^data:image\/(jpeg|png|webp);base64,/i.test(photo.data||'')?`<img class="group-ticket" src="${esc(photo.data)}" alt="Ticket de ${esc(meal.name||'la comida')}, foto ${index+1}">`:'<p class="error">Foto no válida; vuelve a seleccionarla.</p>'}<div class="group-ticket-actions"><button type="button" class="ghost" data-group-ticket-action="rotate-left" data-ticket-index="${index}" aria-label="Girar foto ${index+1} a la izquierda"${reading?' disabled':''}>↶ Izquierda</button><button type="button" class="ghost" data-group-ticket-action="rotate-right" data-ticket-index="${index}" aria-label="Girar foto ${index+1} a la derecha"${reading?' disabled':''}>↷ Derecha</button><button type="button" class="ghost" data-group-ticket-action="up" data-ticket-index="${index}" aria-label="Subir foto ${index+1} en el orden de lectura"${reading||index===0?' disabled':''}>↑ Subir</button><button type="button" class="ghost" data-group-ticket-action="down" data-ticket-index="${index}" aria-label="Bajar foto ${index+1} en el orden de lectura"${reading||index===photos.length-1?' disabled':''}>↓ Bajar</button><button type="button" class="ghost" data-group-ticket-action="remove" data-ticket-index="${index}" aria-label="Quitar foto ${index+1}"${reading?' disabled':''}>Quitar foto</button></div></article>`).join('')}</div>`:'';
  }
  function rotatePhoto(photo,direction) {
    return new Promise((resolve,reject)=>{
      const image=new Image();
      image.onload=()=>{
        try{
          const canvas=document.createElement('canvas'),width=image.naturalWidth||image.width,height=image.naturalHeight||image.height;
          if(!width||!height)throw new Error('No se pudo leer el tamaño de la fotografía.');
          canvas.width=height;canvas.height=width;
          const context=canvas.getContext('2d');if(!context)throw new Error('No se pudo preparar la fotografía para girarla.');
          if(direction==='left'){context.translate(0,width);context.rotate(-Math.PI/2);}
          else{context.translate(height,0);context.rotate(Math.PI/2);}
          context.drawImage(image,0,0,width,height);
          const data=canvas.toDataURL(photo.type||'image/jpeg',0.92),type=data.slice(5,data.indexOf(';'));
          resolve({...photo,data,type});
        }catch(error){reject(error);}
      };
      image.onerror=()=>reject(new Error('No se pudo abrir la foto para girarla.'));
      image.src=photo.data;
    });
  }
  function updatePhotos(photos) {
    api().setTicketPhotos(editor.meal,photos);
    editor.meal.ocrPhotoChangeText=editor.meal.ocrText||null;$('#group-ticket-datetime').textContent='';
    $('#group-meal-reviewed').checked=false;
    renderTicket();stash();
  }
  function setAIReadDisabled(disabled) {
    for(const id of ['#group-ai-read','#group-ai-read-confirm'])$(id).disabled=disabled;
  }
  const sameName=(a,b)=>a.localeCompare(b,'es',{sensitivity:'base'})===0;
  function addAgenda(group){
    const own=new Set(host.getState().viajes.map(t=>t.group?.participants.find(p=>p.id===t.group.selfId)?.catalogId));
    for(const person of host.getState().travelerCatalog||[]){
      if(own.has(person.id)||group.participants.some(p=>p.catalogId===person.id||p.id===person.id))continue;
      group.participants.push({...person,catalogId:person.id,active:false,mealGuest:true});
    }
  }
  function tripSubcategories(meal){
    const children=(host.getState().categorias||[]).filter(c=>c.parentId && Number(c.parentId)===Number(meal.expenseCatId)).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'));
    $('#group-subcategory').innerHTML=options(children,meal.expenseSubcatId,'Sin subcategoría');
    $('#group-subcategory').disabled=!children.length;
  }
  function mountMeal() {
    const meal=editor.meal,group=editor.group;
    openConcepts.clear();
    $('#group-offline-draft-help').hidden=meal.status==='closed';
    meal.items.forEach(item=>{item.mode='weights';});
    restoreAICode();
    const tripCities=new Set(host.tripCityIds?.(trip())||[]);
    const cities=(host.getState().lugares||[]).filter(place=>place.parentId&&(casualMode||tripCities.has(Number(place.id)))).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'));
    $('#group-city').innerHTML=options(cities,meal.ciudadId,'Selecciona una ciudad');
    const kindSelect=$('#group-kind'),kind=meal.kind||'Comida';
    const custom=meal.customKind===true||!Array.from(kindSelect.options).some(option=>option.value===kind)||kind==='Varias';
    kindSelect.value=custom?'Varias':kind;
    $('#group-custom-kind-label').hidden=!casualMode||!custom;
    $('#group-custom-kind').value=custom&&!['Otra actividad','Varias'].includes(kind)?kind:'';$('#group-meal-name').value=meal.name||'';$('#group-meal-date').value=meal.date||today();$('#group-meal-time').value=meal.time||'';$('#group-ticket-datetime').textContent='';$('#group-meal-total').value=amount(meal.totalCents);
    $('#group-trip-classification').hidden=casualMode;
    $('#group-casual-kind-label').hidden=!casualMode;
    if(!casualMode){
      const state=host.getState();
      const roots=(state.categorias||[]).filter(c=>!c.parentId).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'));
      const linked=state.gastos?.find(g=>Number(g.groupTripId)===Number(editor.tripId)&&g.groupSource==='meal:'+meal.id);
      meal.expenseCatId=meal.expenseCatId||linked?.catId||roots.find(c=>sameName(c.nombre,kind))?.id||(/^(Comida|Cena|Desayuno|Bar)$/i.test(kind)?roots.find(c=>/comid|aliment|restaur/i.test(c.nombre))?.id:null);
      if(meal.expenseSubcatId===undefined)meal.expenseSubcatId=linked?.subcatId||null;
      $('#group-category').innerHTML=options(roots,meal.expenseCatId,'Selecciona una categoría');
      tripSubcategories(meal);
      $('#group-trip-concept').value=meal.kind||'Comida';
    }
    $('#group-meal-payer').innerHTML=options(ordered(group.participants.filter(person=>person.active||meal.attendees.includes(person.id)||person.id===meal.payerId)),meal.payerId,'Quién adelantó el dinero');
    $('#group-meal-account').parentElement.hidden=editor.tripId<0;
    $('#group-meal-account').innerHTML=options(accounts(editor.tripId),meal.accountId,'Cuenta real si pagaste tú');
    $('#group-meal-attendees').innerHTML=ordered(group.participants.filter(person=>person.active||meal.attendees.includes(person.id)||(host.getState().travelerCatalog||[]).some(p=>p.id===person.catalogId))).map(person=>`<label class="check-option"><input type="checkbox" data-group-attendee="${esc(person.id)}"${meal.attendees.includes(person.id)?' checked':''}> ${esc(person.name)}</label>`).join('');
    $('#group-meal-reviewed').checked=false;$('#group-meal-file').value='';$('#group-meal-text').value=meal.ocrText||'';
    $('#group-text-panel').open=!!meal.ocrText;$('#group-parse-replace').hidden=true;$('#group-ocr-progress-wrap').hidden=true;
    $('#group-ai-read-confirm').after($('#group-ocr-progress-wrap'));
    setAIReadDisabled(true);$('#group-ai-consent').checked=true;$('#group-ai-status').textContent='Comprobando disponibilidad de la IA gratuita…';
    const activeEditor=editor;
    Promise.resolve(host.aiStatus?.()||{enabled:false,message:'La IA gratuita está pendiente de activación.'}).then(status=>{
      if(editor!==activeEditor)return;aiEnabled=status.enabled===true;
      $('#group-ai-status').textContent=status.message;setAIReadDisabled(!aiEnabled||reading);
      $('#group-ai-usage').textContent=status.usageText||'';
    }).catch(()=>{if(editor===activeEditor){aiEnabled=false;$('#group-ai-status').textContent='No se pudo comprobar el acceso a Google. Puedes usar el OCR local.';}});
    renderTicket();
    message('El OCR propone conceptos. Comprueba cada línea, el total y la asignación antes de cerrar.',false,'#group-meal-message');renderItems();
    if(!$('#group-meal-dialog').open)$('#group-meal-dialog').showModal();
  }
  async function openMeal(id,resume=false,agenda=false,afterSave=null) {
    const selectedTrip=trip();if(!selectedTrip)return;
    const group=current();let changed=false;
    if(!casualMode&&!agenda&&!id&&!resume&&!group.participants.some(person=>person.active&&person.id!==group.selfId)){
      $('#group-people-needed-message').textContent=group.participants.some(person=>person.id!==group.selfId)
        ? 'No hay viajeros seleccionados para este viaje. Selecciona gente en Configuración → Otros viajeros para registrar una comida.'
        : 'Todavía no has creado ningún grupo para este viaje. Añade gente al catálogo y selecciónala en Configuración → Otros viajeros para crearlo.';
      if(!$('#group-people-needed-dialog').open)$('#group-people-needed-dialog').showModal();
      return;
    }
    const previousDraft=await host.readDraft(selectedTrip.id);
    if(casualMode&&previousDraft&&!resume&&previousDraft.meal.id!==id){
      if(!confirm('Hay una cena con cambios locales. ¿Recuperarla ahora?'))return;
      return openMeal(null,true);
    }
    editorDraftBefore=previousDraft?JSON.parse(JSON.stringify(previousDraft)):null;
    if(resume){if(!previousDraft)throw new Error('No hay un borrador local en este viaje.');editor=JSON.parse(JSON.stringify(previousDraft));editor.group=group;changed=editor.revision!==group.revision;}
    else {
      const original=group.meals.find(meal=>meal.id===id);
      editor={tripId:selectedTrip.id,revision:group.revision,group,meal:original?JSON.parse(JSON.stringify(original)):{id:uid(),name:'',date:today(),currency:'EUR',status:'draft',attendees:group.participants.filter(person=>person.active).map(person=>person.id),payerId:'',accountId:null,totalCents:null,items:[]}};
    }
    for(const guest of editor.guests||[])if(!group.participants.some(p=>p.id===guest.id))group.participants.push(guest);
    addAgenda(group);
    if(!editor.meal.name?.trim() && editor.meal.place)editor.meal.name=editor.meal.place;
    editor.afterSave=afterSave;
    mountMeal();stash();
    if(changed)message('El grupo ha cambiado: revisa el borrador antes de aplicarlo.',true,'#group-meal-message');
  }
  function mealProgress(running,title=''){
    const progress=$('#group-saving-dialog');
    all('#group-save-draft, #group-close-meal, #group-close-editor, #group-cancel-meal').forEach(button=>button.disabled=running);
    if(running){
      $('#group-saving-title').textContent=title;$('#group-meal-form').setAttribute('aria-busy','true');
      if(!progress.open)progress.showModal();
    }else{
      $('#group-meal-form').removeAttribute('aria-busy');if(progress.open)progress.close();
    }
  }
  async function cancelMeal(){
    if(!editor||discarding||mealSaving||saving)return;
    if(reading)throw new Error('Espera a que termine la lectura o la carga de fotos.');
    const activeEditor=editor,previousDraft=editorDraftBefore;
    discarding=true;clearTimeout(cacheTimer);
    try{
      mealProgress(true,'Descartando cambios…');
      // Wait for any in-flight autosave before restoring the state from before this edit.
      cacheTail=cacheTail.catch(()=>{}).then(()=>previousDraft?host.cacheDraft(previousDraft):host.clearDraft(activeEditor.tripId));
      await cacheTail;
      $('#group-meal-dialog').close();editor=null;editorDraftBefore=null;message('Cambios descartados.');
    }finally{discarding=false;mealProgress(false);}
  }
  async function saveMeal(closed) {
    if(!editor||reading||mealSaving||saving||discarding)return;
    if(closed&&!$('#group-meal-reviewed').checked)throw new Error('Confirma que has revisado el ticket y el reparto.');
    if(closed&&!casualMode&&!editor.meal.expenseCatId)throw new Error('Selecciona la categoría del gasto.');
    const next=api().normalize(editor.group),meal=JSON.parse(JSON.stringify(editor.meal));meal.status=closed?'closed':'draft';
    if(casualMode && !meal.name?.trim())meal.name='Cena puntual';
    const index=next.meals.findIndex(value=>value.id===meal.id);if(index<0)next.meals.push(meal);else next.meals[index]=meal;
    next.participants=next.participants.filter(p=>!p.mealGuest||api().participantInUse(next,p.id));
    next.enabled=true;
    mealSaving=true;
    try{
      mealProgress(true,closed?'Guardando comida…':'Guardando borrador…');
      stash(true);await cacheTail;
      await commit(next,editor.revision,editor.tripId);
      await cacheTail;await host.clearDraft(editor.tripId);
      const afterSave=editor.afterSave;
      $('#group-meal-dialog').close();editor=null;message(closed?'Comida cerrada y guardada.':'Borrador guardado.');
      afterSave?.();
    }finally{mealSaving=false;mealProgress(false);}
  }
  function readCents(value) {try{return api().cents(value);}catch{return null;}}
  async function extract(useAI=false) {
    if(reading||!editor)return;
    const activeEditor=editor;
    const withAI=useAI===true;
    const code=$('#group-ai-code').value.trim()||access.get();
    if(withAI&&code){$('#group-ai-code').value=code;access.save(code);}
    if(withAI && !aiEnabled)throw new Error('La IA gratuita está pendiente de activación. Puedes usar el OCR local.');
    if(withAI && !$('#group-ai-consent').checked)throw new Error('Marca que autorizas enviar las fotos de este ticket a Google para leerlo.');
    if(withAI && !code)throw new Error('Introduce el código de acceso a la lectura gratuita.');
    reading=true;$('#group-ocr').disabled=true;$('#group-parse-text').disabled=true;
    setAIReadDisabled(true);$('#group-close-meal').disabled=true;$('#group-save-draft').disabled=true;$('#group-cancel-meal').disabled=true;$('#group-meal-file').disabled=true;
    all('#group-meal-ticket button').forEach(button=>button.disabled=true);
    const progressAnchor=withAI?$('#group-ai-read-confirm'):$('#group-ai-panel');
    progressAnchor.after($('#group-ocr-progress-wrap'));
    if(withAI)$('#group-ai-panel').open=true;
    $('#group-ocr-progress-wrap').hidden=false;$('#group-ocr-progress').value=0;
    const started=Date.now();let percent=0;
    const paintProgress=()=>{$('#group-ocr-counter').textContent=`${withAI&&percent<100?'IA gratuita':percent+'%'} · ${Math.floor((Date.now()-started)/1000)} s`;};
    paintProgress();const timer=setInterval(paintProgress,500);
    if(withAI)$('#group-ocr-progress').removeAttribute('value');
    let completed=false;
    try {
      if(!api().ticketPhotos(editor.meal).length)throw new Error('Añade una foto del ticket.');
      message(withAI?'Preparando la lectura gratuita con Google…':'Leyendo el ticket en este dispositivo…',false,'#group-meal-message');
      const onProgress=progress=>{
        const status=typeof progress==='string'?progress:progress.status||'Leyendo…';
        if(!withAI&&Number.isFinite(progress?.progress)){percent=Math.max(percent,Math.min(99,Math.round(progress.progress*100)));$('#group-ocr-progress').value=percent;paintProgress();}
        message(status,false,'#group-meal-message');
      };
      const result=withAI?await host.recognizeAI(editor.meal,{accessCode:code,consent:$('#group-ai-consent').checked},onProgress):await host.recognize(editor.meal,onProgress);
      if(editor!==activeEditor)return;
      if(withAI)rememberAICode();
      completed=true;percent=100;$('#group-ocr-progress').value=100;paintProgress();
      $('#group-text-panel').open=true;
      $('#group-meal-text').value=result.itemText||result.text||'';editor.meal.ocrText=$('#group-meal-text').value;
      editor.meal.ocrUnsafeText=result.itemsStatus==='review'?editor.meal.ocrText:null;
      editor.meal.ocrPhotoChangeText=null;
      const merchant=result.fields?.merchant?.trim();
      if(!editor.meal.name?.trim() && merchant){
        editor.meal.name=withAI ? merchant.toLocaleLowerCase('es').replace(/\p{L}/u, letter=>letter.toLocaleUpperCase('es')) : merchant;
        $('#group-meal-name').value=editor.meal.name;
      }
      // Total remains a proposal requiring the user's independent review.
      if(Number.isFinite(result.fields?.total)&&result.fields.total>0){editor.meal.totalCents=Math.round(result.fields.total*100);$('#group-meal-total').value=amount(editor.meal.totalCents);}
      if(withAI){
        const date=result.fields?.date,time=result.fields?.time;
        if(date){editor.meal.date=date;$('#group-meal-date').value=date;}
        if(time){editor.meal.time=time;$('#group-meal-time').value=time;}
        $('#group-ticket-datetime').textContent=`Fecha del ticket: ${date?date.split('-').reverse().join('/'):'no legible; se conserva la fecha de la comida'}. Hora: ${time||'no legible; se conserva la hora de la comida'}. Revisa estos datos antes de guardar.`;
      }
      editor.meal.aiLines=withAI&&result.recognizedItems?.length?{text:editor.meal.ocrText,items:result.recognizedItems}:null;
      if(result.itemsStatus==='review'&&!editor.meal.aiLines){
        $('#group-meal-reviewed').checked=false;stash();
        message(result.reviewMessage||((result.warnings||[]).join(' ')+' Se ha leído el texto, pero no se han podido emparejar todos los conceptos y precios con el total. No se han sustituido tus conceptos. No pases este texto directamente a conceptos: vuelve a leer las fotos o corrige primero cada línea con su precio.').trim(),true,'#group-meal-message');
        return;
      }
      parseText();
      if(withAI&&(result.fields?.date||result.fields?.time)){
        const title=$('#group-meal-title');title.tabIndex=-1;title.focus({preventScroll:true});$('#group-meal-form').scrollTop=0;$('#group-meal-dialog').scrollTop=0;
      }
    }catch(error){
      if(withAI && /código de acceso incorrecto/i.test(error.message||'')){
        $('#group-ai-access-entry').hidden=false;$('#group-ai-access-saved').hidden=true;
      }
      throw error;
    }finally{
      clearInterval(timer);reading=false;$('#group-ocr').disabled=false;$('#group-parse-text').disabled=false;
      setAIReadDisabled(!aiEnabled);$('#group-close-meal').disabled=false;$('#group-save-draft').disabled=false;$('#group-cancel-meal').disabled=false;$('#group-meal-file').disabled=false;
      if(!completed)$('#group-ocr-counter').textContent=`Lectura interrumpida · ${Math.floor((Date.now()-started)/1000)} s`;
      if(editor){renderTicket();showParseFeedback();}
      if(withAI)Promise.resolve(host.aiStatus?.()).then(status=>{if(editor)$('#group-ai-usage').textContent=status?.usageText||'';}).catch(()=>{});
    }
  }
  function parseText(replaceExisting=false){
    if(!editor)return;
    const text=$('#group-meal-text').value;
    if(editor.meal.ocrPhotoChangeText && text.trim()===editor.meal.ocrPhotoChangeText.trim())throw new Error('Las fotos o su orden han cambiado desde esta lectura. Vuelve a leer el ticket completo o corrige el texto mirando todas las fotos.');
    const aiLines=editor.meal.aiLines?.text===text?editor.meal.aiLines.items:null;
    if(!aiLines&&editor.meal.ocrUnsafeText!=null && text.trim()===editor.meal.ocrUnsafeText.trim())throw new Error('Esta lectura tiene conceptos y precios sin emparejar. No se puede pasar directamente a conceptos. Vuelve a leer la foto o corrige el texto mirando el ticket.');
    const result=aiLines?{items:aiLines.map(i=>({...i,common:api().sharedByDefault(i.name),shares:{}})),ignored:[]}:api().parseItems(text);
    if(!result.items.length)throw new Error('No se han reconocido conceptos fiables. Introdúcelos manualmente; no se ha cambiado la lista.');
    const delta=Number.isSafeInteger(editor.meal.totalCents)?editor.meal.totalCents-result.items.reduce((n,i)=>n+i.amountCents,0):0;
    const warning=delta?'Los conceptos no suman el total. Diferencia (total menos conceptos): '+api().money(delta)+'. Revisa o añade la línea que falta. ':'';
    const proposed=api().expandUnits(result.items,api().keepUnitsTogether);
    if(editor.meal.items.length && replaceExisting!==true){
      $('#group-parse-replace').hidden=false;
      message(warning+`Hay ${editor.meal.items.length} conceptos. La propuesta contiene ${proposed.length}. Pulsa «Sustituir conceptos» para reemplazarlos y revisar sus asignaciones, o conserva los actuales.`,false,'#group-meal-message');
      return;
    }
    $('#group-parse-replace').hidden=true;
    editor.meal.ocrText=$('#group-meal-text').value;editor.meal.items=proposed.map(item=>({...item,id:uid(),mode:'weights',participantsConfirmed:false}));openConcepts.clear();$('#group-meal-reviewed').checked=false;renderItems();stash();
    message(warning+`Propuesta de ${proposed.length} conceptos. ${result.ignored.length} líneas no incorporadas. El total del ticket se revisa aparte.`,false,'#group-meal-message');
  }
  function safe(action,target='#group-message'){return async event=>{try{await action(event);}catch(error){message(error.message||String(error),true,target);}};}
  function mount(callbacks) {
    host=callbacks;
    $('#group-error-close').onclick=()=>$('#group-error-dialog').close();
    $('#group-saving-dialog').oncancel=event=>event.preventDefault();
    $('#group-trip').onchange=()=>{
      const value=$('#group-trip').value;
      presetMode=value==='';
      casualMode=presetMode||Number(value)===casualId;
      if(casualMode)render();else host.selectTrip(value);
    };
    $('#preset-select').onchange=()=>{presetId=Number($('#preset-select').value)||null;presetMode=true;casualMode=true;render();};
    let editingPreset, editingRevision, candidates;
    function openPresetForm(preset){
      editingPreset=preset;
      editingRevision=casualTrip().group.revision;
      const group=preset?.group;
      candidates=(group?.participants||[]).filter(p=>p.id!==group.selfId).map(p=>({...p}));
      for(const person of host.getState().travelerCatalog||[]){
        if(!candidates.some(p=>p.id===person.id||p.catalogId===person.id||sameName(p.name,person.name)))
          candidates.push({...person,catalogId:person.id,active:false});
      }
      $('#preset-dialog h2').textContent=preset?'Editar grupo predefinido':'Crear grupo predefinido';
      $('#preset-name').value=preset?.nombre||'';$('#preset-names').value='';$('#preset-message').textContent='';
      $('#preset-people').innerHTML=ordered(candidates).map(p=>'<label class="check-option"><input type="checkbox" value="'+esc(p.id)+'" '+(p.active&&!p.mealGuest?'checked':'')+'>'+esc(p.name)+'</label>').join('');
      $('#preset-dialog').showModal();$('#preset-name').focus();
    }
    $('#preset-create').onclick=()=>openPresetForm(null);
    $('#preset-edit').onclick=()=>openPresetForm(presetTrip(presetId));
    $('#preset-cancel').onclick=()=>$('#preset-dialog').close();
    $('#preset-save').onclick=safe(async()=>{
      if(saving)return;
      const title=$('#preset-name').value.trim();
      if(!title)throw new Error('Escribe el nombre del grupo.');
      const rootGroup=api().normalize(casualTrip().group);
      const groups=rootGroup.presetGroups||[];
      if(groups.some(p=>p.id!==editingPreset?.id&&sameName(p.nombre,title)))throw new Error('Ya existe un grupo con ese nombre.');
      const group=api().normalize(editingPreset?.group||{enabled:true,selfId:'__user__',participants:[{id:'__user__',name:'Yo',active:true}]});
      const selected=new Set(all('#preset-people input:checked').map(check=>check.value));
      for(const person of group.participants){
        if(person.id!==group.selfId)person.active=selected.has(person.id);
        if(selected.has(person.id))delete person.mealGuest;
      }
      for(const person of candidates){
        if(selected.has(person.id)&&!group.participants.some(p=>p.id===person.id))group.participants.push({...person,active:true});
      }
      for(const name of $('#preset-names').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
        const person=group.participants.find(p=>sameName(p.name,name));
        if(person){person.active=true;delete person.mealGuest;}
        else group.participants.push({id:uid(),name,active:true});
      }
      if(!group.participants.some(p=>p.active&&p.id!==group.selfId))throw new Error('Añade al menos una persona además de ti.');
      const id=editingPreset?.id??Math.min(casualId,...groups.map(p=>p.id))-1;
      group.revision+=1;
      rootGroup.presetGroups=[...groups.filter(p=>p.id!==id),{id,nombre:title,group}];
      await commit(rootGroup,editingRevision,casualId);
      presetId=id;presetMode=true;casualMode=true;$('#preset-dialog').close();render();
    },'#preset-message');
    $('#group-settings-save').onclick=safe(async()=>{const group=api().normalize(selectedJourney()?.group);group.enabled=true;group.selfId=$('#group-self').value;group.integrate=$('#group-integrate').checked;await commit(group,group.revision,selectedJourney()?.id);message('Identidad e integración guardadas.',false,'#travelers-message');});
    $('#group-add-people').onclick=safe(async()=>{
      if(travelersSaving||saving)return;
      await changeTravelers({type:travelerEditingId?'rename':'add',id:travelerEditingId,givenName:$('#group-people').value,surnames:$('#traveler-surnames').value},travelerEditingId?'Nombre y apellidos actualizados.':'Viajero añadido al catálogo. Márcalo para incluirlo en este viaje.');resetTravelerEditor();
    },'#travelers-message');
    $('#traveler-cancel-edit').onclick=()=>resetTravelerEditor();
    $('#travelers-trip').onchange=()=>{presetMode=false;casualMode=false;host.selectTrip($('#travelers-trip').value);};
    $('#group-configure-people').onclick=()=>host.showTravelers?.();
    $('#config-viajeros').onchange=safe(async event=>{
      const input=event.target;if(!input.dataset.travelerSelect)return;
      await changeTravelers({type:'select',id:input.dataset.travelerSelect,tripId:selectedJourney()?.id,checked:input.checked},'Selección de viajeros guardada para este viaje.');
    },'#travelers-message');
    $('#config-viajeros').onclick=safe(async event=>{
      const button=event.target.closest('button');if(!button)return;
      const catalog=host.getState().travelerCatalog||[],person=catalog.find(value=>value.id===(button.dataset.travelerEdit||button.dataset.travelerDelete));
      if(!person)return;
      if(button.dataset.travelerEdit){
        travelerEditingId=person.id;$('#group-people').value=person.givenName||person.name;$('#traveler-surnames').value=person.surnames||'';
        $('#traveler-editor-title').textContent='Editar viajero';$('#group-add-people').textContent='Guardar nombre y apellidos';$('#traveler-cancel-edit').hidden=false;
        $('#group-people').focus();$('#group-people').scrollIntoView?.({block:'center'});
      }
      if(button.dataset.travelerDelete&&confirm(`¿Eliminar a ${person.name} del catálogo y de los viajes donde esté seleccionado? Solo se permite si no tiene historial.`))await changeTravelers({type:'delete',id:person.id},'Viajero eliminado del catálogo.');
    },'#travelers-message');
    $('#group-rebase').onclick=safe(async()=>{if(!editor)return;await host.refresh();const fresh=editor.tripId<casualId?presetTrip(editor.tripId):editor.tripId===casualId?casualTrip():host.getState().viajes.find(trip=>Number(trip.id)===Number(editor.tripId));if(!fresh)throw new Error('El viaje ya no existe.');const guests=editor.group.participants.filter(p=>p.mealGuest);editor.group=api().normalize(fresh.group);for(const p of guests)if(!editor.group.participants.some(v=>v.id===p.id))editor.group.participants.push(p);editor.revision=editor.group.revision;mountMeal();message('Borrador conservado sobre la versión actual. Comprueba de nuevo asistentes, pagador, conceptos y devoluciones antes de guardar.',false,'#group-meal-message');stash();},'#group-meal-message');
    $('#meal-with-agenda').onclick=safe(()=>openMeal(null,false,true));
    $('#meal-add-guest').onclick=safe(async()=>{
      const name=prompt('Nombre del comensal')?.trim().replace(/\s+/g,' ');
      if(!name)return;
      if(name.length>160)throw new Error('El nombre supera los 160 caracteres.');
      const group=editor.group;
      let guest=group.participants.find(p=>sameName(p.name,name));
      if(!guest?.catalogId&&(!guest||guest.id!==group.selfId)&&confirm('¿Guardar a '+name+' en la agenda para próximas comidas y viajes?')){
        await host.saveTravelers(host.getState().travelerCatalogRevision||0,{type:'guest',name});
        const saved=host.getState().travelerCatalog.find(p=>sameName(p.name,name));
        if(guest){guest.catalogId=saved.id;guest.mealGuest=true;}
        else {addAgenda(group);guest=group.participants.find(p=>p.catalogId===saved.id);}
      }
      if(!guest){guest={id:uid(),name,active:false,mealGuest:true};group.participants.push(guest);}
      editor.meal.attendees=[...new Set([...editor.meal.attendees,guest.id])];
      editor.meal.items.forEach(item=>item.participantsConfirmed=false);
      mountMeal();stash(true);
    },'#group-meal-message');
    $('#group-new-meal').onclick=safe(()=>openMeal());$('#group-resume').onclick=safe(()=>openMeal(null,true));
    $('#group-people-needed-close').onclick=()=>$('#group-people-needed-dialog').close();
    $('#group-people-needed-dialog').onclose=()=>{
      host.showTravelers?.();const field=$('#group-people');
      field.focus({preventScroll:true});field.scrollIntoView?.({block:'center',behavior:'instant'});
    };
    $('#group-close-editor').onclick=safe(async()=>{if(mealSaving||saving||discarding)return;if(reading)throw new Error('Espera a que termine la lectura.');stash(true);await cacheTail;$('#group-meal-dialog').close();editor=null;},'#group-meal-message');
    $('#group-meal-dialog').oncancel=event=>{event.preventDefault();$('#group-close-editor').click();};
    $('#group-save-draft').onclick=safe(()=>saveMeal(false),'#group-meal-message');$('#group-close-meal').onclick=safe(()=>saveMeal(true),'#group-meal-message');
    $('#group-units-edit').onclick=()=>finishConceptClose(false);
    $('#group-units-close').onclick=()=>finishConceptClose(true);
    $('#group-units-dialog').oncancel=event=>{event.preventDefault();finishConceptClose(pendingConceptClose?.mode==='sharing');};
    $('#group-cancel-meal').onclick=safe(cancelMeal,'#group-meal-message');
    $('#group-add-item').onclick=()=>{const item={id:uid(),name:'',quantity:1,amountCents:null,common:false,shares:{},participantsConfirmed:false};editor.meal.items.push(item);openConcepts.add(item.id);renderItems();stash();};
    $('#group-meal-form').onsubmit=event=>event.preventDefault();
    $('#group-meal-form').oninput=event=>{
      if(!editor)return;const element=event.target;
      if(element.dataset.groupItemConfirm)return;
      const fields={'group-meal-name':'name','group-meal-date':'date','group-meal-time':'time','group-meal-total':'totalCents','group-meal-payer':'payerId','group-meal-account':'accountId','group-meal-text':'ocrText'};
      if(casualMode&&(element.id==='group-kind'||element.id==='group-custom-kind')){
        const custom=$('#group-kind').value==='Varias';
        $('#group-custom-kind-label').hidden=!custom;
        editor.meal.customKind=custom;
        editor.meal.kind=custom?($('#group-custom-kind').value.trim()||'Varias'):$('#group-kind').value;
      }
      if(element.id==='group-category'){
        editor.meal.expenseCatId=Number(element.value)||null;
        editor.meal.expenseSubcatId=null;
        tripSubcategories(editor.meal);
      }
      if(element.id==='group-subcategory')editor.meal.expenseSubcatId=Number(element.value)||null;
      if(element.id==='group-trip-concept')editor.meal.kind=element.value;
      if(element.id==='group-city'){
        const city=(host.getState().lugares||[]).find(place=>String(place.id)===element.value);
        editor.meal.ciudadId=city?.id||null;
        editor.meal.paisId=city?.parentId||null;
      }
      if(fields[element.id])editor.meal[fields[element.id]]=element.id==='group-meal-total'?readCents(element.value):element.id==='group-meal-account'?(Number(element.value)||null):element.value;
      const item=editor.meal.items.find(item=>item.id===element.closest('[data-group-item]')?.dataset.groupItem);
      if(item&&element.dataset.itemField){const field=element.dataset.itemField;item[field]=field==='amountCents'?readCents(element.value):field==='quantity'?Number(element.value):field==='common'?element.checked:element.value;if(field==='name'&&!Object.values(item.shares||{}).some(value=>Number(value)>0))item.common=api().sharedByDefault(item.name);if(field==='quantity'||field==='name'||field==='common')item.participantsConfirmed=false;}
      const resetEqualShare=Boolean(item?.equalShareConfirmed&&element.dataset.itemDiner);
      if(resetEqualShare){item.shares=Object.fromEntries(Object.entries(itemShares(item,editor.meal)).map(([id,value])=>[id,Number(value)>0?1:0]));item.common=false;item.equalShareConfirmed=false;}
      if(item&&element.dataset.itemPerson)item.equalShareConfirmed=false;
      if(item&&element.dataset.itemField==='quantity'&&Number(element.value)!==1)item.equalShareConfirmed=false;
      if(item&&(element.dataset.itemPerson||element.dataset.itemDiner)){item.shares={...itemShares(item,editor.meal)};item.common=false;item.mode='weights';item.participantsConfirmed=false;}
      if(item&&element.dataset.itemPerson){item.shares||={};item.shares[element.dataset.itemPerson]=api().parsePortion(element.value);}
      if(item&&element.dataset.itemDiner){
        item.shares||={};item.shares[element.dataset.itemDiner]=element.checked?1:0;
        element.closest('[data-group-item]').querySelectorAll('[data-item-person]').forEach(input=>{if(resetEqualShare||input.dataset.itemPerson===element.dataset.itemDiner)input.value=String(item.shares[input.dataset.itemPerson]||0);});
      }
      if(item&&element.dataset.itemPerson)element.closest('[data-group-item]').querySelectorAll('[data-item-diner]').forEach(input=>{if(input.dataset.itemDiner===element.dataset.itemPerson)input.checked=api().parsePortion(element.value)>0;});
      if(item)refreshConceptRow(element);
      if(element.id!=='group-meal-reviewed')$('#group-meal-reviewed').checked=false;
      preview();stash();
    };
    $('#group-meal-form').onchange=event=>{const element=event.target;if(element.dataset.groupItemConfirm){const concept=conceptGroups(editor.meal.items).find(group=>group.id===element.dataset.groupItemConfirm);if(concept){if(element.checked&&!openConcepts.has(concept.id)){concept.items.forEach(item=>item.participantsConfirmed=false);openConcepts.add(concept.id);renderItems();stash();}else if(element.checked)closeConcept(concept.id);else{concept.items.forEach(item=>item.participantsConfirmed=false);stash();}}return;}if(element.dataset.groupAttendee){const id=element.dataset.groupAttendee;editor.meal.attendees=element.checked?[...new Set([...editor.meal.attendees,id])]:editor.meal.attendees.filter(value=>value!==id);editor.meal.items.forEach(item=>item.participantsConfirmed=false);$('#group-meal-reviewed').checked=false;$('#group-meal-payer').innerHTML=options(ordered(editor.group.participants.filter(p=>p.active||editor.meal.attendees.includes(p.id)||p.id===editor.meal.payerId)),editor.meal.payerId,'Quién adelantó el dinero');renderItems();stash();}else if(element.dataset.itemField==='quantity')renderItems();else if(element.dataset.itemField==='name'){const editing=editor;setTimeout(()=>{if(editor===editing)renderItems();},0);}};
    $('#group-meal-items').onclick=safe(event=>{
      const button=event.target.closest('button');if(!button)return;
      if(button.dataset.groupItemValidate){closeConcept(button.dataset.groupItemValidate);return;}
      if(button.dataset.groupItemToggle){
        const row=button.closest('.group-concept'),details=row.querySelector('.group-concept-details'),expanded=details.hidden;
        if(!expanded){closeConcept(button.dataset.groupItemToggle);return;}
        details.hidden=false;button.setAttribute('aria-expanded','true');
        button.setAttribute('aria-label','Plegar '+row.querySelector('.group-concept-name').textContent);
        button.querySelector('span').textContent='−';openConcepts.add(button.dataset.groupItemToggle);
        return;
      }
      if(button.dataset.groupItemSelect){
        const item=editor.meal.items.find(value=>value.id===button.closest('[data-group-item]')?.dataset.groupItem);
        if(!item)return;
        item.common=false;item.mode='weights';item.shares=button.dataset.groupItemSelect==='all'?Object.fromEntries(editor.meal.attendees.map(id=>[id,1])):{};
        item.participantsConfirmed=false;$('#group-meal-reviewed').checked=false;renderItems();stash();return;
      }
      if(button.dataset.groupItemMerge){
        const concept=conceptGroups(editor.meal.items).find(group=>group.id===button.dataset.groupItemMerge);if(!concept)return;
        const merged=api().regroupUnits(concept.items,editor.meal.attendees);
        if(merged.needsReset&&!confirm('Hay unidades con un reparto incompleto o no válido. Se conservarán la cantidad y el importe total, pero tendrás que seleccionar de nuevo los comensales de este concepto. ¿Agrupar unidades?'))return;
        const ids=new Set(concept.items.map(item=>item.id)),first=editor.meal.items.findIndex(item=>ids.has(item.id));
        editor.meal.items=editor.meal.items.filter(item=>!ids.has(item.id));editor.meal.items.splice(first,0,merged.item);
        openConcepts.add(String(merged.item.id));$('#group-meal-reviewed').checked=false;renderItems();stash();
        message(merged.needsReset?'Unidades agrupadas. Selecciona de nuevo los comensales de este concepto.':'Unidades agrupadas en un único reparto, conservando el importe. Revisa los comensales.',false,'#group-meal-message');return;
      }
      const id=button.dataset.groupItemRemove||button.dataset.groupItemExpand;
      const index=editor.meal.items.findIndex(item=>item.id===id);if(index<0)return;
      if(button.dataset.groupItemExpand){
        const expanded=api().expandUnits([editor.meal.items[index]]).map(item=>({...item,id:uid(),participantsConfirmed:false}));
        if(editor.meal.items.length-1+expanded.length>500)throw new Error('No se pueden superar 500 platos o unidades en una comida.');
        editor.meal.items.splice(index,1,...expanded);
        const concept=conceptGroups(editor.meal.items).find(group=>group.items.some(item=>item.id===expanded[0].id));if(concept)openConcepts.add(concept.id);
        message('Unidades desglosadas sin cambiar el total. Revisa los comensales de cada plato.',false,'#group-meal-message');
      }else editor.meal.items.splice(index,1);
      $('#group-meal-reviewed').checked=false;renderItems();stash();
    },'#group-meal-message');
    $('#group-meal-ticket').onclick=safe(async event=>{
      const button=event.target.closest('[data-group-ticket-action]');if(!button||!editor)return;
      if(reading)throw new Error('Espera a que termine la lectura.');
      const photos=api().ticketPhotos(editor.meal).slice(),index=Number(button.dataset.ticketIndex),action=button.dataset.groupTicketAction;
      if(!Number.isInteger(index)||!photos[index])return;
      if(action==='rotate-left'||action==='rotate-right'){
        reading=true;
        const controls=['#group-meal-file','#group-ocr','#group-ai-read','#group-ai-read-confirm','#group-save-draft','#group-close-meal','#group-cancel-meal'];
        controls.forEach(selector=>$(selector).disabled=true);all('#group-meal-ticket button').forEach(control=>control.disabled=true);
        message('Girando foto…',false,'#group-meal-message');
        try{photos[index]=await rotatePhoto(photos[index],action==='rotate-left'?'left':'right');updatePhotos(photos);message('Foto girada. Vuelve a leer el ticket si ya habías obtenido una propuesta.',false,'#group-meal-message');}
        finally{reading=false;controls.forEach(selector=>$(selector).disabled=false);setAIReadDisabled(!aiEnabled);renderTicket();}
        return;
      }
      if(action==='remove')photos.splice(index,1);
      else{const destination=index+(action==='up'?-1:1);if(destination<0||destination>=photos.length)return;[photos[index],photos[destination]]=[photos[destination],photos[index]];}
      updatePhotos(photos);message('Fotos actualizadas. Revisa el orden y vuelve a leer el ticket si ya habías obtenido una propuesta.',false,'#group-meal-message');
    },'#group-meal-message');
    $('#group-camera-open').onclick=()=>{if(editor&&!reading)root.TicketCameraUI.open('group');};
    $('#group-ticket-camera').onchange=event=>$('#group-meal-file').onchange(event);
    $('#group-meal-file').onchange=safe(async event=>{
      if(!editor||reading)return;
      const input=event.target;
      reading=true;
      const controls=['#group-meal-file','#group-ocr','#group-ai-read','#group-ai-read-confirm','#group-save-draft','#group-close-meal','#group-cancel-meal'];
      controls.forEach(selector=>$(selector).disabled=true);all('#group-meal-ticket button').forEach(button=>button.disabled=true);
      message('Cargando las fotos del ticket…',false,'#group-meal-message');
      try{
        const old=api().ticketPhotos(editor.meal),selected=Number(input.files?.length||0);
        if(selected>8)throw new Error('Selecciona como máximo 8 fotos del mismo ticket.');
        const loaded=await host.readTicket(input),files=Array.isArray(loaded)?loaded:loaded?[loaded]:[];
        if(!files.length){message('No se ha seleccionado una foto nueva.',false,'#group-meal-message');return;}
        if(files.some(file=>!/^data:image\/(jpeg|png|webp);base64,/i.test(file?.data||'')))throw new Error('No se pudo cargar una fotografía. Selecciona imágenes JPEG, PNG o WebP.');
        const photos=old.slice();let repeated=0;
        for(const file of files){if(photos.some(photo=>photo.data===file.data)){repeated++;continue;}photos.push({data:file.data,name:file.name,type:file.type});}
        if(photos.length>8)throw new Error('Se admiten hasta 8 fotos del mismo ticket. Quita alguna antes de añadir más.');
        updatePhotos(photos);
        message(`${photos.length===1?'Foto cargada':'Fotos cargadas'}: ${photos.length===1?photos[0].name:photos.length+' fotos del mismo ticket'}.${repeated?' Se han omitido '+repeated+' fotos idénticas.':''} Revisa el orden de arriba abajo y lee el ticket completo.`,false,'#group-meal-message');
      }finally{input.value='';reading=false;controls.forEach(selector=>$(selector).disabled=false);setAIReadDisabled(!aiEnabled);renderTicket();}
    },'#group-meal-message');
    $('#group-ocr').onclick=safe(extract,'#group-meal-message');
    $('#group-ai-toggle-code').onclick=()=>showAICode($('#group-ai-code').dataset.accessCode==='hidden');
    $('#group-ai-code').oninput=$('#group-ai-code').onchange=()=>{access.save($('#group-ai-code').value);};
    access.subscribe(({reason})=>{
      if(reason==='forget'||reason==='external'||document.activeElement!==$('#group-ai-code'))$('#group-ai-code').value=access.get();
      if(!access.get()){$('#group-ai-access-entry').hidden=false;$('#group-ai-access-saved').hidden=true;}
      $('#group-ai-code-status').textContent=access.description();
    });
    $('#group-ai-change-code').onclick=()=>{showAICode(false);$('#group-ai-access-entry').hidden=false;$('#group-ai-access-saved').hidden=true;$('#group-ai-code').focus();};
    $('#group-ai-forget-code').onclick=()=>{access.forget();restoreAICode();};
    $('#group-ai-read').onclick=safe(()=>{
      if(!$('#group-ai-consent').checked||!($('#group-ai-code').value.trim()||access.get())){
        $('#group-ai-panel').open=true;
        const field=$('#group-ai-consent').checked?$('#group-ai-code'):$('#group-ai-consent');
        field.scrollIntoView?.({block:'center'});field.focus();
      }
      return extract(true);
    },'#group-meal-message');
    $('#group-ai-read-confirm').onclick=$('#group-ai-read').onclick;
    const propose=replace=>async()=>{try{parseText(replace);}catch(error){message(error.message||String(error),true,'#group-meal-message');}showParseFeedback();};
    $('#group-parse-text').onclick=propose(false);
    $('#group-parse-confirm').onclick=propose(true);
    $('#group-parse-keep').onclick=()=>{$('#group-parse-replace').hidden=true;message('Se conservan los conceptos actuales.',false,'#group-meal-message');showParseFeedback();};
    $('#group-content').onclick=safe(async event=>{
      const button=event.target.closest('button');if(!button)return;const group=current();
      if(button.dataset.groupToggle){const key=String(trip().id)+'|'+button.dataset.groupToggle;if(openMeals.has(key))openMeals.delete(key);else openMeals.add(key);render();all('[data-group-toggle]').find(value=>value.dataset.groupToggle===button.dataset.groupToggle)?.focus({preventScroll:true});return;}
      if(button.dataset.groupEdit)return openMeal(button.dataset.groupEdit);
      if(button.dataset.copyCasual){const meal=group.meals.find(m=>m.id===button.dataset.copyCasual);const total=api().allocation(meal).totals[group.selfId]||0;const advanced=meal.payerId===group.selfId?meal.totalCents:0;await navigator.clipboard.writeText(api().summary(group,meal)+'\nMi consumo: '+api().money(total)+' · Mi adelanto: '+api().money(advanced));message('Resumen copiado.');return;}
      if(casualMode&&button.dataset.groupDelete){
        const id=button.dataset.groupDelete;
        if(!confirm('¿Borrar esta cena y sus devoluciones?'))return;
        group.meals=group.meals.filter(m=>m.id!==id);group.settlements=group.settlements.filter(p=>p.mealId!==id);
        group.participants=group.participants.filter(p=>(presetMode&&p.active)||api().participantInUse(group,p.id));
        const sourceId=trip().id;
        await commit(group);
        const draft=await host.readDraft(sourceId);if(draft?.meal.id===id)await host.clearDraft(sourceId);
        return;
      }
      if(button.dataset.groupDelete){if(!confirm('Eliminar este borrador de comida?'))return;group.meals=group.meals.filter(meal=>meal.id!==button.dataset.groupDelete);return commit(group);}
      if(button.dataset.groupVoid){const payment=group.settlements.find(payment=>payment.id===button.dataset.groupVoid);const reason=prompt('Motivo de la anulación (se conserva el registro):');if(!reason?.trim())return;payment.voided=true;payment.voidReason=reason.trim();return commit(group);}
      if(button.dataset.groupShare){const meal=group.meals.find(meal=>meal.id===button.dataset.groupShare);await host.share(api().summary(group,meal));message('Resumen preparado para compartir.');return;}
      if(button.dataset.groupReceipt){const meal=group.meals.find(meal=>meal.id===button.dataset.groupReceipt);return openReceipt(group,meal);}
      if(button.dataset.groupPaymentEdit){const payment=group.settlements.find(payment=>payment.id===button.dataset.groupPaymentEdit);const meal=group.meals.find(meal=>meal.id===payment?.mealId);if(!meal)throw new Error('La comida ya no existe.');return openPayment(group,meal,payment.id);}
      if(button.dataset.groupCollect){const meal=group.meals.find(meal=>meal.id===button.dataset.groupCollect);return openPayment(group,meal);}
    });
    $('#group-payment-from').onchange=paymentAmount;
    const openSummary=safe(event=>{
      const id=event.target.closest('[data-summary-person]')?.dataset.summaryPerson;
      if(!id||$('#group-receipt-dialog').open)return;
      const group=current(),meal=group.meals.find(m=>m.status==='closed'&&m.attendees.includes(id));
      if(meal)return openReceipt(group,meal,id);
    });
    $('#group-balances').onclick=openSummary;
    $('#group-balances').ondblclick=openSummary;
    $('#receipt-edit-open').onclick=safe(()=>{
      const meal=receiptGroup.meals.find(m=>m.id===$('#receipt-edit-choice').value),id=$('#group-receipt-person').value;
      if(!meal)return;
      const before=api().personalReceipt(receiptGroup,meal,id).totalCents;
      $('#personal-edit-title').textContent=name(receiptGroup,id)+' · '+meal.name;
      $('#personal-before').textContent='Su importe actual: '+api().money(before);
      $('#personal-amount').value=amount(before);$('#personal-treatment').value='';
      $('#personal-treatment option[value="self"]').disabled=id===receiptGroup.selfId||!meal.attendees.includes(receiptGroup.selfId);
      $('#personal-message').textContent='';$('#personal-edit-dialog').showModal();
    });
    $('#personal-cancel').onclick=()=>$('#personal-edit-dialog').close();
    $('#personal-edit-form').onsubmit=safe(async event=>{
      event.preventDefault();
      const group=api().normalize(JSON.parse(JSON.stringify(receiptGroup))),id=$('#group-receipt-person').value;
      const meal=group.meals.find(m=>m.id===$('#receipt-edit-choice').value);
      const corrected=api().cents($('#personal-amount').value),delta=corrected-api().personalReceipt(group,meal,id).totalCents;
      if(corrected<0)throw new Error('El importe debe ser positivo o cero.');
      if(!delta){$('#personal-edit-dialog').close();return;}
      const treatment=$('#personal-treatment').value;
      if(!['self','ticket'].includes(treatment))throw new Error('Elige cómo contabilizar la diferencia.');
      const changes={...meal.personalCorrections};
      changes[id]=(changes[id]||0)+delta;
      if(treatment==='self'){
        if(!meal.attendees.includes(group.selfId)||id===group.selfId)throw new Error('No puedes compensar esta corrección en tu parte.');
        changes[group.selfId]=(changes[group.selfId]||0)-delta;
      }else meal.totalCents+=delta;
      meal.personalCorrections=changes;
      api().validate(group);await commit(group,receiptGroup.revision);
      receiptGroup=current();receiptMeal=receiptGroup.meals.find(m=>m.id===receiptMeal.id);
      $('#personal-edit-dialog').close();await renderReceipt();
    },'#personal-message');
    $('#receipt-scope').onchange=safe(()=>{$('#receipt-day-label').hidden=$('#receipt-scope').value!=='day';$('#receipt-detail').checked=false;updateReceiptExpenses();return renderReceipt();},'#group-receipt-message');
    $('#receipt-day').onchange=safe(()=>{updateReceiptExpenses();return renderReceipt();},'#group-receipt-message');
    $('#receipt-detail').onchange=safe(renderReceipt,'#group-receipt-message');
    $('#group-receipt-person').onchange=safe(renderReceipt,'#group-receipt-message');
    $('#group-receipt-close').onclick=()=>$('#group-receipt-dialog').close();
    $('#group-receipt-dialog').onclose=()=>{receiptSequence++;receiptFiles=[];};
    $('#group-receipt-share').onclick=safe(async()=>{if(receiptFiles.length)message(await (host.shareReceipt||root.TravelGroupReceipt.share)(receiptFiles),false,'#group-receipt-message');},'#group-receipt-message');
    let previewUrls=[];
    $('#group-receipt-download').onclick=safe(()=>{
      if(!receiptFiles.length)return;
      previewUrls=receiptFiles.map(file=>URL.createObjectURL(file));
      $('#preview-pages').innerHTML=previewUrls.map((url,i)=>`<img src="${esc(url)}" alt="Justificante, página ${i+1}">`).join('');
      $('#preview-status').textContent='';$('#receipt-preview-dialog').showModal();
    },'#group-receipt-message');
    $('#preview-close').onclick=()=>$('#receipt-preview-dialog').close();
    $('#receipt-preview-dialog').onclose=()=>{previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];$('#preview-pages').replaceChildren();};
    $('#preview-send').onclick=safe(async()=>{$('#preview-status').textContent=await (host.shareReceipt||root.TravelGroupReceipt.share)(receiptFiles);},'#preview-status');
    $('#receipt-settle').onclick=$('#receipt-collect').onclick=safe(event=>{
      const id=$('#group-receipt-person').value,scope=$('#receipt-scope').value;
      const meal=receiptMeals().find(m=>m.payerId===receiptGroup.selfId&&api().mealPayments(receiptGroup,m).some(r=>r.id===id&&r.remaining>0));
      if(!meal)return;
      $('#group-receipt-dialog').close();openPayment(receiptGroup,meal);
      $('#group-scope').value=scope;$('#group-scope').onchange();
      $('#group-payment-from').value=id;$('#group-payment-from').disabled=true;$('#group-scope').disabled=true;paymentAmount();
      if(event.currentTarget.id==='receipt-settle'){
        $('#group-final').checked=true;$('#group-payment-amount').value='0.00';paymentAccountState();
        $('#group-payment-title').textContent='Liquidar deuda de '+name(receiptGroup,id);
        $('#group-payment-context').textContent='Introduce lo que has recibido ahora. Con 0 € asumes todo lo pendiente.';
        $('#group-payment-save').textContent='Liquidar deuda';
      }
    },'#group-receipt-message');
    $('#group-payment-amount').oninput=paymentAccountState;$('#group-final').onchange=paymentAccountState;
    $('#group-payment-close').onclick=()=>$('#group-payment-dialog').close();
    $('#group-payment-form').onsubmit=safe(async event=>{
      event.preventDefault();
      const group=api().normalize(paymentGroup),meal=group.meals.find(meal=>meal.id===$('#group-payment-meal').value);
      if(!meal)throw new Error('La comida ya no existe.');
      const previous=paymentId?group.settlements.find(payment=>payment.id===paymentId&&!payment.voided):null;
      if(paymentId&&!previous)throw new Error('Esta devolución ya no se puede editar.');
      const payment={...previous,id:previous?.id||uid(),mealId:meal.id,fromId:$('#group-payment-from').value,toId:meal.payerId,amountCents:api().cents($('#group-payment-amount').value),date:$('#group-payment-date').value,accountId:Number($('#group-payment-account').value)||null};
      if(previous)group.settlements[group.settlements.indexOf(previous)]=payment;
      else {
        const entries=scopedMeals(meal).map(entry=>({entry,due:paymentRows(entry).find(row=>row.id===payment.fromId)?.remaining||0})).filter(row=>row.due>0);
        const pending=sum(entries,'due'),received=payment.amountCents;
        const final=$('#group-final').checked&&meal.payerId===group.selfId;
        if(received>pending)throw new Error('El cobro supera el saldo pendiente.');
        if(!pending||received<0||(!received&&!final))throw new Error('Revisa el importe y el saldo pendiente.');
        if(final&&received<pending&&!confirm('Recibes '+api().money(received)+' y asumes '+api().money(pending-received)+'. ¿Cerrar este saldo?'))return;
        let left=received;
        for(const {entry,due} of entries){
          const paid=Math.min(left,due);
          if(paid)group.settlements.push({...payment,id:uid(),mealId:entry.id,amountCents:paid});
          if(final&&due>paid)group.settlements.push({...payment,id:uid(),mealId:entry.id,kind:'assumed',accountId:null,amountCents:due-paid});
          left-=paid;
        }
      }
      await commit(group,Number($('#group-payment-dialog').dataset.revision),Number($('#group-payment-dialog').dataset.tripId));
      $('#group-payment-dialog').close();message(previous?'Devolución corregida.':'Devolución registrada.');
    },'#group-payment-message');
    render();
  }
  async function openMealForTrip(tripId,mealId){
    const selectedTrip=host.getState().viajes.find(value=>Number(value.id)===Number(tripId));
    if(!selectedTrip||!api().normalize(selectedTrip.group).meals.some(meal=>meal.id===mealId))throw new Error('La comida vinculada no está disponible.');
    presetMode=false;casualMode=false;await host.selectTrip(selectedTrip.id);host.showGroup?.();
    openMeals.add(String(selectedTrip.id)+'|'+mealId);render();
    return openMeal(mealId,false,false,host.showExpenses);
  }
  function openCollection(tripId,mealId){
    const selectedTrip=host.getState().viajes.find(value=>Number(value.id)===Number(tripId));
    const group=api().normalize(selectedTrip?.group),meal=group.meals.find(value=>value.id===mealId&&value.status==='closed');
    if(!selectedTrip||!meal)throw new Error('La comida vinculada no está disponible.');
    return openPayment(group,meal,null,selectedTrip);
  }
  async function acceptCameraPhoto(file,stillCurrent,metadata){
    const active=editor;
    if(!active||reading||!stillCurrent())throw new Error('Vuelve a abrir la cámara de este gasto.');
    const photos=api().ticketPhotos(active.meal);
    if(photos.length>=8)throw new Error('Se admiten hasta 8 fotos del mismo ticket.');
    const [photo]=await host.readTicket({files:[file]});
    if(active!==editor||!stillCurrent())throw new Error('El gasto ha cambiado.');
    updatePhotos([...photos,photo]);
    if(metadata?.point){active.meal.ticketLocation=metadata.point;stash();}
  }
  root.TravelGroupUI={mount,render,openMealForTrip,openCollection,acceptCameraPhoto};
})(globalThis);
