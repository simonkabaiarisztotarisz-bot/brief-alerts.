// Talks to Groq (the AI). Groq retires models every few months, so instead of hard-coding one,
// this asks Groq which models your key can use and picks the best one from the list below.
// Free Groq accounts allow about 8,000 tokens per minute per model, so each request is sized
// to fit, and when Groq says "slow down" it waits and tries again.
// To choose the models yourself, add a GROQ_MODELS variable, e.g. "openai/gpt-oss-120b,openai/gpt-oss-20b".
'use strict';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const API = 'https://api.groq.com/openai/v1';
const PREFER = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'qwen/qwen3.6-27b', 'openai/gpt-oss-20b'];
const SKIP = /whisper|tts|orpheus|playai|guard|compound|embed|allam|vision/i;
const TPM = Number(process.env.GROQ_TPM) || 8000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let listed;
async function availableModels(key) {
  if (listed !== undefined) return listed;
  listed = null;
  try {
    const r = await fetch(API + '/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    if (Array.isArray(d.data)) listed = d.data.filter(m => m && m.active !== false).map(m => String(m.id));
  } catch (e) { log('could not get the list of Groq models:', e.message); }
  return listed;
}

// best models first: GROQ_MODELS if set, else the PREFER list, then any other chat model the key has
async function pickModels(key) {
  const own = String(process.env.GROQ_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (own.length) return own;
  const have = await availableModels(key);
  if (!have) return PREFER.slice();
  const best = PREFER.filter(m => have.includes(m));
  const rest = have.filter(m => !best.includes(m) && !SKIP.test(m)).sort();
  return [...best, ...rest].slice(0, 4);
}

function parseJSON(txt) {
  const s = String(txt || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('the answer had no JSON in it');
  return JSON.parse(s.slice(a, b + 1));
}

// seconds to wait, from Groq's "Please try again in 1m2.5s"
function waitFrom(msg) {
  const m = String(msg).match(/try again in (?:(\d+)m)?([\d.]+)(ms|s)/i);
  return m ? Number(m[1] || 0) * 60 + Number(m[2]) / (m[3] === 'ms' ? 1000 : 1) : 20;
}

let used = '';
// Returns the AI's answer as an object. Tries the models in order. If a model's JSON comes out
// broken, it uses what the model wrote anyway when it can, or asks again without JSON mode.
async function groqJSON(key, messages, { maxTokens = 2500, temperature = 0.3, effort = 'low' } = {}) {
  const inTokens = Math.ceil(messages.reduce((n, m) => n + String(m.content).length, 0) / 3.2) + 50;
  let lastErr;
  for (const model of await pickModels(key)) {
    let extra = /gpt-oss/.test(model) ? { reasoning_effort: effort, include_reasoning: false } : /qwen3/.test(model) ? { reasoning_effort: 'none' } : null;
    let json = true, waits = 0, bumped = false, max = Math.max(300, Math.min(maxTokens, TPM - inTokens - 200));
    for (let attempt = 0; attempt < 6; attempt++) {
      const body = { model, messages, temperature, max_tokens: max, ...(extra || {}) };
      if (json) body.response_format = { type: 'json_object' };
      try {
        const r = await fetch(API + '/chat/completions', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) {
          const e = new Error((d.error && d.error.message) || `HTTP ${r.status}`);
          e.status = r.status; e.failed = d.error && d.error.failed_generation;
          throw e;
        }
        const ch = (d.choices || [])[0] || {};
        let out;
        try { out = parseJSON(ch.message && ch.message.content); } catch (pe) {
          // gpt-oss thinks before it answers, and the thinking counts toward max_tokens
          const e = new Error(pe.message + (ch.finish_reason === 'length' ? ' (it ran out of room before finishing)' : ''));
          e.cut = ch.finish_reason === 'length';
          throw e;
        }
        if (lastErr) log(`  answered by ${model}`);
        used = model;
        return out;
      } catch (e) {
        lastErr = e;
        if (e.failed) { try { const out = parseJSON(e.failed); used = model; return out; } catch (_) { /* really broken */ } }
        const msg = String(e.message);
        log(`  AI (${model}${json ? '' : ', plain'}) failed: ${msg.slice(0, 150)}`);
        if (e.status === 401) throw new Error('Groq rejected the GROQ_API_KEY');
        if (e.status === 404 || /does not exist|not found|decommissioned|do not have access/i.test(msg)) break; // model is gone: next one
        if (e.status === 429 && /per day|\((RPD|TPD)\)/i.test(msg)) break; // daily limit used up: next model
        if (e.status === 429 && waits < 3) {
          waits++; attempt--;
          const s = Math.min(65, waitFrom(msg) + 1);
          log(`  waiting ${Math.round(s)}s for Groq's per-minute limit`);
          await sleep(s * 1000);
          continue;
        }
        if (e.status === 413 || /request too large/i.test(msg)) {
          const m = msg.match(/Limit (\d+), Requested (\d+)/);
          const cut = m ? Number(m[2]) - Number(m[1]) + 150 : 800;
          if (max - cut < 300) break;
          max -= cut;
          continue;
        }
        if (extra && /reason|parameter|property|support/i.test(msg)) { extra = null; continue; }
        // an answer that was cut off (or broken JSON, which is usually the same thing): once, try again with all the room the limit allows
        if (!bumped && (e.cut || /(generate|validate) JSON|ran out of room|no JSON/i.test(msg))) {
          const room = TPM - inTokens - 200;
          bumped = true;
          if (room > max + 200) { max = Math.min(room, Math.round(max * 1.5)); log(`  trying again with more room for the answer (${max} tokens)`); continue; }
        }
        if (json) { json = false; continue; } // JSON mode trouble: ask for plain text and pull the JSON out of it
        break;
      }
    }
  }
  throw new Error('the AI could not answer (' + (lastErr ? String(lastErr.message).slice(0, 140) : 'no models') + ')');
}

module.exports = { groqJSON, pickModels, availableModels, parseJSON, usedModel: () => used };
