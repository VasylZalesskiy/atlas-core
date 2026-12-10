import SolutionRoomButton from "../components/SolutionRoomButton";
import {useEffect,useMemo,useState} from "react";
import {Archive,ArrowRight,Check,CheckCircle2,Clock3,HeartHandshake,IdCard,MapPin,MessageCircle,PackageCheck,PackageSearch,RefreshCw,Search,Sparkles,X} from "lucide-react";
import {Link,useNavigate,useSearchParams} from "react-router-dom";
import {loadMyPassport} from "../services/passportStore";
import {searchPassportProfiles} from "../services/passportSearch";
import {findNeedsForOpportunity} from "../services/needMatchStore";
import {cancelSolutionFlow,completeSolutionFlow,loadSolutionFlows,markSolutionProvided,offerOpportunityToNeed,respondToSolutionFlow,startOpportunityRequest} from "../services/solutionFlowStore";
import "../styles/matchSearch.css";

const needNames={tomatoes:{uk:"Томати",en:"Tomatoes"},"veg-potato-table":{uk:"Картопля",en:"Potatoes"},potatoes:{uk:"Картопля",en:"Potatoes"}};
const needAliases={tomatoes:["томати","томат","помідори","помідор","tomatoes","tomato"]};
const flowSteps={
  uk:["Рішення","Запит","Домовились","Виконано","Завершено"],
  en:["Solution","Request","Agreed","Done","Closed"]
};
const activeStatuses=new Set(["pending","accepted","provided"]);

function normalize(value){return String(value||"").toLowerCase().trim()}
function needLabel(item,uk){
  const freeText=String(item?.description||"").trim();
  if(freeText)return freeText;
  const name=needNames[item?.item_key]?.[uk?"uk":"en"]||item?.item_key||(uk?"Потреба":"Need");
  return `${name}${item?.quantity?` · ${Number(item.quantity).toLocaleString(uk?"uk-UA":"en-GB")} ${item.unit||""}`:""}`;
}
function needQuery(item,uk){
  const freeText=String(item?.description||"").trim();
  if(freeText)return freeText;
  const name=needNames[item?.item_key]?.[uk?"uk":"en"]||item?.item_key||"";
  return `${name} ${item?.quantity||""} ${item?.unit||""}`.trim();
}
function formatDate(value,uk){
  if(!value)return "";
  return new Intl.DateTimeFormat(uk?"uk-UA":"en-GB",{day:"numeric",month:"short"}).format(new Date(`${value}T12:00:00`));
}
function stageFor(status){
  if(status==="completed")return 5;
  if(status==="provided")return 4;
  if(status==="accepted")return 3;
  if(status==="pending")return 2;
  return 2;
}
function flowStatus(flow,uk){
  if(flow.status==="pending")return flow.is_initiator?(uk?"Запит надіслано · очікуємо відповідь":"Request sent · awaiting response"):(uk?"Потрібна ваша відповідь":"Your response is needed");
  if(flow.status==="accepted")return uk?"Домовленість підтверджена":"Agreement confirmed";
  if(flow.status==="provided")return uk?"Можливість надано · очікуємо підтвердження отримання":"Provided · awaiting receipt confirmation";
  if(flow.status==="completed")return uk?"Рішення завершено":"Solution completed";
  if(flow.status==="declined")return uk?"Пропозицію відхилено":"Proposal declined";
  if(flow.status==="cancelled")return uk?"Рішення скасовано":"Solution cancelled";
  return flow.status;
}
function resultStatus(flow,uk){
  if(!flow)return "";
  if(flow.status==="pending")return flow.is_initiator?(uk?"Запит надіслано · очікуємо":"Request sent · waiting"):(uk?"Потрібна ваша відповідь ↑":"Your response is needed ↑");
  if(flow.status==="accepted")return uk?"✓ Прийнято · в роботі":"✓ Accepted · in progress";
  if(flow.status==="provided")return uk?"Надано · очікує підтвердження":"Provided · awaiting confirmation";
  return flowStatus(flow,uk);
}
function findActiveFlow(flows,opportunityId,needId=null){
  return flows.find(flow=>activeStatuses.has(flow.status)&&flow.opportunity_id===opportunityId&&(needId?flow.need_id===needId:!flow.need_id))||null;
}

