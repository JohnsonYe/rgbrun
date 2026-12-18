import { describeLocal, setupDynamo } from './localDynamo';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { accountKey, Actor, Body } from '../lambda/auth';
import { changeSchedule, slotsBetween, Slot } from '../lambda/scheduleStore';
import { scheduleReport } from '../lambda/scheduleReport';
import { db, queryAll, table } from '../lambda/store';

const actor = (name: string, role: Actor['role'] = 'employee'): Actor => ({
  name, role, email: name + '@example.org', version: 'version-' + name,
  mustChangePassword: false, isRoot: false, sessionId: 'test',
});
const manager = actor('manager', 'manager');
const admin = actor('owner', 'admin');
const a = actor('amy'), b = actor('bo'), c = actor('cj');
const plan = (date: string, person?: Actor) => ({
  action:'create', dates:[date], email:person?.email ?? null, start:'11:00', end:'17:00',
});
const ref = ({id, version}: Slot) => ({id, version});
const set = async (date: string, person?: Actor) => {
  await changeSchedule(manager, plan(date, person));
  return (await slotsBetween(date, date))[0];
};
const mail = () => queryAll('SCHEDULE_MAIL');
const report = async (user: Actor, date: string) => JSON.parse(JSON.stringify(await scheduleReport(user, date)));
async function ask(shift: Slot, recipient: Actor, other?: Slot, from = a) {
  const { coworkers } = await report(from, shift.date);
  const coworkerId = coworkers.find((p: {name:string}) => p.name === recipient.name).id;
  return changeSchedule(from, {action:'request', ...ref(shift), coworkerId, other:other && ref(other)});
}
async function incoming(who: Actor) {
  const { requests } = await report(who, '2098-01-01');
  return requests.filter((r: {incoming:boolean}) => r.incoming);
}
const decide = (who: Actor, requestId: string, action = 'accept') => changeSchedule(who, {action,requestId});

