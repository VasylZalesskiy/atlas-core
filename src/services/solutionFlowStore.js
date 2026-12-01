import supabase from "./supabase";
import {ensureAtlasSession} from "./passportStore";
import {decodeOpportunityText} from "./opportunityCodec";
import {recordAtlasActivity} from "./activityStore";

async function invoke(action,payload={}){
  if(!supabase)throw new Error("supabase-unavailable");
  await ensureAtlasSession();
  const {data,error}=await supabase.functions.invoke("atlas-solution-flow",{body:{action,...payload}});
  if(error){
    let detail="";
    try{detail=(await error.context?.json())?.error||""}catch{}
    throw new Error(detail||error.message||"solution-flow-failed");
  }
  if(data?.error)throw new Error(data.error);
  if(!["list","thread","mark_read"].includes(action)){
    recordAtlasActivity(`solution_${action}`,{
      path:"/messages",
      label:["request","passport_request"].includes(action)?String(payload?.subject||"").slice(0,240):"",
      meta:{action}
    });
  }
  return data||{};
}

function decodeFlow(flow){
  if(!flow?.opportunity)return flow;
  const decoded=decodeOpportunityText(flow.opportunity.text,flow.opportunity.kind);
  return {...flow,opportunity:{...flow.opportunity,...decoded}};
}

export async function loadSolutionFlows(){
  const data=await invoke("list");
  return Array.isArray(data.flows)?data.flows.map(decodeFlow):[];
}

export async function startOpportunityRequest({opportunityId,needId=null,requesterPassportId=null,subject="",message=""}){
  return invoke("request",{opportunityId,needId,requesterPassportId,subject,message});
}

export async function startPassportConversation({passportId,requesterPassportId=null,subject="",message=""}){
  return invoke("passport_request",{passportId,requesterPassportId,subject,message});
}

export async function startNeedConversation({needId,providerPassportId=null,message=""}){
  return invoke("need_contact",{needId,providerPassportId,message});
}

export async function offerOpportunityToNeed({opportunityId,needId}){
  return invoke("offer",{opportunityId,needId});
}

export async function respondToSolutionFlow(requestId,decision){
  return invoke("respond",{requestId,decision});
}

export async function markSolutionProvided(requestId){
  return invoke("provided",{requestId});
}

export async function completeSolutionFlow(requestId){
  return invoke("complete",{requestId});
}

export async function cancelSolutionFlow(requestId){
  return invoke("cancel",{requestId});
}

export async function archiveSolutionConversations(requestIds,archived){
  return invoke("archive_conversations",{requestIds,archived});
}

export async function removeSolutionConversations(requestIds,scope){
  return invoke("remove_conversations",{requestIds,scope});
}

export async function openSolutionRoom(requestId){
  return invoke("open_room",{requestId});
}

export async function loadSolutionThread(requestId){
  return invoke("thread",{requestId});
}

export async function sendSolutionMessage(requestId,message){
  return invoke("message",{requestId,message});
}

export async function markSolutionThreadRead(requestId){
  return invoke("mark_read",{requestId});
}

export function subscribeSolutionFlowEvents(onChange){
  if(!supabase||typeof onChange!=="function")return ()=>{};
  const channel=supabase.channel(`atlas-solution-events:${crypto.randomUUID()}`)
    .on("postgres_changes",{event:"*",schema:"public",table:"atlas_requests"},payload=>onChange({table:"atlas_requests",payload}))
    .on("postgres_changes",{event:"*",schema:"public",table:"atlas_request_messages"},payload=>onChange({table:"atlas_request_messages",payload}))
    .subscribe();
  return ()=>{supabase.removeChannel(channel).catch(()=>{})};
}
