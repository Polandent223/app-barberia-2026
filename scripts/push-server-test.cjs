const {test}=require("node:test");
const assert=require("node:assert/strict");
const {_test:t}=require("../api/push");
const keys={p256dh:"A".repeat(87),auth:"B".repeat(22)};
test("rejects dangerous endpoints, credentials and invalid subscription keys",()=>{
 for(const endpoint of ["http://fcm.googleapis.com/test","https://fcm.googleapis.com.evil.test/test","https://localhost/test","https://127.0.0.1/test","https://fcm.googleapis.com:81/test","https://evil.test@fcm.googleapis.com/test"])assert.throws(()=>t.subscription({endpoint,keys}));
 assert.throws(()=>t.subscription({endpoint:"https://fcm.googleapis.com/test",keys:{p256dh:"bad",auth:"bad"}}));
 assert.equal(t.subscription({endpoint:"https://fcm.googleapis.com/test",keys}).endpoint,"https://fcm.googleapis.com/test");
});
test("delivery fingerprints are stable, typed fields round-trip, old requests are rejected",()=>{
 assert.equal(t.hash("abc"),t.hash("abc"));assert.notEqual(t.hash("abc"),t.hash("abcd"));
 const v={uid:"a",kind:"business",enabled:true,keys:{auth:"x"},numbers:[1,2]};assert.deepEqual(t.decode(t.encode(v)),v);
 assert.equal(t.fresh(new Date().toISOString()),true);assert.equal(t.fresh("2020-01-01"),false);
});
