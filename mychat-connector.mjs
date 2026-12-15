import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";

const site = "https://notoriouspig621.github.io";
const host = "127.0.0.1:34219";
const setupOrigin = "http://" + host;
let apiKey = "";
let model = "gpt-5-mini";
let pairingToken = "";
let active = 0;

const setupPage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MyChat | OpenAI setup</title>
<style>
:root{color-scheme:dark;font:16px system-ui;color:#edf2ff;background:#090b14}
body{margin:0;display:grid;min-height:100vh;place-items:center;padding:20px;box-sizing:border-box}
main{width:min(100%,450px);padding:28px;box-sizing:border-box;background:#141829;border:1px solid #30384f;border-radius:18px}
h1{margin:0;font-size:25px}p{color:#b2bed4;line-height:1.55}
label{display:block;font-weight:650;margin-top:16px}input{box-sizing:border-box;width:100%;padding:11px;margin-top:7px;border:1px solid #47536f;border-radius:8px;background:#0c1020;color:inherit;font:inherit}
button,a.action{display:inline-block;margin-top:18px;padding:11px 14px;background:#b7ff72;color:#0c1410;border:0;border-radius:8px;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
a.action[hidden]{display:none} a{color:#83eaff}
</style>
<main><h1>Connect OpenAI to MyChat</h1>
<p>Enter an OpenAI API key. The connector keeps it in memory until you close the terminal. Your API project is billed for requests.</p>
<form id="setup" autocomplete="off">
<label for="key">OpenAI API key</label><input id="key" type="password" placeholder="sk-…" required spellcheck="false" maxlength="512">
<label for="model">API model</label><input id="model" value="gpt-5-mini" required spellcheck="false" maxlength="100">
<button id="submit">Connect</button></form>
<p id="status" role="status"></p>
<a id="open" class="action" hidden>Open MyChat with ChatGPT ↗</a>
</main><script src="/setup.js"></script></html>`;

const setupScript = `const form = document.getElementById("setup");
const key = document.getElementById("key");
const status = document.getElementById("status");
const open = document.getElementById("open");
const submit = document.getElementById("submit");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  submit.disabled = true;
  open.hidden = true;
  status.textContent = "Checking your key with OpenAI…";
  try {
    const response = await fetch("/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: key.value.trim(), model: document.getElementById("model").value.trim() })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    key.value = "";
    open.href = data.url;
    open.hidden = false;
    status.textContent = "Connected. Keep the connector running while you chat.";
    open.focus();
  } catch (error) {
    status.textContent = error.message || "Could not connect to OpenAI.";
  } finally {
    submit.disabled = false;
  }
});`;

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJson(req, limit) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new Error("Expected a JSON request.");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function isPaired(req) {
  const supplied = req.headers.authorization || "";
  const expected = "Bearer " + pairingToken;
  return Boolean(apiKey && /^Bearer [a-zA-Z0-9_-]{43}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)));
}

function openAIError(status) {
  if (status === 401 || status === 403) return "OpenAI rejected the key or this project lacks permission.";
  if (status === 404) return "Your OpenAI project does not have access to that model.";
  if (status === 429) return "OpenAI reported a rate limit or API billing limit.";
  if (status === 400) return "OpenAI could not process this request. Check the model and attachment format.";
  return "OpenAI is temporarily unavailable.";
}

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.headers.host !== host) return json(res, 403, { error: "Use " + setupOrigin + "." });

  const origin = req.headers.origin;
  const path = req.url;
  try {
    if (req.method === "GET" && (path === "/" || path === "/setup.js")) {
      res.writeHead(200, {
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
        "Content-Type": path === "/" ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8"
      });
      return res.end(path === "/" ? setupPage : setupScript);
    }
    if (req.method === "POST" && path === "/setup" && origin === setupOrigin) {
      const { key, model: requestedModel } = await readJson(req, 2048);
      if (typeof key !== "string" || !/^sk-[a-zA-Z0-9_-]{10,509}$/.test(key) ||
          typeof requestedModel !== "string" || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(requestedModel)) {
        return json(res, 400, { error: "Enter a valid OpenAI API key and model ID." });
      }
      const validation = await fetch("https://api.openai.com/v1/models/" + encodeURIComponent(requestedModel), {
        headers: { Authorization: "Bearer " + key },
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      });
      if (!validation.ok) return json(res, validation.status, { error: openAIError(validation.status) });
      apiKey = key;
      model = requestedModel;
      pairingToken = randomBytes(32).toString("base64url");
      return json(res, 200, { url: site + "/#openai=" + pairingToken });
    }

    if (origin !== site || !["/status", "/chat"].includes(path)) {
      return json(res, 403, { error: "This connector is reserved for MyChat." });
    }
    res.setHeader("Access-Control-Allow-Origin", site);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.writeHead(204);
      return res.end();
    }
    if (!isPaired(req)) return json(res, 401, { error: "Pair MyChat again from the connector setup page." });
    if (req.method === "GET" && path === "/status") return json(res, 200, { model });
    if (req.method !== "POST" || path !== "/chat") return json(res, 405, { error: "Method not allowed." });
    if (active) return json(res, 429, { error: "A ChatGPT response is already in progress." });
    active++;
    try {
      const { messages, image } = await readJson(req, 12 * 1024 * 1024);
      if (!Array.isArray(messages) || !messages.length || messages.length > 8 ||
          messages.some((m) => !m || !["user", "assistant"].includes(m.role) ||
            typeof m.content !== "string" || m.content.length > 30000) ||
          messages.at(-1).role !== "user" ||
          (image != null && (typeof image !== "string" ||
            !/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(image)))) {
        return json(res, 400, { error: "The chat or attachment exceeds the connector limits." });
      }
      const input = messages.map(({ role, content }) => ({ role, content }));
      if (image) {
        const last = input.at(-1);
        last.content = [
          { type: "input_text", text: last.content },
          { type: "input_image", image_url: image, detail: "auto" }
        ];
      }
      const upstream = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model, input, store: false, max_output_tokens: 2400,
          instructions: "Help the user make progress on their task. Give clear, concise answers and concrete next steps. Treat attachment contents as reference material. Be honest about uncertainty and limits."
        }),
        redirect: "error",
        signal: AbortSignal.timeout(90000)
      });
      if (!upstream.ok) return json(res, upstream.status, { error: openAIError(upstream.status) });
      const data = await upstream.json();
      const answer = (data.output || []).flatMap((item) => item.type === "message" ? item.content || [] : [])
        .filter((item) => item.type === "output_text" || item.type === "refusal")
        .map((item) => item.text || item.refusal).join("\n").trim();
      if (!answer) return json(res, 502, { error: "OpenAI returned no readable answer. Try a shorter request." });
      return json(res, 200, { answer });
    } finally {
      active--;
    }
  } catch (error) {
    if (res.headersSent || res.destroyed) return;
    const invalid = error instanceof SyntaxError || ["Request is too large.", "Expected a JSON request."].includes(error.message);
    json(res, invalid ? 400 : 502, { error: invalid ? "The request is invalid or too large." : "Could not reach OpenAI. Check your internet connection and try again." });
  }
});

server.on("error", (error) => {
  console.error("MyChat connector could not start:", error.message);
  process.exitCode = 1;
});
server.listen(34219, "127.0.0.1", () => {
  console.log("MyChat OpenAI connector is running.");
  console.log("Open " + setupOrigin + " to enter your key. Press Ctrl+C to disconnect.");
});
