'use strict';
// Only metadata. No remote discovery, user-page polling, code or statement cache.
// Checked 2026-12-14. Titles, IDs and historical points from RussellDash332.
// https://github.com/RussellDash332/kattis/blob/main/docs/index.html
// Topics independently grouped from the Halims' CP4 index https://cpbook.net/methodstosolve
// Kattis suggestions adapt to a private rating. These are estimated difficulty bands.
const {createHash}=require('node:crypto');
const {inflateSync,crc32:hostCRC}=require('node:zlib');
// Older embedded extension hosts lack zlib.crc32. Use the same IEEE polynomial.
const crc32=hostCRC||function crc32(bytes){
  let n=0xffffffff;
  for(const b of bytes){n^=b;for(let bit=0;bit<8;bit++)n=(n>>>1)^((n&1)?0xedb88320:0);}
  return (n^0xffffffff)>>>0;
};
const {origin,parseProfile,local}=require('./account015');
const {verdicts}=require('./receipts015');
// Metadata sources rechecked on 2026-12-14, including all 37 prior point values.
// Source SHA-256 for RussellDash332/docs/index.html
// f5929063d73e55ea1c8de94bce37a55b648fb17bb49404236abccfaf84636fd2
// CP4 public topic index SHA-256
// d461a1dcd778f00ccff351852cd9e69074d1bfa31caf57e24e0adec3022bee4f
const CHECKED='2026-12-14';
const bands=['Trivial','Easy','Medium','Hard'];
const filters=['Easy','Medium','Hard'];
// Only the historical catalogue permits an estimate. A cross-boundary range
// stays unknown. Keep the original points and raw label for the accessible text.
function difficulty({official,points,checked,stale=false}){
  const label=typeof official==='string'?bands.find(x=>x.toLowerCase()===official.trim().toLowerCase()):undefined;
  if(label&&!stale)return {band:label,difficulty:label==='Trivial'?'Easy':label,estimate:false};
  if(official!=null||!['2026-12-13',CHECKED].includes(checked)||stale)return {};
  const range=String(points).match(/^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/);
  if(!range)return {};
  const low=+range[1],high=+(range[2]||range[1]);
  const level=p=>p<2.8?'Easy':p<5.5?'Medium':'Hard';
  if(low<=0||!Number.isFinite(high)||high<low||level(low)!==level(high))return {};
  return {band:high<2?'Trivial':level(low),difficulty:level(low),estimate:true};
}
const index=[
  ['hello','Hello World!',1.2,'Input and output'],
  ['digitswap','Digit Swap',1.2,'Input and output'],
  ['r2','R2',1.6,'Arithmetic'],
  ['faktor','Faktor',1.3,'Arithmetic'],
  ['everywhere',"I\'ve Been Everywhere, Man",1.3,'Sets'],
  ['oddities','Oddities',1.3,'Control flow'],
  ['autori','Autori',1.6,'Strings'],
  ['modulo','Modulo',1.3,'Arithmetic'],
  ['statistics','Statistics',1.6,'Control flow'],
  ['different','A Different Problem',2.4,'Control flow'],
  ['4thought','4 thought',2.5,'Precomputation'],
  ['almostperfect','Almost Perfect',2.5,'Arithmetic'],
  ['grid','Grid',2.2,'Graphs'],
  ['coast','Coast Length',2.3,'Graphs'],
  ['knapsack','Knapsack',2.3,'Dynamic programming'],
  ['walrusweights','Walrus Weights',2.4,'Dynamic programming'],
  ['downtime','Disastrous Downtime',2.6,'Arrays'],
  ['flowerytrails','Flowery Trails',2.7,'Shortest paths'],
  ['teque','Teque',3.0,'Queues'],
  ['joinstrings','Join Strings',3.9,'Queues'],
  ['almostunionfind','Almost Union-Find',3.3,'Sets'],
  ['freeweights','Free Weights',3.7,'Binary search'],
  ['runningmom','Running MoM',2.9,'Graphs'],
  ['stringmatching','String Matching',3.0,'Strings'],
  ['cats','A Feast For Cats',3.1,'Graphs'],
  ['orders','Restaurant Orders',2.8,'Dynamic programming'],
  ['intervalcover','Interval Cover',4.2,'Greedy'],
  ['abinitio','Ab Initio',5.9,'Graphs'],
  ['animal','Animal Classification',5.6,'Strings'],
  ['anotherdice','Another Dice Game',5.8,'Probability'],
  ['backpackbuddies','Backpack Buddies',6.2,'Shortest paths'],
  ['bustour','Bus Tour',5.6,'Graphs'],
  ['catenyms','Catenyms',6.5,'Graphs'],
  ['chesscompetition','Chess Competition',5.6,'Network flow'],
  ['city','City Destruction',5.5,'Dynamic programming'],
  ['coke','Buying Coke',5.9,'Dynamic programming'],
  ['committeeassignment','Committee Assignment',6.9,'Backtracking'],
  ["acm", "ACM Contest Scoring", 1.5, "Arrays"],
  ["compromise", "Best Compromise", 2.0, "Arrays"],
  ["fluortanten", "Fluortanten", 2.8, "Arrays"],
  ["rulen", "Rule N", 4.2, "Arrays"],
  ["attemptedalphabet", "Attempted Alphabet", 1.4, "Strings"],
  ["repeatedsubstrings", "Repeated Substrings (1)", 5.7, "Strings"],
  ["typo", "Typo", 5.6, "Strings"],
  ["phonelist", "Phone List", 2.9, "Strings"],
  ["longestcommonsubstring", "Longest Common Substring", 3.6, "Strings"],
  ["boggle", "Boggle", 4.3, "Strings"],
  ["bracketmatching", "Bracket Matching", 1.5, "Stacks"],
  ["circuitmath", "Circuit Math", 2.0, "Stacks"],
  ["backspace", "Backspace", 1.6, "Queues"],
  ["guessthedatastructure", "I Can Guess the Data Structure!", 2.1, "Queues"],
  ["cutthenegativity", "Cut the Negativity", 1.3, "Graphs"],
  ["railroad", "Railroad Map", 6.2, "Graphs"],
  ["securitybadge", "Security Badge", 6.9, "Graphs"],
  ["kingpinescape", "Kingpin Escape", 7.0, "Graphs"],
  ["amanda", "Amanda Lounges", 4.7, "Graphs"],
  ["eulerianpath", "Eulerian Path", 3.8, "Graphs"],
  ["bridgesandtunnels", "Bridges and Tunnels", 2.4, "Sets"],
  ["ministryofmagic", "Ministry of Magic", 5.8, "Sets"],
  ["avoidland", "Avoidland", 2.5, "Greedy"],
  ["distributingseats", "Distributing Seats", 6.0, "Greedy"],
  ["classrooms", "Classrooms", 3.0, "Greedy"],
  ["kutevi", "Kutevi", 2.3, "Dynamic programming"],
  ["debugging", "Debugging", 5.6, "Dynamic programming"],
  ["homework", "Homework (2)", 6.4, "Dynamic programming"],
  ["johnsstack", "John's Book Stack", 6.2, "Dynamic programming"],
  ["wherehaveyoubin", "Where Have You Bin", 5.9, "Dynamic programming"],
  ["wordclouds", "Word Clouds Revisited", 3.4, "Dynamic programming"],
  ["keyboardconcert", "Keyboards in Concert", 2.8, "Dynamic programming"],
  ["damsindistress", "Dams in Distress", 3.5, "Dynamic programming"],
  ["alphabeticalaristocrats", "Alphabetical Aristocrats", 1.6, "Sorting"],
  ["duelofcards", "Duel of Cards", 2.7, "Sorting"],
  ["help", "Government Help", 5.9, "Sorting"],
  ["amateurishcomposersofmusic", "Amateurish Composers of Music", 1.7, "Binary search"],
  ["canyoncrossing", "Canyon Crossing", 5.9, "Binary search"],
  ["carpet", "Stained Carpet", 6.7, "Binary search"],
  ["worstweather", "Worst Weather Ever", 5.6, "Trees"],
  ["flight", "Flight Planning", 6.2, "Trees"],
  ["fenwick", "Fenwick Tree", 3.1, "Trees"],
  ["adjoin", "Adjoin The Networks", 5.0, "Trees"],
  ["carvet", "Car Vet", 7.2, "Backtracking"],
  ["minibattleship", "Mini Battleship", 5.7, "Backtracking"],
  ["basic", "basic", 7.6, "Arithmetic"],
  ["threedigits", "Three Digits", 5.7, "Arithmetic"],
  ["disgruntledjudge", "Disgruntled Judge", 3.3, "Arithmetic"],
  ["battleship", "Battleship", 5.5, "Simulation"],
  ["froggie", "Froggie", 6.1, "Simulation"],
  ["crashingrobots", "Crashing Robots", 3.0, "Simulation"],
  ["sellingspatulas", "Selling Spatulas", 5.7, "Prefix sums"],
  ["helpfulcurrents", "Helpful Currents", 6.8, "Path counting"],
  ["bicikli", "Bicikli", 5.9, "Path counting"],
  ["isahasa", "Is-A Has-A Who Knowz-A", 6.3, "Shortest paths"],
  ["monopoly", "Let's Play Monopoly!", 5.8, "Shortest paths"],
  ["treasure", "Treasure Hunt (1)", 6.4, "Shortest paths"],
  ["flippingcards", "Flipping Cards", 6.0, "Bipartite graphs"],
  ["absurdistan3", "Absurdistan Roads III", 5.1, "Bipartite graphs"],
  ["grandopening", "Grand Opening", 5.6, "Eulerian paths"],
  ["subexpression", "Common Subexpression Elimination", 6.0, "Parsing"],
  ["biggest", "Biggest Slice", 6.8, "Geometry"],
  ["convexhull2", "Convex Hull (2)", 6.5, "Geometry"],
  ["abstractart", "Abstract Art", 6.5, "Geometry"],
  ["distinctivecharacter", "Distinctive Character", 6.6, "Breadth-first search"],
  ["jupiter", "Jupiter Orbiter", 6.5, "Network flow"],
  ["darkness", "The Darkness", 5.8, "Network flow"],
  ["ragingriver", "Raging River", 5.5, "Network flow"],
  ["aqueducts", "Aqueduct Construction", 6.3, "Matching"],
  ["digicomp2", "Digi Comp II", 5.6, "Topological sort"],
  ["cool1", "Association for Cool Machineries (Part 1)", 6.7, "Cycles"],
  ["antiarithmetic", "Antiarithmetic", 6.2, "Enumeration"],
  ["goblingardenguards", "Goblin Garden Guards", 5.7, "Enumeration"],
  ["foolingaround", "Fooling Around", 6.0, "Precomputation"],
  ["hiddenwords", "Hidden Words", 5.8, "String matching"],
  ["race", "Amazing Race", 6.0, "Traveling salesman"]
].map(([slug,title,points,topic])=>Object.freeze({slug,title,points,topic,
  checked:CHECKED,...difficulty({points,checked:CHECKED}),url:origin+'/problems/'+slug}));
