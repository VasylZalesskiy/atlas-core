import test from "node:test";
import assert from "node:assert/strict";
import localSearchHandler from "../api/local-search.js";

function recorder(){
  return {
    statusCode:0,headers:{},body:null,
    status(code){this.statusCode=code;return this},
    setHeader(name,value){this.headers[name]=value;return this},
    end(value){this.body=JSON.parse(value);return this}
  };
}

test("city lookup rejects missing and out-of-range coordinates before making a request",async t=>{
  const fetchMock=t.mock.method(globalThis,"fetch",async()=>{throw new Error("unexpected-network-call")});
  for(const origin of [{},{latitude:null,longitude:25},{latitude:91,longitude:25},{latitude:49,longitude:181}]){
    const res=recorder();
    await localSearchHandler({method:"POST",body:{action:"resolve-city",origin}},res);
    assert.equal(res.statusCode,400);
    assert.equal(res.body.error,"invalid-coordinates");
  }
  assert.equal(fetchMock.mock.callCount(),0);
});

test("city lookup retries at a wider zoom when the first response gives only a district",async t=>{
  const zooms=[];
  t.mock.method(globalThis,"fetch",async raw=>{
    const url=new URL(raw);
    const zoom=url.searchParams.get("zoom");
    zooms.push(zoom);
    assert.equal(url.searchParams.get("accept-language"),"uk");
    return Response.json({address:zoom==="14"?{county:"Шепетівський район"}:{town:"Ізяслав"}});
  });
  const res=recorder();
  await localSearchHandler({method:"POST",body:{action:"resolve-city",origin:{latitude:50,longitude:26},language:"uk"}},res);
  assert.deepEqual(zooms,["14","10"]);
  assert.deepEqual(res.body,{city:"Ізяслав"});
});

test("city lookup leaves the city unset when the geocoder is unavailable",async t=>{
  t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:503}));
  const res=recorder();
  await localSearchHandler({method:"POST",body:{action:"resolve-city",origin:{latitude:0,longitude:0}}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{city:""});
});

test("medical local search keeps results inside the requested city radius",async()=>{
  const originalFetch=globalThis.fetch;
  let boundedSearch=false;
  globalThis.fetch=async(url,options={})=>{
    const value=String(url);
    if(value.includes("nominatim.openstreetmap.org/search")){
      const parsed=new URL(value);
      const query=parsed.searchParams.get("q")||"";
      if(query==="Тернопіль")return new Response(JSON.stringify([{lat:"49.5558",lon:"25.5924"}]),{status:200});
      boundedSearch=parsed.searchParams.get("bounded")==="1"&&Boolean(parsed.searchParams.get("viewbox"));
      return new Response(JSON.stringify([
        {place_id:3,lat:"49.558",lon:"25.600",name:"Амбулаторія Тернополя",display_name:"Амбулаторія Тернополя, Тернопіль"},
        {place_id:4,lat:"48.900",lon:"24.700",name:"Далекий лікар",display_name:"Далекий лікар, інша область"}
      ]),{status:200});
    }
    if(value.includes("overpass")&&options.method==="POST")return new Response(JSON.stringify({elements:[
      {type:"node",id:1,lat:49.560,lon:25.605,tags:{name:"Сімейний лікар Тернопіль"}},
      {type:"node",id:2,lat:48.900,lon:24.700,tags:{name:"Далекий лікар"}}
    ]}),{status:200});
    throw new Error(`unexpected-url:${value}`);
  };
  try{
    const res=recorder();
    await localSearchHandler({method:"POST",body:{query:"сімейний лікар амбулаторія",location_text:"Тернопіль",language:"uk",radius_km:30,limit:12}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.search_status,"live-results");
    assert.equal(boundedSearch,true);
    assert.ok(res.body.results.length>=1);
    assert.ok(res.body.results.every(item=>item.straightDistanceKm<=30));
    assert.equal(res.body.results.some(item=>item.name==="Далекий лікар"),false);
    assert.match(res.body.results[0].name,/Терноп/);
  }finally{
    globalThis.fetch=originalFetch;
  }
});
