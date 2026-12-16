import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';

const idOK = s => /^\d{5,32}$/.test(String(s));
export function createMeta(config, fetcher=fetch) {
  const account = config.accountId;
  if (!/^act_\d{5,32}$/.test(account ?? '')) throw Error('INVALID_ACCOUNT');
  if (!/^v\d+\.\d+$/.test(config.version ?? '')) throw Error('INVALID_API_VERSION');
  const token = config.token?.trim();
  async function request(path, params={}, method='GET') {
    if (!token) throw Error('META_TOKEN_NOT_CONFIGURED');
    const url = new URL('https://graph.facebook.com/'+config.version+'/'+path);
    const body=new URLSearchParams(Object.entries(params).map(([k,v])=>[k,String(v)]));
    if(method==='GET') url.search=body.toString();
    let res;
    try {res=await fetcher(url,{method,redirect:'error',headers:{Authorization:'Bearer '+token, ...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body}:{}),signal:AbortSignal.timeout(12000)});}
    catch {throw Error('META_NETWORK_ERROR');}
    let data; try {data=await res.json()} catch {throw Error('META_INVALID_RESPONSE');}
    if (!res.ok || data?.error) throw Error('META_API_ERROR:'+res.status+':'+(Number(data?.error?.code)||0));
    return data;
  }
  const fields={
    campaigns:'id,name,status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining',
    adsets:'id,name,campaign_id,status,effective_status,optimization_goal,daily_budget,lifetime_budget,targeting',
    ads:'id,name,campaign_id,adset_id,status,effective_status,creative{id,name}',
    adspixels:'id,name,last_fired_time'
  };
  async function edge(name, params={}) {
    const rows=[];let after;
    for(let i=0;i<5;i++){
      const r=await request(account+'/'+name,{...params,limit:100,...(after?{after}:{})});
      if(!Array.isArray(r.data)) throw Error('META_INVALID_ROWS');
      rows.push(...r.data);
      const next=r.paging?.next;
      if(!next) return {rows,truncated:false};
      const cursor=r.paging?.cursors?.after;
      if(!cursor||cursor===after) throw Error('META_PAGINATION_ERROR');
      after=cursor;
    }
    return {rows,truncated:true};
  }
  async function accountInfo(){return request(account,{fields:'id,name,currency,timezone_name,account_status'});}
  async function list(kind){if(!Object.hasOwn(fields,kind)) throw Error('INVALID_KIND');return edge(kind,{fields:fields[kind]});}
  async function insights(level,days){
    if(!['account','campaign','adset','ad'].includes(level)||![7,30].includes(days)) throw Error('INVALID_INSIGHTS');
    return edge('insights',{level,date_preset:'last_'+days+'d',fields:'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,inline_link_clicks,ctr,cpc,cpm,actions,action_values,purchase_roas,date_start,date_stop'});
  }
  async function campaign(id){
    if(!idOK(id))throw Error('INVALID_ID');
    const row=await request(String(id),{fields:'id,account_id,name,status,effective_status,objective,daily_budget,lifetime_budget'});
    if(String(row.id)!==String(id)||String(row.account_id)!==account.slice(4))throw Error('ACCOUNT_MISMATCH');
    return row;
  }
  return {accountInfo,list,insights,campaign,configured:!!token,account,async writeCampaign(id,field,value){
    if(config.writes!==true)throw Error('WRITES_DISABLED');
    if(!idOK(id)||!['daily_budget','status'].includes(field))throw Error('INVALID_CHANGE');
    if(field==='status'&&value!=='PAUSED')throw Error('ONLY_PAUSE_SUPPORTED');
    if(field==='daily_budget'&&(!Number.isSafeInteger(value)||value<100))throw Error('INVALID_BUDGET');
    const r=await request(String(id),{[field]:value},'POST');
    if(r.success!==true)throw Error('META_WRITE_NOT_ACKNOWLEDGED');
    return campaign(id);
  }};
}
export function createController(meta,{audit=()=>{},now=Date.now}={}){
  const drafts=new Map();let busy=false;
  return async function invoke(input){
    const op=input?.op;
    if(op==='health')return {service:'guto-ads-native',version:'0.1.0',configured:meta.configured,account:meta.account};
    if(op==='account')return meta.accountInfo();
    if(op==='list')return meta.list(input.kind);
    if(op==='insights')return meta.insights(input.level,input.days);
    if(op==='active'){
      const [c,s,a]=await Promise.all([meta.list('campaigns'),meta.list('adsets'),meta.list('ads')]);
      const active=c.rows.filter(x=>x.status==='ACTIVE'&&x.effective_status==='ACTIVE');
      return {campaigns:active.map(x=>({...x,activeAdsets:s.rows.filter(y=>y.campaign_id===x.id&&y.effective_status==='ACTIVE').length,activeAds:a.rows.filter(y=>y.campaign_id===x.id&&y.effective_status==='ACTIVE').length})),total:c.rows.length,truncated:c.truncated||s.truncated||a.truncated};
    }
    if(op==='draft'){
      if(drafts.size>100){for(const [k,d] of drafts)if(d.expires<now())drafts.delete(k);}
      if(drafts.size>=100)throw Error('TOO_MANY_DRAFTS');
      const c=await meta.campaign(input.id);
      if(c.status!=='ACTIVE'||c.effective_status!=='ACTIVE')throw Error('CAMPAIGN_NOT_ACTIVE');
      const field=input.field;let before,after;
      if(field==='daily_budget'){
        const acc=await meta.accountInfo();if(acc.currency!=='BRL')throw Error('CURRENCY_NOT_BRL');
        before=Number(c.daily_budget);after=input.valueCents;
        if(!Number.isSafeInteger(before)||before<100||!Number.isSafeInteger(after)||after<100||after>=before||after<Math.ceil(before*0.7))throw Error('ONLY_DAILY_BUDGET_REDUCTION_UP_TO_30_PERCENT');
      }else if(field==='status'&&input.value==='PAUSED'){before=c.status;after='PAUSED';}
      else throw Error('UNSUPPORTED_CHANGE');
      const d={id:randomUUID(),campaignId:c.id,name:c.name,field,before,after,expires:now()+600000};
      audit({type:'draft',...d});drafts.set(d.id,d);return d;
    }
    if(op==='apply'){
      if(busy)throw Error('CHANGE_BUSY');
      const d=drafts.get(input.draftId);
      if(!d||d.expires<now()||input.confirmation!=='APROVAR '+d.id)throw Error('INVALID_OR_EXPIRED_APPROVAL');
      busy=true;
      try{
        const c=await meta.campaign(d.campaignId);
        const current=d.field==='daily_budget'?Number(c.daily_budget):c.status;
        if(current!==d.before||c.status!=='ACTIVE'||c.effective_status!=='ACTIVE')throw Error('STALE_DRAFT');
        audit({type:'attempt',...d});drafts.delete(d.id);
        let result;
        try {result=await meta.writeCampaign(d.campaignId,d.field,d.after)}catch(e){audit({type:'outcome_unknown_or_failed',draftId:d.id,error:String(e.message)});throw e;}
        const landed=d.field==='daily_budget'?Number(result.daily_budget):result.status;
        audit({type:'readback',draftId:d.id,landed});
        if(landed!==d.after)throw Error('READBACK_MISMATCH');
        return {applied:true,draftId:d.id,campaignId:d.campaignId,field:d.field,before:d.before,after:landed};
      }finally{busy=false;}
    }
    throw Error('UNKNOWN_OPERATION');
  };
}

