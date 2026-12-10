import {Select} from "@base-ui/react/select";
import {Check,ChevronDown} from "lucide-react";
import "../styles/atlasSelect.css";

export default function AtlasSelect({items,value,onValueChange,label,icon,className="",placeholder,disabled=false,required=false}){
  return <Select.Root items={items} value={value||null} onValueChange={onValueChange} modal={false} disabled={disabled} required={required}>
    <Select.Trigger aria-label={label} className={`atlasSelectTrigger ${className}`}>
      {icon&&<span className="atlasSelectLeading" aria-hidden="true">{icon}</span>}
      <Select.Value placeholder={placeholder} className="atlasSelectValue"/>
      <Select.Icon className="atlasSelectIcon"><ChevronDown size={14} aria-hidden="true"/></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Positioner className="atlasSelectPositioner" align="end" sideOffset={6} alignItemWithTrigger={false}>
        <Select.Popup className="atlasSelectPopup">
          <Select.List className="atlasSelectList">
            {items.map(item=><Select.Item className="atlasSelectItem" key={item.value} value={item.value} disabled={item.disabled}>
              <Select.ItemText>{item.label}</Select.ItemText>
              <Select.ItemIndicator className="atlasSelectIndicator"><Check size={14} aria-hidden="true"/></Select.ItemIndicator>
            </Select.Item>)}
          </Select.List>
        </Select.Popup>
      </Select.Positioner>
    </Select.Portal>
  </Select.Root>;
}
