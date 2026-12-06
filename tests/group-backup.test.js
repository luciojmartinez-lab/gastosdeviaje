import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('restaurar una comida de Playa conserva el resto del grupo y las cenas independientes',async()=>{
  const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const app=read('app.bundle.js');
  const ctx=vm.createContext({state:{},APP_VERSION:'test'});
  vm.runInContext(read('group-meals.js'),ctx);
  vm.runInContext(app.slice(app.indexOf('function groupBackupChoices'),app.indexOf('function buildBackupData')),ctx);
  const meal=id=>({id,name:id,status:'draft',currency:'EUR',attendees:['yo'],items:[]});
  const group=ctx.TravelGroup.normalize({selfId:'yo',participants:[{id:'yo',name:'Yo'}],meals:[meal('primera'),meal('segunda')]});
  const root=ctx.TravelGroup.normalize({...group,meals:[meal('puntual')],presetGroups:[{id:-2,nombre:'Playa',group}]});
  ctx.state.casualMeals=root;
  ctx.saveCasualGroup=async(expected,next)=>{assert.equal(expected,0);ctx.state.casualMeals=next};
  const data=ctx.exportGroupChoice(JSON.stringify([-2,'primera']));
  data.group.meals[0].name='Restaurada';
  await ctx.restoreGroupChoice(data);
  const stored=ctx.state.casualMeals;
  assert.equal(stored.meals[0].name,'puntual');
  assert.equal(stored.presetGroups[0].group.meals.length,2);
  assert.equal(stored.presetGroups[0].group.meals.find(m=>m.id==='primera').name,'Restaurada');
  assert.equal(stored.presetGroups[0].group.meals.find(m=>m.id==='segunda').name,'segunda');
});

