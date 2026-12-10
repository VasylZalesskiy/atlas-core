import {
  buildMarketplaceShortcuts,extractListingQuantityTonnes,extractPriceText,extractRequestedTonnes,
  hostname,inferSourceType,isElectricianServiceRequest,isProductTransaction,marketplaceSearchTerm,rankMarketplaceResults,resultKind,sourceGroupsFor,sourceName
} from "./_search-utils.js";

function send(res,status,body){
  res.status(status).setHeader("Content-Type","application/json; charset=utf-8");
  res.setHeader("Cache-Control","no-store");
  res.end(JSON.stringify(body));
}

function cleanText(value){return String(value||"").replace(/\s+/g," ").trim()}
function logAnalytics(event,data={}){console.log(JSON.stringify({level:"info",message:"atlas-analytics",event,...data}))}

function decodeEntities(value){
  return String(value||"")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1")
    .replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">")
    .replace(/&#(\d+);/g,(_,code)=>String.fromCodePoint(Number(code)||32))
    .replace(/&#x([0-9a-f]+);/gi,(_,code)=>String.fromCodePoint(parseInt(code,16)||32));
}

function stripHtml(value){return cleanText(decodeEntities(String(value||"").replace(/<[^>]+>/g," ")))}

function safeHttpUrl(value){
  try{
    const url=new URL(decodeEntities(value));
    if(!/^https?:$/.test(url.protocol))return "";
    return url.toString();
  }catch{return ""}
}

function unwrapDuckUrl(value){
  const url=safeHttpUrl(value.startsWith("//")?`https:${value}`:value);
  if(!url)return "";
  try{
    const parsed=new URL(url);
    if(/duckduckgo\.com$/i.test(parsed.hostname)&&parsed.pathname.startsWith("/l/")){
      return safeHttpUrl(decodeURIComponent(parsed.searchParams.get("uddg")||""));
    }
  }catch{}
  return url;
}

async function fetchText(url,{language="uk",timeoutMs=5200,browserLike=false,redirect="follow"}={}){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{
      headers:{
        "User-Agent":browserLike
          ?"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36"
          :"Mozilla/5.0 (compatible; AtlasSolutionBot/1.0; +https://atlas-core-two.vercel.app/)",
        "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language":language==="uk"?"uk-UA,uk;q=0.9,en;q=0.6":"en-US,en;q=0.9"
      },
      signal:controller.signal,
      redirect
    });
    if(!response.ok)throw new Error(`search-http-${response.status}`);
    if(/charset=windows-1251/i.test(response.headers.get("content-type")||"")){
      return new TextDecoder("windows-1251").decode(await response.arrayBuffer());
    }
    return await response.text();
  }finally{clearTimeout(timer)}
}

function parseBingRss(xml){
  const items=[];
  const blocks=String(xml||"").match(/<item>[\s\S]*?<\/item>/gi)||[];
  for(const block of blocks){
    const title=stripHtml(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1]||"");
    const link=safeHttpUrl(stripHtml(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1]||""));
    const snippet=stripHtml(block.match(/<description>([\s\S]*?)<\/description>/i)?.[1]||"");
    if(title&&link)items.push({title,url:link,snippet});
  }
  return items;
}

function parseDuckHtml(html){
  const anchors=[...String(html||"").matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets=[...String(html||"").matchAll(/<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi)];
  return anchors.map((match,index)=>({
    title:stripHtml(match[2]),
    url:unwrapDuckUrl(match[1]),
    snippet:stripHtml(snippets[index]?.[1]||"")
  })).filter(item=>item.title&&item.url);
}

function googleResultUrl(raw){
  const value=decodeEntities(raw||"");
  if(value.startsWith("/url?")){
    try{
      const parsed=new URL(`https://www.google.com${value}`);
      return safeHttpUrl(parsed.searchParams.get("q")||parsed.searchParams.get("url")||"");
    }catch{return ""}
  }
  return safeHttpUrl(value);
}

function parseGoogleHtml(html){
  const text=String(html||"");
  const items=[];
  const direct=/<a[^>]+href="(https?:\/\/[^"#]+)"[^>]*>[\s\S]{0,700}?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  const redirect=/<a[^>]+href="(\/url\?[^"#]+)"[^>]*>[\s\S]{0,700}?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  for(const pattern of [direct,redirect]){
    for(const match of text.matchAll(pattern)){
      const url=googleResultUrl(match[1]);
      const title=stripHtml(match[2]);
      if(!url||!title)continue;
      const tail=text.slice((match.index||0)+match[0].length,(match.index||0)+match[0].length+1800);
      const snippet=stripHtml(tail.match(/<(?:div|span)[^>]+class="[^"]*(?:VwiC3b|yXK7lf|aCOpRe)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/i)?.[1]||"");
      items.push({title,url,snippet});
    }
  }
  return items;
}

