import test from "node:test";
import assert from "node:assert/strict";
import brainHandler from "../api/brain.js";
import externalSearchHandler from "../api/external-search.js";
import groundedSearchHandler from "../api/grounded-search.js";
import googleMapsHandler from "../api/google-maps.js";
import {FREE_AI_MODEL} from "../api/_free-ai.js";
import {OPENAI_AI_MODEL} from "../api/_openai-ai.js";
import {analyzeAtlasQuery} from "../src/services/atlasBrain.js";

function recorder(){
  return {
    statusCode:0,
    headers:{},
    body:null,
    status(code){this.statusCode=code;return this},
    setHeader(name,value){this.headers[name]=value;return this},
    end(value){this.body=JSON.parse(value);return this}
  };
}

test("pins Atlas to the Gemini model documented for the free tier",()=>{
  assert.equal(FREE_AI_MODEL,"gemini-3.5-flash-lite");
});

test("pins Atlas Brain to the current OpenAI provider by default",()=>{
  assert.equal(OPENAI_AI_MODEL,"gpt-6-luna");
});

test("Brain never calls Qwen when the OpenAI key is unavailable",async()=>{
  const originalFetch=globalThis.fetch;
  const previous={
    openai:process.env.OPENAI_API_KEY,
    gemini:process.env.GEMINI_FREE_TIER_API_KEY,
    qwen:process.env.DASHSCOPE_API_KEY
  };
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_FREE_TIER_API_KEY;
  process.env.DASHSCOPE_API_KEY="must-not-be-used";
  globalThis.fetch=async()=>{throw new Error("unexpected-network-call")};
  try{
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"100 кг гороху",language:"uk",location_text:"Тернопіль"},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.ai_status,"fallback");
    assert.equal(res.body.model,"deterministic/free");
    assert.ok(res.body.plan.external_searches.some(item=>item.source==="marketplace"));
  }finally{
    globalThis.fetch=originalFetch;
    if(previous.openai===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.openai;
    if(previous.gemini===undefined)delete process.env.GEMINI_FREE_TIER_API_KEY;else process.env.GEMINI_FREE_TIER_API_KEY=previous.gemini;
    if(previous.qwen===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=previous.qwen;
  }
});

test("Brain always uses deterministic safety triage for a bodily symptom",async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error("unexpected-network-call")};
  try{
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"болить живіт",language:"uk"},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.ai_status,"safety");
    assert.equal(res.body.model,"deterministic/safety");
    assert.equal(res.body.plan.domain,"health");
    assert.equal(res.body.plan.clarification.required,true);
    assert.equal(res.body.plan.external_searches.length,0);
  }finally{
    globalThis.fetch=originalFetch;
  }
});

test("Brain retries local service planning with a small Gemini request",async t=>{
  const previous=process.env.GEMINI_FREE_TIER_API_KEY;
  process.env.GEMINI_FREE_TIER_API_KEY="test-only";
  try{
    const generate=t.mock.method(globalThis,"fetch",async (_url,options)=>{
      const {generationConfig}=JSON.parse(options.body);
      if(generationConfig.responseJsonSchema)return Response.json({error:{status:"UNAVAILABLE"}},{status:503});
      const text=JSON.stringify({service:"ремонт пральних машин",platforms:["olx.ua","list.in.ua","example.org"]});
      return Response.json({candidates:[{content:{parts:[{text}]}}]});
    });
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"зламалась стіралка",language:"uk",location_text:"Тернопіль"},headers:{}},res);
    assert.equal(res.body.plan.solution_scope,"local_action");
    assert.deepEqual(res.body.plan.external_searches.map(item=>item.query),[
      "ремонт пральних машин site:olx.ua","ремонт пральних машин site:list.in.ua"
    ]);
    assert.ok(generate.mock.callCount()>1);
  }finally{
    if(previous===undefined)delete process.env.GEMINI_FREE_TIER_API_KEY;else process.env.GEMINI_FREE_TIER_API_KEY=previous;
  }
});

