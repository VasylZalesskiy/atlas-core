import {useState} from "react";
import {useNavigate} from "react-router-dom";
import {openSolutionRoom} from "../services/solutionFlowStore";
import {isChatRoomExpired,parseChatHash} from "../services/chatCrypto";

export default function SolutionRoomButton({flowId,uk,className,onError,children}){
  const navigate=useNavigate();
  const [opening,setOpening]=useState(false);
  async function openRoom(){
    if(opening)return;
    setOpening(true);
    onError("");
    try{
      const {chatHash}=await openSolutionRoom(flowId);
      if(isChatRoomExpired(parseChatHash(chatHash)))throw new Error("room-unavailable");
      navigate("/chat"+chatHash);
    }catch(error){
      onError(error?.message==="request-not-active"
        ?(uk?"Це рішення вже закрите.":"This solution is closed.")
        :(uk?"Не вдалося відкрити кімнату. Спробуйте ще раз.":"Could not open the room. Try again."));
    }finally{setOpening(false)}
  }
  return <button type="button" className={className} disabled={opening} onClick={openRoom}>
    {opening?(uk?"Відкриваю кімнату…":"Opening room…"):children}
  </button>;
}