const SEARCH_STOP=new Set([
  "який","яка","яке","які","як","що","де","коли","хто","для","мені","потрібно","потрібен","потрібна","потрібні",
  "купити","куплю","продати","продам","знайти","україна","україні","україни","у","в","на","по","до","від","та","і","або",
  "what","how","where","when","who","need","find","buy","sell","for","the","and","or","in","on","to","from","ukraine",
  "site","com","ua","net","org"
]);

function relevanceWords(query){
  return String(query||"").toLowerCase()
    .replace(/site:\S+/g," ")
    .replace(/[^\p{L}\p{N}\s-]/gu," ")
    .split(/\s+/)
    .filter(word=>word.length>2&&!SEARCH_STOP.has(word)&&!/^[0-9]+(?:[.,][0-9]+)?$/.test(word));
}

function wordsMatch(first,second){
  if(first===second)return true;
  const [shorter,longer]=first.length<=second.length?[first,second]:[second,first];
  return shorter.length>=6&&longer.startsWith(shorter.slice(0,-1));
}

function resultRelevance(item,query){
  const tokens=relevanceWords(query).slice(0,8).map(word=>word.slice(0,5));
  if(!tokens.length)return 1;
  const hay=`${item?.title||""} ${item?.snippet||""}`.toLowerCase();
  let hits=0;
  for(const token of tokens){if(hay.includes(token))hits+=1}
  return hits;
}

function hostMatchesDomain(url,domain){
  const host=hostname(url);
  const target=String(domain||"").replace(/^www\./,"").toLowerCase();
  return Boolean(host&&target&&(host===target||host.endsWith(`.${target}`)));
}

