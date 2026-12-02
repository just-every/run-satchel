import {useEffect,useState} from 'react';
import {api,Empty,Field,Form,type Row,type Run} from './common';

export function ReminderFields({value,minutes,inherit=true}:{value?:Row|null;minutes:number;inherit?:boolean}){
 return <>
  <Field name="reminderMode" label="Reminder delivery"><select name="reminderMode" defaultValue={value?.mode??(inherit?'default':'off')}>
   {inherit&&<option value="default">Firm default</option>}<option value="off">Off</option>
   <option value="workspace">In app</option><option value="both">In app and email</option>
  </select></Field>
  <Field name="reminderOffset" label="Minutes before (for in-app or email delivery)" required={false}>
   <input type="number" name="reminderOffset" min="0" max="43200" defaultValue={value?.mode==='off'?minutes:value?.offsetMinutes??minutes}/>
  </Field>
 </>;
}
export function reminderInput(b:Row){
 return b.reminderMode==='default'?null:{mode:b.reminderMode,offsetMinutes:b.reminderOffset===''?null:Number(b.reminderOffset)};
}
export function ItemReminder({path,value,minutes,run}:{path:string;value:Row|null;minutes:number;run:Run}){
 return <details><summary>Reminder settings</summary>
  <Form label="Save reminder settings" submit={b=>run(()=>api(path,{reminder:reminderInput(b)}),'Reminder settings saved')}>
   <ReminderFields key={JSON.stringify(value)} value={value} minutes={minutes}/>
  </Form>
 </details>;
}
export function StaffReminderDefaults({run,tick}:{run:Run;tick:number}){
 const [defaults,setDefaults]=useState<Row>();
 useEffect(()=>{api('/staff-reminders/defaults').then(setDefaults).catch(e=>run(async()=>{throw e;}));},[tick]);
 return <section className="panel"><h2>Staff reminder defaults</h2>
  <p>Task offsets count back from 9:00 a.m. in the firm’s timezone, or the legal date’s timezone for linked tasks. Appointment offsets count back from the start. Satchel checks for due reminders every 15 minutes.</p>
  {defaults&&!defaults.emailAuthorized&&<p>To enable reminder emails, review the mail provider in Provider charges on this installation.</p>}
  {defaults&&['task','appointment'].map(kind=><Form key={kind} label={`Save ${kind} default`}
   submit={b=>run(()=>api('/staff-reminders/defaults',{kind,...reminderInput(b)}),'Reminder default saved')}>
   <fieldset><legend>{kind==='task'?'Tasks':'Appointments'}</legend>
    <ReminderFields key={JSON.stringify(defaults[kind])} value={defaults[kind]} minutes={kind==='task'?60:15} inherit={false}/>
   </fieldset>
  </Form>)}
 </section>;
}
export function StaffReminders({run,tick,matterOnly,open,openPromiseFollowup}:{run:Run;tick:number;matterOnly:boolean;openPromiseFollowup:(matterId:string,draftId:string)=>void;open:(reminder:Row,tab:string)=>void}){
 const [reminders,setReminders]=useState<Row[]>([]);
 useEffect(()=>{
  let active=true;
  const refresh=()=>api('/staff-reminders').then(list=>{if(active)setReminders(list);}).catch(e=>{
   if(active){setReminders([]);void run(async()=>{throw e;});}
  });
  void refresh();
  const timer=window.setInterval(refresh,60_000);
  return()=>{active=false;window.clearInterval(timer);};
 },[tick]);
 const act=(r:Row,action:string)=>run(()=>api('/staff-reminders/'+r.id+'/actions',{action,...(action==='snooze'?{minutes:15}:{})}),
  action==='snooze'?'Reminder snoozed for 15 minutes':'Reminder dismissed');
 return <div className="grid"><section className="panel"><h2>Your reminders</h2>
  {!reminders.length&&<Empty>No reminders.</Empty>}
  {reminders.map(r=>{const tab=matterOnly?'Matters':r.kind==='task'?'Tasks':'Calendar';return <article className="record" key={r.id}>
   <strong>{r.title}</strong><p>{r.kind==='task'?'Task due':'Appointment'} {r.date}{r.kind==='appointment'&&` at ${r.time} (${r.timezone})`}</p>
   {r.emailStatus==='failed'&&<p>Email delivery failed.</p>}
   {r.emailStatus==='uncertain'&&<p>Email delivery could not be confirmed.</p>}
   <button type="button" onClick={()=>open(r,tab)}>Open {matterOnly?'matter':tab.toLowerCase()}</button>{' '}
   <button type="button" onClick={()=>act(r,'snooze')}>Snooze 15 minutes</button>{' '}
   <button type="button" onClick={()=>act(r,'dismiss')}>Dismiss</button>
  </article>;})}
 </section><TaskNotifications run={run} tick={tick} openPromiseFollowup={openPromiseFollowup}/></div>;
}

export function TaskNotifications({run,tick,openPromiseFollowup}:{run:Run;tick:number;openPromiseFollowup:(matterId:string,draftId:string)=>void}){
 const [notes,setNotes]=useState<Row[]>([]);
 useEffect(()=>{
  let active=true;
  api('/notifications').then(list=>{if(active)setNotes(list);}).catch(e=>{
   if(active)void run(async()=>{throw e;});
  });
  return()=>{active=false;};
 },[tick]);
 return <section className="panel"><h2>Your notifications</h2>
  {!notes.length&&<Empty>No notifications.</Empty>}
  {notes.map(n=><p key={n.id}>{n.message} {n.promiseDraftId&&<button type="button" onClick={()=>openPromiseFollowup(n.matterId,n.promiseDraftId)}>Open promise follow-up</button>} {n.readAt?<small>read</small>:<button type="button"
   onClick={()=>run(()=>api('/notifications/'+n.id+'/read',{}),'Marked read')}>Mark read</button>}</p>)}
 </section>;
}
