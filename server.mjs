import http from "node:http";
import {Contract, JsonRpcProvider, Wallet, id, getAddress} from "ethers";
process.on("uncaughtException",e=>console.error("uncaught",e));
process.on("unhandledRejection",e=>console.error("rejection",e));

const PORT=Number(process.env.PORT||10000);
const RPC=process.env.ME_RPC_URL||"http://118.175.0.249:8545";
const CHAIN=Number(process.env.ME_CHAIN_ID||400);
const ESCROW=process.env.OPENCOMPUTE_ADDRESS;
const GUARANTOR=process.env.GUARANTOR_ADDRESS;
const KEY=process.env.SUPPLIER_PRIVATE_KEY;
const MAX=Number(process.env.MAX_CALLS_PER_MINUTE||3);
const HORDE="https://oai.aihorde.net/v1";
const MODELS_URL="https://aihorde.net/api/v2/status/models?type=text";
const MODEL_ORDER=["koboldcpp/Qwen2.5-0.5B-Instruct","koboldcpp/Qwen2.5-1.5B-Instruct"];
const ABI=[
 "function lanes(address) view returns (address supplier,uint256 bond,uint256 current,uint256 until)",
 "function order(uint256) view returns (address buyer,address supplier,address guarantor,uint256 previous,uint256 due,uint256 reviewBy,uint8 state,uint256 inputTokens,uint256 outputTokens,string task,string result)",
 "function signal(address guarantor,bool online)",
 "function deliver(uint256 id,bytes32 taskHash,string result,uint256 inputs,uint256 outputs)"
];
const provider=new JsonRpcProvider(RPC,{name:"meta-earth-beta",chainId:CHAIN});
const signer=KEY?new Wallet(KEY,provider):null;
const book=ESCROW?new Contract(ESCROW,ABI,signer||provider):null;
const calls=new Map();let onlineTx=null;
const safeAddress=v=>{try{return getAddress(v)}catch{return ""}};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json;charset=utf-8","cache-control":"no-store","access-control-allow-origin":"*","x-content-type-options":"nosniff"}});
const readBody=req=>new Promise((resolve,reject)=>{let data="";req.on("data",c=>{data+=c;if(data.length>10000)reject(Error("body too large"))});req.on("end",()=>{try{resolve(JSON.parse(data||"{}"))}catch{reject(Error("invalid json"))}});req.on("error",reject)});
const publicConfig=()=>({chain:CHAIN,contract:ESCROW||null,guarantor:GUARANTOR||null,supplier:signer?.address||null,model:"Qwen2.5-0.5B-Instruct",queue:"AI Horde volunteer queue"});
function allow(req){const key=(req.headers["x-forwarded-for"]||req.socket.remoteAddress||"unknown").split(",")[0],now=Date.now(),item=calls.get(key);if(!item||now-item.at>=60000){calls.set(key,{at:now,n:1});return true}item.n++;return item.n<=MAX}
async function ensureConfigured(){if(!signer||!book||!safeAddress(GUARANTOR)||!safeAddress(ESCROW))throw Error("supplier secrets are not configured");if(signer.address.toLowerCase()===GUARANTOR.toLowerCase())throw Error("supplier and guarantor must differ")}
async function ensureOnline(){await ensureConfigured();const lane=await book.lanes(GUARANTOR),now=Math.floor(Date.now()/1000);if(lane.supplier.toLowerCase()!==signer.address.toLowerCase())throw Error("supplier is not the active guarantor lane");if(Number(lane.bond)<550000)throw Error("supplier lane has insufficient collateral");if(Number(lane.until)<now+300){if(!onlineTx)onlineTx=book.signal(GUARANTOR,true).then(t=>t.wait()).finally(()=>{onlineTx=null});await onlineTx}return {online:true,until:Number((await book.lanes(GUARANTOR)).until)}}
async function availableModels(){const r=await fetch(MODELS_URL,{headers:{"User-Agent":"TokenX-Render-Qwen/1.0"},signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error("model catalog "+r.status);const list=await r.json();return MODEL_ORDER.filter(name=>list.some(x=>(x.name||x.id)===name))}
async function infer(task){const models=await availableModels(),model=models[0]||MODEL_ORDER[0],r=await fetch(HORDE+"/chat/completions",{method:"POST",headers:{"content-type":"application/json","User-Agent":"TokenX-Render-Qwen/1.0","Client-Agent":"tokenx-review:1.0"},body:JSON.stringify({model,messages:[{role:"system",content:"Answer directly in one or two short sentences. Do not reveal private data."},{role:"user",content:task}],max_tokens:96,temperature:.1,stream:false}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error("inference "+r.status);const x=await r.json(),result=x.choices?.[0]?.message?.content?.trim();if(!result)throw Error("empty inference");return {result,model:x.model||model,usage:x.usage||{prompt_tokens:0,completion_tokens:0,total_tokens:0}}}
async function fulfil(idNumber){const online=await ensureOnline(),o=await book.order(idNumber);if(Number(o.state)!==1)throw Error("order is not awaiting delivery");if(o.supplier.toLowerCase()!==signer.address.toLowerCase())throw Error("order supplier mismatch");if(Number(o.due)<=Math.floor(Date.now()/1000)+8)throw Error("delivery window is too short");const a=await infer(o.task),tx=await book.deliver(idNumber,id(o.task),a.result,Number(a.usage.prompt_tokens||1),Number(a.usage.completion_tokens||1)),receipt=await tx.wait();return {id:idNumber,txHash:receipt.hash,block:Number(receipt.blockNumber),online,model:a.model,usage:a.usage}}
async function health(){
  try{
    if(!signer||!book||!safeAddress(GUARANTOR)||!safeAddress(ESCROW))
      return {...publicConfig(),ready:false,online:false,readOnly:true,error:"supplier secrets are not configured"};
    const lane=await book.lanes(GUARANTOR),now=Math.floor(Date.now()/1000);
    const active=lane.supplier.toLowerCase()===signer.address.toLowerCase();
    const collateral=Number(lane.bond)>=550000;
    const online=Number(lane.until)>now;
    return {...publicConfig(),ready:active&&collateral&&online,online,until:Number(lane.until),collateral:collateral,readOnly:true};
  }catch(e){return {...publicConfig(),ready:false,online:false,readOnly:true,error:String(e.message).slice(0,160)}}
}
const server=http.createServer(async(req,res)=>{const path=new URL(req.url,"http://"+(req.headers.host||"localhost")).pathname,send=(s,b)=>{res.writeHead(s,{"content-type":"application/json;charset=utf-8","cache-control":"no-store","access-control-allow-origin":"*","x-content-type-options":"nosniff"});res.end(JSON.stringify(b))};if(req.method==="OPTIONS"){res.writeHead(204,{"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"Content-Type"});return res.end()}try{if(req.method==="GET"&&path==="/health")return send(200,await health());if(req.method==="GET"&&path==="/")return send(200,{service:"TokenX Render Qwen supplier",status:"testnet-only",public:true,warning:"Use only synthetic public prompts.",...publicConfig()});if(req.method==="POST"&&path==="/api/activate"){if(!allow(req))return send(429,{error:"rate limit"});return send(200,await ensureOnline())}if(req.method==="POST"&&path==="/api/fulfil"){if(!allow(req))return send(429,{error:"rate limit"});const b=await readBody(req),n=Number(b.id);if(!Number.isInteger(n)||n<1)throw Error("valid order id required");return send(200,await fulfil(n))}return send(404,{error:"not found"})}catch(e){return send(503,{error:String(e.message).slice(0,200)})}});
server.listen(PORT,"0.0.0.0",()=>console.log("TokenX Render Qwen listening",PORT));

