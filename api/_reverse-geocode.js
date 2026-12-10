export async function resolveLocationContext(location,language){
  if(!location)return null;
  const base={latitude:location.latitude,longitude:location.longitude,resolved:false};
  try{
    const signal=AbortSignal.timeout(10000);
    let context=base;
    for(const zoom of [14,10]){
      const params=new URLSearchParams({
        format:"jsonv2",
        lat:String(location.latitude),
        lon:String(location.longitude),
        zoom:String(zoom),
        addressdetails:"1",
        "accept-language":language==="en"?"en":"uk"
      });
      const response=await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`,{
        headers:{Accept:"application/json","User-Agent":"Atlas/2.6 atlas-core-two.vercel.app"},
        signal
      });
      if(response.status===404)continue;
      if(!response.ok)return context;
      const data=await response.json();
      const address=data?.address||{};
      const city=address.city||address.town||address.village||address.hamlet||address.municipality||"";
      const region=address.state||address.region||address.county||"";
      const country=address.country||"";
      const result={
        ...base,
        resolved:Boolean(city||region||country),
        city,
        region,
        country,
        country_code:String(address.country_code||"").toUpperCase(),
        display_name:String(data?.display_name||"").slice(0,300)
      };
      if(city)return result;
      if(result.resolved)context=result;
    }
    return context;
  }catch{
    return base;
  }
}
