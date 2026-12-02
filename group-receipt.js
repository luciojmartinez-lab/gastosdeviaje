/* Local images: no receipt data is sent to a server to create or preview them. */
(function(root){
  'use strict';
  const money=value=>root.TravelGroup.money(value);
  function wrap(context,text,width){
    const lines=[];let line='';
    for(const char of String(text).replace(/[\r\n\t]+/g,' ')){
      if(line&&context.measureText(line+char).width>width){lines.push(line.trimEnd());line='';}
      line+=char;
    }
    if(line||!lines.length)lines.push(line.trimEnd());return lines;
  }
  function layout(receipt,context){
    const pages=[];let rows=[],height=0;
    context.font='20px sans-serif';
    const nameWidth=635-Math.max(80,...receipt.rows.map(row=>Math.min(100,context.measureText(money(row.amountCents)).width)))-16;
    for(const row of receipt.rows){
      const rowHeight=42;
      if(rows.length&&height+rowHeight+(row.newDay&&row.dayLabel?46:0)>1500){pages.push(rows);rows=[];height=0;}
      const heading=(row.newDay||!rows.length)?row.dayLabel:'';
      rows.push({...row,heading,nameWidth,height:rowHeight+(heading?46:0)});height+=rows[rows.length-1].height;
    }
    pages.push(rows);return pages;
  }
  async function createFiles(receipt){
    const measure=root.document.createElement('canvas').getContext('2d');
    if(!measure)throw new Error('No se pudo preparar la imagen del justificante.');
    const pages=layout(receipt,measure),files=[];
    for(let index=0;index<pages.length;index++){
      const rows=pages[index],last=index===pages.length-1,canvas=root.document.createElement('canvas');
      measure.font='bold 28px sans-serif';const title=wrap(measure,receipt.participantName+' · '+receipt.mealName,860);
      measure.font='24px sans-serif';const payer=wrap(measure,'Pagó: '+receipt.payerName,860);
      const header=105+title.length*34+payer.length*26;
      canvas.width=960;canvas.height=header+rows.reduce((sum,row)=>sum+row.height,0)+(last?270+(receipt.summary?.length?46+40*receipt.summary.length:0):100);
      const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);
      
      context.fillStyle='#172033';context.font='bold 28px sans-serif';let y=38;
      title.forEach(line=>{context.fillText(line,50,y);y+=34;});
      context.font='24px sans-serif';context.fillStyle='#526174';if(pages.length>1)context.fillText((index+1)+' / '+pages.length,830,38);
      payer.forEach(line=>{context.fillText(line,50,y);y+=26;});y=header-40;
      const pair=(label,value,bold=false,x=910)=>{context.fillStyle='#172033';context.font=(bold?'bold ':'')+'22px sans-serif';context.textAlign='left';context.fillText(label,50,y);context.textAlign='right';context.fillText(money(value),x,y);context.textAlign='left';};
      context.font='bold 22px sans-serif';context.fillText('Concepto',50,y);context.textAlign='right';context.fillText('Importe',685,y);context.fillText('Pagado',798,y);context.fillText('Me debe',910,y);context.textAlign='left';y+=46;
      for(const row of rows){
        context.lineWidth=row.newDay?4:1;context.strokeStyle=row.newDay?'#60748a':'#dae2ed';context.beginPath();context.moveTo(50,y-34);context.lineTo(910,y-34);context.stroke();
        if(row.heading){context.font='bold 22px sans-serif';context.fillText(row.heading,50,y);y+=46;}
        context.font=row.dayTotal?'bold 20px sans-serif':'20px sans-serif';context.textAlign='left';context.fillText(String(row.label).replace(/\s+/g,' '),50,y,row.nameWidth);context.textAlign='right';context.fillText(money(row.amountCents),685,y,100);if(row.paid!=null)context.fillText(money(row.paid),798,y,100);if(row.owed!=null)context.fillText(money(row.owed),910,y,100);context.textAlign='left';y+=row.height-(row.heading?46:0);
      }
      if(last){
        if(rows[rows.length-1]?.dayTotal){
          context.lineWidth=3;context.strokeStyle='#60748a';
          context.beginPath();context.moveTo(50,y-20);context.lineTo(910,y-20);context.stroke();
        }
        y+=12;pair('Total consumido',receipt.totalCents,true,685);context.textAlign='right';context.fillText(money(receipt.paidCents),798,y);if(receipt.owedCents!=null)context.fillText(money(receipt.owedCents),910,y);context.textAlign='left';y+=48;
        pair(receipt.coveredLabel||(receipt.isPayer?'Cubierto por ti':'Ya devuelto'),receipt.paidCents,false,798);y+=48;
        pair('Pendiente',receipt.remainingCents,true);y+=64;
        if(receipt.summary?.length){
          context.lineWidth=3;context.strokeStyle='#60748a';context.beginPath();context.moveTo(50,y-35);context.lineTo(910,y-35);context.stroke();
          context.font='bold 22px sans-serif';context.fillText('Resumen',50,y);y+=46;
          for(const row of receipt.summary){pair(row.label,row.amount,false,685);y+=40;}
        }
      }else y+=25;
      context.font='22px sans-serif';context.fillStyle='#526174';context.fillText(last?'Justificante de gastos de grupo.':'Continúa en la siguiente imagen.',50,y);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('No se pudo crear la imagen. Vuelve a abrir el justificante.');
      const slug=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,55)||'comida';
      files.push(new root.File([blob],`justificante-${slug(receipt.participantName)}-${slug(receipt.mealName)}${pages.length>1?'-'+(index+1):''}.png`,{type:'image/png'}));
    }
    return files;
  }
  function download(files){
    for(const file of files){const url=root.URL.createObjectURL(file),link=root.document.createElement('a');link.href=url;link.download=file.name;root.document.body.appendChild(link);link.click();link.remove();setTimeout(()=>root.URL.revokeObjectURL(url),30000);}
  }
  async function share(files){
    if(!files?.length)throw new Error('Espera a que termine de prepararse la imagen.');
    if(typeof root.navigator.share!=='function'||(root.navigator.canShare&&!root.navigator.canShare({files}))){download(files);return 'Imagen descargada. Puedes adjuntarla en WhatsApp.';}
    try{await root.navigator.share({files});return 'Se ha cerrado el menú de compartir.';}
    catch(error){if(error.name==='AbortError')return 'No se ha compartido el justificante.';throw new Error('No se pudo abrir el menú de compartir. Puedes usar Descargar imagen y adjuntarla en WhatsApp.');}
  }
  root.TravelGroupReceipt={createFiles,download,share,layout};
})(globalThis);