function filterSearchResults(items,query,{expectedDomain="",topic=[],limit=8,acceptResult}={}){
  const seen=new Set();
  return (items||[])
    .map(item=>({...item,relevance:resultRelevance(item,query)}))
    .filter(item=>item.relevance>0)
    .filter(item=>!topic.length||relevanceWords(item.title+" "+item.snippet)
      .some(word=>topic.some(term=>wordsMatch(word,term))))
    .filter(item=>!expectedDomain||hostMatchesDomain(item.url,expectedDomain))
    .filter(item=>!acceptResult||acceptResult(item))
    .filter(item=>{
      const host=hostname(item.url);
      if(!host||/^(?:www\.)?(?:bing\.com|duckduckgo\.com|google\.com)$/i.test(host))return false;
      const key=item.url.replace(/[#?].*$/,"_");
      if(seen.has(key))return false;
      seen.add(key);return true;
    })
    .sort((a,b)=>b.relevance-a.relevance)
    .slice(0,limit)
    .map(({relevance,...item})=>item);
}

async function liveWebSearch(query,{language="uk",timeoutMs,...filterOptions}={}){
  const q=cleanText(query).slice(0,450);
  if(!q)return [];
  const out=[];
  const threshold=Math.min(3,filterOptions.limit??8);

  try{
    const region=language==="uk"?"ua-uk":"us-en";
    const html=await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=${region}`,{language,timeoutMs});
    out.push(...parseDuckHtml(html));
  }catch{}

  let filtered=filterSearchResults(out,q,filterOptions);
  if(filtered.length>=threshold)return filtered;

  try{
    const google=await fetchText(`https://www.google.com/search?hl=${language==="uk"?"uk":"en"}&gl=${language==="uk"?"ua":"us"}&num=10&filter=0&q=${encodeURIComponent(q)}`,{language,timeoutMs,browserLike:true});
    out.push(...parseGoogleHtml(google));
  }catch{}

  filtered=filterSearchResults(out,q,filterOptions);
  if(filtered.length>=threshold)return filtered;

  try{
    const rss=await fetchText(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}&setlang=${language==="uk"?"uk-UA":"en-US"}&cc=${language==="uk"?"UA":"US"}`,{language,timeoutMs});
    out.push(...parseBingRss(rss));
  }catch{}

  return filterSearchResults(out,q,filterOptions);
}

function concreteSearchResult(item,{sourceGroup="open-web",language="uk",official=false,commerce=false}={}){
  const text=`${item.title} ${item.snippet}`;
  const type=inferSourceType(item.url);
  const kind=commerce?resultKind(item.url):(official||type==="official"?"official_result":"web_result");
  return {
    title:item.title,
    snippet:item.snippet,
    url:item.url,
    source_type:official?"official":type,
    source_name:sourceName(item.url),
    source_group:sourceGroup,
    result_kind:kind,
    price_text:extractPriceText(text),
    location_text:"",
    quantity_tonnes:extractListingQuantityTonnes(text),
    quantity_text:"",
    verification_text:language==="uk"
      ?"Atlas знайшов цю конкретну сторінку у веб-пошуку. Перевірте актуальність деталей у першоджерелі."
      :"Atlas found this concrete page in web search. Confirm current details at the source."
  };
}

function uniqueResults(items){
  const seen=new Set();
  return items.filter(item=>{
    const key=(item?.url||"").replace(/[#?].*$/,"_")||`${item?.source_name}:${item?.title}`;
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
}

function commerceTargets(groups,limit=14){
  const targets=[];
  let depth=0;
  while(targets.length<limit){
    let added=false;
    for(const group of groups){
      const domain=group.domains?.[depth];
      if(!domain)continue;
      targets.push({group,domain});added=true;
      if(targets.length>=limit)break;
    }
    if(!added)break;
    depth+=1;
  }
  return targets;
}

async function searchCommerce({goal,query,domain,locationText,language}){
  const groups=sourceGroupsFor({source:"marketplace",goal,query,domain}).slice(0,4);
  const term=marketplaceSearchTerm(query)||marketplaceSearchTerm(goal)||cleanText(query||goal);
  const targets=commerceTargets(groups,14);
  const searches=targets.map(async({group,domain:targetDomain})=>{
    const found=await liveWebSearch(`${term} site:${targetDomain}`,{language,limit:6,expectedDomain:targetDomain});
    return found
      .map(item=>concreteSearchResult(item,{sourceGroup:group.id,language,commerce:true}))
      .filter(item=>item.result_kind==="listing");
  });
  let live=[];
  try{live=(await Promise.all(searches)).flat()}catch{}
  live=uniqueResults(live);
  const concretePrepared=buildMarketplaceShortcuts({goal,query,locationText,language})
    .filter(item=>["listing","store_option","search_page"].includes(item?.result_kind));
  const representedSources=new Set(live.map(item=>item.source_name).filter(Boolean));
  const missingConcrete=concretePrepared.filter(item=>!representedSources.has(item.source_name));
  return rankMarketplaceResults([...live,...missingConcrete],{
    requestedTonnes:extractRequestedTonnes(`${goal} ${query}`),limit:16
  });
}

function matchesLocalResult(item,locationText,topic){
  const city=relevanceWords(locationText).find(word=>word!=="місто"&&word!=="city");
  const words=relevanceWords(`${item.title} ${item.snippet}`);
  return (!city||words.some(word=>wordsMatch(word,city)))&&
    topic.every(term=>words.some(word=>wordsMatch(word,term)||
      (term.length>=5&&word.length>=5&&word.startsWith(term.slice(0,4)))));
}

async function searchGeneral(allowed,{goal,locationText,language,scope}){
  const locationWords=relevanceWords(locationText);
  const topic=relevanceWords(goal).filter(word=>!locationWords.some(location=>wordsMatch(word,location)));
  const localTopic=topic.filter(word=>!/^(?:ремонт\p{L}*|майстер\p{L}*|послуг\p{L}*|сервіс\p{L}*|repair|service)$/iu.test(word));
  const groups=await Promise.all(allowed.map(async item=>{
    const official=item.source==="official";
    const local=scope==="local_action"&&!official;
    const query=official?`site:gov.ua ${item.query}`:local?cleanText(`${item.query} ${locationText}`):item.query;
    const found=await liveWebSearch(query,{language,topic:local?[]:topic,limit:6,expectedDomain:official?"gov.ua":"",
      acceptResult:local?result=>matchesLocalResult(result,locationText,localTopic.length?localTopic:topic):undefined
    });
    return found.map(result=>concreteSearchResult(result,{
      sourceGroup:official?"official-web":"open-web",language,official,commerce:false
    }));
  }));
  return uniqueResults(groups.flat()).slice(0,12);
}

async function searchLocalPlatforms(searches,{locationText,language}){
  const ordered=[...searches].sort((a,b)=>Number(a.platform==="kabanchik.ua")-Number(b.platform==="kabanchik.ua"));
  const groups=await Promise.all(ordered.map(async ({platform,term,categoryPath})=>{
    if(platform==="top20.ua")return searchTop20(term,locationText,language);
    if(platform==="109.te.ua")return search109(term,locationText,language);
    if(categoryPath){
      const profiles=await searchKabanchikProfiles(categoryPath,locationText,language,term);
      if(profiles.length)return profiles;
    }
    const query=[term,locationText,`site:${platform}`].filter(Boolean).join(" ");
    const indexed=await liveWebSearch(query,{
      language,expectedDomain:platform,topic:relevanceWords(term),limit:5,
      acceptResult:item=>{
        const path=new URL(item.url).pathname;
        if(platform==="olx.ua")return isOlxServiceListing(item,locationText);
        if(platform==="list.in.ua")return /^\/\d+\//.test(path)&&matchesLocalResult(item,locationText,[]);
        return /^\/ua\/(?:user|advert)\/\d+(?:\/|$)/.test(path)&&matchesLocalResult(item,locationText,[]);
      }
    });
    const results=platform==="olx.ua"&&!indexed.length
      ?await searchOlxListings(term,locationText,language)
      :indexed;
    return Promise.all(results.map(async item=>({
      ...concreteSearchResult(item,{sourceGroup:"local-services",language}),
      phone:platform==="kabanchik.ua"?"":await publicListingPhone(item.url,language),
      result_kind:"service_profile"
    })));
  }));
  const phones=new Set();
  return uniqueResults(groups.flat()).sort((a,b)=>Number(Boolean(b.phone))-Number(Boolean(a.phone)))
    .filter(item=>{
      if(!item.phone)return true;
      const number=item.phone.replace(/\D/g,"").slice(-10);
      if(phones.has(number))return false;
      phones.add(number);
      return true;
    }).slice(0,12);
}

function isTernopil(locationText){
  return relevanceWords(locationText).some(word=>["тернопіль","ternopil"].includes(word));
}

async function search109(term,locationText,language){
  if(!isTernopil(locationText)||!term)return [];
  const origin="https://109.te.ua";
  const prefix="/місто_Тернопіль/шукати_організацію/";
  const query=directoryTerm(term,locationText).replace(/\s+/g,"_");
  if(!query)return [];
  let html;
  try{html=await fetchText(origin+prefix+encodeURIComponent(query),{language,redirect:"error"});}
  catch{return [];}
  const results=[];
  const rows=/<a\s+href="([^"]+)"><b>((?:(?!<\/a>)[\s\S])*?)<\/b><\/a>\s*<\/td>\s*<\/tr>\s*<\/table>\s*<\/td>\s*<td>\s*<div[^>]*>([^<]*)<\/div>[\s\S]*?<\/td>\s*<td>\s*<div[^>]*>([^<]*)<\/div>/gi;
  for(const [,href,markup,address,number] of html.matchAll(rows)){
    if(!href.startsWith(prefix)||!/^тернопіль\s*,/iu.test(address.trim()))continue;
    const digits=number.replace(/\D/g,"");
    const phone=/^0\d{9}$/.test(digits)?`+38${digits}`:/^380\d{9}$/.test(digits)?`+${digits}`:"";
    if(!phone)continue;
    results.push({title:stripHtml(markup.replace(/<\/?span\b[^>]*>/gi,"")),url:new URL(href,origin).href,snippet:stripHtml(address),phone,
      source_name:"109.te.ua",source_type:"web",source_group:"local-services",location_text:locationText,result_kind:"service_profile"});
    if(results.length===4)break;
  }
  return results;
}

async function publicListingPhone(url,language){
  try{
    const html=await fetchText(url,{language,timeoutMs:1800,redirect:"error"});
    const content=html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]||"";
    const phones=new Set([...content.matchAll(/<a\b[^>]*\bhref=["']tel:([+\d().\s-]+)["']/gi)]
      .map(match=>match[1].replace(/[().\s-]/g,""))
      .filter(phone=>/^\+?\d{10,15}$/.test(phone)));
    return phones.size===1?[...phones][0]:"";
  }catch{return "";}
}

function directoryTerm(term,locationText){
  const locationWords=relevanceWords(locationText);
  return term.split(/\s+/).filter(word=>!locationWords.some(place=>wordsMatch(word.toLowerCase(),place))).join(" ");
}

async function searchTop20(term,locationText,language){
  if(!isTernopil(locationText))return [];
  const query=directoryTerm(term,locationText);
  if(!query)return [];
  const origin="https://top20.ua";
  let html;
  try{html=await fetchText(`${origin}/tr/search?${new URLSearchParams({query})}`,{language,redirect:"error"});}
  catch{return [];}
  const profiles=new Set();
  for(const match of html.matchAll(/<div\b[^>]*class="caption-title"[^>]*>\s*<a\b[^>]*href="([^"]+)"/gi)){
    const url=new URL(match[1],origin);
    if(url.origin!==origin||!/^\/tr\/(?:[^/]+\/){2,}[^/]+\.html$/i.test(url.pathname))continue;
    profiles.add(url.origin+url.pathname);
    if(profiles.size===4)break;
  }
  return (await Promise.all([...profiles].map(async url=>{
    try{
      const page=await fetchText(url,{language,redirect:"error"});
      for(const [,json] of page.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)){
        let company;
        try{company=JSON.parse(json);}catch{continue;}
        if(company?.["@type"]!=="LocalBusiness"||!company.name)continue;
        const phone=String(company.telephone||"").replace(/[().\s-]/g,"");
        return {
          title:cleanText(company.name),url,source_name:"Top20",source_type:"web",source_group:"local-services",
          snippet:cleanText(company.address?.streetAddress),location_text:locationText,
          phone:/^\+?\d{10,15}$/.test(phone)?phone:"",result_kind:"service_profile"
        };
      }
    }catch{}
    return null;
  }))).filter(Boolean);
}

async function searchOlxListings(term,locationText,language){
  const origin="https://www.olx.ua";
  const city=relevanceWords(locationText)[0];
  const locationWords=relevanceWords(locationText);
  const citySlugs={тернопіль:"ternopol",ternopil:"ternopol",львів:"lvov",lviv:"lvov",київ:"kiev",kyiv:"kiev"};
  const citySlug=Object.hasOwn(citySlugs,city)?citySlugs[city]:"";
  const terms=relevanceWords(term).filter(word=>!locationWords.some(place=>wordsMatch(word,place)));
  if(!terms.length)return [];
  const url=`${origin}/uk/uslugi/${citySlug?`${citySlug}/`:""}q-${encodeURIComponent(terms.join("-"))}/`;
  let html;
  try{html=await fetchText(url,{language,redirect:"error"});}
  catch{return [];}
  const results=[];
  for(const card of html.split(/data-testid="l-card"/).slice(1)){
    const titleLink=card.match(/<a\b([^>]*\bdata-testid="card-title-link"[^>]*)>([\s\S]*?)<\/a>/i);
    const href=titleLink?.[1].match(/\bhref="([^"]+)"/i)?.[1];
    const title=stripHtml(titleLink?.[2].replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,""));
    const location=stripHtml(card.match(/data-testid="location-date"[^>]*>([\s\S]*?)<\//i)?.[1]);
    if(!title||!href?.startsWith("/d/uk/obyavlenie/"))continue;
    const item={title,url:new URL(href,origin).href,snippet:location};
    if(!isOlxServiceListing(item,locationText))continue;
    if(!relevanceWords(title).some(word=>terms.some(term=>wordsMatch(word,term))))continue;
    results.push(item);
    if(results.length===5)break;
  }
  return results;
}

const KABANCHIK_CITIES={
  тернопіль:"ternopil",ternopil:"ternopil",
  київ:"kyiv",kyiv:"kyiv",
  львів:"lviv",lviv:"lviv"
};

async function searchKabanchikElectricians(locationText,language){
  const city=relevanceWords(locationText).find(word=>Object.hasOwn(KABANCHIK_CITIES,word));
  if(!city)return [];
  const label=language==="uk"?"Електрик":"Electrician";
  return searchKabanchikProfiles(`/ua/${KABANCHIK_CITIES[city]}/category/elektryk`,locationText,language,label);
}

async function searchKabanchikProfiles(path,locationText,language,label){
  const origin="https://kabanchik.ua";
  const results=[];
  let html;
  try{
    html=await fetchText(origin+path,{language,redirect:"error"});
  }catch{return results}

  const seen=new Set();
  const profiles=html.matchAll(/<a\b[^>]*\bhref=["'](?:https:\/\/kabanchik\.ua)?(\/ua\/user\/\d+)["'][^>]*>([\s\S]*?)<\/a>/gi);
  for(const [,path,content] of profiles){
    const title=stripHtml(content);
    if(!title||seen.has(path)||/<img\b/i.test(content))continue;
    seen.add(path);
    results.push({
      title,
      snippet:[label,locationText].filter(Boolean).join(" · "),
      url:origin+path,
      source_type:"web",
      source_name:"Kabanchik",
      source_group:"local-services",
      result_kind:"service_profile",
      location_text:locationText
    });
    if(results.length===8)break;
  }
  return results;
}

function isOlxServiceListing(item,locationText){
  const path=new URL(item.url).pathname;
  if(!/\/obyavlenie\/[^/]+/i.test(path)||/\/(?:rabota|robota)\//i.test(path))return false;
  const text=item.title+" "+item.snippet;
  if(/вакансі|ваканси|зарплат|шука(?:ю|ємо)\s+(?:електрика|працівник)|потрібен\s+(?:електрик|робоч|працівник)|помічник\s+електрика|hiring|vacancy|salary/iu.test(text))return false;
  const locations=relevanceWords(locationText);
  const listingWords=relevanceWords(text+" "+path.replaceAll("-"," "));
  return !locations.length||locations.some(location=>{
    const cityPrefix=location.length>=8?location.slice(0,6):location;
    return listingWords.some(word=>wordsMatch(word,location)||word.startsWith(cityPrefix));
  });
}

async function searchElectricians({goal,locationText,language}){
  const query=[goal,locationText,language==="uk"?"послуги електрика":"electrician services","site:olx.ua"].filter(Boolean).join(" ");
  const [profiles,listings]=await Promise.all([
    searchKabanchikElectricians(locationText,language),
    liveWebSearch(query,{language,expectedDomain:"olx.ua",topic:relevanceWords(goal),acceptResult:item=>isOlxServiceListing(item,locationText),limit:4,timeoutMs:2200})
  ]);
  return uniqueResults([...profiles,...listings.map(item=>({
    ...concreteSearchResult(item,{sourceGroup:"local-services",language}),
    result_kind:"service_profile"
  }))]).slice(0,12);
}

async function runSearch({goal,domain,scope,locationText,language,allowed}){
  if(scope==="local_action"){
    const searches=allowed.filter(item=>item.source==="web").flatMap(item=>{
      const match=item.query.match(/\bsite:(kabanchik\.ua|olx\.ua|list\.in\.ua|top20\.ua|109\.te\.ua)(\/ua\/[a-z-]+\/category\/[a-z0-9-]+)?(?=\s|$)/iu);
      if(!match)return [];
      const platform=match[1].toLowerCase();
      const categoryPath=platform==="kabanchik.ua"&&locationText&&match[2];
      return [{platform,categoryPath,term:item.query.replace(/\bsite:\S+/gi,"").trim()}];
    });
    if(searches.length){
      const pilotSearch=searches.find(item=>["top20.ua","109.te.ua","olx.ua"].includes(item.platform));
      if(pilotSearch&&isTernopil(locationText)){
        for(const platform of ["top20.ua","109.te.ua","olx.ua"]){
          if(!searches.some(item=>item.platform===platform))searches.push({platform,term:pilotSearch.term});
        }
      }
      const results=await searchLocalPlatforms(searches,{locationText,language});
      if(results.length||!isElectricianServiceRequest(goal))return {results,commerceTask:false};
    }
  }
  if(scope==="local_action"&&allowed.some(item=>item.source==="web")&&isElectricianServiceRequest(goal)){
    const results=await searchElectricians({goal,locationText,language});
    return {results,commerceTask:false};
  }
  const commerceTask=allowed.some(item=>item.source==="marketplace")||isProductTransaction(`${goal} ${domain} ${allowed.map(item=>item.query).join(" ")}`);
  if(commerceTask){
    const marketplaceQuery=allowed.find(item=>item.source==="marketplace")?.query||allowed[0]?.query||goal;
    const results=await searchCommerce({goal,query:marketplaceQuery,domain,locationText,language});
    return {results,commerceTask};
  }
  return {results:await searchGeneral(allowed,{goal,locationText,language,scope}),commerceTask};
}

export default async function handler(req,res){
  const startedAt=Date.now();
  if(req.method==="GET"){
    const q=cleanText(req.query?.q).slice(0,450);
    if(!q)return send(res,200,{
      status:"atlas-external-search-endpoint-online",
      mode:"live-zero-cost-web-search",
      paid_search_disabled:true,
      sources:["duckduckgo-html","google-html","bing-rss-fallback"],
      relevance_filter:true
    });
    const language=req.query?.lang==="en"?"en":"uk";
    const {results}=await runSearch({goal:q,domain:"",locationText:"",language,allowed:[{source:"web",query:q,reason:"debug"}]});
    return send(res,200,{results,search_status:results.length?"live-web-results":"no-live-results",attempts:1,paid_search_disabled:true});
  }
  if(req.method!=="POST")return send(res,405,{error:"method-not-allowed"});

  let body={};
  try{body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}}
  catch{return send(res,400,{error:"invalid-json"})}

  const searches=Array.isArray(body.searches)?body.searches.slice(0,4):[];
  const goal=cleanText(body.goal).slice(0,700);
  const domain=cleanText(body.domain).slice(0,160);
  const scope=cleanText(body.solution_scope).slice(0,40);
  const locationText=cleanText(body.location_text).slice(0,200);
  const language=body.language==="en"?"en":"uk";
  const allowed=searches.filter(item=>item&&["web","marketplace","official"].includes(item.source)).map(item=>({
    source:item.source,query:cleanText(item.query).slice(0,400),reason:cleanText(item.reason).slice(0,300)
  })).filter(item=>item.query);

  if(!goal||!allowed.length)return send(res,200,{results:[],sources_checked:[],search_status:"no-searches",attempts:0});

  const {results,commerceTask}=await runSearch({goal,domain,scope,locationText,language,allowed});
  const sourcesChecked=[...new Set(results.map(result=>hostname(result.url)).filter(Boolean))];
  logAnalytics("atlas_external_search_completed",{
    mode:"live-zero-cost-web-search",commerce:commerceTask,result_count:results.length,duration_ms:Date.now()-startedAt
  });
  return send(res,200,{
    results,
    sources_checked:sourcesChecked,
    requested_quantity_tonnes:extractRequestedTonnes(`${goal} ${allowed.map(item=>item.query).join(" ")}`),
    search_status:results.length?"live-results":"no-live-results",
    attempts:1,
    paid_search_disabled:true
  });
}