test("Brain uses Gemini fallback only when OpenAI is unavailable",async()=>{
  const originalFetch=globalThis.fetch;
  const previous={openai:process.env.OPENAI_API_KEY,gemini:process.env.GEMINI_FREE_TIER_API_KEY};
  delete process.env.OPENAI_API_KEY;
  process.env.GEMINI_FREE_TIER_API_KEY="gemini-free-key";
  const calls=[];
  const plan={
    understood:true,goal:"100 кг гороху",intent:"buy",domain:"agriculture",solution_scope:"transaction",urgency:"planned",needs_location:true,
    clarification:{required:false,question:"",options:[]},
    passport_search:{terms:["горох"],capability_description:"Постачальники гороху"},
    solution_steps:[{id:"buy",title:"Знайти горох",purpose:"Придбати 100 кг гороху",passport_terms:["горох"],nearby_query:"горох магазин",internet_query:"купити 100 кг гороху",nearby_relevant:true,internet_relevant:true}],
    external_searches:[{source:"maps",mode:"nearby",query:"горох магазин",reason:"знайти поруч"},{source:"marketplace",mode:"standard",query:"купити 100 кг гороху",reason:"знайти пропозиції"}],
    safety:{level:"none",message:""},result_strategy:"Паспорти, магазини поруч, маркетплейси"
  };
  globalThis.fetch=async(url,options={})=>{
    calls.push({url:String(url),apiKey:options.headers?.["x-goog-api-key"]||""});
    if(String(url).includes("generativelanguage.googleapis.com"))return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(plan)}]}}]}),{status:200,headers:{"Content-Type":"application/json"}});
    throw new Error("unexpected-url");
  };
  try{
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"100 кг гороху",language:"uk"},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.ai_status,"google-gemini-free-tier");
    assert.equal(res.body.model,"gemini-3.5-flash-lite");
    assert.ok(calls.some(call=>call.url.includes("generativelanguage.googleapis.com")&&call.apiKey==="gemini-free-key"));
    assert.ok(calls.every(call=>!call.url.includes("api.openai.com")));
  }finally{
    globalThis.fetch=originalFetch;
    if(previous.openai===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.openai;
    if(previous.gemini===undefined)delete process.env.GEMINI_FREE_TIER_API_KEY;else process.env.GEMINI_FREE_TIER_API_KEY=previous.gemini;
  }
});

test("Brain uses OpenAI Responses as the primary Atlas provider",async()=>{
  const originalFetch=globalThis.fetch;
  const previous={
    openai:process.env.OPENAI_API_KEY,
    model:process.env.OPENAI_MODEL,
    gemini:process.env.GEMINI_FREE_TIER_API_KEY,
    qwen:process.env.DASHSCOPE_API_KEY
  };
  process.env.OPENAI_API_KEY="openai-test-key";
  process.env.OPENAI_MODEL="gpt-6-luna";
  process.env.GEMINI_FREE_TIER_API_KEY="must-not-be-used";
  process.env.DASHSCOPE_API_KEY="must-not-be-used";
  const plan={
    understood:true,goal:"100 кг гороху",intent:"buy",domain:"agriculture",solution_scope:"transaction",urgency:"planned",needs_location:true,
    clarification:{required:false,question:"",options:[]},
    passport_search:{terms:["горох"],capability_description:"Постачальники гороху"},
    solution_steps:[{id:"buy",title:"Знайти горох",purpose:"Придбати 100 кг гороху",passport_terms:["горох"],nearby_query:"",internet_query:"купити 100 кг гороху",nearby_relevant:false,internet_relevant:true}],
    external_searches:[{source:"marketplace",mode:"standard",query:"купити 100 кг гороху",reason:"знайти пропозиції"}],
    safety:{level:"none",message:""},result_strategy:"Паспорти, потім перевірені пропозиції",answer:""
  };
  const calls=[];
  globalThis.fetch=async(url,options={})=>{
    calls.push({url:String(url),headers:options.headers||{},body:JSON.parse(options.body||"{}")});
    if(String(url)==="https://api.openai.com/v1/responses"){
      return new Response(JSON.stringify({status:"completed",model:"gpt-6-luna",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(plan)}]}]}),{status:200,headers:{"Content-Type":"application/json"}});
    }
    throw new Error(`unexpected-url:${url}`);
  };
  try{
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"100 кг гороху",language:"uk",location_text:"Тернопіль"},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.ai_status,"openai");
    assert.equal(res.body.model,"gpt-6-luna");
    assert.equal(calls.length,1);
    assert.equal(calls[0].headers.Authorization,"Bearer openai-test-key");
    assert.equal(calls[0].body.text.format.type,"json_schema");
    assert.equal(calls[0].body.text.format.name,"atlas_brain_plan");
    assert.equal(calls[0].body.model,"gpt-6-luna");
  }finally{
    globalThis.fetch=originalFetch;
    if(previous.openai===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.openai;
    if(previous.model===undefined)delete process.env.OPENAI_MODEL;else process.env.OPENAI_MODEL=previous.model;
    if(previous.gemini===undefined)delete process.env.GEMINI_FREE_TIER_API_KEY;else process.env.GEMINI_FREE_TIER_API_KEY=previous.gemini;
    if(previous.qwen===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=previous.qwen;
  }
});

