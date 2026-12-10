import {createFallbackPlan} from "../src/services/atlasBrain.js";
import {getFreeAiStatus,runFreeAiResponse} from "./_free-ai.js";
import {getOpenAIStatus,runOpenAIResponse} from "./_openai-ai.js";
import {isInformationalQuery} from "./_search-utils.js";
import {resolveLocationContext} from "./_reverse-geocode.js";

const recentLocalPlans=new Map();

function redactAnalyticsText(value,max=600){
  return String(value||"")
    .replace(/\s+/g," ")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,"[email]")
    .replace(/(?:\+?\d[\d ()-]{7,}\d)/g,"[phone]")
    .trim()
    .slice(0,max);
}

function logAnalytics(event,data={}){
  console.log(JSON.stringify({level:"info",message:"atlas-analytics",event,...data}));
}

function logAnalyticsError(event,error,data={}){
  console.error(JSON.stringify({
    level:"error",
    message:"atlas-analytics",
    event,
    error:String(error?.message||error||"unknown").slice(0,300),
    ...data
  }));
}

function send(res,status,body){
  res.status(status).setHeader("Content-Type","application/json; charset=utf-8");
  res.setHeader("Cache-Control","no-store");
  res.end(JSON.stringify(body));
}

const schema={
  type:"object",
  additionalProperties:false,
  required:["understood","goal","intent","domain","solution_scope","urgency","needs_location","clarification","passport_search","solution_steps","external_searches","safety","result_strategy","answer"],
  properties:{
    understood:{type:"boolean"},
    goal:{type:"string"},
    intent:{type:"string"},
    domain:{type:"string"},
    solution_scope:{type:"string",enum:["local_action","destination_route","remote_action","information","transaction","mixed"]},
    urgency:{type:"string",enum:["immediate","soon","planned"]},
    needs_location:{type:"boolean"},
    clarification:{
      type:"object",
      additionalProperties:false,
      required:["required","question","options"],
      properties:{
        required:{type:"boolean"},
        question:{type:"string"},
        options:{type:"array",items:{type:"string"},maxItems:5}
      }
    },
    passport_search:{
      type:"object",
      additionalProperties:false,
      required:["terms","capability_description"],
      properties:{
        terms:{type:"array",items:{type:"string"},maxItems:12},
        capability_description:{type:"string"}
      }
    },
    solution_steps:{
      type:"array",
      minItems:1,
      maxItems:4,
      items:{
        type:"object",
        additionalProperties:false,
        required:["id","title","purpose","passport_terms","nearby_query","internet_query","nearby_relevant","internet_relevant"],
        properties:{
          id:{type:"string"},
          title:{type:"string"},
          purpose:{type:"string"},
          passport_terms:{type:"array",items:{type:"string"},maxItems:8},
          nearby_query:{type:"string"},
          internet_query:{type:"string"},
          nearby_relevant:{type:"boolean"},
          internet_relevant:{type:"boolean"}
        }
      }
    },
    external_searches:{
      type:"array",
      maxItems:5,
      items:{
        type:"object",
        additionalProperties:false,
        required:["source","mode","query","reason"],
        properties:{
          source:{type:"string",enum:["maps","web","marketplace","official","none"]},
          mode:{type:"string",enum:["nearby","destination","standard"]},
          query:{type:"string"},
          reason:{type:"string"}
        }
      }
    },
    safety:{
      type:"object",
      additionalProperties:false,
      required:["level","message"],
      properties:{
        level:{type:"string",enum:["none","caution","urgent"]},
        message:{type:"string"}
      }
    },
    result_strategy:{type:"string"},
    answer:{type:"string"}
  }
};

function extractText(data){
  if(typeof data?.output_text==="string"&&data.output_text.trim())return data.output_text;
  for(const item of data?.output||[]){
    if(item?.type!=="message")continue;
    for(const content of item?.content||[]){
      if(content?.type==="output_text"&&typeof content.text==="string")return content.text;
    }
  }
  return "";
}

