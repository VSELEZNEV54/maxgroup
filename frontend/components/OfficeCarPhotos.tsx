import {useRef, useState, type MouseEvent} from 'react';
import styles from './Office.module.css';

type Props = {name:string; photos:string[]; thumbnail?:string|null; modelPhoto:boolean; large?:boolean};

export function OfficeCarPhotos({name,photos,thumbnail,modelPhoto,large=false}:Props) {
  const [failed,setFailed]=useState<string[]>([]);
  const [selected,setSelected]=useState(photos[0]);
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const available=photos.filter(src=>!failed.includes(src));
  const index=Math.max(available.indexOf(selected),0);
  const current=available[index];
  const preview=(!large&&thumbnail&&!failed.includes(thumbnail))?thumbnail:current;
  const label=(modelPhoto?'Фото модели ':'Фото автомобиля ')+name;
  function skip(src:string) { setFailed(list=>list.includes(src)?list:[...list,src]); }
  function enlarge(event:MouseEvent<HTMLAnchorElement>) {
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||!dialog.current?.showModal)return;
    event.preventDefault();setOpen(true);dialog.current.showModal();
  }
  function move(step:number) { if(available.length)setSelected(available[(index+step+available.length)%available.length]); }
  return <div className={large?styles.gallery:styles.thumb}>
    {current?<a className={styles.photoLink} href={current} target="_blank" rel="noreferrer" onClick={enlarge}
      aria-label={'Увеличить: '+label}>
      <img key={preview} src={preview} alt={label} loading={large?'eager':'lazy'} decoding="async" onError={()=>skip(preview)}/>
      {modelPhoto&&<span className={styles.photoCaption}>Фото модели</span>}
    </a>:<div className={styles.noPhoto}>{photos.length?'Фото недоступно':'Нет фото'}</div>}
    {large&&available.length>1&&<div className={styles.photoStrip} aria-label="Фотографии автомобиля">
      {available.map((src,i)=><a key={src} href={src} target="_blank" rel="noreferrer" aria-label={'Фото '+(i+1)+' из '+available.length}
        aria-current={src===current?'true':undefined} onClick={e=>{
          if(e.ctrlKey||e.shiftKey||e.metaKey||e.altKey)return;
          e.preventDefault();setSelected(src);
        }}><img src={src} alt="" loading="lazy" decoding="async" onError={()=>skip(src)}/></a>)}
    </div>}
    <dialog ref={dialog} className={styles.photoDialog} aria-label={label} onClose={()=>setOpen(false)}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close();}}
      onKeyDown={e=>{if(available.length>1&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();move(e.key==='ArrowLeft'?-1:1);}}}>
      {open&&<div className={styles.viewer}>
        <div className={styles.viewerHead}><span>{label}</span><button type="button" onClick={()=>dialog.current?.close()}>Закрыть</button></div>
        {current?<img key={current} src={current} alt={label} onError={()=>skip(current)}/>:<p role="status">Фото недоступно</p>}
        {available.length>1&&<div className={styles.viewerNav}><button type="button" onClick={()=>move(-1)}>Назад</button>
          <span aria-live="polite">{index+1} из {available.length}</span><button type="button" onClick={()=>move(1)}>Далее</button></div>}
      </div>}
    </dialog>
  </div>;
}
