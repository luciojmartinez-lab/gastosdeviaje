import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('la copia anual selecciona viajes por inicio y comidas independientes por fecha',()=>{
  const source=fs.readFileSync(new URL('../app.bundle.js',import.meta.url),'utf8');
  const trips=[{id:1,fechaInicio:'2026-12-30',fechaFin:'2027-01-03'},{id:2,fechaInicio:'2027-08-18'}];
  const context=vm.createContext({
    state:{viajes:trips},APP_VERSION:'test', getTripYear:t=>t.fechaInicio.slice(0,4),
    groupBackupChoices:()=>['2025-11-03','2026-01-14'].map(date=>({meal:{date}})),
    groupBackupKey:c=>c.meal.date,exportGroupChoice:date=>({date}),
    buildTripBackupData:id=>({viajes:trips.filter(t=>t.id===id),gastos:[{id,viajeId:id}],cuentas:[],viajeDocumentos:[],blogEntries:[],timelineDays:[],transferencias:[]})
  });
  vm.runInContext(source.slice(source.indexOf('function annualBackupYears'),source.indexOf('async function restoreAnnualBackup')),context);
  assert.deepEqual(Array.from(context.annualBackupYears()),['2027','2026','2025']);
  const backup=context.buildAnnualBackup('2026');
  assert.deepEqual(Array.from(backup.viajes,t=>t.id),[1]);
  assert.deepEqual(Array.from(backup.meals,m=>m.date),['2026-01-14']);
  assert.equal(backup.viajes[0].fechaFin,'2027-01-03');
  assert.throws(()=>context.buildAnnualBackup('2024'));
});
