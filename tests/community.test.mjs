import test from 'node:test';
import assert from 'node:assert/strict';
import { client, startServer, tempDir, ADMIN, COURSE } from './helpers.mjs';
import fs from 'node:fs';

 test('community features enforce enrollment, support class scheduling, chat, discussions and course-grounded study help', async t => {
  const dir=tempDir(), server=await startServer(dir); t.after(async()=>{await server.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const admin=client(server.base); await admin.login(ADMIN.email,ADMIN.password);
  const created=await admin.post('/api/courses', COURSE('Learning Python')); assert.equal(created.status,200); const cid=created.data.id;
  const outsider=client(server.base); await outsider.post('/api/register',{name:'Student One',email:'student@testing.local',password:'StudentPass123!',confirm:'StudentPass123!'});
  assert.equal((await outsider.get('/api/chat/'+cid)).status,403);
  assert.equal((await outsider.post('/api/enrol',{courseId:cid})).status,200);
  assert.equal((await outsider.get('/api/chat/'+cid)).status,200);
  const chat=await outsider.post('/api/chat/'+cid,{body:'Hello class'}); assert.equal(chat.status,200);
  const adminNotifs=(await admin.get('/api/notifications')).data.items; assert.ok(adminNotifs.some(n=>n.text.includes('sent a message') && n.link==='#/community'));
  const messages=await outsider.get('/api/chat/'+cid); assert.equal(messages.data.messages[0].body,'Hello class');
  const discussion=await outsider.post('/api/discussions',{courseId:cid,title:'How do variables work?',body:'Can someone explain variables?'}); assert.equal(discussion.status,200);
  assert.ok((await admin.get('/api/notifications')).data.items.some(n=>n.text.includes('started a discussion')));
  const listing=await outsider.get('/api/feature-data'); assert.equal(listing.data.discussions.length,1);
  const detail=await outsider.get('/api/discussions/1'); assert.equal(detail.status,200);
  assert.equal((await outsider.post('/api/discussions/1/replies',{body:'A variable stores a value.'})).status,200);
  const tutor=await outsider.post('/api/tutor',{courseId:cid,question:'Explain the lesson'}); assert.equal(tutor.status,200); assert.match(tutor.data.answer,/lesson notes|Lesson one/i);
  const cl=await admin.post('/api/classes',{courseId:cid,title:'Weekly Q&A',startsAt:Date.now()+86400000,duration:45,meetingUrl:'https://meet.example.com/room',notes:'Bring questions'}); assert.equal(cl.status,200);
  const classes=await outsider.get('/api/feature-data'); assert.equal(classes.data.classes.length,1); assert.equal(classes.data.classes[0].title,'Weekly Q&A');
  assert.ok((await outsider.get('/api/notifications')).data.items.some(n=>n.text.includes('New live class scheduled')));
 });