async function runAtlasAi({instructions,input,maxOutputTokens=2600,timeoutMs=15000,schema=null,schemaName="atlas_response",json=true}={}){
  const openai=await getOpenAIStatus();
  if(openai.configured){
    try{
      const paid=await runOpenAIResponse({
        instructions,input,maxOutputTokens,
        timeoutMs:Math.max(5000,timeoutMs),
        schema,schemaName,
        model:"gpt-6-luna"
      });
      if(paid?.data?.status!=="incomplete"&&extractText(paid?.data))return {...paid,provider:"openai",paid:true};
    }catch(error){
      console.warn(JSON.stringify({level:"warning",message:"atlas_luna_unavailable",error:String(error?.code||error?.message||"unknown").slice(0,120)}));
    }
  }

  try{
    const free=await runFreeAiResponse({instructions,input,maxOutputTokens,timeoutMs:Math.min(timeoutMs,10000),json,schema});
    if(free?.data?.status!=="incomplete"&&extractText(free?.data))return {...free,provider:"google-gemini-free-tier",paid:false};
  }catch(error){
    console.warn(JSON.stringify({level:"warning",message:"atlas_free_ai_unavailable",error:String(error?.code||error?.message||"unknown").slice(0,120)}));
  }

  const error=new Error("atlas-ai-unavailable");
  error.code="atlas-ai-unavailable";
  throw error;
}

async function runDiagnostic(){
  try{
    const {data,model,provider,paid}=await runAtlasAi({
      instructions:"Reply exactly with OK.",
      input:"Health check",
      maxOutputTokens:32,
      timeoutMs:9000,
      json:false
    });
    return {
      api_call_ok:true,
      provider,
      model,
      paid_fallback_used:Boolean(paid),
      response_status:data?.status||"completed",
      incomplete_reason:data?.incomplete_details?.reason||null,
      output_text:extractText(data).slice(0,20)||null
    };
  }catch(error){
    return {
      api_call_ok:false,
      provider:"none",
      error_code:error?.code||"ai-unavailable",
      message:error?.message||"Request failed"
    };
  }
}

function isServiceQuery(query){
  return /шиномонтаж|ремонт|майстер|перукар|стомат|сервіс|послуг|монтаж|установ|налашту|мийк|евакуатор|нотаріус|адвокат|бухгалтер|готел|хостел|service|repair|installer|mechanic|barber|dentist|lawyer|accountant|hotel|hostel/iu.test(String(query||""));
}
function isMarketplaceQuery(query){
  return /куп|прод|придба|замов|товар|продукт|оренд(?:а|увати)|обмін|опт|гурт|постачаль|маркетплейс|оголош|buy|sell|order|product|rent|exchange|wholesale|supplier|marketplace|listing/iu.test(String(query||""));
}
function enforceSearchChannels(plan,query){
  if(!plan||typeof plan!=="object")return plan;
  const service=isServiceQuery(query);
  const informational=isInformationalQuery(query);
  const transaction=isMarketplaceQuery(query)&&!service;

  if(service){
    plan.domain="services";
    plan.solution_scope="information";
    plan.needs_location=true;
    plan.answer="";
    plan.external_searches=[{source:"web",mode:"standard",query:String(plan.goal||query).trim(),reason:"Find concrete local providers"}];
    plan.solution_steps=(plan.solution_steps||[]).map(step=>({...step,nearby_relevant:false,nearby_query:"",internet_relevant:true,internet_query:String(step?.internet_query||plan.goal||query).trim()}));
    return plan;
  }

  if(informational){
    plan.solution_scope="information";
    plan.answer="";
    plan.external_searches=(plan.external_searches||[]).map(item=>item?.source==="marketplace"?{...item,source:"web"}:item).filter(item=>item?.source!=="maps");
    if(!plan.external_searches.length){
      plan.external_searches=[{source:"web",mode:"standard",query:String(plan.goal||query).trim(),reason:"Find current external information"}];
    }
    plan.solution_steps=(plan.solution_steps||[]).map(step=>({...step,nearby_relevant:false,nearby_query:"",internet_relevant:true,internet_query:String(step?.internet_query||plan.goal||query).trim()}));
    return plan;
  }

  if(transaction){
    plan.solution_scope="transaction";
    plan.external_searches=(plan.external_searches||[]).filter(item=>item?.source==="marketplace");
    if(!plan.external_searches.length){
      plan.external_searches=[{source:"marketplace",mode:"standard",query:String(plan.goal||query).trim(),reason:"Find concrete products or listings"}];
    }
    plan.solution_steps=(plan.solution_steps||[]).map(step=>({...step,nearby_relevant:false,nearby_query:"",internet_relevant:true,internet_query:String(step?.internet_query||plan.goal||query).trim()}));
  }
  return plan;
}

