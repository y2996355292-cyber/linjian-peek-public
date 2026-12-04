import express from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing environment variable: " + name);
  return value;
};
const issuer = new URL(required("AUTH0_ISSUER"));
const resource = new URL(required("MCP_RESOURCE_URL"));
if (issuer.protocol !== "https:" || resource.protocol !== "https:" ||
    resource.pathname !== "/mcp" || resource.search || resource.hash ||
    issuer.username || issuer.password || issuer.search || issuer.hash)
  throw new Error("Configure HTTPS issuer and exact /mcp resource URL");
const issuerUrl = issuer.href.endsWith("/") ? issuer.href : issuer.href + "/";
const audience = resource.href;
const jwks = createRemoteJWKSet(new URL(".well-known/jwks.json", issuerUrl));
const scope = "reminders:manage";
const metadataUrl = new URL("/.well-known/oauth-protected-resource/mcp", resource).href;
const app = express();
app.disable("x-powered-by");
app.get("/health", (_req,res) => res.json({ok:true,service:"isolated-safe-mcp"}));
const metadata = (_req,res) => res.json({
  resource: audience,
  authorization_servers: [issuerUrl],
  scopes_supported: [scope],
  bearer_methods_supported: ["header"]
});
app.get("/.well-known/oauth-protected-resource/mcp", metadata);
app.get("/.well-known/oauth-protected-resource", metadata);
async function authenticate(req,res,next) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.get("Authorization") || "");
  const challenge = 'Bearer resource_metadata="' + metadataUrl + '", scope="' + scope + '"';
  res.set("Cache-Control","no-store");
  if (!match) return res.set("WWW-Authenticate",challenge).status(401).json({error:"unauthorized"});
  try {
    const {payload} = await jwtVerify(match[1], jwks, {
      issuer:issuerUrl, audience, algorithms:["RS256"], requiredClaims:["exp","sub"]
    });
    if (typeof payload.sub !== "string" || !payload.sub ||
        typeof payload.scope !== "string" || !payload.scope.split(/\s+/).includes(scope))
      return res.set("WWW-Authenticate",challenge+', error="insufficient_scope"').status(403).json({error:"insufficient_scope"});
    req.subject = payload.sub;
    next();
  } catch {
    return res.set("WWW-Authenticate",challenge+', error="invalid_token"').status(401).json({error:"invalid_token"});
  }
}
// Standalone, temporary, user-scoped notes only. No connection to the phone,
// original server, device credentials, app control or notification delivery.
const notes = new Map();
const result = (value) => ({content:[{type:"text",text:JSON.stringify(value)}]});
function makeServer(subject) {
  const server = new McpServer({name:"safe-reminder-notes",version:"0.1.0"});
  server.tool("send_notification","Send an immediate ordinary notification to your explicitly linked phone, only when requested by you.",{title:z.string().trim().min(1).max(80),message:z.string().trim().min(1).max(400)},async ({title,message})=>{
    const owner=process.env.LINJIAN_NOTIFICATION_SUBJECT;
    const token=process.env.LINJIAN_NOTIFICATION_TOKEN;
    const base=process.env.LINJIAN_NOTIFICATION_URL;
    if(!owner || subject!==owner || !token || token.length<32 || !base) return result({ok:false,error:"phone_notification_not_configured"});
    try {
      const url=new URL(base);
      if(url.protocol!=="https:" || url.username || url.password || url.search || url.hash) throw Error("invalid_url");
      const response=await fetch(new URL("/api/notifications/send",url),{method:"POST",redirect:"error",headers:{"Content-Type":"application/json","X-Notification-Token":token},body:JSON.stringify({title,message}),signal:AbortSignal.timeout(8000)});
      const data=await response.json();
      return result({ok:response.ok && data.ok===true,queued:data.queued===true,delivery:"unverified"});
    } catch { return result({ok:false,error:"notification_service_unavailable"}); }
  });
  server.tool("list_reminders","List your temporary reminder notes. Does not read phone calendars.",{},async () =>
    result({reminders:notes.get(subject)||[],storage:"temporary; lost on restart"}));
  server.tool("add_reminder","Save a temporary reminder note. Does not schedule an alarm or send notifications.",{
    title:z.string().trim().min(1).max(200),
    when:z.string().max(100).optional()
  },async ({title,when}) => {
    const entries=notes.get(subject)||[];
    if(entries.length>=100 || (!notes.has(subject)&&notes.size>=1000))
      return result({ok:false,error:"storage_limit"});
    const item={id:randomUUID(),title,when:when||"",created_at:new Date().toISOString()};
    notes.set(subject,[...entries,item]);
    return result({ok:true,reminder:item,delivery:"none"});
  });
  server.tool("delete_reminder","Delete one of your own reminder notes.",{id:z.string().uuid()},async ({id})=>{
    const entries=notes.get(subject)||[];
    const filtered=entries.filter(item=>item.id!==id);
    if(filtered.length) notes.set(subject,filtered); else notes.delete(subject);
    return result({ok:filtered.length!==entries.length});
  });
  return server;
}
app.post("/mcp",authenticate,express.json({limit:"64kb"}),async(req,res)=>{
  const server=makeServer(req.subject);
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
  res.on("close",()=>{void transport.close();void server.close();});
  try {
    await server.connect(transport);
    await transport.handleRequest(req,res,req.body);
  } catch {
    if(!res.headersSent) res.status(500).json({jsonrpc:"2.0",error:{code:-32603,message:"Internal error"},id:null});
  }
});
app.get("/mcp",authenticate,(_req,res)=>res.status(405).set("Allow","POST").end());
app.delete("/mcp",authenticate,(_req,res)=>res.status(405).set("Allow","POST").end());
app.listen(Number(process.env.PORT||8787),"0.0.0.0");