export default function MatchSearch({lang="uk"}){
  const uk=lang!=="en";
  const navigate=useNavigate();
  const [searchParams,setSearchParams]=useSearchParams();
  const requestedMode=searchParams.get("mode")==="opportunity"?"opportunity":"need";
  const requestedNeedId=searchParams.get("need")||"";
  const requestedOpportunityId=searchParams.get("opportunity")||"";
  const [loading,setLoading]=useState(true);
  const [searching,setSearching]=useState(false);
  const [mode,setMode]=useState(()=>requestedMode);
  const [passport,setPassport]=useState(null);
  const [ownSlugs,setOwnSlugs]=useState([]);
  const [needs,setNeeds]=useState([]);
  const [opportunities,setOpportunities]=useState([]);
  const [query,setQuery]=useState("");
  const [selectedNeedId,setSelectedNeedId]=useState("");
  const [selectedOpportunityId,setSelectedOpportunityId]=useState("");
  const [results,setResults]=useState([]);
  const [flows,setFlows]=useState([]);
  const flowRole=searchParams.get("role")==="provider"?"provider":"need_owner";
  const showFlowArchive=searchParams.get("view")==="archive";

  function setFlowListParam(name,value){
    setSearchParams(current=>{
      const next=new URLSearchParams(current);
      if(value)next.set(name,value);else next.delete(name);
      return next;
    },{replace:true,preventScrollReset:true});
  }
  const [flowViews,setFlowViews]=useState(()=>{
    try{return JSON.parse(localStorage.getItem("atlas-solution-views"))||{}}catch{return {}}
  });
  const [flowBusy,setFlowBusy]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [searched,setSearched]=useState(false);

  const activeNeeds=useMemo(()=>{
    const today=new Date().toISOString().slice(0,10);
    return needs.filter(item=>item.status==="not_received"&&(!item.needed_until||item.needed_until>=today));
  },[needs]);
  const activeOpportunities=useMemo(()=>opportunities.filter(item=>item.is_active),[opportunities]);
  const activeFlows=useMemo(()=>flows.filter(item=>activeStatuses.has(item.status)),[flows]);
  const activeFlowForSelectedNeed=useMemo(()=>selectedNeedId?activeFlows.find(item=>item.need_id===selectedNeedId):null,[activeFlows,selectedNeedId]);

  const visibleFlows=flows.filter(flow=>{
    if(flow.role!==flowRole)return false;
    const view=flowViews[flow.role+":"+flow.id];
    if(view==="deleted")return false;
    const archived=view==="archived"||!activeStatuses.has(flow.status);
    return showFlowArchive===archived;
  });

  function setFlowView(flow,view){
    try{
      const next={...flowViews,[flow.role+":"+flow.id]:view};
      localStorage.setItem("atlas-solution-views",JSON.stringify(next));
      setFlowViews(next);
    }catch{setError(uk?"Не вдалося зберегти зміну на цьому пристрої.":"Could not save this change on this device.")}
  }

  async function reloadFlows(){
    const list=await loadSolutionFlows();
    setFlows(list);
    return list;
  }

  async function reloadPassport(){
    const data=await loadMyPassport();
    setPassport(data.passport||null);setNeeds(data.needs||[]);setOpportunities(data.opportunities||[]);
    return data;
  }

  useEffect(()=>{
    let alive=true;
    Promise.all([loadMyPassport(),loadSolutionFlows()]).then(([data,flowList])=>{
      if(!alive)return;
      setPassport(data.passport||null);setOwnSlugs((data.passports||[]).map(item=>item.slug));setNeeds(data.needs||[]);setOpportunities(data.opportunities||[]);setFlows(flowList||[]);
      const firstNeed=(data.needs||[]).find(item=>item.status==="not_received");
      const firstOpportunity=(data.opportunities||[]).find(item=>item.is_active);
      const initialNeed=(data.needs||[]).find(item=>item.id===requestedNeedId&&item.status==="not_received")||firstNeed;
      const initialOpportunity=(data.opportunities||[]).find(item=>item.id===requestedOpportunityId&&item.is_active)||firstOpportunity;
      setMode(requestedMode);
      if(initialNeed){setSelectedNeedId(initialNeed.id);setQuery(needQuery(initialNeed,uk))}
      if(initialOpportunity)setSelectedOpportunityId(initialOpportunity.id);
    }).catch(cause=>{if(alive)setError(String(cause?.message||cause||"Помилка"))}).finally(()=>{if(alive)setLoading(false)});
    return()=>{alive=false};
  },[uk]);

  useEffect(()=>{
    if(!activeFlows.length)return;
    const refresh=()=>loadSolutionFlows().then(setFlows).catch(()=>{});
    const timer=window.setInterval(refresh,8000);
    window.addEventListener("focus",refresh);
    return()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh)};
  },[activeFlows.length]);

  useEffect(()=>{
    if(loading||searched||searching)return;
    if(requestedMode==="need"&&requestedNeedId&&selectedNeedId===requestedNeedId&&query.trim()&&!activeFlowForSelectedNeed){
      searchOpportunities();
      return;
    }
    if(requestedMode==="opportunity"&&requestedOpportunityId&&selectedOpportunityId===requestedOpportunityId){
      searchNeeds();
    }
  },[loading,searched,searching,requestedMode,requestedNeedId,requestedOpportunityId,selectedNeedId,selectedOpportunityId,query,activeFlowForSelectedNeed]);

  function chooseMode(next){setMode(next);setResults([]);setSearched(false);setError("");setNotice("")}
  function chooseNeed(id){setSelectedNeedId(id);const item=activeNeeds.find(value=>value.id===id);if(item)setQuery(needQuery(item,uk))}

  async function searchOpportunities(event){
    event?.preventDefault();
    const clean=query.trim();
    if(!clean||searching)return;
    setSearching(true);setError("");setNotice("");setSearched(true);
    try{
      const selectedNeed=activeNeeds.find(item=>item.id===selectedNeedId);
      const aliases=selectedNeed?needAliases[selectedNeed.item_key]||[]:[];
      const terms=[clean,...clean.split(/\s+/),...aliases].map(normalize).filter(value=>value.length>2);
      const plan={goal:clean,passport_search:{terms:[...new Set(terms)],capability_description:uk?`має або може надати ${clean}`:`has or can provide ${clean}`}};
      const {matches,error:searchError}=await searchPassportProfiles(plan,{limit:20});
      if(searchError&&searchError!=="production-passports-not-initialized")setError(searchError);
      setResults((matches||[]).filter(item=>item.slug&&item.slug!==passport?.slug));
    }catch(cause){setError(String(cause?.message||cause||"match-search-failed"));setResults([])}finally{setSearching(false)}
  }

  async function searchNeeds(){
    if(!selectedOpportunityId||searching)return;
    setSearching(true);setError("");setNotice("");setSearched(true);
    try{
      const result=await findNeedsForOpportunity(selectedOpportunityId);
      if(result.error)setError(result.error);
      setResults((result.matches||[]).filter(item=>!ownSlugs.includes(item.passport_slug)));
    }catch(cause){setError(String(cause?.message||cause||"match-search-failed"));setResults([])}finally{setSearching(false)}
  }

  async function startRequest(item){
    if(!item.opportunity_id||flowBusy)return;
    const existing=findActiveFlow(flows,item.opportunity_id,selectedNeedId||null);
    if(existing)return;
    setFlowBusy(item.opportunity_id);setError("");setNotice("");
    try{
      const selectedNeed=activeNeeds.find(value=>value.id===selectedNeedId);
      const needText=selectedNeed?needQuery(selectedNeed,uk):query.trim();
      const result=await startOpportunityRequest({opportunityId:item.opportunity_id,needId:selectedNeedId||null,requesterPassportId:passport?.id||null,subject:item.headline||item.name||needText,message:uk?`Я знайшов можливе рішення в Atlas. Мені потрібно: ${needText}. Хочу почати вирішення.`:`I found a possible solution in Atlas. I need: ${needText}. I want to start solving it.`});
      await reloadFlows();
      if(result?.request?.id){navigate(`/messages?thread=${result.request.id}`);return}
      setNotice(result.duplicate?(uk?"Це рішення вже в активному вирішенні.":"This solution is already being solved."):(uk?"✓ Рішення запущено. Тепер Atlas веде його до завершення.":"✓ Solution started. Atlas will now guide it to completion."));
    }catch(cause){setError(String(cause?.message||cause||"solution-start-failed"))}finally{setFlowBusy("")}
  }

  async function sendOffer(item){
    if(!selectedOpportunityId||flowBusy)return;
    const existing=findActiveFlow(flows,selectedOpportunityId,item.need_id);
    if(existing)return;
    setFlowBusy(item.need_id);setError("");setNotice("");
    try{
      const result=await offerOpportunityToNeed({opportunityId:selectedOpportunityId,needId:item.need_id});
      await reloadFlows();
      if(result?.request?.id){navigate(`/messages?thread=${result.request.id}`);return}
      setNotice(result.duplicate?(uk?"Ця пропозиція вже активна.":"This offer is already active."):(uk?"✓ Пропозицію допомоги надіслано. Atlas чекатиме відповідь власника потреби.":"✓ Help offer sent. Atlas will wait for the need owner's response."));
    }catch(cause){setError(String(cause?.message||cause||"offer-failed"))}finally{setFlowBusy("")}
  }

  async function flowAction(flow,action){
    if(flowBusy)return;
    setFlowBusy(flow.id);setError("");setNotice("");
    try{
      if(action==="accept")await respondToSolutionFlow(flow.id,"accepted");
      if(action==="decline")await respondToSolutionFlow(flow.id,"declined");
      if(action==="provided")await markSolutionProvided(flow.id);
      if(action==="complete")await completeSolutionFlow(flow.id);
      if(action==="cancel")await cancelSolutionFlow(flow.id);
      await Promise.all([reloadFlows(),reloadPassport()]);
      const messages={accept:uk?"✓ Домовленість підтверджено. Відкрито кімнату для узгодження.":"✓ Agreement confirmed. A room is open for coordination.",decline:uk?"Пропозицію відхилено.":"Proposal declined.",provided:uk?"✓ Позначено як надано. Чекаємо підтвердження отримання.":"✓ Marked as provided. Waiting for receipt confirmation.",complete:uk?"✓ Рішення завершено. Потребу закрито.":"✓ Solution completed. The need is closed.",cancel:uk?"Рішення скасовано.":"Solution cancelled."};
      setNotice(messages[action]||"");
    }catch(cause){setError(String(cause?.message||cause||"solution-flow-failed"))}finally{setFlowBusy("")}
  }

  if(loading)return <main className="page appPage matchPage atlasFillPage atlasCenterPage"><section className="matchShell"><div className="matchLoading"><RefreshCw size={22}/>{uk?"Готую Atlas Match…":"Preparing Atlas Match…"}</div></section></main>;

  return <main className="page appPage matchPage atlasFillPage atlasCenterPage"><section className="matchShell">
    <div className="matchHero"><span className="kicker">ATLAS · РІШЕННЯ</span><h1>{uk?"Від потреби → до готового рішення":"From need → to completed solution"}</h1><p>{uk?"Atlas допомагає пройти шлях від знайденого рішення до домовленості та підтвердження, що задача реально завершена.":"Atlas helps move from a found solution to agreement and confirmation that the task is complete."}</p></div>

    <section className="solutionFlows">
      <div className="matchResultsTitle"><div><CheckCircle2 size={20}/><strong>{showFlowArchive?(uk?"Архів рішень":"Solution archive"):(uk?"Активні рішення":"Active solutions")}</strong></div><span>{visibleFlows.length}</span></div>
      <div className="flowActions flowFilters" role="group" aria-label={uk?"Роль у рішенні":"Solution role"}>
        <button type="button" className="matchAction secondaryAction actionButton" aria-pressed={flowRole==="provider"} onClick={()=>setFlowListParam("role","provider")}>{uk?"Я надаю":"I provide"}</button>
        <button type="button" className="matchAction secondaryAction actionButton" aria-pressed={flowRole==="need_owner"} onClick={()=>setFlowListParam("role",null)}>{uk?"Моя потреба":"My need"}</button>
        <button type="button" className="matchAction secondaryAction actionButton" aria-pressed={showFlowArchive} onClick={()=>setFlowListParam("view",showFlowArchive?null:"archive")}>{showFlowArchive?(uk?"До активних рішень":"Back to active solutions"):(uk?"Архів":"Archive")}</button>
      </div>
      {visibleFlows.length===0&&<div className="matchBlank">{uk?"У цьому списку поки немає рішень.":"There are no solutions in this list yet."}</div>}
      {visibleFlows.map(flow=>{
        const stage=stageFor(flow.status);
        const steps=flowSteps[uk?"uk":"en"];
        const title=flow.opportunity?.text||(uk?"Можливість Atlas":"Atlas opportunity");
        const needText=flow.need?needLabel(flow.need,uk):"";
        const counterpart=flow.role==="provider"?flow.need_passport:flow.provider_passport;
        const closed=["declined","cancelled"].includes(flow.status);
        return <article className={`solutionFlowCard ${closed?"flowClosed":""}`} key={flow.id}>
          <div className="solutionFlowTop"><div><span className="matchFoundBadge">{flow.role==="provider"?(uk?"Я НАДАЮ":"I PROVIDE"):(uk?"МОЯ ПОТРЕБА":"MY NEED")}</span><strong>{title}</strong>{needText&&<small>{uk?"Потреба":"Need"}: {needText}</small>}{counterpart?.display_name&&<div className="solutionCounterpart"><span>{flow.role==="provider"?(uk?"КОМУ НАДАЮ":"RECIPIENT"):(uk?"ХТО ПРОПОНУЄ":"PROVIDER")}</span><b>{counterpart.display_name}</b><em><MapPin size={14}/>{counterpart.city||(uk?"Місто не вказано":"City not specified")}</em></div>}</div><b className={`flowStatus flow-${flow.status}`}>{flowStatus(flow,uk)}</b></div>
          {activeStatuses.has(flow.status)&&<div className="flowActions">
            <button type="button" className="matchAction secondaryAction actionButton" onClick={()=>setFlowView(flow,showFlowArchive?"active":"archived")}>
              <Archive size={16}/>{showFlowArchive?(uk?"Повернути до активних":"Return to active"):(uk?"Додати в архів":"Add to archive")}
            </button>
          </div>}
          {!closed&&<div className="flowSteps">{steps.map((label,index)=><div className={index+1<=stage?"done":""} key={label}><span>{index+1<stage?<Check size={13}/>:index+1}</span><small>{label}</small></div>)}</div>}
          <div className="flowActions">
            {!flow.inbox_removed&&<Link className="matchAction secondaryAction" to={`/messages?thread=${flow.id}`}><MessageCircle size={16}/>{uk?"Повідомлення":"Messages"}{Number(flow.unread_count)>0?` · ${flow.unread_count}`:""}</Link>}
            {flow.status==="pending"&&!flow.is_initiator&&<><button className="matchAction actionButton" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"accept")}><CheckCircle2 size={16}/>{uk?"Прийняти":"Accept"}</button><button className="matchAction secondaryAction actionButton" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"decline")}><X size={16}/>{uk?"Відхилити":"Decline"}</button></>}
            {flow.status==="pending"&&flow.is_initiator&&<button className="matchAction secondaryAction actionButton" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"cancel")}><X size={16}/>{uk?"Скасувати":"Cancel"}</button>}
            {["accepted","provided","completed"].includes(flow.status)&&<SolutionRoomButton flowId={flow.id} uk={uk} onError={setError} className="matchAction actionButton"><MessageCircle size={16}/>{uk?"Відкрити кімнату":"Open room"}</SolutionRoomButton>}
            {["accepted","provided"].includes(flow.status)&&!flow.chat_hash&&flow.owner_contact&&flow.role==="need_owner"&&<span className="flowContact">{uk?"Контакт":"Contact"}: {flow.owner_contact}</span>}
            {flow.status==="accepted"&&flow.role==="provider"&&<button className="matchAction actionButton" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"provided")}><PackageCheck size={16}/>{uk?"Я надав / виконав":"I provided / completed"}</button>}
            {["accepted","provided"].includes(flow.status)&&flow.role==="need_owner"&&<button className="matchAction actionButton" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"complete")}><CheckCircle2 size={16}/>{uk?"Отримано · завершити":"Received · complete"}</button>}
            <button type="button" className="flowCancel" onClick={()=>{
              if(window.confirm(uk?"Видалити зі списку рішень на цьому пристрої? Переписка збережеться.":"Remove from the solutions list on this device? The conversation will be kept."))setFlowView(flow,"deleted");
            }}>{uk?"Видалити зі списку":"Remove from list"}</button>
            {["accepted","provided"].includes(flow.status)&&<button className="flowCancel" disabled={flowBusy===flow.id} onClick={()=>flowAction(flow,"cancel")}>{uk?"Скасувати рішення":"Cancel solution"}</button>}
          </div>
        </article>;
      })}
    </section>

    {(error||notice)&&<div className={error?"matchError":"matchNotice"} role="status">{error||notice}</div>}

    {!activeFlowForSelectedNeed&&searched&&results.length>0&&<section className="matchResults">
      <div className="matchResultsTitle"><div><Sparkles size={20}/><strong>{mode==="need"?(uk?"Знайдені рішення":"Found solutions"):(uk?"Знайдені потреби":"Found needs")}</strong></div></div>
      {mode==="need"&&results.map(item=>{
        const existing=item.opportunity_id?findActiveFlow(flows,item.opportunity_id,selectedNeedId||null):null;
        return <article className="matchResultCard" key={`${item.slug}-${item.opportunity_id||item.headline}`}>
          <div className="matchResultCopy"><span className="matchFoundBadge">{uk?"МОЖЛИВІСТЬ":"OPPORTUNITY"}</span><strong>{item.headline||item.name}</strong><div className="matchProvider"><span className="matchProviderLabel">{uk?"ХТО ПРОПОНУЄ":"PROVIDER"}</span><b>{item.name||(uk?"Користувач Atlas":"Atlas user")}</b>{item.city&&<span className="matchProviderCity"><MapPin size={15}/>{item.city}</span>}</div>{existing&&<b className={`resultFlowStatus flow-${existing.status}`}>{resultStatus(existing,uk)}</b>}</div>
          {item.opportunity_id?(existing?<Link className="matchAction secondaryAction" to={`/messages?thread=${existing.id}`}><MessageCircle size={16}/>{uk?"Відкрити розмову":"Open conversation"}</Link>:<button className="matchAction actionButton" disabled={flowBusy===item.opportunity_id} onClick={()=>startRequest(item)}>{flowBusy===item.opportunity_id?(uk?"Запускаю…":"Starting…"):(uk?"Написати й почати":"Message and start")}<ArrowRight size={16}/></button>):<Link className="matchAction" to={`/p/${item.slug}?contact=1&need=${encodeURIComponent(query.trim())}`}><MessageCircle size={16}/>{uk?"Написати":"Message"}<ArrowRight size={16}/></Link>}
        </article>;
      })}
      {mode==="opportunity"&&results.map(item=>{
        const existing=findActiveFlow(flows,selectedOpportunityId,item.need_id);
        return <article className="matchResultCard" key={item.need_id}>
          <div className="matchResultCopy"><span className="matchFoundBadge needBadge">{uk?"ПОТРЕБА":"NEED"}</span><strong>{needLabel(item,uk)}</strong><small>{item.city&&<><MapPin size={13}/>{item.city}</>} {item.display_name&&` · ${item.display_name}`} {item.needed_until&&` · ${uk?"до":"until"} ${formatDate(item.needed_until,uk)}`}</small>{item.coverage==="full"&&<em>{uk?"Вашої кількості достатньо для цієї потреби":"Your available quantity can fully cover this need"}</em>}{item.coverage==="partial"&&<em>{uk?"Можливе часткове покриття потреби":"This opportunity may partially cover the need"}</em>}{existing&&<b className={`resultFlowStatus flow-${existing.status}`}>{resultStatus(existing,uk)}</b>}</div>
          {existing?<Link className="matchAction secondaryAction" to={`/messages?thread=${existing.id}`}><MessageCircle size={16}/>{uk?"Відкрити розмову":"Open conversation"}</Link>:<button className="matchAction actionButton" disabled={flowBusy===item.need_id} onClick={()=>sendOffer(item)}>{flowBusy===item.need_id?(uk?"Надсилаю…":"Sending…"):(uk?"Запропонувати допомогу":"Offer help")}<ArrowRight size={16}/></button>}
        </article>;
      })}
    </section>}

    <div className="matchPrivacy"><Clock3 size={14}/>{uk?"Усі звернення і відповіді зберігаються в «Повідомленнях». Після прийняття можна також відкрити захищену кімнату для дзвінка.":"All requests and replies stay in Messages. After acceptance, you can also open a secure room for a call."}</div>
  </section></main>;
}
