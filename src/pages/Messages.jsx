import SolutionRoomButton from "../components/SolutionRoomButton";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {Menu} from "@base-ui/react/menu";
import {Archive,ArrowLeft,Bell,CheckCircle2,Clock3,Ellipsis,Inbox,MessageCircle,PackageCheck,Phone,RefreshCw,Send,Trash2,X} from "lucide-react";
import {Link,useSearchParams} from "react-router-dom";
import {
  archiveSolutionConversations,
  cancelSolutionFlow,
  removeSolutionConversations,
  completeSolutionFlow,
  loadSolutionFlows,
  loadSolutionThread,
  markSolutionProvided,
  markSolutionThreadRead,
  respondToSolutionFlow,
  sendSolutionMessage,
  subscribeSolutionFlowEvents
} from "../services/solutionFlowStore";
import "../styles/messages.css";

const openStatuses=new Set(["pending","accepted","provided"]);

function cleanOpportunity(value){
  return String(value||"").replace(/[\u200B-\u200D\u2060\u2062\u2063\uFEFF]*ATLAS_META:[\s\S]*/u,"").trim();
}

function statusLabel(status,uk){
  const labels={
    pending:uk?"Очікує відповіді":"Awaiting reply",
    accepted:uk?"Домовилися":"Agreed",
    provided:uk?"Надано":"Provided",
    completed:uk?"Завершено":"Completed",
    declined:uk?"Відхилено":"Declined",
    cancelled:uk?"Скасовано":"Cancelled"
  };
  return labels[status]||status;
}

function flowSubject(flow,uk){
  if(flow?.subject)return flow.subject;
  const opportunity=cleanOpportunity(flow?.opportunity?.text);
  if(opportunity)return opportunity;
  if(flow?.need?.description)return flow.need.description;
  if(flow?.need)return `${uk?"Потреба":"Need"}: ${flow.need.quantity||""} ${flow.need.unit||""} ${flow.need.item_key||""}`.trim();
  return uk?"Розмова в Atlas":"Atlas conversation";
}

function counterpartName(flow,uk){
  return flow?.counterpart?.display_name||flow?.requester_name||(uk?"Користувач Atlas":"Atlas user");
}

