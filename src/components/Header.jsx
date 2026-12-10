import {useEffect,useState} from "react";
import {CheckCircle2,Globe2,HeartHandshake,IdCard,LogOut,MessageCircle,MessagesSquare,Share2,UserRound} from "lucide-react";
import {Link,NavLink} from "react-router-dom";
import {loadAtlasAccounts,logoutAtlasAccount} from "../services/passportStore";
import AtlasSelect from "./AtlasSelect";

const languages=[{value:"uk",label:"UA"},{value:"en",label:"EN"}];

const labels={
  uk:{profile:"Можливості",needs:"Потреби",messages:"Повідомлення",chat:"Чат кімната",solutions:"Рішення",home:"Головна",nav:"Головна навігація",goHome:"На головну",myPage:"Моя сторінка"},
  en:{profile:"Opportunities",needs:"Needs",messages:"Messages",chat:"Chat room",solutions:"Solutions",home:"Home",nav:"Main navigation",goHome:"Go home",myPage:"My page"}
};

function copy(lang){return labels[lang]||labels.uk;}

export default function Header({lang,setLang,inboxUnread=0,notifications}){
  const l=copy(lang);
  const [hasAccount,setHasAccount]=useState(null);
  const [leaving,setLeaving]=useState(false);
  const [actionNotice,setActionNotice]=useState("");
  useEffect(()=>{
    let active=true;
    const refresh=()=>loadAtlasAccounts().then(accounts=>{if(active)setHasAccount(accounts.length>0)}).catch(()=>{if(active)setHasAccount(false)});
    refresh();window.addEventListener("atlas:account-changed",refresh);
    return()=>{active=false;window.removeEventListener("atlas:account-changed",refresh)};
  },[]);
  async function share(){
    try{
      if(navigator.share)await navigator.share({title:"Atlas",url:window.location.href});
      else{await navigator.clipboard.writeText(window.location.href);setActionNotice(lang==="en"?"Link copied":"Посилання скопійовано")}
    }catch(error){if(error?.name!=="AbortError")setActionNotice(lang==="en"?"Could not share":"Не вдалося поділитися")}
  }
  async function logout(){
    if(leaving||!hasAccount)return;
    setLeaving(true);
    try{await logoutAtlasAccount();window.location.replace("/")}
    catch{setActionNotice(lang==="en"?"Could not sign out":"Не вдалося вийти");setLeaving(false)}
  }
  const items=[
    {to:"/needs",label:l.needs,icon:HeartHandshake},
    {to:"/profile",label:l.profile,icon:IdCard},
    {to:"/matches",label:l.solutions,icon:CheckCircle2},
    {to:"/messages",label:l.messages,icon:MessagesSquare,badge:inboxUnread}
  ];

  return <header className="atlasTopbarV3">
    <Link className="atlasTopbarV3Brand" to="/" aria-label={l.goHome}>
      <b>A</b>
      <span><strong>ATLAS</strong><small>{l.home}</small></span>
      <em style={{fontStyle:"normal",fontSize:8,fontWeight:900,letterSpacing:".08em",color:"#7b6830",background:"#fff5d8",border:"1px solid #eadca9",borderRadius:999,padding:"2px 5px",alignSelf:"flex-start",marginTop:1}}>{lang==="uk"?"ТЕСТ":"TEST"}</em>
    </Link>

    <nav className="atlasTopbarV3Nav" aria-label={l.nav}>
      {items.map(item=>{
        const Icon=item.icon;
        return <NavLink key={item.to} to={item.to} className={({isActive})=>isActive?"active":""}>
          <Icon size={18}/><span>{item.label}</span>{item.badge>0&&<b className="navUnreadBadge">{item.badge>99?"99+":item.badge}</b>}
        </NavLink>;
      })}
    </nav>

    <div className="atlasTopbarV3Right">
      <NavLink to="/chat" className="atlasTopbarV3Action atlasTopbarV3Chat" title={l.chat} aria-label={l.chat}>
        <MessageCircle size={18}/><span>{l.chat}</span>
      </NavLink>
      <button type="button" className="atlasTopbarV3Action" onClick={share} title={lang==="en"?"Share":"Поділитися"} aria-label={lang==="en"?"Share":"Поділитися"}><Share2 size={18}/></button>
      {notifications}
      {hasAccount&&<button type="button" className="atlasTopbarV3Action" onClick={logout} disabled={leaving} title={lang==="en"?"Sign out":"Вийти з акаунта"} aria-label={lang==="en"?"Sign out":"Вийти з акаунта"}><LogOut size={18}/></button>}
      <AtlasSelect className="atlasTopbarV3Lang" items={languages} value={lang} onValueChange={setLang}
        label={lang==="uk"?"Мова":"Language"} icon={<Globe2 size={17}/>}/>
      <Link className="atlasTopbarV3Me" to="/profile?section=page" aria-label={l.myPage}>
        <UserRound size={17}/><span>{l.myPage}</span>
      </Link>
      {actionNotice&&<span className="atlasTopbarV3Notice" role="status">{actionNotice}</span>}
    </div>
  </header>;
}
