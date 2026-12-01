import {useRef,useState} from "react";
import {UsersRound,X} from "lucide-react";
import {Link} from "react-router-dom";
import {loadAtlasAccounts} from "../services/passportStore";
import {loadAccessibleGroups} from "../services/groupStore";
import "../styles/homeGroupsMenu.css";

export default function HomeGroupsMenu({lang}){
  const uk=lang!=="en";
  const dialog=useRef(null);
  const [groups,setGroups]=useState([]);
  const [status,setStatus]=useState("");

  async function open(){
    dialog.current.showModal();
    setStatus("loading");
    try{
      const accounts=await loadAtlasAccounts();
      const accessible=await loadAccessibleGroups(accounts.map(account=>account.account_id));
      setGroups(accessible.filter(group=>group.isMember));
      setStatus("ready");
    }catch{
      setStatus("error");
    }
  }

  return <div className="homeGroupsMenu">
    <button type="button" className="secondary" aria-haspopup="dialog" onClick={open}><UsersRound size={18}/>{uk?"Групи":"Groups"}</button>
    <dialog ref={dialog} aria-label={uk?"Мої групи":"My groups"}>
      <header><strong>{uk?"Мої групи":"My groups"}</strong><button type="button" className="secondary" aria-label={uk?"Закрити":"Close"} onClick={()=>dialog.current.close()}><X size={18}/></button></header>
      {status==="loading"&&<p role="status">{uk?"Завантажую групи…":"Loading groups…"}</p>}
      {status==="error"&&<p role="status">{uk?"Не вдалося завантажити групи.":"Could not load groups."}</p>}
      {status==="ready"&&(groups.length?<ul>{groups.map(group=><li key={group.id}>
        <Link to={"/groups/"+group.id}>{group.name}</Link>
      </li>)}</ul>:<p>{uk?"У вас поки немає груп.":"You have no groups yet."}</p>)}
      <Link to="/groups?view=all">{uk?"Усі доступні групи":"All available groups"}</Link>
    </dialog>
  </div>;
}