test("Brain prefers OpenAI through Vercel AI Gateway when OIDC is available",async()=>{
  const originalFetch=globalThis.fetch;
  const previous={
    openai:process.env.OPENAI_API_KEY,
    gateway:process.env.AI_GATEWAY_API_KEY,
    oidc:process.env.VERCEL_OIDC_TOKEN
  };
  process.env.OPENAI_API_KEY="exhausted-direct-key";
  delete process.env.AI_GATEWAY_API_KEY;
  process.env.VERCEL_OIDC_TOKEN="vercel-oidc-token";
  const plan={
    understood:true,goal:"100 кг гороху",intent:"buy",domain:"agriculture",solution_scope:"transaction",urgency:"planned",needs_location:true,
    clarification:{required:false,question:"",options:[]},
    passport_search:{terms:["горох"],capability_description:"Постачальники гороху"},
    solution_steps:[{id:"buy",title:"Знайти горох",purpose:"Придбати 100 кг гороху",passport_terms:["горох"],nearby_query:"",internet_query:"купити 100 кг гороху",nearby_relevant:false,internet_relevant:true}],
    external_searches:[{source:"marketplace",mode:"standard",query:"купити 100 кг гороху",reason:"знайти пропозиції"}],
    safety:{level:"none",message:""},result_strategy:"Паспорти, потім перевірені пропозиції",answer:""
  };
  let call=null;
  globalThis.fetch=async(url,options={})=>{
    call={url:String(url),headers:options.headers||{},body:JSON.parse(options.body||"{}")};
    return new Response(JSON.stringify({
      status:"completed",model:"openai/gpt-6-luna",
      output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(plan)}]}]
    }),{status:200,headers:{"Content-Type":"application/json"}});
  };
  try{
    const res=recorder();
    await brainHandler({method:"POST",body:{query:"100 кг гороху",language:"uk"},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.ai_status,"openai");
    assert.equal(call.url,"https://ai-gateway.vercel.sh/v1/responses");
    assert.equal(call.headers.Authorization,"Bearer vercel-oidc-token");
    assert.equal(call.body.model,"openai/gpt-6-luna");
  }finally{
    globalThis.fetch=originalFetch;
    if(previous.openai===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.openai;
    if(previous.gateway===undefined)delete process.env.AI_GATEWAY_API_KEY;else process.env.AI_GATEWAY_API_KEY=previous.gateway;
    if(previous.oidc===undefined)delete process.env.VERCEL_OIDC_TOKEN;else process.env.VERCEL_OIDC_TOKEN=previous.oidc;
  }
});