describeLocal('schedule notifications and employee requests', () => {
  setupDynamo();
  beforeAll(async () => {
    for (const user of [a,b,c,manager,admin]) {
      await db.send(new PutCommand({TableName:table, Item:{...accountKey(user.email), ...user}}));
    }
  });

  it('groups dates by recipient, notifies both sides of reassignment and skips repeated edits', async () => {
    const date = '2099-01-09';
    await changeSchedule(manager, {...plan(date,a),dates:['2099-01-10',date]});
    const [one,two] = await slotsBetween(date,'2099-01-10');
    const sent = await mail();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({email:a.email,notice:{actor:manager.name,kind:'assigned',
      shifts:[{start:one.start},{start:two.start}]}});
    const edit = {...plan(date,b), action:'edit'};
    await changeSchedule(admin,{...edit,...ref(one)});
    const [changed] = await slotsBetween(date,date);
    await changeSchedule(admin,{...edit,...ref(changed)});
    const [again] = await slotsBetween(date,date);
    await changeSchedule(admin,{...edit,...ref(again),start:'10:00'});
    const [last] = await slotsBetween(date,date);
    await changeSchedule(manager,{action:'delete',...ref(last)});
    expect((await mail()).map(row => row.email + row.notice.kind).sort()).toEqual(
      [a.email+'assigned',a.email+'removed',b.email+'assigned',b.email+'updated',b.email+'removed'].sort());
  });

  it('announces open slots privately by default and notifies the original poster once under contention', async () => {
    const date='2099-02-03';
    const before=(await mail()).length;
    const open=await set(date);
    const sent=(await mail()).filter(x=>x.notice.kind==='open');
    expect(sent.map(x=>x.email).sort()).toEqual([a.email,b.email,c.email]);
    await changeSchedule(admin,{...plan(date),...ref(open),action:'edit',start:'09:00'});
    const [slot]=await slotsBetween(date,date);
    const r=await report(a,date);
    expect(JSON.stringify(r)).not.toContain('@example.org');
    expect(r.coworkers.map((p: { name:string })=>p.name).sort()).toEqual([b.name,c.name]);
    const attempts=await Promise.allSettled([a,b].map(user=>changeSchedule(user,{action:'claim',...ref(slot)})));
    expect(attempts.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    const [winner]=await slotsBetween(date,date);
    const claimed=(await mail()).filter(x=>x.notice.kind==='claimed');
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({email:manager.email,notice:{actor:winner.email!.split('@')[0]}});
    await changeSchedule(manager,{...plan('2099-02-04'),notifyOpen:false});
    await changeSchedule(manager,plan('2022-01-01'));
    await expect(changeSchedule(manager,{...plan(date),notifyOpen:'false'})).rejects.toMatchObject({status:400});
    expect(await mail()).toHaveLength(before+4);
  });

  it('authorizes only the intended responder, handles decline, withdrawal and a single successful acceptance', async () => {
    const date='2099-03-01', shift=await set(date,a);
    await ask(shift,b);
    await expect(ask(shift,c)).rejects.toMatchObject({status:409});
    const [request]=await incoming(b);
    expect(request).toMatchObject({incoming:true,name:a.name,shift:{id:shift.id}});
    expect(await incoming(c)).toEqual([]);
    expect(JSON.stringify(await report(b,date))).not.toContain('@example.org');
    for (const who of [a,c,admin]) await expect(decide(who,request.id)).rejects.toMatchObject({status:403});
    await expect(decide(b,request.id,'cancel')).rejects.toMatchObject({status:403});
    await decide(b,request.id,'decline');
    expect(await slotsBetween(date,date)).toEqual([shift]);
    await ask(shift,b);
    const [second]=await incoming(b);
    await expect(decide(b,request.id)).rejects.toMatchObject({status:409});
    await decide(a,second.id,'cancel');
    await ask(shift,b);
    const [last]=await incoming(b);
    const attempts=await Promise.allSettled([decide(b,last.id),decide(b,last.id)]);
    expect(attempts.filter(x=>x.status==='fulfilled')).toHaveLength(1);
    expect((await slotsBetween(date,date))[0].email).toBe(b.email);
    expect(await incoming(b)).toEqual([]);
    const events=(await mail()).filter(x=>x.notice.shifts[0].start===shift.start);
    expect(events.map(x=>x.notice.kind).sort()).toEqual(['accepted','assigned','cancelled','declined','requested','requested','requested']);
    expect(events.find(x=>x.notice.kind==='accepted')?.email).toBe(a.email);
  });

  it('trades across weeks atomically and hides stale requests after a manager edits either shift', async () => {
    const first=await set('2099-04-01',a), second=await set('2099-04-15',b);
    await ask(first,b,second);
    const [request]=await incoming(b);
    expect(request.other.start).toBe(second.start);
    await changeSchedule(manager,{...plan(second.date,b),action:'edit',...ref(second),start:'10:00'});
    await expect(decide(b,request.id)).rejects.toMatchObject({status:409});
    expect(await incoming(b)).toEqual([]);
    const [edited]=await slotsBetween(second.date,second.date);
    await ask(first,b,edited);
    const [retry]=await incoming(b);
    await decide(b,retry.id);
    expect((await slotsBetween(first.date,second.date)).map(s=>s.email)).toEqual([b.email,a.email]);
    expect((await queryAll('AUDIT')).some(x=>x.action==='schedule.accept' && x.details.after.length===2)).toBe(true);
  });

  it('rejects conflicting work, invalid peers, past shifts and attempts to offer somebody else’s hours', async () => {
    const first=await set('2099-05-01',a), taken=await set(first.date,b);
    const past=await set('2021-03-11',a);
    const { coworkers }=await report(a,first.date);
    const target=coworkers.find((p:{name:string})=>p.name===b.name);
    const body:Body={action:'request',...ref(first),coworkerId:target.id};
    await expect(changeSchedule(c,body)).rejects.toMatchObject({status:403});
    await expect(changeSchedule(a,{...body,coworkerId:c.email})).rejects.toMatchObject({status:400});
    await expect(ask(past,b)).rejects.toMatchObject({status:409});
    await expect(ask(first,c,taken)).rejects.toMatchObject({status:403});
    await expect(ask(first,b)).rejects.toMatchObject({status:409});
    await ask(first,c);
    const [pending]=await incoming(c);
    await set(first.date,c);
    await expect(decide(c,pending.id)).rejects.toMatchObject({status:409});
    await decide(c,pending.id,'decline');
    expect((await slotsBetween(first.date,first.date)).map(s=>s.email).sort()).toEqual([a.email,b.email,c.email]);
  });

  it('keeps requests through unchanged saves and resolves competing trades for the same shift once', async () => {
    const first=await set('2099-06-01',a), second=await set('2099-06-02',b), third=await set('2099-06-03',c);
    await ask(first,b,second);
    await ask(third,b,second,c);
    await changeSchedule(manager,{...plan(second.date,b),...ref(second),action:'edit'});
    const pending=await incoming(b);
    expect(pending).toHaveLength(2);
    const results=await Promise.allSettled(pending.map((r:{id:string})=>decide(b,r.id)));
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    const slots=await slotsBetween(first.date,third.date);
    expect(slots.map(s=>s.email).sort()).toEqual([a.email,b.email,c.email]);
    expect(slots[1].email).not.toBe(b.email);
    expect(await incoming(b)).toHaveLength(0);
  });

  it('uses the original posting audit for claims of slots that predate poster tracking', async () => {
    const slot=await set('2099-07-01');
    const {postedBy,...legacy}=slot;
    await db.send(new PutCommand({TableName:table,Item:{PK:'SCHEDULE',SK:slot.id,slot:legacy}}));
    await changeSchedule(a,{action:'claim',...ref(legacy)});
    const sent=(await mail()).filter(m=>m.notice.kind==='claimed' && m.notice.shifts[0].start===slot.start);
    expect(sent).toHaveLength(1);
    expect(sent[0].email).toBe(manager.email);
  });
});
