import {insert} from './store.mjs';
import {fail,json} from './media.mjs';

async function limitedForm(req) {
  const type=req.headers.get('content-type')||'';
  if(!/^(multipart\/form-data|application\/x-www-form-urlencoded)(?:;|$)/i.test(type))throw fail('Choose a valid submission format.',415);
  const max=64*1024;
  if(Number(req.headers.get('content-length'))>max)throw fail('Request is too large.',413);
  const reader=req.body?.getReader();if(!reader)throw fail('Empty form.');
  let size=0;const chunks=[];
  for (;;) {const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw fail('Request is too large.',413);}chunks.push(value);}
  if(!size)throw fail('Empty form.');
  try { return await new Response(new Blob(chunks),{headers:{'content-type':type}}).formData(); }
  catch { throw fail('Invalid submission.'); }
}
export async function submit(req,env) {
  const form=await limitedForm(req);
  const fields=Object.fromEntries(form);
  if(fields.kind==='property')throw fail('Public property submissions are closed. Please contact Phuket Living directly.',403);
  if(fields.kind!=='message')throw fail('Invalid submission.');
  if([...form.values()].some(value=>typeof value!=='string'))throw fail('The inquiry form does not accept attachments.');
  if(fields.privacyAcknowledged!=='yes')throw fail('Please read and acknowledge the Privacy Policy.');

  // Existing message records require a display name. New inquiries only ask for email and message.
  const message={id:crypto.randomUUID(),name:'Website inquiry'};
  for(const [name,max] of [['email',254],['message',5000]]) {
    const value=typeof fields[name]==='string'?fields[name].trim():'';
    if(!value||value.length>max)throw fail('Check your message details.');
    message[name]=value;
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.email))throw fail('Enter a valid email.');

  const {DB}=env;
  const [,reservation]=await DB.batch([DB.prepare("DELETE FROM pl2_rate_events WHERE julianday(created_at)<julianday('now','-2 hours')"),DB.prepare("INSERT INTO pl2_rate_events(created_at) SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE (SELECT count(*) FROM pl2_rate_events WHERE julianday(created_at)>=julianday('now','-1 hour'))<100")]);
  if(!reservation.meta.changes)throw fail('Please try again later.',429);
  await insert(DB,'pl2_messages',message).run();
  return json({ok:true});
}
