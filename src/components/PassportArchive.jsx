import {useState} from "react";
import {setPassportArchived,deleteArchivedPassport} from "../services/passportStore";

export default function PassportArchive({activePassport,passports,open,onToggle,editing,onChange}){
  const [pending,setPending]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  async function apply(passport,action){
    if(busy)return;
    setBusy(true);setError("");
    try{
      if(action==="delete")await deleteArchivedPassport(passport.id);
      else await setPassportArchived(passport.id,action==="archive");
      setPending(null);
      await onChange(action==="restore"?passport.id:null);
    }catch{
      setError("Не вдалося оновити паспорт. Оновіть сторінку та перевірте його стан.");
    }finally{setBusy(false)}
  }

  if(!editing&&!passports.length&&!error&&!pending)return null;
  return <section className="profileShell" aria-label="Архів паспортів">
    {editing&&activePassport&&<button type="button" className="secondary" disabled={busy} onClick={()=>setPending({passport:activePassport,action:"archive"})}>В архів</button>}
    {passports.length>0&&<button type="button" className="secondary" aria-expanded={open} onClick={onToggle}>Архів паспортів ({passports.length})</button>}
    {open&&passports.map(passport=><div key={passport.id}>
      <strong>{passport.display_name}{passport.city&&(" · "+passport.city)}</strong>{" "}
      <button type="button" className="secondary" disabled={busy} onClick={()=>apply(passport,"restore")}>Відновити</button>{" "}
      <button type="button" className="secondary" disabled={busy} onClick={()=>setPending({passport,action:"delete"})}>Видалити остаточно</button>
    </div>)}
    {pending&&<div role="alert">
      <p>{pending.action==="archive"?`Перенести паспорт «${pending.passport.display_name}» в архів?`:`Остаточно видалити паспорт «${pending.passport.display_name}»? Його потреби, можливості та приватний контакт буде видалено. Історія розмов збережеться.`}</p>
      <button type="button" className="secondary" disabled={busy} onClick={()=>apply(pending.passport,pending.action)}>Підтвердити</button>{" "}
      <button type="button" className="secondary" disabled={busy} onClick={()=>setPending(null)}>Скасувати</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