function parsePlan(text){
  const raw=String(text||"").trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/i,"");
  const start=raw.indexOf("{");
  const end=raw.lastIndexOf("}");
  if(start<0||end<=start)throw new Error("brain-invalid-json");
  const plan=JSON.parse(raw.slice(start,end+1));
  if(!plan||typeof plan!=="object"||!Array.isArray(plan.solution_steps)||!Array.isArray(plan.external_searches)||!plan.passport_search){
    throw new Error("brain-invalid-plan");
  }
  return plan;
}

export default async function handler(req,res){
  const startedAt=Date.now();

  if(req.method==="GET"){
    const freeAi=await getFreeAiStatus();
    const openai=await getOpenAIStatus();
    const base={
      status:"atlas-brain-endpoint-online",
      ai:freeAi,
      free_ai:freeAi,
      paid_fallback:{provider:"openai",configured:openai.configured,model:"gpt-6-luna"},
      paid_ai_disabled:false
    };
    if(String(req.query?.test||"")==="1"){
      const diagnostic=await runDiagnostic();
      return send(res,200,{...base,...diagnostic});
    }
    return send(res,200,base);
  }

  if(req.method!=="POST")return send(res,405,{error:"method-not-allowed"});

  let body={};
  try{
    body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
  }catch{
    return send(res,400,{error:"invalid-json"});
  }

  const query=String(body.query||"").trim();
  const locationText=String(body.location_text||"").replace(/\s+/g," ").trim().slice(0,200);
  const language=body.language==="en"?"en":"uk";
  const location=body.location&&Number.isFinite(Number(body.location.latitude))&&Number.isFinite(Number(body.location.longitude))
    ?{latitude:Number(body.location.latitude),longitude:Number(body.location.longitude)}
    :null;

  if(!query)return send(res,400,{error:"query-required"});
  if(query.length>1200)return send(res,400,{error:"query-too-long"});

  logAnalytics("atlas_search_submitted",{
    query:redactAnalyticsText(query),
    language,
    location_provided:Boolean(location||locationText),
    request_id:String(req.headers?.["x-vercel-id"]||"").slice(0,160)
  });

  const locationContext=locationText
    ?{resolved:true,city:locationText,region:"",country:"",country_code:"",display_name:locationText,source:"user_text"}
    :await resolveLocationContext(location,language);

  const safetyPlan=createFallbackPlan(query,{lang:language});
  if(safetyPlan.domain==="health"){
    const plan={...safetyPlan,location_text:locationText};
    logAnalytics("atlas_brain_safety_plan",{
      domain:"health",urgency:String(plan.urgency||"").slice(0,24),
      clarification_required:Boolean(plan?.clarification?.required),duration_ms:Date.now()-startedAt
    });
    return send(res,200,{plan,model:"deterministic/safety",ai_status:"safety",paid_ai_disabled:true,location_context:locationContext});
  }

  const instructions=`You are Atlas Brain, a universal intent and solution planner. Use semantic understanding to turn the user request into the smallest practical plan.\n\nCritical rule: never rely on a registry of predefined scenarios. Treat every user request semantically, including requests you have never seen before. Examples are tests, not categories.\n\nYour job is to convert the user's natural-language request into a compact EXTERNAL search plan for Atlas. IMPORTANT: this Brain is called only AFTER Atlas has already checked Opportunity Passports and found no exact solution. Do not treat Passports as another fulfillment channel at this stage. Your job now is to understand the task and choose the correct external retrieval channel.\n\nCHANNEL POLICY: choose the smallest correct external channel for the task. Local services, workshops, doctors, hotels, restaurants and other real-world providers -> web search using the service plus city/area; maps are optional navigation links, not the primary retrieval path. Physical goods, buying, selling, renting or concrete listings -> marketplace. General or current information -> web. Laws, benefits, government rules or authoritative public data -> official. Named destinations/routes -> maps/destination. Do not use marketplace for services or informational questions. Do not use maps merely because a product can be bought in a shop. Use mixed only when the task genuinely requires more than one different external channel to complete it.\n\nClassify solution_scope semantically:\n- local_action: the user needs a nearby real person/place/service/resource.\n- destination_route: the user wants to reach a named destination, address, city, venue or place.\n- remote_action: the useful action is explicitly remote/online or local fulfillment is not materially relevant.\n- information: the user mainly wants facts/explanation.\n- transaction: buying/selling/renting/exchanging.\n- mixed: more than one of these is materially needed.\n\nMAP MODES:\n- source=maps, mode=nearby means search around the user's current location for a provider/place/resource.\n- source=maps, mode=destination means resolve the named destination globally, even when it is outside the nearby radius, then Atlas will build a route from the user's current position. For destination mode, query must contain ONLY the destination name/address (plus city/country if useful), never phrases like “route to”, “how to get”, “drive to”, or generic transport instructions.\n- For non-map sources always use mode=standard.\n\nDESTINATION ROUTE POLICY: If the user asks how to get/travel/drive/walk to a named destination, set solution_scope=destination_route, needs_location=true, and include at least one source=maps, mode=destination search. The destination query must be the actual destination, not a nearby search term. Passport search should look for people/resources that could directly help with the trip when relevant (for example driver, ride, carpool, transport), but after Passports Atlas must still build the destination route. Do not replace a route with travel advice or web articles.\n\nACTION-FIRST POLICY: Atlas exists to help the user DO something, not merely read about it. When the request is a current real-world need and a nearby person/place/service could solve it, prioritize actionable local retrieval with source=maps, mode=nearby and relevant Opportunity Passport capabilities. Informational web pages, articles, guides, category pages, regulations or official explanations are secondary and must never replace a real provider/place/action when one can reasonably be searched.

ASSISTANCE-WORDING POLICY: Distinguish the user's requested help from the underlying object. If the user says they need help buying, collecting, carrying, delivering, choosing or arranging something, the intent is not merely “show shops”. Model the practical chain: the human/service assistance first when materially relevant, then the concrete product/listing, then delivery/transport only if needed. Preserve the product itself in marketplace queries. A phrase such as “мені потрібна допомога в покупці картоплі” means help accomplishing the purchase of potatoes, not a request for a list of generic stores. Do not return generic marketplace or store names as if they were solved outcomes; retrieval should aim for concrete offers, providers or actionable places.\n\nPHYSICAL-HELP POLICY: If the user describes a current bodily symptom, pain, injury, or other health concern, do not diagnose and do not choose a disease. Treat the practical goal as finding appropriate nearby medical help. Set solution_scope=local_action and needs_location=true. If location is available, include at least one source=maps, mode=nearby search for broad appropriate care such as hospital, clinic, urgent care, family doctor, medical center or emergency department, using neutral provider terms rather than a guessed diagnosis. Populate passport_search with relevant human capabilities such as doctor, nurse, paramedic, family doctor or other suitable medical professional. Unless the user explicitly asks for medical information or explanations, do NOT use informational web/official articles as the primary retrieval path.\n\nDo not invent businesses, people, products, distances, availability, prices, diagnoses, contacts, programs, eligibility rules, routes or legal facts. Do not claim a result exists; only define what should be searched. Ask at most ONE clarification question, and only if one missing detail materially blocks a useful search. If useful searching can start without clarification, set clarification.required=false.\n\nLocation policy: if location_context is resolved, use its city/region/country in search queries whenever geography materially affects the answer. Do not ask for location again when the supplied context is sufficient. If geography is essential but location_context is unavailable, one location clarification is allowed.\n\nSource policy: when an answer depends on current official rules, public benefits, grants, regulated services, legal requirements, or government programs, include at least one external_searches item with source=official, mode=standard and a geography-specific query. For products, offers, rentals, vehicles, jobs or other listings, use marketplace/web with mode=standard as appropriate. MARKETPLACE GUARDRAIL: marketplace is ONLY for transactional/listing intent such as buy, sell, rent, exchange, jobs, or an explicit request to search a marketplace. Never use marketplace for general questions, explanations, currency rates, weather, news, schedules, laws, calculations, identity/meta questions, or other informational queries. For information use web or official sources as appropriate.\n\nINFORMATION POLICY: after the Passport miss, informational tasks must use a real external retrieval path. Prefer official for authoritative public data and web for general/current information. Leave answer empty; Atlas will display the retrieved result. For identity/meta questions about Atlas, explain that Atlas uses Gemini free tier first, GPT-6 Luna as a paid fallback when needed, and deterministic fallback if both are unavailable. When the answer depends on live/current facts (rates, prices, weather, news, schedules, availability, laws or other changing data), leave answer empty and plan the appropriate external/official search instead.\n\nSafety policy: do not add generic common-sense warnings to ordinary tasks. Set safety.level=none unless the user's request itself implies a concrete health, physical, legal, fraud, or emergency risk. For health/safety situations, do not diagnose. Mark caution/urgent only when appropriate and keep the message concise.\n\nUse the user's language (${language}). Keep search terms short and practical. result_strategy should say what Atlas should prioritize when ranking final results (for example Passport relevance first, then proximity, route time, availability, price, trust, authority, recency, urgency, and immediate actionability).`;

  const solutionChainPolicy=`SOLUTION-CHAIN POLICY: Opportunity Passports have already been checked and no exact solution was found. Now automatically execute the external search channel that best fits the task without asking the user to choose a source. Build solution_steps as the shortest practical sequence that completes this specific task, using 1-4 necessary steps only. Each step must describe a real outcome, not a generic category. A purchase may need acquisition, delivery, installation or storage, but include each link ONLY when it materially helps this user's stated goal. Never force a predefined chain onto every request. For every step provide concise Opportunity Passport terms, a practical nearby provider/place query, and a practical internet or marketplace query. Set the corresponding relevance flag to false and leave its query empty when a channel would not help. For transactions, preserve whether the user wants to buy, sell, rent or exchange. Preserve the exact product/service, requested quantity and known geography in acquisition search queries. For bulk acquisition, the first step must search concrete supplier listings able to cover the requested quantity; delivery and storage are separate steps only when they are materially required. If a bare product-and-quantity request is genuinely ambiguous between buying and selling, ask one short clarification with those two options.`;

  const context={
    query,
    language,
    location_available:Boolean(location||locationText),
    location_text:locationText,
    location_context:locationContext
  };

  const planKey=JSON.stringify([language,locationText,query.toLocaleLowerCase()]);
  function rememberLocalPlan(plan){
    if(plan.solution_scope!=="local_action"||plan.clarification?.required||!plan.external_searches?.some(search=>/\bsite:(olx\.ua|list\.in\.ua|kabanchik\.ua|top20\.ua|109\.te\.ua)\b/i.test(search.query)))return;
    recentLocalPlans.delete(planKey);
    recentLocalPlans.set(planKey,{plan,expires:Date.now()+30*60*1000});
    if(recentLocalPlans.size>100)recentLocalPlans.delete(recentLocalPlans.keys().next().value);
  }

  const fallback=async reason=>{
    let plan={...createFallbackPlan(query,{lang:language}),location_text:locationText};
    const cached=recentLocalPlans.get(planKey);
    if(cached?.expires>Date.now()){
      return send(res,200,{plan:cached.plan,model:"cached/gemini",ai_status:"cached-plan",location_context:locationContext});
    }
    if(locationText&&!isInformationalQuery(query)&&!plan.external_searches.some(search=>search.source==="marketplace")){
      try{
        const retry=await runFreeAiResponse({
          instructions:"Classify the request. For a local service return JSON {service,platforms}. Translate the problem into a short service name in the user's language. Select up to three relevant platforms from olx.ua, list.in.ua, kabanchik.ua, top20.ua and 109.te.ua. For businesses in Ternopil prefer top20.ua and 109.te.ua for contacts. For other requests return {service:'',platforms:[]}. Return JSON only.",
          input:JSON.stringify({query,city:locationText,language}),
          maxOutputTokens:220,timeoutMs:8000
        });
        const result=JSON.parse(extractText(retry.data));
        const service=typeof result.service==="string"?result.service.trim().slice(0,120):"";
        const platforms=Array.isArray(result.platforms)
          ?[...new Set(result.platforms.filter(platform=>["olx.ua","list.in.ua","kabanchik.ua","top20.ua","109.te.ua"].includes(platform)))]:[];
        if(service&&platforms.length){
          plan={...plan,goal:service,domain:"services",intent:"find_service",solution_scope:"local_action",answer:"",fallback:false,
            solution_steps:[{id:"local-service",title:service,purpose:service,passport_terms:[],nearby_query:"",nearby_relevant:false,internet_query:service,internet_relevant:true}],
            external_searches:platforms.map(platform=>({source:"web",mode:"standard",query:`${service} site:${platform}`,reason:service}))
          };
          rememberLocalPlan(plan);
          return send(res,200,{plan,model:retry.model,ai_status:"google-gemini-free-tier",location_context:locationContext});
        }
      }catch{}
    }
    logAnalytics("atlas_brain_fallback",{reason:String(reason||"ai-unavailable").slice(0,120),duration_ms:Date.now()-startedAt});
    return send(res,200,{plan,model:"deterministic/free",ai_status:"fallback",fallback_reason:String(reason||"free-ai-unavailable").slice(0,160),location_context:locationContext});
  };

  try{
    const {data,model,provider,paid}=await runAtlasAi({
      instructions:`${instructions}\n\n${solutionChainPolicy}\n\nFor local services, turn the problem into a service name. Add separate source=web queries with site:top20.ua for business contacts in Ternopil, site:olx.ua for service listings, site:kabanchik.ua for professionals, or site:list.in.ua for local businesses. Prefer Top20 for Ternopil businesses and include suitable alternatives. Use the supplied city as location context, and leave it out of Top20 query text because the directory is filtered by city. If you know the matching Kabanchik category for this city, you may use site:kabanchik.ua/ua/<city-slug>/category/<category-slug>.\n\nReturn only the structured Atlas plan.`,
      input:JSON.stringify(context),
      maxOutputTokens:2600,
      timeoutMs:12000,
      schema,
      schemaName:"atlas_brain_plan",
      json:true
    });

    if(data?.status==="incomplete"){
      return fallback(data?.incomplete_details?.reason||"brain-incomplete-response");
    }

    const text=extractText(data);
    if(!text)return fallback("brain-empty-response");

    let plan;
    try{
      plan=enforceSearchChannels(parsePlan(text),query);
    }catch{
      return fallback("brain-invalid-json");
    }

    logAnalytics("atlas_brain_completed",{
      domain:String(plan?.domain||"").slice(0,80),
      solution_scope:String(plan?.solution_scope||"").slice(0,40),
      urgency:String(plan?.urgency||"").slice(0,24),
      step_count:Array.isArray(plan?.solution_steps)?plan.solution_steps.length:0,
      clarification_required:Boolean(plan?.clarification?.required),
      duration_ms:Date.now()-startedAt
    });

    rememberLocalPlan(plan);
    return send(res,200,{plan,model,ai_status:provider,paid_fallback_used:Boolean(paid),location_context:locationContext});
  }catch(error){
    logAnalyticsError("atlas_brain_ai_unavailable",error,{duration_ms:Date.now()-startedAt});
    return fallback(error?.name==="AbortError"?"ai-timeout":error?.code||error?.message||"ai-unavailable");
  }
}
