const options={timeout:12000,maximumAge:30000};

function normalizePosition(position){
  return {latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy,timestamp:position.timestamp};
}

function normalizeError(error){
  if(error?.code===1)return {code:"permission-denied"};
  if(error?.code===2)return {code:"position-unavailable"};
  if(error?.code===3)return {code:"timeout"};
  return {code:"unknown"};
}

/** Запитує поточні координати лише після явного виклику користувачем. */
export function getCurrentLocation(){
  return new Promise((resolve,reject)=>{
    if(globalThis.isSecureContext===false){reject({code:"insecure-context"});return}
    if(!globalThis.navigator?.geolocation){reject({code:"unsupported"});return}
    navigator.geolocation.getCurrentPosition(position=>resolve(normalizePosition(position)),error=>reject(normalizeError(error)),{
      ...options,enableHighAccuracy:false
    });
  });
}

export async function resolveLocationCity({latitude,longitude},{lang="uk",signal}={}){
  const response=await fetch("/api/local-search",{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action:"resolve-city",origin:{latitude,longitude},language:lang}),
    signal
  });
  if(!response.ok)throw new Error("city-lookup-failed");
  const {city}=await response.json();
  return typeof city==="string"?city.trim():"";
}

/** Починає спостереження за координатами та повертає ідентифікатор браузера. */
export function watchCurrentLocation(onLocation,onError=()=>{}){
  if(!globalThis.navigator?.geolocation){onError({code:"unsupported"});return null}
  return navigator.geolocation.watchPosition(position=>onLocation(normalizePosition(position)),error=>onError(normalizeError(error)),{
    ...options,enableHighAccuracy:true
  });
}

/** Зупиняє раніше запущене спостереження за координатами. */
export function clearLocationWatch(watchId){
  if(watchId!==null&&watchId!==undefined&&globalThis.navigator?.geolocation)navigator.geolocation.clearWatch(watchId);
}