test("grounded search uses OpenAI web_search and returns cited sources",async()=>{
  const originalFetch=globalThis.fetch;
  const previous=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY="openai-test-key";
  let requestBody=null;
  globalThis.fetch=async(url,options={})=>{
    assert.equal(String(url),"https://api.openai.com/v1/responses");
    requestBody=JSON.parse(options.body||"{}");
    return new Response(JSON.stringify({
      status:"completed",model:"gpt-6-luna",
      output:[
        {type:"web_search_call",action:{type:"search",sources:[{url:"https://example.com/answer",title:"Перевірене джерело"}]}},
        {type:"message",content:[{type:"output_text",text:"Знайдено актуальний перевірений варіант.",annotations:[{type:"url_citation",url:"https://example.com/answer",title:"Перевірене джерело"}]}]}
      ]
    }),{status:200,headers:{"Content-Type":"application/json"}});
  };
  try{
    const res=recorder();
    await groundedSearchHandler({method:"POST",body:{goal:"знайти рішення",query:"актуальний варіант",language:"uk"}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.configured,true);
    assert.equal(res.body.search_status,"grounded-answer");
    assert.ok(res.body.results.some(item=>item.url==="https://example.com/answer"));
    assert.deepEqual(requestBody.tools,[{type:"web_search",search_context_size:"low"}]);
    assert.equal(requestBody.tool_choice,"required");
    assert.deepEqual(requestBody.include,["web_search_call.action.sources"]);
  }finally{
    globalThis.fetch=originalFetch;
    if(previous===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;
  }
});

test("external service search rejects shared prefixes and results that only match the city",async()=>{
  const originalFetch=globalThis.fetch;
  const cityOnlyResults=[
    ["https://cabinet.court.gov.ua/","Електронний суд"],
    ["https://city.example/news","Новини Тернополя"],
    ["https://city.example/council","Тернопільська міська рада"]
  ].map(([url,title])=>`<a class="result__a" href="${url}">${title}</a>`).join("");
  const serviceUrl="https://services.example/electrician";
  globalThis.fetch=async url=>{
    const host=new URL(url).hostname;
    if(host==="html.duckduckgo.com")return new Response(cityOnlyResults);
    if(host==="www.bing.com")return new Response(
      `<rss><channel><item><title>Послуги електрика в Тернополі</title><link>${serviceUrl}</link></item></channel></rss>`
    );
    return new Response("");
  };
  try{
    const res=recorder();
    await externalSearchHandler({
      method:"POST",
      body:{
        goal:"електрик",
        domain:"побутові послуги",
        location_text:"Тернопіль",
        language:"uk",
        searches:[{source:"web",query:"виклик електрика Тернопіль"}]
      }
    },res);
    assert.equal(res.statusCode,200);
    assert.deepEqual(res.body.results.map(item=>item.url),[serviceUrl]);
  }finally{
    globalThis.fetch=originalFetch;
  }
});

test("local web search requires both the selected city and the specific service",async t=>{
  const matching="https://repair.example/boiler";
  t.mock.method(globalThis,"fetch",async ()=>new Response([
    ["https://vin.example/boiler","Ремонт котлів у Вінниці"],
    ["https://repair.example/flats","Ремонт квартир в Ізяславі"],
    [matching,"Ремонт котлів в Ізяславі"]
  ].map(([url,title])=>`<a class="result__a" href="${url}">${title}</a>`).join("")));
  const res=recorder();
  await externalSearchHandler({method:"POST",body:{
    goal:"Ремонт котла",location_text:"Ізяслав",solution_scope:"local_action",
    searches:[{source:"web",query:"ремонт котла"}]
  }},res);
  assert.deepEqual(res.body.results.map(item=>item.url),[matching]);
});

test("electrician plans search for service profiles with the map available as a separate action",async t=>{
  const mock=t.mock.method(globalThis,"fetch",async()=>Response.json({
    plan:{domain:"services",solution_scope:"local_action",external_searches:[{source:"maps",mode:"nearby",query:"електрик"}],solution_steps:[]}
  }));
  const plan=await analyzeAtlasQuery("електрик",{locationText:"Тернопіль"});
  assert.equal(mock.mock.callCount(),1);
  assert.equal(plan.solution_scope,"local_action");
  assert.deepEqual(plan.external_searches.map(item=>item.source),["web"]);
  assert.deepEqual(plan.solution_steps.map(step=>[step.nearby_relevant,step.internet_query]),[[false,"електрик"]]);

  const information=await analyzeAtlasQuery("що таке електромонтаж",{locationText:"Тернопіль"});
  assert.equal(information.solution_scope,"information");
});

test("electrician search returns live profile links and excludes OLX jobs and category pages",async t=>{
  const olxService="https://www.olx.ua/d/uk/obyavlenie/elektrik-elektromontazh-IDABC.html";
  const links=[
    [olxService,"Послуги електрика в Тернополі"],
    ["https://www.olx.ua/d/uk/obyavlenie/vakansiya-IDXYZ.html","Вакансія: електрик Тернопіль"],
    ["https://www.olx.ua/d/uk/obyavlenie/elektrik-lviv-IDDEF.html","Електрик у Львові"],
    ["https://www.olx.ua/uk/uslugi/ternopol/q-elektryk/","Електрики в Тернополі"]
  ].map(([url,title])=>`<a class="result__a" href="${url}">${title}</a>`).join("");
  const fetchMock=t.mock.method(globalThis,"fetch",async url=>{
    const target=new URL(url);
    if(target.hostname==="kabanchik.ua"){
      assert.equal(target.pathname,"/ua/ternopil/category/elektryk");
      return new Response(
        '<a href="/ua/user/123"><img alt="Ім’я майстра"></a>'+
        '<a href="/ua/user/123"><span>Майстер А.</span></a>'+
        '<a href="/ua/user/123"><span>Майстер А.</span></a>'
      );
    }
    return new Response(target.hostname==="html.duckduckgo.com"?links:"");
  });
  const res=recorder();
  await externalSearchHandler({
    method:"POST",
    body:{
      goal:"електрик",
      solution_scope:"local_action",
      location_text:"Тернопіль",
      language:"uk",
      searches:[{source:"web",query:"електрик Тернопіль"}]
    }
  },res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body.results.map(item=>[item.result_kind,item.url]),[
    ["service_profile","https://kabanchik.ua/ua/user/123"],
    ["service_profile",olxService]
  ]);
  const queries=fetchMock.mock.calls.map(call=>new URL(call.arguments[0]));
  assert.ok(queries.some(url=>url.hostname==="html.duckduckgo.com"&&url.searchParams.get("q").includes("site:olx.ua")));
});

test("local service search uses the planned platforms and returns concrete provider pages",async t=>{
  const urls={
    "kabanchik.ua":"https://kabanchik.ua/ua/user/123",
    "olx.ua":"https://www.olx.ua/d/uk/obyavlenie/remont-IDABC.html",
    "list.in.ua":"https://list.in.ua/12345/repair"
  };
  const fetchMock=t.mock.method(globalThis,"fetch",async raw=>{
    const target=new URL(raw);
    if(target.href===urls["list.in.ua"])return new Response('<main><a href="tel:+380 (44) 000-00-00">Подзвонити</a></main><footer><a href="tel:+380440000001">Підтримка</a></footer>');
    const platform=target.searchParams.get("q")?.match(/site:(\S+)/)?.[1];
    if(target.hostname!=="html.duckduckgo.com"||!urls[platform])return new Response("");
    return new Response(`<a class="result__a" href="${urls[platform]}">Ремонт пральних машин Тернопіль</a>`);
  });
  const res=recorder();
  await externalSearchHandler({method:"POST",body:{
    goal:"зламалась стіралка",solution_scope:"local_action",location_text:"Тернопіль",language:"uk",
    searches:Object.keys(urls).map(platform=>({source:"web",query:`ремонт пральних машин site:${platform}`}))
  }},res);
  assert.deepEqual(res.body.results.map(item=>item.url),[urls["list.in.ua"],urls["olx.ua"],urls["kabanchik.ua"]]);
  assert.equal(res.body.results[0].phone,"+380440000000");
  assert.ok(fetchMock.mock.calls.some(call=>new URL(call.arguments[0]).searchParams.get("q")?.includes("Тернопіль")));
});

test("Ternopil searches Top20, 109 and OLX when the plan contains only Top20",async t=>{
  const profile="https://top20.ua/tr/services/repair/workshop.html";
  const listing="https://www.olx.ua/d/uk/obyavlenie/remont-IDABC.html";
  t.mock.method(globalThis,"fetch",async raw=>{
    const url=new URL(raw);
    if(url.pathname==="/tr/search"){
      assert.equal(url.searchParams.get("query"),"ремонт пральних машин");
      return new Response(`<div class="caption-title"><a href="${profile}">Майстерня</a></div>`);
    }
    if(url.href===profile)return new Response('<script type="application/ld+json">{"@type":"LocalBusiness","name":"Майстерня","telephone":"+380 (44) 000-00-00","address":{"streetAddress":"Тернопіль, Мазепи, 1"}}</script>');
    if(url.hostname==="109.te.ua")return new Response('<a href="/місто_Тернопіль/шукати_організацію/майстер"><b>Майстер</b></a></td></tr></table></td><td><div>Тернопіль, Мазепи, 2</div></td><td><div>(0352) 000001</div></td>');
    if(url.hostname==="html.duckduckgo.com")return new Response(`<a class="result__a" href="${listing}">Ремонт пральних машин Тернопіль</a>`);
    return new Response("");
  });
  const searches=[{source:"web",query:"ремонт пральних машин Тернопіль site:top20.ua"}];
  const res=recorder();
  await externalSearchHandler({method:"POST",body:{goal:"ремонт пральних машин",solution_scope:"local_action",location_text:"Тернопіль",searches}},res);
  assert.deepEqual(res.body.results.map(({source_name,phone})=>[source_name,phone]),[
    ["Top20","+380440000000"],["109.te.ua","+380352000001"],["OLX",""]
  ]);
});

test("external commerce search covers known grocery stores and marketplaces without an API call",async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error("unexpected-network-call")};
  try{
    const res=recorder();
    await externalSearchHandler({
      method:"POST",
      body:{
        goal:"100 кг гороху",
        domain:"agriculture",
        location_text:"Тернопіль",
        language:"uk",
        searches:[{source:"marketplace",query:"купити 100 кг гороху",reason:"придбати"}]
      }
    },res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.paid_search_disabled,true);
    assert.deepEqual(new Set(res.body.results.map(item=>item.source_name)),new Set([
      "АТБ","Сільпо","METRO","NOVUS","Auchan","Rozetka","OLX","Prom.ua","Flagma"
    ]));
  }finally{
    globalThis.fetch=originalFetch;
  }
});

