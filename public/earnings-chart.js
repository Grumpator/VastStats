import {element} from './ui.js?v=1.3.8';
import {hourlyUsd} from './now.js?v=1.3.8';
import {bindPopover} from './popover.js?v=1.3.8';
import {duration} from './device-info.js?v=1.3.8';
import {projectedDayEarnings} from './earnings-chart-model.js?v=1.3.8';
import {earningsBuckets,aggregateEarningsSeries,earningsBarLayout} from './earnings-chart-model.js?v=1.3.8';
import {chartDateRange,chartDays,chartScale,earningsChartSeries,earningsDefinitions,earningsSources,gpuGroups,rangeTotal,rankedPoints,reportedDayHours} from './earnings-chart-model.js?v=1.3.8';

const $=selector=>document.querySelector(selector),svgNS='http://www.w3.org/2000/svg';
const dateLabel=day=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(Date.parse(day+'T00:00Z'));
const shortDate=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short'});
function svgElement(tag,attributes={},text){const node=document.createElementNS(svgNS,tag);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));if(text!==undefined)node.textContent=text;return node;}

export function createEarningsChart({get}){
  const host=$('#earnings-chart'),legend=$('#chart-legend'),status=$('#chart-status'),averageHeading=$('#chart-average-heading');
  const hoursHeading=$('#chart-hours-heading');
  const modeButtons=[...document.querySelectorAll('[data-chart-mode]')];
  const savedMode=history.state?.earningsChartMode;
  let report=null,mode=modeButtons.some(button=>button.dataset.chartMode===savedMode)?savedMode:'source',range=null,revision=null,roster=[],groups=[];
  let snapshot=null,projections=new Map();
  const selections={source:new Set(earningsSources.map(d=>d.key)),machine:new Set(['totalUsd']),gpu:new Set(['totalUsd'])};
  const initialized=new Set(),windows=new Map();
  let activeSeries=[],days=[],buckets=[],hoverIndex=0,resizeTimer,pollTimer,fetchGeneration=0,loading=false;
  const resolutionControl=$('#chart-resolution'),typeControl=$('#chart-type');
  for(const [control,key] of [[resolutionControl,'earningsResolution'],[typeControl,'earningsChartType']]){
    if([...control.options].some(option=>option.value===history.state?.[key]))control.value=history.state[key];
    control.addEventListener('change',()=>{history.replaceState({...history.state,[key]:control.value},'');draw();});
  }
  const windowKey=()=>range?mode+':'+range.from+':'+range.to:null;
  const devices=()=>mode==='gpu'?groups:roster;
  const selectedDevices=()=>devices().filter(device=>selections[mode].has(device.deviceKey)).slice(0,8).map(device=>device.deviceKey);
  function pollAfter(ms){pollTimer=setTimeout(()=>{pollTimer=undefined;loadDevices();},ms);}
  const tooltip=element('div','earnings-chart-tooltip');tooltip.hidden=true;tooltip.setAttribute('role','tooltip');document.body.append(tooltip);
  function detail(index=hoverIndex){
    const day=days[index],bucket=buckets[index],content=element('dl','chart-point-details');
    for(const {label,color,value} of rankedPoints(activeSeries,index)){
      const name=element('dt'),swatch=element('span','chart-series-color');
      swatch.style.background=color;
      swatch.setAttribute('aria-hidden','true');
      name.append(swatch,element('span','chart-series-name',label));
      const point=activeSeries.find(line=>line.label===label&&line.color===color)?.points[index];
      content.append(name,element('dd','',value==null?'No report':hourlyUsd(value)+(point.reportedDays<point.days?' · '+point.reportedDays+'/'+point.days+' days reported':'')));
    }
    if(index===days.length-1){
      for(const estimate of [...projections.values()].sort((a,b)=>b.value-a.value)){
        const label=element('dt'),swatch=element('span','chart-series-color');
        swatch.style.background=estimate.color;
        label.append(swatch,element('span','chart-series-name',estimate.label+' · including today’s estimate'));
        content.append(label,element('dd','',hourlyUsd(estimate.value)));
      }
    }
    const label=bucket?(bucket.from===bucket.to?dateLabel(bucket.from):dateLabel(bucket.from)+' – '+dateLabel(bucket.to)):'';
    return {title:day?label+(bucket.partial?' · partial period':bucket.to===new Date().toISOString().slice(0,10)?' · so far':' · earnings'):'Earnings',content};
  }
  bindPopover($('#chart-info'),()=>({title:'Earnings',copy:'Day, Week and Month resolution sum reported UTC billing days within the selected range. Weeks start Monday; months start on the first. Boundary periods are clipped to your range and marked partial. Missing reports are not assumed to be zero. Bars stack selected components; Fleet total is a separate line when components are visible and may include unselected devices. Outlined dashed bar segments show today’s estimated additional earnings; dashed lines include that estimate in the last period. Estimates are excluded from recorded totals and averages. Average $/h divides earnings by reported clock hours, including idle time. By GPU uses each reporting machine’s last known GPU model and count. Today counts up to the report check. Vast reports fleet and machine amounts separately, so their totals can differ slightly. Select up to eight machines or GPU groups to plot.'}));
  function updateTable(){
    const focus=legend.contains(document.activeElement)?document.activeElement.value:null;
    legend.replaceChildren();
    const state=windows.get(windowKey()),selection=selections[mode];
    const daily=range?(report?.daily||[]).filter(row=>row.day>=range.from&&row.day<=range.to):[];
    averageHeading.textContent=mode==='gpu'?'Est. $/GPU-h':'Average $/h';
    hoursHeading.textContent=mode==='gpu'?'Est. GPU-hours':'Hours';
    hoursHeading.title=mode==='gpu'?'Estimated GPU-hours used in the average':'Reported clock hours used in the average, including idle time';
    for(const definition of earningsDefinitions(mode,devices())){
      const {key}=definition,row=element('tr'),heading=element('th'),label=element('label','chart-series-toggle'),input=element('input');heading.scope='row';
      if(key==='totalUsd')row.classList.add('chart-total-row');
      input.type='checkbox';input.value=key;input.checked=mode==='source'||key==='totalUsd'?selection.has(key):selectedDevices().includes(key);input.setAttribute('aria-label','Plot '+definition.label);
      input.disabled=mode!=='source'&&key!=='totalUsd'&&!input.checked&&devices().filter(device=>selection.has(device.deviceKey)).length>=8;
      const dot=element('span','chart-series-color');dot.style.background=definition.color;
      label.append(input,dot,element('span','chart-series-name',definition.label));heading.append(label);
      const fleetSeries=mode==='source'||key==='totalUsd';
      const total=fleetSeries&&range?rangeTotal(daily,key,range):state?.totals?.[key];
      let hours=state?.hours?.[key];
      if(mode==='gpu')hours=state?.gpuHours?.[key];
      else if(fleetSeries)hours=daily.reduce((sum,row)=>Number.isFinite(row[key])?sum+reportedDayHours(row.day,report.updatedAt):sum,0);
      const average=Number.isFinite(total)&&hours>0?total/hours:null;
      row.append(heading,element('td','',average===null?'—':duration(hours*3600)),element('td','',hourlyUsd(total)),element('td','',hourlyUsd(average)));
      input.addEventListener('change',()=>{input.checked?selection.add(key):selection.delete(key);changeView();});
      legend.append(row);
      if(focus===key)input.focus({preventScroll:true});
    }
  }
  function demoSeries(keys,requested,group){
    const result={series:[],totals:{},hours:{},gpuHours:{}};
    for(const device of group==='gpu'?groups:roster){
      const totals=new Map();
      let gpuHours=0;
      for(const member of device.members||[device]){
        for(const row of member.daily||[]){
          if(row.day<requested.from||row.day>requested.to)continue;
          totals.set(row.day,(totals.get(row.day)??0)+row.totalUsd);
          gpuHours+=reportedDayHours(row.day,report.updatedAt)*member.gpuCount;
        }
      }
      const daily=[...totals].map(([day,totalUsd])=>({day,totalUsd}));
      result.totals[device.deviceKey]=rangeTotal(daily,'totalUsd',requested);
      result.hours[device.deviceKey]=daily.reduce((sum,row)=>sum+reportedDayHours(row.day,report.updatedAt),0);
      result.gpuHours[device.deviceKey]=gpuHours;
      if(keys.includes(device.deviceKey))result.series.push({deviceKey:device.deviceKey,daily});
    }
    return result;
  }
  async function loadDevices(){
    if(document.hidden||mode==='source'||!report||!range||!devices().length||loading)return;
    clearTimeout(pollTimer);pollTimer=undefined;
    const group=mode,requested={...range},key=windowKey(),keys=selectedDevices();
    const state=windows.get(key);
    if(state?.complete&&Date.now()-state.checkedAt<60000&&keys.every(id=>state.series.has(id)))return;
    const generation=++fetchGeneration;loading=true;
    if(!state||!state.complete)status.textContent=state?.message||'Loading daily earnings history…';
    try{
      const params=new URLSearchParams({group,from:requested.from,to:requested.to});for(const id of keys)params.append('series',id);
      const result=report.demo?demoSeries(keys,requested,group):await get('/api/earnings/series?'+params);
      if(generation!==fetchGeneration)return;
      const series=new Map(state?.series);
      for(const item of result.series||[])series.set(item.deviceKey,item.daily);
      const failed=!!result.progress?.failed;
      const message=result.pending?'Loading history · '+result.progress.loaded+'/'+result.progress.total+' days':failed?'Some days are stale or unavailable':'';
      windows.set(key,{series,totals:result.totals,hours:result.hours,gpuHours:result.gpuHours,complete:!result.pending&&!failed,message,checkedAt:Date.now()});
      if(windows.size>32)windows.delete(windows.keys().next().value);
      status.textContent=message;
      if(result.pending)pollAfter(3500);
      else if(failed)pollAfter(300000);
    }catch{
      if(generation===fetchGeneration){status.textContent='Daily earnings history unavailable';pollAfter(300000);}
    }finally{if(generation===fetchGeneration){loading=false;draw();updateTable();}}
  }
  function changeView(){
    fetchGeneration++;loading=false;clearTimeout(pollTimer);pollTimer=undefined;status.textContent='';
    draw();updateTable();loadDevices();
  }
  function draw(){
    tooltip.hidden=true;host.replaceChildren();range=null;projections.clear();$('#chart-period').textContent='';
    if(!report?.daily){host.append(element('p','chart-empty','Waiting for daily earnings.'));return;}
    try{range=chartDateRange($('#chart-range').value,{from:$('#chart-from').value,to:$('#chart-to').value,availableFrom:report.from});}catch(error){host.append(element('p','chart-empty',error.message));return;}
    buckets=earningsBuckets(range,resolutionControl.value);days=buckets.map(bucket=>bucket.from);hoverIndex=Math.min(hoverIndex,days.length-1);$('#chart-period').textContent=dateLabel(range.from)+' – '+dateLabel(range.to);
    $('#chart-title').textContent=({day:'Daily',week:'Weekly',month:'Monthly'})[resolutionControl.value]+' earnings';
    $('#chart-info').setAttribute('aria-label','About '+$('#chart-title').textContent.toLowerCase()+' chart');
    const series=windows.get(windowKey())?.series;
    const enabled=mode==='source'?[...selections.source]:[...selectedDevices(),...(selections[mode].has('totalUsd')?['totalUsd']:[])];
    activeSeries=earningsChartSeries({daily:report.daily,devices:devices().map(d=>({...d,daily:series?.get(d.deviceKey)||[]})),range,mode,enabled});
    const now=Date.now(),rateAge=now-Date.parse(snapshot?.statusUpdatedAt);
    if(rateAge>=0&&rateAge<15*60_000){
      const current=new Map((snapshot.currentDevices??[]).map(device=>[device.deviceKey,device.rate]));
      const sumRate=(keys,field)=>{
        let sum=0;
        for(const key of keys){
          const rate=current.get(key)?.[field];
          if(!Number.isFinite(rate))return null;
          sum+=rate;
        }
        return sum;
      };
      for(const line of activeSeries){
        let rate;
        if(line.key==='bandwidthUsd')rate=0;
        else if(line.key==='totalUsd'||mode==='source'){
          const field=line.key.replace(/Usd$/,'UsdPerHour');
          rate=snapshot.accountReport?sumRate(current.keys(),field):snapshot.currentRate?.[field];
        }else if(mode==='machine')rate=sumRate([line.key],'totalUsdPerHour');
        else{
          const members=groups.find(group=>group.deviceKey===line.key).members;
          rate=sumRate(members.map(device=>device.deviceKey).filter(key=>current.has(key)),'totalUsdPerHour');
        }
        const last=line.points.at(-1),estimate=projectedDayEarnings(last?.day,last?.value,rate,now);
        if(estimate===null)continue;
        projections.set(line.key,{label:line.label,color:line.color,value:estimate});
      }
    }
    const dailySeries=activeSeries;
    activeSeries=aggregateEarningsSeries(dailySeries,buckets);
    for(const line of activeSeries){
      const projection=projections.get(line.key);
      if(projection)projection.value+=line.points.at(-1).value-dailySeries.find(item=>item.key===line.key).points.at(-1).value;
    }
    const bars=typeControl.value==='bar'?earningsBarLayout(activeSeries,projections):null;
    const values=activeSeries.flatMap(s=>s.points.map(p=>p.value).filter(v=>v!==null)).concat([...projections.values()].map(p=>p.value),bars?.values??[]);
    if(!activeSeries.length){host.append(element('p','chart-empty','Select a series to display.'));return;}
    if(!values.length){host.append(element('p','chart-empty',loading?'Loading daily earnings history…':'No earnings reported in this range.'));return;}
    const width=Math.max(280,host.clientWidth),height=300,left=54,right=16,top=18,bottom=40,plotWidth=width-left-right,plotHeight=height-top-bottom;
    const {min,max,step,decimals}=chartScale(values);
    const x=i=>left+(bars?(i+.5)/days.length*plotWidth:days.length===1?plotWidth/2:i/(days.length-1)*plotWidth),y=value=>top+(max-value)/(max-min)*plotHeight;
    const svg=svgElement('svg',{viewBox:`0 0 ${width} ${height}`,width:'100%',height,role:'img','aria-label':$('#chart-title').textContent+'. Hover or tap a period for the breakdown.'});
    for(let value=min;value<=max+step*.001;value+=step){
      const at=y(value);svg.append(svgElement('line',{x1:left,x2:width-right,y1:at,y2:at,stroke:'#e5e9e0','stroke-width':1}));
      svg.append(svgElement('text',{x:left-8,y:at+3,'text-anchor':'end',class:'chart-axis-label'},'$'+value.toFixed(decimals)));
    }
    const ticks=Math.max(2,Math.min(7,Math.floor(plotWidth/85))),indices=[...new Set(Array.from({length:ticks},(_,i)=>Math.round(i/(ticks-1)*(days.length-1))))];
    for(const i of indices){
      const bucket=buckets[i],date=Date.parse((resolutionControl.value==='day'?bucket.from:bucket.start)+'T00:00Z');
      const label=resolutionControl.value==='month'?new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',month:'short',year:'2-digit'}).format(date):(resolutionControl.value==='week'?'w/c ':'')+shortDate.format(date);
      svg.append(svgElement('text',{x:x(i),y:height-14,'text-anchor':i===0?'start':i===days.length-1?'end':'middle',class:'chart-axis-label'},label));
    }
    if(bars){
      const barWidth=Math.max(1,Math.min(64,plotWidth/days.length*.72));
      for(const bar of bars.bars)svg.append(svgElement('rect',{x:x(bar.index)-barWidth/2,y:Math.min(y(bar.from),y(bar.to)),width:barWidth,height:Math.abs(y(bar.from)-y(bar.to)),fill:bar.estimated?'none':bar.color,stroke:bar.color,'stroke-width':bar.estimated?1.5:0,'stroke-dasharray':bar.estimated?'4 3':'none',rx:1}));
    }
    for(const series of bars?bars.overlay:activeSeries){
      let path='',connected=false;
      const projection=projections.get(series.key),last=series.points.length-1;
      const length=projection?last:series.points.length;
      for(let i=0;i<length;i++){
        const value=series.points[i].value;if(value===null){connected=false;continue;}
        path+=(connected?'L':'M')+x(i).toFixed(2)+','+y(value).toFixed(2)+' ';connected=true;
        if(days.length<=90)svg.append(svgElement('circle',{cx:x(i),cy:y(value),r:series.key==='totalUsd'?2.5:2,fill:series.color}));
      }
      svg.append(svgElement('path',{d:path,fill:'none',stroke:series.color,'stroke-width':series.key==='totalUsd'?2.8:1.8,'stroke-linecap':'round','stroke-linejoin':'round'}));
      if(projection){
        const at=x(last),end=y(projection.value),previous=series.points[last-1]?.value;
        if(Number.isFinite(previous))svg.append(svgElement('line',{x1:x(last-1),x2:at,y1:y(previous),y2:end,stroke:series.color,'stroke-width':2,'stroke-dasharray':'4 3'}));
        svg.append(svgElement('circle',{cx:at,cy:end,r:3,fill:'#fff',stroke:series.color,'stroke-width':1.5}));
      }
    }
    const cursor=svgElement('line',{x1:left,x2:left,y1:top,y2:height-bottom,stroke:'#7c8c75','stroke-dasharray':'3 3',visibility:'hidden'});svg.append(cursor);
    const nearest=event=>{const bounds=svg.getBoundingClientRect(),fraction=((event.clientX-bounds.left)/bounds.width*width-left)/plotWidth;hoverIndex=Math.max(0,Math.min(days.length-1,bars?Math.floor(fraction*days.length):Math.round(fraction*(days.length-1))));};
    svg.addEventListener('pointermove',event=>{nearest(event);const data=detail();tooltip.replaceChildren(element('strong','',data.title),data.content);tooltip.hidden=false;tooltip.style.left=Math.max(10,Math.min(innerWidth-tooltip.offsetWidth-10,event.clientX+12))+'px';tooltip.style.top=Math.max(10,Math.min(innerHeight-tooltip.offsetHeight-10,event.clientY-20))+'px';cursor.setAttribute('x1',x(hoverIndex));cursor.setAttribute('x2',x(hoverIndex));cursor.setAttribute('visibility','visible');});
    svg.addEventListener('pointerdown',nearest);svg.addEventListener('pointerleave',()=>{tooltip.hidden=true;cursor.setAttribute('visibility','hidden');});
    svg.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();hoverIndex=Math.max(0,Math.min(days.length-1,hoverIndex+(event.key==='ArrowRight'?1:-1)));svg.setAttribute('aria-label',dateLabel(days[hoverIndex])+'. Press Enter for earnings.');}});
    bindPopover(svg,()=>{tooltip.hidden=true;return detail();});host.append(svg);
  }
  function updateModeButtons(){
    for(const button of modeButtons)button.setAttribute('aria-pressed',String(button.dataset.chartMode===mode));
  }
  updateModeButtons();
  for(const button of modeButtons)button.addEventListener('click',()=>{
    if(mode===button.dataset.chartMode)return;
    mode=button.dataset.chartMode;
    history.replaceState({...history.state,earningsChartMode:mode},'');
    updateModeButtons();
    changeView();
  });
  $('#chart-range').addEventListener('change',()=>{$('#chart-custom-range').hidden=$('#chart-range').value!=='custom';changeView();});
  for(const id of ['chart-from','chart-to'])$('#'+id).addEventListener('change',changeView);
  new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(draw,80);}).observe(host);
  return {invalidate(){windows.clear();fetchGeneration++;loading=false;clearTimeout(pollTimer);pollTimer=undefined;},update(next,currentSnapshot){
    snapshot=currentSnapshot;
    report=next;roster=report?.machines||[];groups=gpuGroups(roster);
    for(const [group,items] of [['machine',roster],['gpu',groups]]){
      const selection=selections[group];
      if(!initialized.has(group)&&items.length){for(const item of items.slice(0,8))selection.add(item.deviceKey);initialized.add(group);}
    }
    const today=new Date().toISOString().slice(0,10);
    for(const id of ['chart-from','chart-to']){$('#'+id).min=report?.from??'';$('#'+id).max=today;}
    if(!$('#chart-to').value)$('#chart-to').value=today;if(!$('#chart-from').value)$('#chart-from').value=new Date(Date.now()-29*86400000).toISOString().slice(0,10);
    const nextRevision=next?next.updatedAt+(next.scopeRevision??''):null;
    if(revision!==nextRevision){revision=nextRevision;windows.clear();changeView();}
    else{draw();updateTable();if(!pollTimer)loadDevices();}
  }};
}
