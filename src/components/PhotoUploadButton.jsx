import {useRef} from "react";
import {Camera,LoaderCircle} from "lucide-react";
import "../styles/photoUpload.css";

export default function PhotoUploadButton({onFile,label,busyLabel,busy=false,iconOnly=false,capture,className=""}){
  const input=useRef(null);
  const text=busy?busyLabel:label;
  const Icon=busy?LoaderCircle:Camera;

  function selectFile(event){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value="";
    if(file)onFile(file);
  }

  return <>
    <button type="button" className={`photoUploadButton ${className}`} onClick={()=>input.current?.click()}
      aria-label={text} aria-busy={busy} disabled={busy}>
      <Icon size={19} aria-hidden="true"/>{!iconOnly&&<span>{text}</span>}
    </button>
    <input ref={input} type="file" accept="image/*" capture={capture} onChange={selectFile} hidden/>
  </>;
}