test("bulk potato requests work through Brain and external search with digits or words",async()=>{
  const originalFetch=globalThis.fetch;
  const previous={openai:process.env.OPENAI_API_KEY,gemini:process.env.GEMINI_FREE_TIER_API_KEY};
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_FREE_TIER_API_KEY;
  globalThis.fetch=async()=>{throw new Error("unexpected-network-call")};
  try{
    for(const query of ["20 тон картоплі","двадцять тонн картоплі"]){
      const brainRes=recorder();
      await brainHandler({method:"POST",body:{query,language:"uk",location_text:"Тернопіль"},headers:{}},brainRes);
      assert.equal(brainRes.statusCode,200,query);
      assert.equal(brainRes.body.plan.intent,"buy",query);
      assert.equal(brainRes.body.plan.solution_scope,"transaction",query);
      assert.equal(brainRes.body.plan.external_searches.some(item=>item.source==="marketplace"),true,query);

      const searchRes=recorder();
      await externalSearchHandler({
        method:"POST",
        body:{
          goal:query,
          domain:"agriculture",
          location_text:"Тернопіль",
          language:"uk",
          searches:[{source:"marketplace",query,reason:"придбати"}]
        }
      },searchRes);
      assert.equal(searchRes.statusCode,200,query);
      assert.deepEqual(new Set(searchRes.body.results.map(item=>item.source_name)),new Set([
        "Flagma","Agro-Ukraine","Agrotorg","Agrotender","OLX","Prom.ua"
      ]),query);
    }
  }finally{
    globalThis.fetch=originalFetch;
    if(previous.openai===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous.openai;
    if(previous.gemini===undefined)delete process.env.GEMINI_FREE_TIER_API_KEY;else process.env.GEMINI_FREE_TIER_API_KEY=previous.gemini;
  }
});

test("Google Places requires a configured key and map links remain available",async()=>{
  const previousMaps=process.env.GOOGLE_MAPS_API_KEY;
  const previousPlaces=process.env.GOOGLE_PLACES_API_KEY;
  delete process.env.GOOGLE_MAPS_API_KEY;
  delete process.env.GOOGLE_PLACES_API_KEY;
  try{
    const withoutKey=recorder();
    await googleMapsHandler({method:"GET"},withoutKey);
    assert.equal(withoutKey.statusCode,200);
    assert.equal(withoutKey.body.google_maps_key_configured,false);
    assert.equal(withoutKey.body.paid_google_maps_api_disabled,true);
    assert.equal(withoutKey.body.google_maps_links_enabled,true);

    process.env.GOOGLE_MAPS_API_KEY="configured-test-key";
    const withKey=recorder();
    await googleMapsHandler({method:"GET"},withKey);
    assert.equal(withKey.statusCode,200);
    assert.equal(withKey.body.google_maps_key_configured,true);
    assert.equal(withKey.body.paid_google_maps_api_disabled,false);
    assert.equal(withKey.body.google_maps_links_enabled,true);
  }finally{
    if(previousMaps===undefined)delete process.env.GOOGLE_MAPS_API_KEY;else process.env.GOOGLE_MAPS_API_KEY=previousMaps;
    if(previousPlaces===undefined)delete process.env.GOOGLE_PLACES_API_KEY;else process.env.GOOGLE_PLACES_API_KEY=previousPlaces;
  }
});
