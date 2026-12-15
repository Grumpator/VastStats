const DAY=86400000;
export function projectedDayEarnings(day,earned,rate,now=Date.now()){
  if(!Number.isFinite(earned)||!Number.isFinite(rate)||rate<0)return null;
  if(day!==new Date(now).toISOString().slice(0,10))return null;
  const hoursLeft=(Date.parse(day+'T00:00Z')+DAY-now)/3600000;
  return earned+hoursLeft*rate;
}
export const earningsSources=[{key:'computeUsd',label:'GPU',color:'#34845c'},{key:'bandwidthUsd',label:'Bandwidth',color:'#7b71b8'},{key:'storageUsd',label:'Storage',color:'#d4a13c'},{key:'totalUsd',label:'Total',color:'#253d32'}];
const palette=['#34845c','#7b71b8','#d4a13c','#579bac','#b9757a','#7f9551','#b48b60','#7494c6'];
export const gpuKey=model=>model?'gpu:'+model:'gpu-unknown';
export function gpuGroups(devices){
  const groups=new Map();
  for(const device of devices){
    const key=gpuKey(device.gpuModel);
    if(!groups.has(key))groups.set(key,{deviceKey:key,name:device.gpuModel||'Unknown GPU',members:[]});
    groups.get(key).members.push(device);
  }
  return [...groups.values()].sort((a,b)=>(a.deviceKey==='gpu-unknown')-(b.deviceKey==='gpu-unknown')||a.name.localeCompare(b.name));
}
export function earningsDefinitions(mode,devices=[]){
  return mode==='source'?earningsSources:devices.map((d,i)=>({key:d.deviceKey,label:d.name,color:palette[i%palette.length],daily:d.daily})).concat({key:'totalUsd',label:'Fleet total',color:'#253d32'});
}
export function rangeTotal(rows,field,range){
  let total=null;
  for(const row of rows)if(row.day>=range.from&&row.day<=range.to&&Number.isFinite(row[field]))total=(total??0)+row[field];
  return total;
}
export function reportedDayHours(day,checkedAt){
  const elapsed=Date.parse(checkedAt)-Date.parse(day+'T00:00Z');
  return Math.max(0,Math.min(DAY,elapsed))/3600000;
}
export function rankedPoints(series,index){
  return series.map(s=>({label:s.label,color:s.color,value:s.points[index]?.value??null})).sort((a,b)=>(b.value??-Infinity)-(a.value??-Infinity));
}
export function chartDateRange(preset,{from,to,availableFrom,now=Date.now()}={}){
  const today=new Date(now).toISOString().slice(0,10),last=Date.parse(today+'T00:00Z');
  let start=preset==='custom'?from:preset==='year'?today.slice(0,4)+'-01-01':new Date(last-(Number(preset)-1)*DAY).toISOString().slice(0,10),end=preset==='custom'?to:today;
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value+'T00:00Z'))&&new Date(value+'T00:00Z').toISOString().slice(0,10)===value;
  if(!valid(start)||!valid(end))throw Error('Choose valid dates');
  if(availableFrom&&start<availableFrom)start=availableFrom;if(end>today)end=today;
  if(start>end||(Date.parse(end)-Date.parse(start))/DAY>365)throw Error('Choose a range within the available year');
  return {from:start,to:end};
}
export function chartDays(range){const days=[];for(let at=Date.parse(range.from+'T00:00Z');at<=Date.parse(range.to+'T00:00Z');at+=DAY)days.push(new Date(at).toISOString().slice(0,10));return days;}
export function earningsBuckets(range,resolution='day'){
  if(!['day','week','month'].includes(resolution))throw Error('Invalid earnings resolution');
  const buckets=[];
  for(const day of chartDays(range)){
    const date=new Date(day+'T00:00Z');
    if(resolution==='week')date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
    if(resolution==='month')date.setUTCDate(1);
    const start=date.toISOString().slice(0,10),endDate=new Date(date);
    if(resolution==='month')endDate.setUTCMonth(endDate.getUTCMonth()+1);
    else endDate.setUTCDate(endDate.getUTCDate()+(resolution==='week'?7:1));
    const end=new Date(endDate.getTime()-DAY).toISOString().slice(0,10);
    let bucket=buckets.at(-1);
    if(bucket?.start!==start){bucket={start,end,from:day,to:day,days:[],partial:false};buckets.push(bucket);}
    bucket.to=day;bucket.days.push(day);bucket.partial=bucket.from!==start||bucket.to!==end;
  }
  return buckets;
}
export function aggregateEarningsSeries(series,buckets){
  return series.map(line=>{
    const daily=new Map(line.points.map(point=>[point.day,point.value]));
    return {...line,points:buckets.map(bucket=>{
      const values=bucket.days.map(day=>daily.get(day)).filter(Number.isFinite);
      return {day:bucket.from,value:values.length?values.reduce((sum,value)=>sum+value,0):null,reportedDays:values.length,days:bucket.days.length};
    })};
  });
}
// Totals are a separate overlay when components are visible, never another stack.
export function earningsBarLayout(series,projections=new Map()){
  const components=series.filter(line=>line.key!=='totalUsd'),stack=components.length?components:series;
  const positive=[],negative=[],bars=[];
  for(const line of stack)for(const [index,point] of line.points.entries()){
    if(!Number.isFinite(point.value))continue;
    const values=point.value>=0?positive:negative,from=values[index]??0,to=from+point.value;
    bars.push({key:line.key,color:line.color,index,from,to,estimated:false});values[index]=to;
  }
  for(const line of stack){
    const projection=projections.get(line.key),index=line.points.length-1,value=line.points[index]?.value;
    if(!projection||!Number.isFinite(value))continue;
    const delta=projection.value-value;if(delta<=0)continue;
    const from=positive[index]??0,to=from+delta;
    bars.push({key:line.key,color:line.color,index,from,to,estimated:true});positive[index]=to;
  }
  return {bars,values:[...positive,...negative].filter(Number.isFinite),overlay:components.length?series.filter(line=>line.key==='totalUsd'):[]};
}
export function chartScale(values){
  let min=Math.min(0,...values),max=Math.max(0,...values);if(max===min)max=min+1;
  const pad=(max-min)*.08;max+=pad;if(min<0)min-=pad;
  const rough=(max-min)/5,power=10**Math.floor(Math.log10(rough)),step=[1,2,2.5,5,10].find(n=>n*power>=rough)*power;
  min=Math.floor(min/step)*step;max=Math.ceil(max/step)*step;
  let decimals=0;while(decimals<4&&!Number.isInteger(step*10**decimals))decimals++;
  return {min,max,step,decimals};
}
export function earningsChartSeries({daily=[],devices=[],range,mode='source',enabled=[]}){
  const days=chartDays(range),fleet=new Map(daily.map(row=>[row.day,row]));
  const definitions=earningsDefinitions(mode,devices);
  return definitions.filter(d=>enabled.includes(d.key)).map(d=>{
    const grouped=mode!=='source'&&d.key!=='totalUsd',rows=grouped?new Map((d.daily||[]).map(row=>[row.day,row])):fleet;
    return {...d,points:days.map(day=>{const value=rows.get(day)?.[grouped?'totalUsd':d.key];return {day,value:Number.isFinite(value)?value:null};})};
  });
}