const bySlug=new Map(index.map(r=>[r.slug,r]));
const hash=x=>createHash('sha256').update(x).digest('hex');
const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const dateUTC=t=>new Date(t).toISOString().slice(0,10);
const DAY=86400000;
function check(ok,where='field'){
  if(!ok)throw Error('Invalid '+where+'. Check the format, ownership and date of your snapshot.');
}
const string=(x,n=120)=>typeof x==='string'&&x.length>0&&x.length<=n&&x.trim()===x&&
  !/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x);
const validHandle=x=>string(x)&&/^[A-Za-z0-9_-]+$/.test(x);
const number=(x,name,min=0)=>{
  if(typeof x==='string'&&/^[1-9]\d{0,2}(?:,\d{3}){1,2}$/.test(x))x=x.replaceAll(',','');
  check(string(x,9)&&/^(?:0|[1-9]\d{0,8})$/.test(x)&&Number(x)>=min,name+'. Enter whole numbers like 1042 or 1,042');
  return Number(x);
};
const score=x=>string(x,20)&&/^(?:0|[1-9]\d{0,8})(?:\.\d{1,12})?$/.test(x);
const stamp=(x,max,where)=>{
  const t=Date.parse(x);
  check(string(x,24)&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x)&&
    t>=Date.UTC(2000,0,1)&&t<=max&&new Date(t).toISOString().slice(0,19)===x.slice(0,19),where);
  return new Date(t).toISOString();
};
function rows(raw,section,limit,fn){
  if(raw==null||raw==='')return undefined;
  check(typeof raw==='string'&&raw.length<=240000,section);
  const lines=raw.split(/\r?\n/).filter(s=>s.trim());
  check(lines.length<=limit,section);
  const seen=new Set();
  return lines.map((line,i)=>{
    const cols=line.split(line.includes('\t')?'\t':'|').map(x=>x.trim());
    const where=section+' row '+(i+1);
    check(cols.every(c=>!c||string(c)),where);
    const [key,row]=fn(cols,where);
    check(!seen.has(key),where+' (duplicate)');
    seen.add(key);
    return row;
  });
}
// Only decoded and re-encoded tiny PNGs from the picker. Verify all CRCs, bounded
// dimensions and inflated scanlines, and remove ancillary metadata before use.
function avatar(value){
  const ok=x=>check(x,'PNG avatar');
  ok(typeof value==='string'&&value.length<=96000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
  const b=Buffer.from(value.slice(22),'base64');
  ok(b.length>45&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a');
  const keep=[b.subarray(0,8)],pixels=[];
  let side=0,end=false;
  for(let i=8;i<b.length;){
    ok(i+12<=b.length&&!end);
    const n=b.readUInt32BE(i),k=b.subarray(i+4,i+8).toString('latin1'),next=i+n+12;
    ok(next<=b.length&&crc32(b.subarray(i+4,next-4))===b.readUInt32BE(next-4));
    if(i===8){
      ok(k==='IHDR'&&n===13);
      side=b.readUInt32BE(i+8);
      ok(side===96&&b.readUInt32BE(i+12)===side&&b.subarray(i+16,i+21).toString('hex')==='0806000000');
    }else if(k==='IDAT')pixels.push(b.subarray(i+8,next-4));
    else if(k==='IEND'){ok(n===0);end=true;}
    else{ok(['sRGB','gAMA','pHYs','cHRM'].includes(k));i=next;continue;}
    keep.push(b.subarray(i,next));i=next;
  }
  ok(end&&pixels.length);
  const stride=4*side+1;
  try{
    const data=inflateSync(Buffer.concat(pixels),{maxOutputLength:side*stride});
    ok(data.length===side*stride);
    for(let i=0;i<data.length;i+=stride)ok(data[i]<=4);
  }catch{ok(false);}
  return 'data:image/png;base64,'+Buffer.concat(keep).toString('base64');
}

// A local selection can contain label/value lines and pasted table rows together.
// Require provenance in the selection or the owner's explicit accompanying fields.
// No HTTP, file lookup, clipboard polling or inferred identity.
function selectionData(text,{handle,at,hide,avatar}={}){
  check(typeof text==='string'&&text.length>0&&Buffer.byteLength(text)<=1024*1024,'selection size');
  const data={coverage:'partial',anonymous:false};
  text=text.replace(/\r\n/g,'\n').replace(/^(name|display name|country|region|institution|affiliation|rank|score|total solved|problems solved|username|handle|profile URL)[ \t]*:?[ \t]*\n[ \t]*(?=\S)/gim,'$1: ')
    .replace(/^(@[A-Za-z0-9_-]+)$/gm,'Handle: $1')
    .replace(/^(?:Problems solved|Solved problems|Solved)[ \t]*[:\t][ \t]*(\d[\d., \u00a0\u202f]*)$/gim,'Total solved: $1')
    .replace(/^(Rank|Score|Total solved)(?:[ \t]*[:\t][ \t]*| +)#?(\d[\d., \u00a0\u202f]*)$/gim,(_,label,x)=>{
      let n=x.trim().replace(/[ \u00a0\u202f]/g,'');
      if(/^score$/i.test(label)){
        if(/^\d{1,3}(,\d{3})+\.\d+$/.test(n))n=n.replaceAll(',','');
        else if(n.includes(',')&&n.lastIndexOf(',')>n.lastIndexOf('.'))n=n.replaceAll('.','').replace(',','.');
      }else n=n.replace(/[.,](?=\d{3}(?:[.,]|$))/g,'');
      return label+': '+n;
    });
  const norm=x=>x.toLowerCase().replace(/[ _-]/g,'');
  const labels=new Map(Object.entries({
    handle:'handle',username:'handle',kattishandle:'handle',profile:'handle',profileurl:'handle',
    time:'at',snapshot:'at',snapshottime:'at',timestamp:'at',asof:'at',at:'at',
    name:'name',displayname:'name',country:'country',countrycode:'countryCode',region:'region',
    affiliation:'affiliation',institution:'affiliation',affiliationdomain:'domain',domain:'domain',
    rank:'rank',score:'score',totalsolved:'total',total:'total',anonymous:'anonymous',coverage:'coverage',
    attempts:'attempted',attempted:'attempted',attemptedproblems:'attempted',solved:'solved',solvedproblems:'solved',favourites:'favourites',favorites:'favourites',
    activity:'activity',submissions:'submissions',submission:'submissions',ranklist:'ranklist'}));
  const tables=['attempted','ranklist','submissions','activity','solved','favourites'];
  const tableRows=new Map(tables.map(k=>[k,[]]));
  const headings=[
    ['activity',/^date\|(activity|count)$/],
    ['ranklist',/^rank\|(user|handle|username)\|score(\|name(\|country(\|affiliation(\|others)?)?)?)?$/],
    ['submissions',/^(receipt|id|submissionid)\|(problem|problemid)\|(verdict|status)(\|(time|timestamp))?$/],
    ['solved',/^(solved|solvedproblem)(\|title)?$/],
    ['favourites',/^(favou?rite|favou?rites)(\|title)?$/]
  ];
  const supplied=new Set();
  const user=x=>x.trim().replace(/^(?:@|https:\/\/open\.kattis\.com\/users\/)/,'').replace(/\/$/,'');
  function time(x,where){
    const parts=/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(:\d\d(?:\.\d{3})?)?\s*(Z|UTC|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(x);
    check(parts,where);
    const date=parts[1]+'T'+parts[2]+(parts[3]||':00');
    stamp(date+'Z',Infinity,where);
    return new Date(date+(parts[4]==='UTC'?'Z':parts[4])).toISOString();
  }
  function add(key,value,where){
    if(tables.includes(key)){
      const cols=value.split(value.includes('\t')?'\t':'|').map(s=>s.trim());
      if(key==='submissions'&&cols[3])cols[3]=time(cols[3],where);
      if(key==='ranklist'&&cols[1])cols[1]=user(cols[1]);
      check(cols.every(s=>!s.includes('|')),where);
      if(key!=='attempted'||!tableRows.get(key).includes(cols.join('|')))tableRows.get(key).push(cols.join('|'));
      return;
    }
    check(key&&!supplied.has(key)&&value,where);
    supplied.add(key);
    if(key==='handle')value=user(value);
    if(key==='at')value=time(value,where);
    if(key==='countryCode')value=value.toUpperCase();
    if(key==='anonymous'){
      check(/^(yes|no|true|false)$/i.test(value),where);
      value=/^(yes|true)$/i.test(value);
    }
    data[key]=value;
  }
  let section;
  for(const [i,raw] of text.split(/\r?\n/).entries()){
    const line=raw.trim(),where='selection line '+(i+1);
    if(!line){section=undefined;continue;}
    check(line.length<=2048,where);
    const cols=line.split(line.includes('\t')?'\t':'|');
    const heading=headings.find(([,re])=>re.test(cols.map(norm).join('|')));
    if(heading){section=heading[0];continue;}
    const m=/^([a-zA-Z _-]{1,24})(?:[:\t|](.*))?$/.exec(line);
    const key=m&&labels.get(norm(m[1])),value=m?.[2]?.trim();
    if(key&&tables.includes(key)&&!value){section=key;continue;}
    if(key&&value){section=undefined;add(key,value,where);}
    else if(section)add(section,line,where);
    else if(/^https:\/\/open\.kattis\.com\/users\//.test(line))add('handle',line,where);
    else check(false,where);
  }
  for(const [key,items] of tableRows)if(items.length)data[key]=items.join('\n');
  if(handle){
    check(string(handle,180)&&(!data.handle||data.handle===user(handle)),'owner mismatch · account handle');
    data.handle=user(handle);
  }
  if(at){
    check(string(at,40),'selection time');
    const suppliedAt=time(at,'selection time');
    check(!data.at||data.at===suppliedAt,'selection time mismatch');data.at=suppliedAt;
  }
  if(hide)data.anonymous=true;
  if(avatar)data.avatar=avatar;
  data.at??=new Date().toISOString();
  check(data.handle&&data.at,'selection owner or time');
  check(Object.keys(data).length>4,'empty selection');
  return data;
}

function parseSnapshot(data,expected,now=Date.now()){
  const fields=['handle','name','email','avatar','anonymous','country','region','affiliation','countryCode','domain',
    'at','rank','score','total','activity','solved','attempted','favourites','submissions','ranklist','coverage'];
  check(data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).every(k=>fields.includes(k)),'snapshot field');
  check(validHandle(data.handle)&&(!expected||expected===data.handle),'account handle');
  const at=stamp(data.at,now+60000,'snapshot time'),limit=Date.parse(at);
  check(typeof data.anonymous==='boolean','visibility');
  check(['partial','complete'].includes(data.coverage),'solved coverage');
  const extra={anonymous:data.anonymous,providedName:!!data.name};
  for(const key of ['country','region','affiliation','name','email','countryCode','domain']){
    if(data[key]==null||data[key]==='')continue;
    check(string(data[key]),key);extra[key]=data[key];
  }
  if(extra.email)check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(extra.email),'email');
  if(extra.countryCode)check(extra.country&&/^[A-Z]{3}$/.test(extra.countryCode),'country code');
  if(extra.domain)check(extra.affiliation&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(extra.domain),'affiliation domain');
  if(data.avatar)extra.avatar=avatar(data.avatar);
  const slugOf=(c,w)=>{
    const slug=c.replace(/^https:\/\/open\.kattis\.com\/problems\//,'');
    check(/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug),w);return slug;
  };
  const problem=(c,w)=>{
    check(c.length<=2,w);
    const slug=slugOf(c[0],w);
    return [slug,{slug,title:c[1]||bySlug.get(slug)?.title||slug}];
  };
  const solved=rows(data.solved,'solved',5000,problem)||[];
  const v1={version:1,account:data.handle,url:origin+'/users/'+data.handle,at,coverage:data.coverage,pages:[]};
  if(extra.name)v1.name=extra.name;
  if(data.rank!==undefined&&data.rank!=='')v1.rank=number(data.rank,'rank',1);
  if(data.score!==undefined&&data.score!==''){check(score(data.score),'score');extra.score=data.score;}
  if(data.total!==undefined&&data.total!=='')v1.total=number(data.total,'solved count');
  for(let i=0;i<Math.max(1,solved.length);i+=500)
    v1.pages.push({number:v1.pages.length+1,rows:solved.slice(i,i+500).map(r=>({...r,status:'solved'}))});
  const base=parseProfile(JSON.stringify(v1),expected,now);
  const known=new Set(base.rows.map(r=>r.slug));
  for(const attempt of rows(data.attempted,'attempted',5000,problem)||[]){
    if(!known.has(attempt.slug))base.rows.push({...attempt,status:'attempted'});
  }
  extra.favourites=rows(data.favourites,'favourite',2000,problem);
  extra.activity=rows(data.activity,'activity',366,([date,count,...rest],w)=>{
    const t=Date.parse(date);
    check(!rest.length&&date?.length===10&&t<=limit&&t>limit-366*DAY&&dateUTC(t)===date,w);
    return [date,{date,count:number(count,w)}];
  });
  extra.submissions=rows(data.submissions,'submission',1000,([receipt,task,status,time,...rest],w)=>{
    const id=receipt.replace(/^https:\/\/open\.kattis\.com\/submissions\//,'');
    check(!rest.length&&/^[1-9]\d{0,19}$/.test(id)&&verdicts.includes(status)&&status,w);
    const slug=slugOf(task||'',w);
    return [id,{id,slug,status,title:bySlug.get(slug)?.title||slug,at:time?stamp(time,limit,w):undefined}];
  });
  let prior;
  extra.ranklist=rows(data.ranklist,'ranklist',100,([rank,user,points,name,country,affiliation,tied,...rest],w)=>{
    const place=number(rank,w+' · rank',1);
    check(!rest.length&&validHandle(user)&&score(points)&&(!prior||place>=prior.rank&&
      (place===prior.rank?+points===+prior.score:+points<+prior.score)),w);
    const others=tied?number(tied,w):0;
    if(user===data.handle){
      check((base.rank==null||place===base.rank)&&(extra.score==null||+points===+extra.score),w);
      base.rank??=place;extra.score??=points;
    }
    prior={rank:place,handle:user,score:points,name:name||user,country,affiliation,others};
    return [user,prior];
  });
  if(data.anonymous)check(!extra.ranklist&&!base.rank,'anonymous rank');
  const accepted=new Set((extra.submissions||[]).filter(x=>x.status==='Accepted').map(x=>x.slug));
  if(base.coverage==='complete')check([...accepted].every(slug=>base.rows.some(r=>r.slug===slug&&r.status==='solved')),'complete solved list conflicts with an Accepted submission');
  return {...base,...extra};
}

function recommend({date=day(new Date()),key='local',solved=[],seen=[],active,weak=[],unavailable=[],catalog=index,filter}={}){
  if(filter&&!filters.includes(filter))return [];
  if(catalog!==index)catalog=catalog.map(row=>{
    const metadata=difficulty(row);
    return {...row,band:metadata.band,difficulty:metadata.difficulty,estimate:metadata.estimate};
  });
  const excluded=new Set([...solved,...unavailable,active]), recent=new Set(seen), mistakes=new Map();
  const levels=solved.map(s=>bySlug.get(s)?.points).filter(Boolean).slice(-12);
  const level=levels.reduce((sum,x)=>sum+x,0)/(levels.length||1), weight=Math.min(.62,levels.length/15);
  const usedTopics=new Set([...solved,...seen].map(s=>bySlug.get(s)?.topic));
  for(const slug of weak){
    const topic=bySlug.get(slug)?.topic;
    if(topic)mistakes.set(topic,1+(mistakes.get(topic)||0));
  }
  const output=[],added=new Set();
  for(const [i,band] of bands.entries()){
    if(filter&&filter!==band)continue;
    const target=[1.4,2.4,3.5,6.1][i]*(1-weight)+level*weight;
    const pool=catalog.filter(x=>(filter?x.difficulty===filter:x.band===band)&&!excluded.has(x.slug));
    if(!pool.length)continue;
    // Do not consume the same eight suggestions every day. Rotate one
    // complete page; let recency and related topics order it, not erase it.
    const size=filter?8:2;
    const fresh=pool.filter(row=>!recent.has(row.slug));
    const rotation=fresh.length>=size?fresh:pool;
    const ranked=rotation.map(row=>({row,id:hash(key+'/'+row.slug)})).sort((a,b)=>a.id.localeCompare(b.id));
    const order=[];
    // Build a ring with neighboring topics interleaved before picking a daily
    // offset. With no history the next two slots advance without replacement.
    let last;
    while(ranked.length){
      const recentTopics=new Set(order.slice(-4).map(slug=>bySlug.get(slug)?.topic));
      let i=ranked.findIndex(x=>!recentTopics.has(x.row.topic));
      if(i<0)i=ranked.findIndex(x=>x.row.topic!==last);
      const [{row}]=ranked.splice(Math.max(0,i),1);
      order.push(row.slug);last=row.topic;
    }
    const phase=Math.floor(Date.parse(date)/DAY)*size;
    // Spread weak topics across the ring before taking a page. On shorter
    // catalogs reserve one rotating review seat, preserving room for novelty.
    const review=filter?[]:rotation.filter(row=>(mistakes.get(row.topic)||0)>=2);
    if(review.length){
      const names=new Set(review.map(x=>x.slug)),guided=order.filter(x=>names.has(x));
      const rest=order.filter(x=>!names.has(x));
      order.length=0;
      for(let pos=0;pos<rotation.length;pos++){
        const next=Math.floor(pos*review.length/rotation.length);
        order.push(pos===Math.ceil(next*rotation.length/review.length)?guided.shift():rest.shift());
      }
    }
    const start=((phase%order.length)+order.length)%order.length;
    const page=new Set(order.concat(order).slice(start,start+size));
    // Never discard the last unseen item when the rest of a page must repeat.
    // A review topic can order a rotating page, never replace the whole ring.
    const required=new Set(fresh.length<size?fresh.map(x=>x.slug):[]);
    if(review.length&&rotation.length<size*14)page.add(review[Math.floor(phase/size)%review.length].slug);
    const eligible=rotation.filter(row=>page.has(row.slug)||required.has(row.slug));
    for(let slot=0;slot<size;slot++){
      const rank=x=>{
        const shift=(order.indexOf(x.slug)+order.length-start)%order.length;
        const previous=order.length>=4&&shift>=order.length-2;
        const weakTopic=(mistakes.get(x.topic)||0)>=2;
        const variety=!usedTopics.has(x.topic),repeat=usedTopics.size&&slot&&x.topic===output.at(-1)?.topic;
        const tie=parseInt(hash(key+'/'+date+'/'+x.slug).slice(0,6),16)/0x1000000;
        return (recent.has(x.slug)?20:0)+(previous?1.1:0)+(Number.isFinite(x.points)?Math.abs(x.points-target)*weight:0)+
          (slot?(repeat?3:0)-(variety ? .7 : 0):weakTopic?-4:0)+shift/order.length+tie*.07;
      };
      const item=eligible.filter(x=>!added.has(x.slug)).map(x=>({x,score:rank(x)}))
        .sort((a,b)=>a.score-b.score)[0]?.x;
      if(!item)break;
      const reason=!slot&&mistakes.get(item.topic)>=2?'Review after missed checks':
        !usedTopics.has(item.topic)&&usedTopics.size?'Topic variety':slot&&levels.length&&item.points>level?'Stretch':'Daily rotation';
      output.push({...item,reason:reason+' · '+item.topic});added.add(item.slug);
    }
  }
  return output;
}

// Imported and local results are practice facts only. Keep official status
// and receipt identity in the submission host and deduplicate by receipt ID.
function unionRows(old=[],next=[],field='slug'){
  return [...new Map([...old,...next].map(r=>[r[field],r])).values()];
}
function mergeSnapshot(old,next){
  if(!old||old.account!==next.account)return next;
  check(Date.parse(next.at)>=Date.parse(old.at),'older copy · choose explicit replacement');
  const out={...old,...Object.fromEntries(Object.entries(next).filter(([,v])=>v!=null))};
  if(!next.providedName){out.name=old.name;out.providedName=old.providedName;}
  for(const [key,field,max] of [['rows','slug',5000],['submissions','id',1000],['favourites','slug',2000],['activity','date',366]]){
    if(old[key]?.length){
      out[key]=unionRows(old[key],next[key],field);
      check(out[key].length<=max,key+' update capacity');
    }
  }
  if(!next.rows.length&&next.total==null)out.coverage=old.coverage;
  if(out.coverage==='complete'&&out.total!==out.rows.filter(x=>x.status==='solved').length)out.coverage='partial';
  if(old.anonymous)out.anonymous=true;
  if(out.anonymous){delete out.rank;delete out.ranklist;}
  const solved=new Map(old.rows.filter(x=>x.status==='solved').map(x=>[x.slug,x]));
  for(const x of old.submissions||[])if(x.status==='Accepted'&&!solved.has(x.slug))
    solved.set(x.slug,{slug:x.slug,title:x.title,status:'solved'});
  out.rows=unionRows(out.rows,[...solved.values()]);
  out.priorAt=old.priorAt||old.at;
  return out;
}
function checkReceiptTasks(incoming,known){
  const slugs=new Map(known.map(r=>[r.id,r.slug]));
  for(const {id,slug} of incoming.submissions||[]){
    check(!slugs.has(id)||slugs.get(id)===slug,'submission #'+id+' · problem conflicts with the saved receipt');
  }
}
function projection(profile,history){
  const byReceipt=new Map((profile?.submissions||[]).map(row=>[row.id,row]));
  for(const r of history){
    if(!r.id||!/^[1-9]\d{0,19}$/.test(r.id))continue;
    const imported=byReceipt.get(r.id);
    // Saved receipts carry the owner and task but no verdict proof. Retain a
    // matching personal report without upgrading it to an official result.
    if(r.provenance==='saved'&&imported?.slug===r.slug){
      byReceipt.set(r.id,{...imported,origin:'Imported row · local receipt'});
      continue;
    }
    byReceipt.set(r.id,{id:r.id,slug:r.slug,title:bySlug.get(r.slug)?.title||r.slug,
      status:r.status,origin:r.provenance==='official'?'Kattis receipt':'Local receipt',
      at:typeof r.at==='number'?new Date(r.at).toISOString():r.at});
  }
  const receipts=[...byReceipt.values()];
  const known=new Set((profile?.rows||[]).filter(r=>r.status==='solved').map(r=>r.slug));
  for(const r of receipts)if(['Accepted','User import · Accepted'].includes(r.status))known.add(r.slug);
  if(!profile)return {receipts,known};
  const existing=new Map(profile.rows.map(r=>[r.slug,r]));
  const rows=unionRows(profile.rows,[...known].map(slug=>({slug,title:existing.get(slug)?.title||bySlug.get(slug)?.title||slug,status:'solved'})));
  const total=profile.total==null?(known.size||undefined):Math.max(profile.total,known.size);
  return {receipts,known,display:{...profile,rows,total,
    inferred:total!==profile.total||known.size!==profile.rows.filter(r=>r.status==='solved').length}};
}

function createDashboard({v,read,notify,open}){
  let held;
  let generation=0,cache,scope,manual,suppressLegacy=false,consent=false,serial=0,pendingShare,disposed=false,priorSample,misses=[],practiced=new Set(),timer;
  const clear=()=>{cache=undefined;generation++;manual=undefined;consent=false;serial++;misses=[];practiced.clear();priorSample=undefined;};
  function unshare(){
    serial++;
    if(consent){consent=false;generation++;notify();}
  }
  function sync(){
    const state=read(),account=state.account||{},owner=state.owner||{};
    const legacy=account.profile;
    // Expiry temporarily removes the handle. Never retarget an import to a
    // different owner or epoch. A new verification timestamp is harmless.
    const conceal=account.quarantined||account.state==='stale'||account.state==='unavailable';
    if(account.quarantined&&manual){held=manual;clear();}
    if(!conceal&&!account.verified)held=undefined;
    if(account.state==='unavailable'){held=undefined;if(manual)clear();}
    const key=JSON.stringify([owner.epoch,owner.key,owner.label,!!account.verified,account.username,legacy?.url,legacy?.at]);
    if(key!==scope&&(!conceal||!scope||JSON.parse(scope)[0]!==owner.epoch)){
      clear();scope=key;suppressLegacy=false;
    }
    if(!conceal&&held&&account.verified){
      if(held.account===account.username&&owner.label===account.username)manual=held;
      held=undefined;consent=false;serial++;generation++;
    }
    const profile=manual||(suppressLegacy?undefined:legacy);
    // Privacy suppresses identity and display fields. A known solve still
    // disqualifies the task, even in an anonymous practice session.
    const owned=!conceal&&profile&&profile.coverage!=='private'&&profile.handle===profile.account&&
      (!owner.label||owner.label===profile.account)&&(!account.verified||profile.account===account.username)?profile:null;
    const show=owned&&!owned.anonymous;
    const verified=!!(!conceal&&account.verified&&account.username&&(!profile||profile.account===account.username));
    const username=show?owned.handle:(!profile&&verified?account.username:null);
    const identity=username&&validHandle(username)?{username,verified,avatar:show?owned.avatar:undefined}:null;
    const active=state.problem?.slug,sample=state.summary?.evidence;
    if(sample?.source&&bySlug.has(active)&&priorSample!==active+sample.source&&Array.isArray(sample.passed)){
      priorSample=active+sample.source;
      if(sample.passed.includes(false))misses=[...misses.slice(-31),active];
      practiced.add(active);
    }
    const history=verified?account.history||[]:[];
    const {receipts,known:solved,display}=projection(owned,history);
    const visible=show?display:null;
    const canShare=!!(state.paired&&verified&&visible&&owner.label===identity?.username);
    // A dialog may outlive a verification lease. Reject its answer even if
    // the same account has already been reverified when the user responds.
    if(!canShare&&(consent||pendingShare===serial)){consent=false;serial++;}
    const seen=new Set([...(state.seen||[]),...practiced,...receipts.map(x=>x.slug),...(owned?.rows||[]).map(x=>x.slug)]);
    const weak=[...misses,...receipts.filter(x=>x.status==='Wrong Answer').map(x=>x.slug)];
    const unavailable=state.unavailable||[];
    const date=day(new Date());
    const params={key:owner.key||owned?.handle||'local',date,solved:[...solved],weak,active,seen:[...seen],unavailable};
    return {params,seen,solved,active,unavailable,date,visible,identity,owner,canShare,receipts,privateProfile:!!profile&&!visible};
  }
  function picks(params){
    const key=JSON.stringify(params);
    if(key!==cache?.key)cache={key,suggestions:recommend(params),
      lists:Object.fromEntries(filters.map(filter=>[filter,recommend({...params,filter})]))};
    return cache;
  }
  function snapshot(){
    if(disposed)return {};
    const {params,date,visible,identity,privateProfile,solved,receipts,canShare}=sync();
    const {suggestions,lists}=picks(params);
    const profile=visible?{...visible,stale:!!visible.outdated||Date.now()-Date.parse(visible.at)>DAY}:undefined;
    const key=hash(JSON.stringify([date,suggestions.map(x=>[x.slug,x.reason]),Object.values(lists).flat().map(x=>x.slug),generation,profile?.stale,identity?.verified,consent,canShare,receipts.map(r=>[r.id,r.status,r.at])])).slice(0,20);
    return {key,identity,profile,privateProfile,canShare,receipts:privateProfile?[]:receipts,suggestions,lists,date,exhausted:index.every(x=>solved.has(x.slug)),checked:CHECKED,shared:consent,manual:!!manual,history:solved.size>0};
  }
  function publicView(){
    if(disposed)return null;
    const {visible:p,identity}=sync();
    if(!consent||!p||!identity?.verified)return null;
    return {...identity,name:p.name?.includes('@')?identity.username:p.name,at:p.at,score:p.score,rank:p.rank,url:p.url,coverage:p.coverage};
  }
  function candidates(){
    if(disposed)return [];
    const {seen,solved,active,unavailable}=sync();
    return index.filter(x=>x.slug!==active&&!solved.has(x.slug)&&!seen.has(x.slug)&&!unavailable.includes(x.slug));
  }
  function allows(slug){
    if(disposed)return false;
    const {params,visible:p,receipts,privateProfile}=sync();
    const {suggestions,lists}=picks(params);
    return [suggestions,...Object.values(lists),p?.rows,p?.favourites,privateProfile?[]:receipts].some(rows=>rows?.some(x=>x.slug===slug));
  }
  async function handle(action,payload={}){
    local(v);
    if(disposed)return;
    const {owner,visible:p,identity,canShare,receipts,privateProfile}=sync();
    if(payload.dashboardKey!=null&&payload.dashboardKey!==snapshot().key)return;
    if(action==='dashboardLink'){
      const {target,id}=payload;
      const paths={ranklist:'/ranklist',settings:'/',submissions:'/submissions',problems:'/problems',
        profile:p?.url?.slice(origin.length)||(identity?.verified&&'/users/'+identity.username),
        country:p?.countryCode&&'/countries/'+p.countryCode,affiliation:p?.domain&&'/affiliations/'+p.domain,
        receipt:!privateProfile&&typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id)&&receipts.some(x=>x.id===id)&&'/submissions/'+id,
        user:p?.ranklist?.some(x=>x.handle===id)&&'/users/'+id};
      if(Object.hasOwn(paths,target)&&paths[target])await open(origin+paths[target]);
      return;
    }
    if(action==='dashboardClear'){held=undefined;clear();notify();return;}
    if(action==='dashboardImport'){
      const expected=owner.label||(identity?.verified&&identity.username)||manual?.account||p?.account;
      const raw=payload.selection!=null?selectionData(payload.selection,{...payload.options,handle:payload.options?.handle||expected}):payload.data;
      const incoming=parseSnapshot(raw,expected);
      const preview=['name','country','region','affiliation','rank','score','total'].filter(k=>raw[k]!=null&&raw[k]!=='')
        .map(k=>k+' · '+raw[k]).concat(['rows','submissions','activity','ranklist','favourites'].filter(k=>incoming[k]?.length).map(k=>k+' · '+incoming[k].length)).join('\n');
      checkReceiptTasks(incoming,receipts);
      const old=manual||p;
      const replace=!!old&&payload.replace===true;
      const data=replace?incoming:mergeSnapshot(old,incoming);
      const removals=old&&['rows','submissions','favourites','activity','ranklist'].map(k=>{
        const field=k==='submissions'?'id':k==='activity'?'date':k==='ranklist'?'handle':'slug';
        const keep=new Set((data[k]||[]).map(r=>r[field]));
        return (old[k]||[]).filter(r=>!keep.has(r[field])).length+' '+k;
      }).join(', ');
      const pending=++serial;
      const actionLabel=replace?'Replace snapshot':'Use snapshot';
      const ok=await v.window.showWarningMessage(replace?'Replace your local profile?':'Use this manually supplied Kattis snapshot?',{
        modal:true,detail:'@'+data.handle+' · '+data.at+' · '+data.coverage+' solved history. '+
          (data.anonymous?'Hidden. ':'Visible in this window. ')+(p&&p.at>data.at?'Older than the current copy. ':'')+
          (replace?'All omitted fields will be removed. ':old?'Update supplied fields and keep previous history. ':'')+
          (old?'Rows removed: '+removals+'. ':'')+
          'Confirm this is your own data. User-reported only. Sharing stays off.\n'+preview},actionLabel);
      if(disposed)return;
      const current=sync();
      if(ok===actionLabel&&serial===pending){
        checkReceiptTasks(incoming,current.receipts);
        clear();suppressLegacy=true;manual=data;notify();
      }
    }else if(action==='dashboardShare'&&p&&identity&&canShare){
      if(consent){consent=false;serial++;notify();return;}
      const pending=++serial;
      pendingShare=pending;
      const ok=await v.window.showWarningMessage('Show this profile in the current paired browser?',{
        modal:true,detail:'Share @'+identity.username+', name, avatar, profile link, rank, score, snapshot date and coverage for this session. Email and history stay in Code.'},'Show profile');
      if(disposed)return;
      const current=sync();
      if(pendingShare===pending)pendingShare=undefined;
      if(ok==='Show profile'&&pending===serial&&current.canShare){consent=true;notify();}
    }
  }
  const schedule=()=>{
    const d=new Date();
    timer=setTimeout(()=>{if(!disposed){notify();schedule();}},
      new Date(d.getFullYear(),d.getMonth(),d.getDate()+1).getTime()-d.getTime()+1000);
    timer.unref?.();
  };
  schedule();
  return {snapshot,publicView,unshare,handle,candidates,allows,titles:()=>index.map(({slug,title})=>({slug,title})),dispose(){disposed=true;clearTimeout(timer);clear();}};
}
module.exports={selectionData,difficulty,createDashboard,parseSnapshot,recommend,index,day};