function formatStamp(value,uk){
  if(!value)return "";
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return "";
  const today=new Date();
  const sameDay=date.toDateString()===today.toDateString();
  return new Intl.DateTimeFormat(uk?"uk-UA":"en-GB",sameDay?{hour:"2-digit",minute:"2-digit"}:{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(date);
}

function solutionHistory(thread,messages,uk){
  const milestones=[
    ["created_at",uk?"Запит надіслано":"Request sent"],
    ["accepted_at",uk?"Домовилися":"Agreement confirmed"],
    ["provided_at",uk?"Надавач позначив виконання":"Provider marked as done"],
    ["completed_at",uk?"Отримувач підтвердив отримання":"Recipient confirmed receipt"],
    ["cancelled_at",uk?"Рішення скасовано":"Solution cancelled"]
  ];
  if(thread.status==="declined")milestones.push(["updated_at",uk?"Запит відхилено":"Request declined"]);
  return [
    ...milestones.filter(([field])=>thread[field]).map(([field,label])=>({id:field,label,created_at:thread[field]})),
    ...messages
  ].sort((a,b)=>new Date(a.created_at)-new Date(b.created_at));
}

export default function Messages({lang="uk"}){
  const uk=lang!=="en";
  const [searchParams,setSearchParams]=useSearchParams();
  const selectedFromUrl=searchParams.get("thread")||"";
  const [flows,setFlows]=useState([]);
  const [selectedId,setSelectedId]=useState(selectedFromUrl);
  const [thread,setThread]=useState(null);
  const [messages,setMessages]=useState([]);
  const [selecting,setSelecting]=useState(false);
  const [checkedIds,setCheckedIds]=useState([]);
  const [deleteIds,setDeleteIds]=useState([]);
  const [filter,setFilter]=useState("all");
  const [draft,setDraft]=useState("");
  const [loading,setLoading]=useState(true);
  const [threadLoading,setThreadLoading]=useState(false);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const threadMessagesRef=useRef(null);
  const deleteConfirmRef=useRef(null);
  const threadRequestRef=useRef(0);
  useEffect(()=>{if(deleteIds.length)deleteConfirmRef.current?.focus()},[deleteIds]);

  const refreshFlows=useCallback(async({quiet=false}={})=>{
    if(!quiet)setLoading(true);
    try{
      const next=await loadSolutionFlows();
      setFlows((next||[]).filter(flow=>!flow.inbox_removed));
      setError("");
      try{window.dispatchEvent(new CustomEvent("atlas:inbox-changed",{detail:{unread:(next||[]).reduce((sum,item)=>sum+Number(item.unread_count||0),0)}}))}catch{}
    }catch(cause){if(!quiet)setError(String(cause?.message||cause||"inbox-failed"))}
    finally{if(!quiet)setLoading(false)}
  },[]);

  const openThread=useCallback(async(id,{quiet=false}={})=>{
    if(!id)return;
    const request=++threadRequestRef.current;
    if(!quiet)setThreadLoading(true);
    try{
      const data=await loadSolutionThread(id);
      if(request!==threadRequestRef.current)return;
      setError("");
      setThread(data.flow||null);
      setMessages(data.messages||[]);
      await markSolutionThreadRead(id).catch(()=>{});
      setFlows(items=>items.map(item=>item.id===id?{...item,...data.flow,unread_count:0}:item));
      try{window.dispatchEvent(new CustomEvent("atlas:inbox-changed"))}catch{}
    }catch(cause){
      if(request!==threadRequestRef.current)return;
      if(cause?.message==="conversation-removed"){
        setThread(null);setMessages([]);setSelectedId(current=>current===id?"":current);
        setSearchParams(current=>{
          if(current.get("thread")!==id)return current;
          const next=new URLSearchParams(current);next.delete("thread");return next;
        },{replace:true});
      }else if(!quiet)setError(String(cause?.message||cause||"thread-failed"));
    }
    finally{if(request===threadRequestRef.current)setThreadLoading(false)}
  },[setSearchParams]);

  useEffect(()=>{refreshFlows()},[refreshFlows]);
  useEffect(()=>{if(selectedId)openThread(selectedId)},[selectedId,openThread]);
  useEffect(()=>{
    if(selectedFromUrl&&selectedFromUrl!==selectedId)setSelectedId(selectedFromUrl);
  },[selectedFromUrl,selectedId]);
  useEffect(()=>{
    let busy=false;
    const refreshConversation=async()=>{
      if(busy||document.visibilityState==="hidden")return;
      busy=true;
      try{
        await refreshFlows({quiet:true});
        if(selectedId)await openThread(selectedId,{quiet:true});
      }finally{busy=false}
    };
    const stopRealtime=subscribeSolutionFlowEvents(()=>refreshConversation());
    const timer=window.setInterval(refreshConversation,20000);
    const onVisible=()=>{if(document.visibilityState==="visible")refreshConversation()};
    const onFocus=()=>refreshConversation();
    document.addEventListener("visibilitychange",onVisible);
    window.addEventListener("focus",onFocus);
    return()=>{
      stopRealtime();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",onVisible);
      window.removeEventListener("focus",onFocus);
    };
  },[refreshFlows,openThread,selectedId]);

  useEffect(()=>{
    const list=threadMessagesRef.current;
    if(list)list.scrollTop=list.scrollHeight;
  },[messages.length,selectedId]);

  const inboxFlows=useMemo(()=>flows.filter(flow=>!flow.inbox_archived),[flows]);
  const filteredFlows=useMemo(()=>{
    if(filter==="archive")return flows.filter(flow=>flow.inbox_archived);
    return inboxFlows.filter(flow=>{
    if(filter==="unread")return Number(flow.unread_count)>0;
    if(filter==="active")return openStatuses.has(flow.status);
    if(filter==="closed")return !openStatuses.has(flow.status);
    return true;
    });
  },[flows,inboxFlows,filter]);
  const unreadTotal=useMemo(()=>inboxFlows.reduce((sum,item)=>sum+Number(item.unread_count||0),0),[inboxFlows]);

  function selectFlow(id){
    if(id===selectedId)return;
    threadRequestRef.current++;
    setThread(null);setMessages([]);setDraft("");setThreadLoading(true);
    setSelectedId(id);setError("");setNotice("");
    setSearchParams(current=>{const next=new URLSearchParams(current);next.set("thread",id);return next},{replace:true});
  }
  function closeThread(){
    threadRequestRef.current++;
    setSelectedId("");setThread(null);setMessages([]);setError("");setNotice("");
    setSearchParams(current=>{const next=new URLSearchParams(current);next.delete("thread");return next},{replace:true});
  }

  async function updateConversations(ids,action,scope){
    if(busy||!ids.length)return;
    setBusy(action);setError("");setNotice("");
    try{
      const archived=action==="archive";
      if(action==="remove")await removeSolutionConversations(ids,scope);
      else await archiveSolutionConversations(ids,archived);
      if(ids.includes(selectedId))closeThread();
      setFlows(current=>action==="remove"
        ?current.filter(flow=>!ids.includes(flow.id))
        :current.map(flow=>ids.includes(flow.id)?{...flow,inbox_archived:archived}:flow));
      setCheckedIds([]);setDeleteIds([]);setSelecting(false);
      await refreshFlows({quiet:true});
      setNotice(action==="remove"?(uk?"Розмови видалено зі списку.":"Conversations removed.")
        :archived?(uk?"Розмови в архіві.":"Conversations archived.")
        :(uk?"Розмови повернуто до списку.":"Conversations restored."));
    }catch(cause){setError(String(cause?.message||cause||"conversation-update-failed"))}
    finally{setBusy("")}
  }

  async function sendMessage(event){
    event.preventDefault();
    const text=draft.trim();
    if(!text||!selectedId||busy)return;
    setBusy("message");setError("");setNotice("");
    try{
      await sendSolutionMessage(selectedId,text);
      setDraft("");
      await Promise.all([openThread(selectedId,{quiet:true}),refreshFlows({quiet:true})]);
    }catch(cause){setError(String(cause?.message||cause||"message-failed"))}
    finally{setBusy("")}
  }

  async function action(name){
    if(!thread?.id||busy)return;
    setBusy(name);setError("");setNotice("");
    try{
      if(name==="accept")await respondToSolutionFlow(thread.id,"accepted");
      if(name==="decline")await respondToSolutionFlow(thread.id,"declined");
      if(name==="provided")await markSolutionProvided(thread.id);
      if(name==="complete")await completeSolutionFlow(thread.id);
      if(name==="cancel")await cancelSolutionFlow(thread.id);
      const messagesByAction={accept:uk?"Домовленість прийнято.":"Agreement accepted.",decline:uk?"Звернення відхилено.":"Request declined.",provided:uk?"Позначено як надано.":"Marked as provided.",complete:uk?"Рішення завершено.":"Solution completed.",cancel:uk?"Розмову закрито.":"Conversation closed."};
      setNotice(messagesByAction[name]||"");
      await Promise.all([openThread(thread.id,{quiet:true}),refreshFlows({quiet:true})]);
    }catch(cause){setError(String(cause?.message||cause||"action-failed"))}
    finally{setBusy("")}
  }

  const history=thread?solutionHistory(thread,messages,uk):[];
  const canReply=thread&&openStatuses.has(thread.status);
  const needsResponse=thread?.status==="pending"&&!thread?.is_initiator;
  const filters=[
    ["all",uk?"Усі":"All",inboxFlows.length],
    ["unread",uk?"Непрочитані":"Unread",unreadTotal],
    ["active",uk?"Активні":"Active",inboxFlows.filter(item=>openStatuses.has(item.status)).length],
    ["closed",uk?"Завершені":"Closed",inboxFlows.filter(item=>!openStatuses.has(item.status)).length],
    ["archive",uk?"Архів":"Archive",flows.length-inboxFlows.length]
  ];
  const showWorkspace=Boolean(selectedId||filteredFlows.length);
  const workspaceError=showWorkspace?error:"";

  return <main className="page appPage messagesPage atlasFillPage"><section className="messagesShell">
    <div className="messagesHero">
      <h1>{uk?"Повідомлення":"Messages"}</h1>
      <div className="messagesHeaderActions">
        <Link className="messagesHeaderLink" to="/requests"><Bell size={17}/>{uk?"Сповіщення та запити":"Notifications and requests"}</Link>
        <button type="button" className="messagesIconButton" onClick={()=>refreshFlows()} disabled={loading} title={uk?"Оновити":"Refresh"} aria-label={uk?"Оновити розмови":"Refresh conversations"}><RefreshCw className={loading?"spin":""} size={17}/></button>
      </div>
    </div>

    {flows.length>0&&<div className="messagesFilters messagesInboxFilters" role="group" aria-label={uk?"Фільтри розмов":"Conversation filters"}>
      {filters.map(([value,label,count])=><button type="button" aria-pressed={filter===value} disabled={Boolean(busy)} onClick={()=>{setFilter(value);setSelecting(false);setCheckedIds([]);setDeleteIds([]);}} key={value}>{label}{count>0&&<span>{count}</span>}</button>)}
    </div>}

    {(workspaceError||notice)&&<div className={workspaceError?"messagesError":"messagesNotice"} role="status">{workspaceError||notice}</div>}

    {!showWorkspace&&<section className="messagesEmptyPanel" aria-busy={loading}>
      <div className="messagesEmptyIcon">{loading?<RefreshCw className="spin" size={26}/>:<Inbox size={26}/>}</div>
      <h2>{loading?(uk?"Завантажуємо розмови…":"Loading conversations…"):
        error?(uk?"Не вдалося завантажити розмови":"Could not load conversations"):
        flows.length?(uk?"У цьому списку порожньо":"This list is empty"):(uk?"Розмов ще немає":"No conversations yet")}</h2>
      {!loading&&!error&&!flows.length&&<p>{uk?"Тут з’являться повідомлення, коли ви напишете людині або хтось звернеться до вас щодо потреби чи можливості.":"Messages appear here when you contact someone or someone gets in touch about a need or opportunity."}</p>}
      {!loading&&error&&<button type="button" className="messagesHeaderLink" onClick={()=>refreshFlows()}>{uk?"Спробувати ще раз":"Try again"}</button>}
      {!loading&&!error&&flows.length>0&&filter!=="all"&&<button type="button" className="messagesHeaderLink" onClick={()=>setFilter("all")}>{uk?"Показати всі розмови":"Show all conversations"}</button>}
    </section>}

    {showWorkspace&&<div className={`messagesWorkspace ${selectedId?"threadOpen":""}`}>
      <aside className="conversationList">
        {filteredFlows.length>0&&<div className="conversationListToolbar messagesFilters">
          <button type="button" disabled={Boolean(busy)} onClick={()=>{setSelecting(value=>!value);setCheckedIds([]);setDeleteIds([])}}>
            {selecting?(uk?"Скасувати вибір":"Cancel selection"):(uk?"Вибрати розмови":"Select conversations")}
          </button>
          {selecting&&<>
            <button type="button" disabled={Boolean(busy)||!checkedIds.length} onClick={()=>updateConversations(checkedIds,filter==="archive"?"restore":"archive")}>{filter==="archive"?(uk?"Повернути з архіву":"Restore from archive"):(uk?"В архів":"Archive")}</button>
            <button type="button" disabled={Boolean(busy)||!checkedIds.length} onClick={()=>setDeleteIds(checkedIds)}>{uk?"Видалити вибрані":"Delete selected"}</button>
          </>}
        </div>}
        {deleteIds.length>0&&<div className="conversationDeleteConfirm" ref={deleteConfirmRef} tabIndex={-1} role="group" aria-label={uk?"Видалення розмов":"Delete conversations"}>
          <strong>{uk?"Вибрано розмов":"Selected conversations"} · {deleteIds.length}</strong>
          <small>{uk?"Розмови буде прибрано зі списку. Пов’язані рішення збережуться.":"Conversations will be removed from the inbox. Linked solutions will be kept."}</small>
          <div className="messagesFilters">
            <button type="button" disabled={Boolean(busy)} onClick={()=>updateConversations(deleteIds,"remove","me")}>{uk?"Видалити для мене":"Delete for me"}</button>
            <button type="button" disabled={Boolean(busy)} onClick={()=>updateConversations(deleteIds,"remove","everyone")}>{uk?"Видалити для всіх":"Delete for everyone"}</button>
            <button type="button" disabled={Boolean(busy)} onClick={()=>setDeleteIds([])}>{uk?"Скасувати":"Cancel"}</button>
          </div>
        </div>}
        {loading&&<div className="conversationEmpty"><RefreshCw className="spin" size={20}/>{uk?"Завантажую розмови…":"Loading conversations…"}</div>}
        {!loading&&filteredFlows.length===0&&<div className="conversationEmpty">{uk?"У цьому списку немає розмов":"No conversations in this list"}</div>}
        {filteredFlows.map(flow=>{
          const title=counterpartName(flow,uk);
          const selected=selectedId===flow.id;
          return <div className={`conversationListEntry ${selected?"active":""}`} key={flow.id}>
            {selecting?<label className="conversationEntryTitle">
              <input type="checkbox" checked={checkedIds.includes(flow.id)} disabled={Boolean(busy)} onChange={event=>{
                const checked=event.target.checked;
                setCheckedIds(ids=>checked?[...ids,flow.id]:ids.filter(id=>id!==flow.id));
              }}/>
              <strong>{title}</strong>
            </label>:<button type="button" className="conversationEntryTitle" onClick={()=>selectFlow(flow.id)} aria-current={selected?"true":undefined}>
              <span className="conversationAvatar" aria-hidden="true">{title.trim().charAt(0).toUpperCase()}</span>
              <span className="conversationEntryCopy">
                <strong>{title}</strong>
                <span>{flow.last_message?.body||flow.message||flowSubject(flow,uk)}</span>
              </span>
            </button>}
            <div className="conversationEntryMeta">
              <em className={`conversationStatus status-${flow.status}`}>{statusLabel(flow.status,uk)}</em>
              <time>{formatStamp(flow.last_message?.created_at||flow.last_message_at,uk)}</time>
              {Number(flow.unread_count)>0&&<span className="conversationUnread">{flow.unread_count>99?"99+":flow.unread_count}</span>}
            </div>
            {!selecting&&<Menu.Root modal={false}>
              <Menu.Trigger className="messagesIconButton conversationMenuTrigger" disabled={Boolean(busy)} aria-label={uk?`Дії для розмови з ${title}`:`Actions for ${title}`}><Ellipsis size={19}/></Menu.Trigger>
              <Menu.Portal><Menu.Positioner className="conversationMenuPositioner" align="end" sideOffset={5}><Menu.Popup className="conversationMenu">
                <Menu.Item className="conversationMenuItem" onClick={()=>updateConversations([flow.id],flow.inbox_archived?"restore":"archive")}><Archive size={16}/>{flow.inbox_archived?(uk?"Повернути з архіву":"Restore from archive"):(uk?"В архів":"Archive")}</Menu.Item>
                <Menu.Item className="conversationMenuItem danger" onClick={()=>setDeleteIds([flow.id])}><Trash2 size={16}/>{uk?"Видалити":"Delete"}</Menu.Item>
              </Menu.Popup></Menu.Positioner></Menu.Portal>
            </Menu.Root>}
          </div>;
        })}
      </aside>

      <section className="conversationThread">
        {!selectedId&&<div className="threadBlank"><MessageCircle size={28}/><strong>{uk?"Відкрийте розмову зі списку":"Open a conversation from the list"}</strong></div>}
        {selectedId&&threadLoading&&!thread&&<div className="threadBlank"><RefreshCw className="spin" size={22}/>{uk?"Відкриваю…":"Opening…"}</div>}
        {selectedId&&!threadLoading&&!thread&&<div className="threadBlank"><strong>{uk?"Розмова недоступна":"Conversation unavailable"}</strong><button type="button" className="messagesHeaderLink" onClick={closeThread}>{uk?"Повернутися до списку":"Back to conversations"}</button></div>}
        {thread&&<>
          <header className="threadHeader"><button className="threadBack" type="button" onClick={closeThread} aria-label={uk?"Назад до розмов":"Back to conversations"}><ArrowLeft size={20}/></button><div><strong>{counterpartName(thread,uk)}</strong><span>{flowSubject(thread,uk)}</span></div><em className={`conversationStatus status-${thread.status}`}>{statusLabel(thread.status,uk)}</em></header>

          {needsResponse&&<div className="threadDecision"><div><Clock3 size={19}/><span><strong>{uk?"Людина чекає на вашу відповідь":"This person is waiting for your reply"}</strong><small>{uk?"Прийміть звернення, щоб підтвердити домовленість.":"Accept the request to confirm the agreement."}</small></span></div><div><button type="button" className="accept" disabled={Boolean(busy)} onClick={()=>action("accept")}><CheckCircle2 size={17}/>{uk?"Прийняти":"Accept"}</button><button type="button" disabled={Boolean(busy)} onClick={()=>action("decline")}><X size={17}/>{uk?"Відхилити":"Decline"}</button></div></div>}

          <div className="threadMessages" ref={threadMessagesRef}>
            {history.map(entry=>{
              if(entry.label)return <div key={entry.id} className="threadMilestone"><strong>{entry.label}</strong><time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString(uk?"uk-UA":"en-GB",{dateStyle:"medium",timeStyle:"short"})}</time></div>;
              const mine=entry.sender_side===thread.viewer_side;
              return <article className={mine?"mine":"theirs"} key={entry.id}><p>{entry.body}</p><time>{formatStamp(entry.created_at,uk)}</time></article>;
            })}
            {history.length===0&&<div className="threadBlank">{uk?"Повідомлень ще немає.":"No messages yet."}</div>}
          </div>

          {thread.status==="provided"&&thread.viewer_side==="provider"&&<p className="threadClosed">{uk?"Очікуємо підтвердження від отримувача.":"Waiting for confirmation from the recipient."}</p>}
          {(["accepted","provided","completed"].includes(thread.status))&&<div className="threadProgressActions">
            <SolutionRoomButton flowId={thread.id} uk={uk} onError={setError}><Phone size={16}/>{uk?"Чат і дзвінок":"Chat and call"}</SolutionRoomButton>
            {thread.status==="accepted"&&thread.viewer_side==="provider"&&<button type="button" disabled={Boolean(busy)} onClick={()=>action("provided")}><PackageCheck size={16}/>{uk?"Я надав / виконав":"I provided it"}</button>}
            {thread.status!=="completed"&&thread.viewer_side==="need_owner"&&<button type="button" disabled={Boolean(busy)} onClick={()=>action("complete")}><CheckCircle2 size={16}/>{uk?"Підтвердити отримання":"Received · complete"}</button>}
            {thread.status!=="completed"&&<button type="button" className="cancel" disabled={Boolean(busy)} onClick={()=>action("cancel")}>{uk?"Скасувати":"Cancel"}</button>}
          </div>}

          {canReply?<form className="threadComposer" onSubmit={sendMessage}><textarea autoFocus value={draft} onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"&&!event.shiftKey&&!event.nativeEvent?.isComposing){event.preventDefault();event.currentTarget.form?.requestSubmit()}}} placeholder={uk?"Напишіть повідомлення…":"Write a message…"} maxLength={2000}/><button disabled={busy==="message"||!draft.trim()} aria-label={uk?"Надіслати повідомлення":"Send message"}><Send size={20}/><span>{uk?"Надіслати":"Send"}</span></button></form>:<div className="threadClosed">{uk?"Ця розмова завершена. Повідомлення збережені в історії.":"This conversation is closed. Messages remain in history."}</div>}
        </>}
      </section>
    </div>}
  </section></main>;
}
