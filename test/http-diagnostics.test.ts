import { test } from "node:test";
import assert from "node:assert/strict";
import { SourceHttpClient, SourceCooldownError } from "../src/utils/http.ts";
import { withLogContext, log } from "../src/utils/logger.ts";

const url = "https://example.wd5.myworkdayjobs.com/wday/cxs/example/Careers/jobs";
const epoch = Date.parse("2026-12-15T00:00:00Z");
function fixture(responses: Response[]) {
  let now = epoch, calls = 0;
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const cooldowns = new Map<string, number>();
  const http = new SourceHttpClient({
    now: () => now, random: () => 0,
    sleep: async ms => { now += ms; },
    request: async () => { calls++; const response = responses.shift(); assert.ok(response); return response; },
    event: (_level, event, fields = {}) => { events.push({ event, fields }); },
    cooldowns: { getCooldown: host => cooldowns.get(host) ?? 0, setCooldown: (host, until) => { cooldowns.set(host, until); } }
  });
  return { http, events, cooldowns, calls: () => calls };
}
const search = (f: ReturnType<typeof fixture>) => f.http.postSearchJson(url, { searchText: "private-payload" });
const responses = (f: ReturnType<typeof fixture>) => f.events.filter(e => e.event === "source_http_response").map(e => e.fields);

test("explicit Cloudflare challenge stops immediately even with HTTP 429 or 200", async () => {
  for (const status of [429, 403, 200]) {
    const f = fixture([new Response("private-body", { status, headers: {
      "cf-mitigated": "challenge", "cf-ray": "abcdef123456-YYZ",
      "content-type": "text/html", "set-cookie": "private-cookie", "retry-after": "3600"
    } })]);
    await assert.rejects(search(f), SourceCooldownError);
    await assert.rejects(search(f), SourceCooldownError);
    assert.equal(f.calls(), 1);
    assert.equal(f.cooldowns.get("example.wd5.myworkdayjobs.com"), epoch + 3_600_000);
    assert.equal(responses(f)[0].classification, "cloudflare_challenge");
    assert.equal(responses(f)[0].cfRay, "abcdef123456-YYZ");
    assert.equal(responses(f)[0].confidence, "confirmed");
    assert.equal(responses(f)[0].endpoint, "workday_search");
    assert.doesNotMatch(JSON.stringify(f.events), /private-|wday\/cxs/);
  }
});
test("challenge HTML is suspected; ordinary Cloudflare 429 is not proof of bot detection", async () => {
  const challenge = fixture([new Response("<title>Just a moment...</title>", { status: 429, headers: { "content-type": "text/html" } })]);
  await assert.rejects(search(challenge), SourceCooldownError);
  assert.equal(challenge.calls(), 1);
  assert.equal(responses(challenge)[0].classification, "suspected_cloudflare_challenge");
  const ordinary = fixture([new Response("slow down", {status: 429, headers: {"server":"cloudflare", "cf-ray":"abcd-YYZ"}}), Response.json({ok:true})]);
  assert.deepEqual(await search(ordinary), {ok:true});
  assert.equal(responses(ordinary)[0].classification, "rate_limit_unknown");
  assert.equal(responses(ordinary)[0].requestId, responses(ordinary)[1].requestId);
});
test("Cloudflare 1015 and valid Retry-After distinguish rate limit evidence", async () => {
  const f = fixture([new Response("Error 1015", {status:429, headers: {"server":"cloudflare"}}),
    new Response(null, {status:429, headers: {"retry-after":"30"}}), Response.json({ok:true})]);
  const counter = {count:0};
  await withLogContext({source:"workday:example", requestCounter:counter}, () => search(f));
  assert.deepEqual(responses(f).map(e => e.classification), ["cloudflare_rate_limit","rate_limit_likely","ok"]);
  assert.deepEqual(responses(f).map(e => e.sourceRequestNumber), [1,2,3]);
  assert.equal(responses(f)[1].retryAfterMs, 30_000);
});
test("invalid Retry-After does not establish rate limiting", async () => {
  const f = fixture([new Response(null, {status:429, headers: {"retry-after":"invalid"}}), Response.json({})]);
  await search(f);
  assert.equal(responses(f)[0].classification,"rate_limit_unknown");
});
test("unexpected HTML for JSON is not retried; successful JSON remains intact", async () => {
  const f = fixture([new Response("<html>maintenance</html>", {headers: {"content-type":"text/html"}})]);
  await assert.rejects(search(f), /Invalid source response body/);
  assert.equal(f.calls(), 1);
  assert.equal(responses(f)[0].classification,"unexpected_html");
  const ok = fixture([Response.json({jobs:[1]})]);
  assert.deepEqual(await search(ok), {jobs:[1]});
});
test("logger preserves envelope and async context without leaking mutable counters", async t => {
  const output = t.mock.method(console, "log", () => {});
  await withLogContext({runId:"run-1", mode:"poll", source:"workday:example", requestCounter:{count:0}}, async () => {
    await Promise.resolve();
    log("info","test_event",{event:"spoof",service:"spoof",runId:"spoof"});
  });
  const entry = JSON.parse(String(output.mock.calls[0].arguments[0]));
  assert.equal(entry.event,"test_event");
  assert.equal(entry.service,"discord-work-bot");
  assert.equal(entry.runId,"run-1");
  assert.equal(entry.source,"workday:example");
  assert.equal(entry.schemaVersion,1);
  assert.equal(entry.requestCounter,undefined);
});
